import assert from "node:assert/strict";
import "./test-serving-cache.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadStoredAnalysis } from "../lib/analysis/load.ts";
import { pinQuestionScope } from "../lib/analysis/question-publication.ts";
import { AnalysisLoadError, loadServingAnalysis } from "../lib/analysis/serving.ts";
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
    batchAvailable: false,
    batchCalls: 0,
    batchTooLargeOnce: false,
    batchHook: ((frames: SqlRow[]) => frames) as (frames: SqlRow[], family: string) => SqlRow[],
    annotationError: false,
    snapshots: 0,
    annotations: input.base.files.length ? [hint] : [],
    pages: new Map<string, number>(),
    snapshotHook: ((value: SqlRow) => value) as (value: SqlRow, read: number) => SqlRow,
    pageHook: ((value: SqlRow) => value) as (value: SqlRow, family: string) => SqlRow,
    annotationHook: (rows: SqlRow[]) => rows,
  };
  const failure = (code: string) => ({ data: null, error: { code, message: "sensitive internal diagnostic" }, status: 400 });
  function pageResponse(args: SqlRow) {
    const family = String(args.p_family), after = args.p_after as Cursor | null, limit = Number(args.p_limit);
    const remaining = tables[family].filter(row => !after || compareCursor(cursorFor(family,row),after)>0);
    const rows = remaining.slice(0,limit);
    behavior.pages.set(family, (behavior.pages.get(family) ?? 0)+1);
    return behavior.pageHook({ ...scope, freezeToken, rows, rowCount: rows.length,
      physicalBytes: rows.reduce((n,row)=>n+Buffer.byteLength(JSON.stringify(row)),0),
      nextCursor: remaining.length > limit ? cursorFor(family,rows.at(-1)!) : null },family);
  }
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
      if (name === "read_serving_publication_batch") {
        if (!behavior.batchAvailable) return failure("PGRST202");
        behavior.batchCalls++;
        if (behavior.batchTooLargeOnce) { behavior.batchTooLargeOnce = false; return failure("SR003"); }
        const frames: SqlRow[] = []; const next = { ...args };
        for (let index = 0; index < Number(args.p_pages); index++) {
          const frame = pageResponse(next); frames.push(frame);
          if (frame.nextCursor === null) break;
          next.p_after = frame.nextCursor;
        }
        return { data: { pages: behavior.batchHook(frames, String(args.p_family)) }, error: null, status: 200 };
      }
      assert.equal(name,"read_serving_publication_page");
      assert.equal(args.p_publication,publicationId);
      assert.equal(args.p_attempt,scope.attempt);
      assert.equal(args.p_freeze_token,freezeToken);
      if (behavior.pageError) return failure(behavior.pageError);
      return { data: pageResponse(args), error: null };
    },
  } as unknown as SupabaseClient<Database>;
  return { behavior, db, load: (reuseValidatedPublication = false, batchPages = false) => loadStoredAnalysis(db,request,{ reuseValidatedPublication, batchPages }) };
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
await check("cached revisit avoids physical pages while authorization and annotations stay live", async () => {
  const fixture = serving();
  const first = await fixture.load(!process.argv.includes("--uncached-control"));
  const pages = [...fixture.behavior.pages.values()].reduce((a,b)=>a+b,0);
  fixture.behavior.annotations[0].role = "hook";
  const second = await fixture.load(!process.argv.includes("--uncached-control"));
  assert.equal([...fixture.behavior.pages.values()].reduce((a,b)=>a+b,0), pages, "revisit must not repeat full physical validation");
  assert.equal(second.modelRoles["b.ts"], "hook"); assert.deepEqual(second.result, first.result);
  fixture.behavior.snapshotError = "42501";
  await rejects(() => fixture.load(true), "unauthorized");
});
await check("warm cached response still rejects final publication turnover", async () => {
  const fixture = serving();
  await fixture.load(true);
  const initial = fixture.behavior.snapshots + 1;
  fixture.behavior.snapshotHook = (row, read) => read > initial ? { ...row, attempt: 2 } : row;
  await rejects(() => fixture.load(true), "publication-turnover");
});
await check("cache never authorizes mismatched owners or hides annotation failures", async () => {
  const fixture = serving(); await fixture.load(true);
  fixture.behavior.snapshotHook = row => ({ ...row, organizationId: "foreign-org" });
  await rejects(() => fixture.load(true), "invalid-serving-pointer");
  fixture.behavior.snapshotHook = row => row;
  fixture.behavior.annotationError = true;
  await rejects(() => fixture.load(true), "annotation-read");
});
await check("failed physical validation is never cached and retry reads physical rows", async () => {
  const input = structuredClone(pageFixture); input.base.root = "cache-failure-isolation";
  const fixture = serving(input); fixture.behavior.pageError = "XX000";
  await rejects(() => fixture.load(true), "rpc-failure");
  fixture.behavior.pageError = "";
  assert.deepEqual((await fixture.load(true)).result, input.base);
  assert(fixture.behavior.pages.size > 0);
});
await check("transport batches preserve exact results and partial batches resume from the cursor", async () => {
  const fixture = serving(); fixture.behavior.batchAvailable = true;
  fixture.behavior.batchHook = frames => frames.slice(0, 1);
  assert.deepEqual((await fixture.load(false,true)).result, pageFixture.base);
  assert(fixture.behavior.batchCalls > 0);
});
await check("an oversized legal page uses the old RPC once then batching resumes", async () => {
  const fixture = serving(); fixture.behavior.batchAvailable = true; fixture.behavior.batchTooLargeOnce = true;
  assert.deepEqual((await fixture.load(false,true)).result, pageFixture.base);
  assert(fixture.behavior.batchCalls > 1, "one large page must not disable batching for the remaining publication");
});
for (const fault of ["duplicate", "reorder", "missing", "corrupt", "oversize"] as const) {
  await check(`transport batch ${fault} rejects without weakening page validation`, async () => {
    const fixture = serving(); fixture.behavior.batchAvailable = true;
    fixture.behavior.batchHook = (frames, family) => {
      if (family !== "symbols") return frames;
      if (fault === "duplicate") return [frames[0], frames[0], ...frames.slice(1)];
      if (fault === "reorder") return [...frames].reverse();
      if (fault === "missing") return frames.slice(1);
      if (fault === "oversize") return [{ ...frames[0], padding: "x".repeat(524289) }];
      return frames.map(frame => ({ ...frame, rows: (frame.rows as SqlRow[]).map(row => ({ ...row, line: -10 })) }));
    };
    await assert.rejects(() => fixture.load(false,true), error => error instanceof AnalysisLoadError);
  });
}
await check("pinQuestionScope reuses initial snapshot and still rejects turnover or digest drift at recheck", async () => {
  const fixture = serving();
  let analysesReads = 0;
  let snapshotReads = 0;
  const rawDb = fixture.db as unknown as {
    from: (table: string) => {
      select: (c: string) => unknown;
      eq: (k: string, v: unknown) => unknown;
      maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown; status?: number }>;
    };
    rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  };
  const origFrom = rawDb.from.bind(rawDb);
  const origRpc = rawDb.rpc.bind(rawDb);
  const countedDb = {
    from(table: string) {
      if (table === "analyses") analysesReads++;
      const q = origFrom(table);
      if (table !== "analyses") return q;
      const origMaybe = q.maybeSingle.bind(q);
      q.maybeSingle = async () => {
        const res = await origMaybe();
        return res.data ? { ...res, data: { ...res.data, commit_sha: "a".repeat(40), started_at: "s", finished_at: "f" } } : res;
      };
      return q;
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name === "read_serving_publication") snapshotReads++;
      return origRpc(name, args);
    },
  } as unknown as SupabaseClient<Database>;

  const { publication, initialSnapshot } = await pinQuestionScope(countedDb, analysisId, publicationId);
  assert(initialSnapshot, "expected full ServingSnapshot from pinQuestionScope");
  assert.equal(analysesReads, 1);
  assert.equal(snapshotReads, 1);

  const loaded = await loadServingAnalysis(countedDb, { ...publication, kind: "managed", publicationId: publication.publicationId! }, {
    includeSemantics: true,
    initialSnapshot,
  });
  assert.deepEqual(loaded.result, pageFixture.base);
  assert.equal(analysesReads, 1, "loadServingAnalysis must not re-read analyses");
  assert.equal(snapshotReads, 3, "1 initial pin + 1 validator recheck + 1 post-annotation recheck expected");

  // Mismatched organization/scope on initialSnapshot must fail closed
  await rejects(() => loadServingAnalysis(countedDb, { ...publication, kind: "managed", publicationId: publication.publicationId! }, {
    initialSnapshot: {
      ...initialSnapshot,
      snapshot: { ...initialSnapshot.snapshot, scope: { ...initialSnapshot.snapshot.scope, organizationId: "foreign-org" } },
    },
  }), "invalid-serving-pointer");

  // Manifest digest drift at final recheck must still reject as publication-turnover
  const baseCount = fixture.behavior.snapshots;
  fixture.behavior.snapshotHook = (row, read) => read > baseCount ? { ...row, planDigest: "f".repeat(64) } : row;
  await rejects(() => loadServingAnalysis(countedDb, { ...publication, kind: "managed", publicationId: publication.publicationId! }, {
    initialSnapshot,
  }), "publication-turnover");
});
console.log(`Serving application loader: ${passed} passed, 0 failed`);
