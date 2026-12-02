import assert from "node:assert/strict";
import ts from "typescript";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { disposableWriterDb, sqlLiteral as quote } from "./semantic-writer-db-support.ts";
import { writerFixture } from "./semantic-writer-fixture.ts";
import { envelope } from "./semantic-test-support.ts";
import { preparePublication, publicationManifest, semanticWriter, type Publication, type PublicationRpc } from "../lib/semantic/writer.ts";
import { WRITER_TABLES } from "../lib/semantic/writer-tables.ts";

const workdir = process.argv[process.argv.indexOf("--workdir") + 1];
assert(process.argv.includes("--workdir"));
const db = disposableWriterDb(workdir);
const migrations = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter(f => f.endsWith(".sql")).sort();
const freezeMigration = migrations.find(f => f.endsWith("_publication_freeze.sql"))!;
const sql = (names: string[]) => names.map(f => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), "utf8")).join("\n");
let passed = 0;
async function check(name: string, run: () => unknown) { await run(); passed++; console.log(`PASS ${name}`); }
const A = randomUUID(), B = randomUUID(), C = randomUUID(), D = randomUUID();
const old = randomUUID(), sealed = randomUUID();
const org = "org_b454", owner = { organizationId: org, analysisId: A };
const policy = { revision: "new", validationPolicy: { id: "fixture", version: "1" } };
const input = writerFixture();
const last = (output: string) => output.split("\n").at(-1);
const member = (query: string, organizationId = org) => last(db.query(`set role authenticated; set request.jwt.claims=${quote(JSON.stringify({ org_id: organizationId }))};${query}`));
function rpcSql(name: PublicationRpc, args: Record<string, unknown>) {
  const parameters = Object.entries(args).map(([key, value]) => `${key}=>${typeof value === "number" ? value : quote(typeof value === "string" ? value : JSON.stringify(value))}`);
  return `select public.${name}(${parameters.join(",")});`;
}
async function call(name: PublicationRpc, args: Record<string, unknown>) {
  try {
    const result = (await db.concurrent(`set role service_role;${rpcSql(name, args)}`)).split("\n").find(line => line.startsWith("{"));
    return { data: result ? JSON.parse(result) : null, error: null };
  } catch (error) {
    return { data: null, error: { message: String(error) } };
  }
}
const writer = semanticWriter(call);
const fence = (p: Publication) => ({ p_organization_id: p.organizationId, p_analysis_id: p.analysisId, p_publication_id: p.publicationId, p_attempt: p.attempt });
const create = (analysisId = A, requestId: string = randomUUID()) => writer.create({ ...owner, analysisId }, input, policy, requestId);
const prepare = (p: Publication) => preparePublication(input, p);
const state = (p: Publication) => db.query(`select state from public.analysis_publications where publication_id='${p.publicationId}'`);
const candidate = (analysisId: string) => db.query(`select candidate_publication_id from public.analyses where id='${analysisId}'`);
const snapshots = () => db.query(`select (to_jsonb(a)-'candidate_publication_id')::text from public.analyses a where id='${A}'`);
await check("fresh combined migrations apply and roll back on the isolated database", () => {
  assert.equal(db.query("select to_regclass('public.analyses') is null"), "t");
  db.query(`begin;${sql(migrations)}\nrollback;`);
  assert.equal(db.query("select to_regclass('public.analyses') is null"), "t");
});
db.query(`begin;${sql(migrations.filter(f => f < freezeMigration))}\ncommit;`);
db.query(`
insert into public.organizations(id) values('${org}');
insert into public.projects(id,organization_id,repo_owner,repo_name)
 values ${[A,B,C,D].map(id => `('${id}','${org}','test','${id}')`).join(",")};
insert into public.analyses(id,organization_id,project_id)
 values ${[A,B,C,D].map(id => `('${id}','${org}','${id}')`).join(",")};
update public.analyses set status='complete',stage='store',started_at=now(),finished_at=now(),coverage='{}',
 detected_projects='[]',commit_sha='previous',schema_version=7 where id in ('${A}','${C}');
insert into public.analysis_publications(organization_id,analysis_id,publication_id,attempt,state,semantics_status,absent_reason,envelope_version,parser_version,revision_j,validation_policy_id_j,validation_policy_version_j)
 values('${org}','${B}','${old}',1,'staging','absent','not-requested',1,7,'"old"','"test"','"1"'),
 ('${org}','${C}','${sealed}',1,'staging','absent','not-requested',1,7,'"previous"','"test"','"1"');
update public.analysis_publications set state='sealed',frozen_at=now(),sealed_at=now(),
 manifest_digest=repeat('a',64),base_digest=repeat('b',64),envelope_digest=repeat('c',64) where publication_id='${sealed}';
update public.analyses set active_publication_id='${sealed}' where id='${C}';
update public.analyses set active_publication_id='${old}',status='running',stage='store',started_at=now() where id='${B}';
insert into public.files(organization_id,analysis_id,path,skip_reason,skip_detail,content_status)
 values('${org}','${A}','legacy.ts','syntax-error','fixture','absent');
insert into public.files(organization_id,analysis_id,publication_id,publication_key,input_ordinal,path,skip_reason,skip_detail,content_status)
 values('${org}','${C}','${sealed}','${sealed}',0,'sealed.ts','syntax-error','fixture','absent');
`);
const original = db.query(`select to_jsonb(a)::text from public.analyses a where id='${A}'`);
db.query(`begin;${sql([freezeMigration])}\ncommit; notify pgrst,'reload schema';`);
await check("historical upgrade preserves completed legacy and sealed rows and retires pre-manifest attempts", () => {
  assert.equal(snapshots(), original);
  assert.equal(db.query(`select state from public.analysis_publications where publication_id='${old}'`), "superseded");
  assert.equal(db.query(`select status||':'||error from public.analyses where id='${B}' and active_publication_id is null`), "failed:PUBLICATION_UPGRADE_RETRY");
  assert.equal(member(`select path from public.files where analysis_id='${C}'`), "sealed.ts");
});
const requestId = randomUUID();
let p: Publication;
await check("lost creation response recovers the same UUID and attempt", async () => {
  let committed: unknown;
  const dropping = semanticWriter(async (name, args) => { const result = await call(name, args); assert.equal(result.error, null); committed = result.data; throw Error("lost response"); });
  await assert.rejects(dropping.create(owner, input, policy, requestId), /lost response/);
  p = await create(A, requestId);
  assert.equal(p.publicationId, (committed as Publication).publicationId);
  assert.deepEqual(await create(A, requestId), p);
  await assert.rejects(writer.create(owner, input, { ...policy, revision: "different" }, requestId), /conflicting creation retry/);
});
p = await create(A, requestId);
const plan = prepare(p), chunk = [...plan.chunks][0];
assert.equal([...plan.chunks].length, 1);
await check("initial managed candidate preserves completed legacy metadata and visibility", () => {
  assert.equal(candidate(A), p.publicationId);
  assert.equal(snapshots(), original);
  assert.equal(member(`select path from public.files where analysis_id='${A}'`), "legacy.ts");
  assert.equal(member("select count(*) from public.files", "org_other"), "0");
  assert.throws(() => db.query(`set role service_role; delete from public.files where analysis_id='${A}'`), /legacy writes cannot mutate/);
});
await check("chunk and freeze require a manifest", async () => {
  await assert.rejects(writer.writeChunk(p, chunk), /missing manifest/);
  await assert.rejects(writer.freeze(p, "a".repeat(64)), /manifest required/);
});
await check("manifest requires all 43 physical families, explicit zeros and ordered descriptors", async () => {
  const manifest = publicationManifest(plan);
  assert.equal(Object.keys(manifest.counts).length, Object.keys(WRITER_TABLES).length);
  assert(Object.values(manifest.counts).every(n => n > 0));
  for (const change of ["missing-count", "extra", "reorder"]) {
    const malformed = structuredClone(manifest);
    if (change === "missing-count") delete malformed.counts["semantic_spans"];
    if (change === "extra") malformed.counts.extra = 0;
    if (change === "reorder") malformed.chunks[0][1] = 1;
    assert((await call("install_publication_plan", { ...fence(p), p_manifest: malformed })).error);
  }
});
const commitment = await writer.installPlan(p, plan);
await check("identical installation retries return the same digest and conflicts reject", async () => {
  assert.equal(await writer.installPlan(p, plan), commitment);
  const conflicting = publicationManifest(plan); conflicting.chunks[0][2] = "b".repeat(64);
  assert.match((await call("install_publication_plan", { ...fence(p), p_manifest: conflicting })).error!.message, /conflicting publication manifest/);
});
await check("missing receipts leave staging retryable and conflicting chunks reject", async () => {
  await assert.rejects(writer.freeze(p, commitment), /missing or conflicting receipts/);
  assert.equal(state(p), "staging");
  await assert.rejects(writer.writeChunk(p, { ...chunk, digest: "c".repeat(64) }), /conflicts/);
  await assert.rejects(writer.writeChunk(p, { ...chunk, chunkNo: 9 }), /unexpected chunk/);
});
await check("chunk and receipt commit atomically and identical retries remain safe", async () => {
  const results = await Promise.all([writer.writeChunk(p, chunk), writer.writeChunk(p, chunk)]);
  assert.deepEqual(results.map(r => r.duplicate).sort(), [false, true]);
  assert.equal(member(`select count(*) from public.semantic_sources where publication_id='${p.publicationId}'`), "0");
  assert.equal(member(`select path from public.files where analysis_id='${A}'`), "legacy.ts");
});
await check("extra receipts, corrupt digests and incorrect physical counts prevent freeze", async () => {
  const where = `where publication_id='${p.publicationId}'`;
  const faults = [
    [`insert into public.analysis_publication_chunks select organization_id,analysis_id,publication_id,collection,1,payload_digest,row_count,byte_count from public.analysis_publication_chunks ${where}`, `delete from public.analysis_publication_chunks ${where} and chunk_no=1`, /receipts/],
    [`update public.analysis_publication_chunks set payload_digest=repeat('f',64) ${where}`, `update public.analysis_publication_chunks set payload_digest='${chunk.digest}' ${where}`, /receipts/],
    [`update public.analysis_publication_chunks set chunk_no=1 ${where}`, `update public.analysis_publication_chunks set chunk_no=0 ${where}`, /receipts/],
  ] as const;
  for (const [corrupt, restore, expected] of faults) { db.query(corrupt); await assert.rejects(writer.freeze(p, commitment), expected); db.query(restore); }
  const role = db.query(`select row_to_json(r) from public.file_roles r join public.files f on f.id=r.file_id where f.publication_id='${p.publicationId}' limit 1`);
  // Remove a role without touching the historical logical counters.
  const roleId = db.query(`select r.id from public.file_roles r join public.files f on f.id=r.file_id where f.publication_id='${p.publicationId}' limit 1`);
  db.query(`delete from public.file_roles where id='${roleId}'`);
  await assert.rejects(writer.freeze(p, commitment), /physical collection counts/);
  db.query(`insert into public.file_roles select * from jsonb_populate_record(null::public.file_roles,${quote(role)}::jsonb)`);
});
await check("concurrent freezes and a lost response return one committed token", async () => {
  let committed: unknown;
  const dropping = semanticWriter(async (name, args) => {
    const response = await call(name, args);
    assert.equal(response.error, null);
    committed = response.data;
    throw Error("lost freeze response");
  });
  const outcomes = await Promise.allSettled([dropping.freeze(p, commitment), writer.freeze(p, commitment)]);
  assert.equal(outcomes[0].status, "rejected");
  assert.deepEqual(outcomes[1], { status: "fulfilled", value: committed });
  assert.deepEqual(await writer.freeze(p, commitment), committed);
  await assert.rejects(writer.freeze(p, "f".repeat(64)), /freeze manifest conflicts/);
  await assert.rejects(writer.writeChunk(p, chunk), /publication fence rejected/);
  assert.equal(state(p), "frozen");
  assert.equal(snapshots(), original);
  assert.equal(member(`select path from public.files where analysis_id='${A}'`), "legacy.ts");
  assert.equal(member(`select count(*) from public.analysis_publications where publication_id='${p.publicationId}'`), "0");
});
await check("failure after freeze is idempotent and preserves completed legacy metadata", async () => {
  await writer.fail(p, "FAILED");
  await writer.fail(p, "FAILED");
  await assert.rejects(writer.fail(p, "DIFFERENT"), /publication fence rejected/);
  assert.equal(candidate(A), "");
  assert.equal(state(p), "failed");
  assert.equal(snapshots(), original);
});
await check("concurrent creation supersedes only the candidate and stale calls cannot affect the winner", async () => {
  const candidates = await Promise.all([create(C), create(C)]);
  const [stale, current] = candidates.sort((x, y) => x.attempt - y.attempt);
  assert.equal(current.attempt, stale.attempt + 1);
  assert.equal(candidate(C), current.publicationId);
  assert.equal(state(stale), "superseded");
  await assert.rejects(writer.cancel(stale), /publication fence rejected/);
  await assert.rejects(writer.writeChunk(stale, [...prepare(stale).chunks][0]), /publication fence rejected/);
  const written = await writer.write(current, input);
  assert.equal(member(`select path from public.files where analysis_id='${C}'`), "sealed.ts");
  await writer.freeze(current, written.manifestDigest);
  assert.equal(member(`select path from public.files where analysis_id='${C}'`), "sealed.ts");
  await writer.cancel(current);
  await writer.cancel(current);
  assert.equal(member(`select path from public.files where analysis_id='${C}'`), "sealed.ts");
  assert.equal(db.query(`select status||':'||commit_sha from public.analyses where id='${C}'`), "complete:previous");
});
await check("absent semantics registers explicit zeroes across all empty tables", async () => {
  db.query(`insert into public.files(organization_id,analysis_id,path,skip_reason,skip_detail,content_status)
    values('${org}','${D}','incomplete-legacy.ts','syntax-error','fixture','absent')`);
  const e = envelope();
  const absent = await writer.create({ ...owner, analysisId: D }, e, policy, randomUUID());
  const planned = preparePublication(e, absent);
  const manifest = publicationManifest(planned);
  assert.equal(Object.values(manifest.counts).filter(n => n === 0).length, 42);
  delete manifest.counts.semantic_sources;
  assert((await call("install_publication_plan", { ...fence(absent), p_manifest: manifest })).error);
  const written = await writer.write(absent, e);
  await writer.freeze(absent, written.manifestDigest);
  assert.equal(db.query(`select status from public.analyses where id='${D}'`), "running");
  await writer.cancel(absent);
  assert.equal(db.query(`select status||':'||error from public.analyses where id='${D}'`), "failed:CANCELLED");
  assert.equal(member(`select count(*) from public.files where analysis_id='${D}'`), "0");
});
await check("chunk and freeze contend on the same locks and cannot partially commit", async () => {
  const attempt = await create(B), planned = prepare(attempt), first = [...planned.chunks][0];
  const manifestDigest = await writer.installPlan(attempt, planned);
  const frames = await Promise.allSettled([writer.writeChunk(attempt, first), writer.freeze(attempt, manifestDigest)]);
  assert.equal(frames[0].status, "fulfilled");
  if (frames[1].status === "rejected") assert.match(String(frames[1].reason), /missing or conflicting receipts/);
  await writer.freeze(attempt, manifestDigest);
  await assert.rejects(writer.writeChunk(attempt, first), /publication fence rejected/);
  if (process.argv.includes("--readback")) {
    const { checkPublicationReadbackDb } = await import("./test-publication-readback-db.ts");
    await checkPublicationReadbackDb(db.query, attempt, input);
  }
});
for (const outcome of ["failed", "cancelled"]) await check(`${outcome} serializes with freeze and preserves serving`, async () => {
  const attempt = await create(C), written = await writer.write(attempt, input);
  const results = await Promise.allSettled([
    writer.freeze(attempt, written.manifestDigest),
    outcome === "failed" ? writer.fail(attempt, "FAILED") : writer.cancel(attempt),
  ]);
  assert.equal(results[1].status, "fulfilled");
  if (results[0].status === "rejected") assert.match(String(results[0].reason), /publication fence rejected/);
  assert.equal(state(attempt), outcome);
  assert.equal(candidate(C), "");
  assert.equal(member(`select path from public.files where analysis_id='${C}'`), "sealed.ts");
});
await check("candidate identity and lifecycle RPCs are private and direct service DML is guarded", () => {
  assert.throws(() => member("select candidate_publication_id from public.analyses"), /permission denied/);
  assert.throws(() => db.query("set role service_role; update public.analysis_publications set expected_manifest=null"), /permission denied/);
  assert.throws(() => db.query(`set role service_role; update public.analyses set active_publication_id='${p.publicationId}' where id='${A}'`), /permission denied|publication must be sealed|legacy writes/);
  const result = db.query(`select count(*) from pg_proc where pronamespace='public'::regnamespace
    and proname in ('create_analysis_publication','install_publication_plan','freeze_publication','write_analysis_publication_chunk','fail_analysis_publication','cancel_analysis_publication')
    and has_function_privilege('service_role',oid,'execute') and not has_function_privilege('authenticated',oid,'execute')
    and not has_function_privilege('anon',oid,'execute')`);
  assert.equal(result, "6");
  assert.equal(db.query("select has_function_privilege('service_role','public.write_publication_chunk_rows(text,uuid,uuid,bigint,bigint,text,text)','execute')"), "f");
});
await check("candidate guards allow only authentic content quarantine exclusions", async () => {
  const hash = "1".repeat(64);
  db.query(`update public.files set skip_reason=null,skip_detail=null,module='.',lines=0,bytes=0,
    fan_in=0,fan_out=0,hash='${hash}',exports='{}' where analysis_id='${A}' and path='legacy.ts'`);
  const attempt = await create(A);
  const row = `where analysis_id='${A}' and path='legacy.ts'`;
  assert.throws(() => db.query(`set role service_role; update public.files set content_status='excluded' ${row}`), /legacy writes cannot mutate/);
  db.query(`set role service_role; insert into public.content_quarantine(organization_id,content_hash,fingerprint,hmac_key_version,classifier_version,reason_codes)
    values('${org}','${hash}',repeat('2',64),1,'fixture',array['fixture'])`);
  assert.equal(db.query(`select content_status from public.files ${row}`), "excluded");
  await writer.cancel(attempt);
});

if (process.argv.includes("--seal")) {
  const sealMigration = migrations.find(f => f.endsWith("_publication_seal.sql"))!;
  assert(sealMigration);
  db.query(`begin;${sql([sealMigration])}\ncommit; notify pgrst,'reload schema';`);
  const { checkPublicationSealDb } = await import("./test-publication-seal-db.ts");
  await checkPublicationSealDb(db, { owner, input, policy, writer, create, initialAnalysisId: D,
    annotationMigration: process.argv.includes("--annotations") ? sql(migrations.filter(f => f.endsWith("_annotation_model_roles.sql"))) : undefined });
}

if (process.argv.includes("--serving")) {
  assert(process.argv.includes("--annotations"), "serving upgrade requires the annotation schema");
  const servingMigration = migrations.find(f => f.endsWith("_serving_publication_reads.sql"));
  assert(servingMigration);
  db.query(`begin;${sql([servingMigration])}\ncommit; notify pgrst,'reload schema';`);
  const { checkServingPublicationDb } = await import("./test-serving-publication-db.ts");
  await checkServingPublicationDb(db, owner);
}

if (process.argv.includes("--generate-types")) {
  const generated = db.cli(["gen", "types", "--local", "--schema", "public", "--workdir", workdir]);
  const target = new URL("../lib/supabase/database.types.ts", import.meta.url);
  const previous = readFileSync(target, "utf8");
  function declarations(source: string) {
    const file = ts.createSourceFile("types.ts", source, ts.ScriptTarget.Latest, true);
    const nodes = new Map<string, ts.PropertySignature>();
    function walk(node: ts.Node, parents: string[]) {
      if (ts.isPropertySignature(node)) {
        const names = [...parents, node.name.getText(file).replaceAll('"', "")];
        if (names.length === 3 && names[0] === "public") nodes.set(names.slice(1).join("/"), node);
        node.forEachChild(child => walk(child, names));
      } else node.forEachChild(child => walk(child, parents));
    }
    walk(file, []);
    return nodes;
  }
  const before = declarations(previous), after = declarations(generated);
  const anchor = before.get("Functions/create_analysis_publication")!.getFullStart();
  const names = ["Tables/analyses", "Tables/analysis_publications", ...[
    "create_analysis_publication", "publication_writer_lock", "install_publication_plan",
    "freeze_publication", "terminate_analysis_candidate", "write_publication_chunk_rows",
  ].map(name => `Functions/${name}`)];
  if (process.argv.includes("--seal")) names.push("Tables/analysis_publication_attestations", ...[
    "validator_frozen_publication", "publication_receipt_digest", "check_publication_attestation",
    "attest_frozen_publication", "seal_publication",
  ].map(name => `Functions/${name}`));
  if (process.argv.includes("--annotations")) names.push("Tables/analysis_file_model_roles", "Functions/persist_analysis_file_model_role");
  if (process.argv.includes("--serving")) names.push("Functions/read_serving_publication", "Functions/read_serving_publication_page");
  const edits = names.map(name => {
    const existing = before.get(name), fresh = after.get(name);
    assert(fresh, name);
    const insertion = name.startsWith("Tables/") ? before.get("Tables/analysis_publications")!.getFullStart() : anchor;
    return { start: existing?.getFullStart() ?? insertion, end: existing?.end ?? insertion, text: fresh.getFullText() };
  }).sort((a, b) => b.start - a.start || b.end - a.end);
  let updated = previous;
  for (const edit of edits) updated = updated.slice(0, edit.start) + edit.text + updated.slice(edit.end);
  writeFileSync(target, updated);
  passed++;
  console.log("PASS regenerated affected public type declarations");
}
console.log(`Publication freeze database: ${passed} passed, 0 failed`);
