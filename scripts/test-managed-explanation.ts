import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFileInput, loadFolderInput } from "../lib/analysis/context.ts";
import { checkExplanationPublication, pinExplanationPublication } from "../lib/analysis/explanation-publication.ts";
import { classifyManagedExplanation } from "../lib/analysis/managed-classification.ts";
import { AnalysisLoadError } from "../lib/analysis/serving.ts";
import type { ModelRole } from "../lib/roles.ts";
import type { Database } from "../lib/supabase/database.types.ts";

const organizationId = "org";
const analysisId = "10000000-0000-0000-0000-000000000001";
const publicationId = "20000000-0000-0000-0000-000000000001";
const oldPublication = "30000000-0000-0000-0000-000000000001";
const fileId = "40000000-0000-0000-0000-000000000001";
const freezeToken = "a".repeat(64);
const pin = { organizationId, analysisId, publicationId, attempt: 1, freezeToken };
const legacy = { organizationId, analysisId, publicationId: null };

function fixture() {
  const state = {
    current: publicationId as string | null,
    token: freezeToken,
    annotations: [{ organization_id: organizationId, analysis_id: analysisId, publication_id: publicationId, file_id: fileId, role: "util" }],
    roles: [] as { role: string; source: string }[],
    reads: 0,
    unavailable: false,
  };
  const db = {
    rpc(name: string, args: Record<string, string>) {
      assert.equal(name,"read_serving_publication");
      assert.deepEqual(args,{p_org:organizationId,p_analysis:analysisId});
      return { data: { ...pin, publicationId: state.current, freezeToken: state.token }, error: null };
    },
    from(table: string) {
      const filters = new Map<string, unknown>();
      const owned = () => {
        assert.equal(filters.get("organization_id"),organizationId);
        assert.equal(filters.get("analysis_id"),analysisId);
        assert(filters.has("publication_id"),"query has no explicit publication scope");
      };
      const file = () => ({ id:fileId, path:"src/app.ts", hash:"hash", exports:[], reached_by:null, skip_reason:null,
        content_status:"absent", file_roles:state.roles, module:"src", fan_in:0, fan_out:0 });
      const query = {
        select: () => query,
        eq: (key: string, value: string) => { filters.set(key,value); return query; },
        is: (key: string, value: null) => { filters.set(key,value); return query; },
        order: () => query,
        or: () => query,
        maybeSingle: () => {
          if (table === "analyses") return { data:{ id:analysisId, organization_id:organizationId, status:"complete",
            active_publication_id:state.current }, error:null };
          owned();
          if (table === "analysis_publications") return { data:{ attempt:1, manifest_digest:state.token, state:"sealed" }, error:null };
          if (table === "files") return { data: state.unavailable ? null : file(), error:null };
          assert.equal(table,"analysis_file_model_roles");
          assert.equal(filters.get("file_id"),fileId);
          state.reads++;
          return { data:state.annotations.find(row=>row.publication_id===filters.get("publication_id")) ?? null, error:null };
        },
        range: () => {
          owned();
          if (table === "files") return { data:[file()], error:null };
          assert.equal(table,"edges");
          return { data:[], error:null };
        },
      };
      return query;
    },
  } as unknown as SupabaseClient<Database>;
  return { db,state };
}

let passed = 0;
async function check(name: string, run: () => Promise<void>) { await run(); passed++; console.log("PASS "+name); }
const error = (code: AnalysisLoadError["code"]) => (cause: unknown) => cause instanceof AnalysisLoadError && cause.code===code;
const stale = () => { throw new AnalysisLoadError("publication-turnover"); };

await check("exact managed file and its stored annotation are resolved under caller scope", async () => {
  const { db,state } = fixture();
  const pinned = await pinExplanationPublication(db,analysisId,organizationId);
  const loaded = await loadFileInput(db,analysisId,"src/app.ts",pinned);
  assert.equal(loaded?.input.role,"util");
  assert.equal(state.reads,1);
  assert(loaded);
  await checkExplanationPublication(db,pinned,loaded.file);
  state.unavailable=true;
  await assert.rejects(()=>checkExplanationPublication(db,pinned,loaded.file),error("publication-turnover"));
});
await check("old and candidate annotations are not reused and convention has precedence", async () => {
  const { db,state } = fixture();
  state.annotations[0].publication_id=oldPublication;
  assert.equal((await loadFileInput(db,analysisId,"src/app.ts",pin))?.input.role,null);
  state.annotations[0].publication_id=publicationId;
  state.roles=[{role:"controller",source:"convention"}];
  assert.equal((await loadFileInput(db,analysisId,"src/app.ts",pin))?.input.role,"controller");
  assert.equal(state.reads,1);
  assert((await loadFolderInput(db,analysisId,"src",pin))?.files.every(file=>file.role==="controller"));
});
await check("invalid managed annotations and embedded model roles reject", async () => {
  const { db,state } = fixture();
  state.annotations[0].role="controller";
  await assert.rejects(()=>loadFileInput(db,analysisId,"src/app.ts",pin),error("annotation-corruption"));
  state.roles=[{role:"util",source:"model"}];
  await assert.rejects(()=>loadFileInput(db,analysisId,"src/app.ts",pin),error("annotation-corruption"));
});
await check("legacy targets still use the historical embedded model role", async () => {
  const { db,state } = fixture();
  state.current=null;
  state.roles=[{role:"util",source:"model"}];
  assert.equal((await pinExplanationPublication(db,analysisId,organizationId)).publicationId,null);
  assert.equal((await loadFileInput(db,analysisId,"src/app.ts",legacy))?.input.role,"util");
  assert.equal(state.reads,0);
});
await check("pointer and token turnover reject at any recheck", async () => {
  const { db,state } = fixture();
  state.token="b".repeat(64);
  await assert.rejects(()=>checkExplanationPublication(db,pin),error("publication-turnover"));
  state.current=oldPublication;
  await assert.rejects(()=>checkExplanationPublication(db,pin),error("publication-turnover"));
});
await check("concurrent losing classification uses the persistent winner", async () => {
  const writes: ModelRole[]=[];
  const result=await classifyManagedExplanation({
    classify: async()=>({role:"util"}), persist:async role=>{writes.push(role);return "hook";}, recheck:async()=>{},
  });
  assert.deepEqual(writes,["util"]);
  assert.deepEqual(result,{labelled:{role:"hook"},labelError:null});
});
await check("none and malformed classifications never write", async () => {
  for (const role of [null,"controller" as ModelRole]) {
    let writes=0;
    const result=await classifyManagedExplanation({
      classify:async()=>({role}),persist:async()=>{writes++;return "hook";},recheck:async()=>{},
    });
    assert.equal(writes,0);
    assert.deepEqual(result.labelled,role===null?{role:null}:null);
  }
});
await check("turnover before persistence and writer race fail without retry", async () => {
  let writes=0;
  const input={
    classify:async()=>({role:"util" as const}),persist:async()=>{writes++;throw new Error("private writer diagnostic");},
  };
  await assert.rejects(()=>classifyManagedExplanation({...input,recheck:async()=>stale()}),error("publication-turnover"));
  let matches=0;
  await assert.rejects(()=>classifyManagedExplanation({...input,recheck:async()=>{if(++matches>1)stale();}}),error("publication-turnover"));
  assert.equal(writes,1);
  const failed=await classifyManagedExplanation({...input,recheck:async()=>{}});
  assert.equal(failed.labelled,null);
  assert(!failed.labelError?.includes("private writer diagnostic"));
});
console.log(`Managed explanations: ${passed} passed, 0 failed`);
