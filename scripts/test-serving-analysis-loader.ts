import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadStoredAnalysis } from "../lib/analysis/load.ts";
import { AnalysisLoadError } from "../lib/analysis/serving.ts";
import { cursorFor, compareCursor, normalizePhysicalRow, type Cursor } from "../lib/semantic/publication-validation.ts";
import { preparePublication, publicationManifest } from "../lib/semantic/writer.ts";
import { digest, type SqlRow } from "../lib/semantic/writer-rows.ts";
import { WRITER_TABLES } from "../lib/semantic/writer-tables.ts";
import type { Database } from "../lib/supabase/database.types.ts";
import { envelope } from "./semantic-test-support.ts";
import { writerFixture } from "./semantic-writer-fixture.ts";

const organizationId = "org-loader";
const analysisId = "10000000-0000-0000-0000-000000000001";
const publicationId = "20000000-0000-0000-0000-000000000001";
const otherId = "30000000-0000-0000-0000-000000000001";
const scope = { organizationId, analysisId, publicationId, attempt: 1 };
const request = { id: analysisId, label: "unchanged legacy input", coverage: {}, projects: [] };
const pageFixture = writerFixture();
const symbol = pageFixture.base.symbols[0];
pageFixture.base.symbols.push(...Array.from({ length: 17 }, (_, i) => ({ ...symbol, name: "loaderSymbol" + i })));

function serving(input = pageFixture) {
  const plan = preparePublication(input, scope);
  const tables: Record<string, SqlRow[]> = Object.fromEntries(Object.keys(WRITER_TABLES).map(table => [table, []]));
  for (const chunk of plan.chunks) {
    for (const { table, row } of JSON.parse(chunk.payload).operations) tables[table].push(normalizePhysicalRow(table, row, scope));
  }
  for (const [table, rows] of Object.entries(tables)) rows.sort((a, b) => compareCursor(cursorFor(table, a), cursorFor(table, b)));
  // Whitespace is deliberately noncanonical. Only a consumer of the original
  // bytes can validate the digest. The disposable suite uses actual PostgreSQL.
  const planPreimage = JSON.stringify(["anatomy.publication.plan.v1", organizationId, analysisId,
    publicationId, scope.attempt, plan.inputDigest, publicationManifest(plan)], null, 1);
  const planDigest = digest(planPreimage);
  const freezeToken = digest("anatomy.publication.freeze.v1:" + planDigest);
  const snapshot = {
    ...scope, frozenAt: "2026-11-17T01:00:00Z", freezeToken, planDigest, envelopeDigest: plan.inputDigest,
    revisionJ: '"new"', planPreimage, plannerVersion: 1, mappingVersion: 1, envelopeVersion: 1, parserVersion: 7,
    semanticsStatus: input.semantics.status, semanticVersion: input.semantics.status === "present" ? 1 : null,
    absentReason: input.semantics.status === "absent" ? input.semantics.reason : null,
    rowCount: Object.values(tables).flat().length,
    physicalBytes: Buffer.byteLength(planPreimage)+Object.values(tables).flat().reduce((n,row)=>n+Buffer.byteLength(JSON.stringify(row)),0),
  };
  const hint = { organization_id: organizationId, analysis_id: analysisId, publication_id: publicationId,
    file_id: String(tables.files.find(file => file.path === "b.ts")?.id), role: "util" };
  const behavior = {
    pointer: { id: analysisId, organization_id: organizationId, active_publication_id: publicationId, status: "complete" } as SqlRow | null,
    pointerError: "",
    snapshotError: "",
    pageError: "",
    annotationError: false,
    snapshots: 0,
    annotations: input.base.files.length ? [hint] : [],
    pages: new Map<string, number>(),
    snapshotHook: ((value: SqlRow) => value) as (value: SqlRow, read: number) => SqlRow,
    pageHook: ((value: SqlRow) => value) as (value: SqlRow, family: string) => SqlRow,
    annotationHook: (rows: SqlRow[]) => rows,
  };
  const failure = (code: string) => ({ data: null, error: { code, message: "sensitive internal diagnostic" }, status: 400 });
  const db = {
    from(table: string) {
      assert(["analyses", "analysis_file_model_roles"].includes(table), "managed paths must never read legacy tables");
      const filters = new Map<string, string>();
      let after: string | undefined;
      const query = {
        select: () => query,
        eq: (key: string, value: string) => { filters.set(key,value); return query; },
        maybeSingle: () => {
          assert.equal(filters.get("id"),analysisId);
          return behavior.pointerError ? failure(behavior.pointerError) : { data: behavior.pointer, error: null };
        },
        order: (key: string) => { assert.equal(key,"file_id"); return query; },
        limit: (size: number) => { assert(size<=1000); return query; },
        gt: (key: string, value: string) => { assert.equal(key,"file_id"); after=value; return query; },
        then: (receive: (response: unknown) => void) => {
          assert.equal(filters.get("organization_id"),organizationId);
          assert.equal(filters.get("analysis_id"),analysisId);
          assert.equal(filters.get("publication_id"),publicationId);
          if (behavior.annotationError) receive(failure("XX000"));
          else receive({ data: behavior.annotationHook(behavior.annotations.filter(row => !after || row.file_id>after)), error: null });
        },
      };
      return query;
    },
    rpc(name: string, args: SqlRow) {
      assert.equal(args.p_org,organizationId);
      assert.equal(args.p_analysis,analysisId);
      if (name === "read_serving_publication") {
        if (behavior.snapshotError) return failure(behavior.snapshotError);
        return { data: behavior.snapshotHook({ ...snapshot }, ++behavior.snapshots), error: null };
      }
      assert.equal(name,"read_serving_publication_page");
      assert.equal(args.p_publication,publicationId);
      assert.equal(args.p_attempt,scope.attempt);
      assert.equal(args.p_freeze_token,freezeToken);
      if (behavior.pageError) return failure(behavior.pageError);
      const family = String(args.p_family), after = args.p_after as Cursor | null, limit = Number(args.p_limit);
      const remaining = tables[family].filter(row => !after || compareCursor(cursorFor(family,row),after)>0);
      const rows = remaining.slice(0,limit);
      behavior.pages.set(family, (behavior.pages.get(family) ?? 0)+1);
      return { data: behavior.pageHook({ ...scope, freezeToken, rows, rowCount: rows.length,
        physicalBytes: rows.reduce((n,row)=>n+Buffer.byteLength(JSON.stringify(row)),0),
        nextCursor: remaining.length > limit ? cursorFor(family,rows.at(-1)!) : null },family), error: null };
    },
  } as unknown as SupabaseClient<Database>;
  return { behavior, load: () => loadStoredAnalysis(db,request) };
}

let passed = 0;
async function check(name: string, run: () => Promise<void>) { await run(); passed++; console.log("PASS " + name); }
const rejects = (load: () => Promise<unknown>, code: AnalysisLoadError["code"]) =>
  assert.rejects(load, error => error instanceof AnalysisLoadError && error.code === code
    && !error.message.includes("sensitive internal diagnostic"));

await check("all 43 families, multiple keysets, exact commitment bytes and model role projection", async () => {
  const test = serving();
  const { result, modelRoles } = await test.load();
  assert.deepEqual(result,pageFixture.base);
  assert.deepEqual(modelRoles,{"b.ts":"util"});
  assert.equal(result.files.find(file=>file.path === "a.ts")?.role,"controller");
  assert.equal(test.behavior.pages.size,43);
  assert((test.behavior.pages.get("symbols") ?? 0)>1);
  assert.equal(test.behavior.snapshots,3);
});
await check("empty collections and annotations return a successful projection", async () => {
  const input = envelope();
  const test = serving(input);
  assert.deepEqual(await test.load(),{result:input.base,modelRoles:{}});
  assert.equal(test.behavior.pages.size,43);
});
await check("missing, explicitly unauthorized and malformed pointer reads are typed", async () => {
  const test = serving();
  test.behavior.pointer = null;
  await rejects(test.load,"analysis-not-found");
  test.behavior.pointerError = "42501";
  await rejects(test.load,"unauthorized");
  test.behavior.pointerError = "";
  test.behavior.pointer = { id: analysisId, organization_id: organizationId, active_publication_id: "bad", status: "complete" };
  await rejects(test.load,"invalid-serving-pointer");
});
await check("unsealed or invalid serving pointer and snapshot RPC errors never use legacy", async () => {
  const test = serving();
  test.behavior.snapshotError = "SR001";
  await rejects(test.load,"invalid-serving-pointer");
  test.behavior.snapshotError = "XX000";
  await rejects(test.load,"rpc-failure");
  test.behavior.snapshotError = "";
  test.behavior.snapshotHook = row => ({...row,publicationId:otherId});
  await rejects(test.load,"invalid-serving-pointer");
});
await check("RPC error, missing page, repeated cursor and mismatched page token reject", async () => {
  const test = serving();
  test.behavior.pageError = "XX000";
  await rejects(test.load,"rpc-failure");
  test.behavior.pageError = "";
  test.behavior.pageHook = row => ({...row,rows:[],rowCount:0,physicalBytes:0,nextCursor:null});
  await rejects(test.load,"incomplete-pagination");
  test.behavior.pageHook = (row,family) => family === "symbols" && row.nextCursor ? {...row,nextCursor:["repeated"]} : row;
  await rejects(test.load,"incomplete-pagination");
  test.behavior.pageHook = row => ({...row,freezeToken:"a".repeat(64)});
  await rejects(test.load,"publication-turnover");
});
await check("existing validator rejects commitment and physical corruption", async () => {
  const test = serving();
  test.behavior.snapshotHook = row => ({...row,planDigest:"a".repeat(64)});
  await rejects(test.load,"physical-reconstruction");
  test.behavior.snapshotHook = row => row;
  test.behavior.pageHook = (row,family) => family === "symbols"
    ? {...row,rows:(row.rows as SqlRow[]).map(item=>({...item,line:-10}))} : row;
  await rejects(test.load,"physical-reconstruction");
});
await check("annotation errors, wrong owners, unknown files, invalid roles and duplicate bindings reject", async () => {
  const test = serving();
  const row = test.behavior.annotations[0];
  for (const annotations of [[{...row,publication_id:otherId}], [{...row,file_id:otherId}], [{...row,role:"controller"}],
    [row,row], [row,{...row,role:"hook"}]]) {
    test.behavior.annotations = annotations;
    await rejects(test.load,"annotation-corruption");
  }
  test.behavior.annotationError = true;
  await rejects(test.load,"annotation-read");
});
await check("a new pointer between the initial lookup and first snapshot is authenticated turnover", async () => {
  const test = serving();
  test.behavior.snapshotHook = row => {
    test.behavior.pointer = { ...test.behavior.pointer, active_publication_id: otherId };
    return { ...row, publicationId: otherId };
  };
  await rejects(test.load, "publication-turnover");
  assert.equal(test.behavior.pages.size, 0);
});
await check("final authenticated recheck occurs after annotation projection and rejects turnover", async () => {
  const test = serving();
  let annotationRead = false;
  test.behavior.annotationHook = rows => { annotationRead = true; return rows; };
  test.behavior.snapshotHook = (row, read) => {
    if (read < 3) return row;
    assert(annotationRead);
    return {...row,attempt:2};
  };
  await rejects(test.load,"publication-turnover");
});
console.log(`Serving application loader: ${passed} passed, 0 failed`);
