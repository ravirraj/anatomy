// Explicit opt-in: --workdir must name a newly created task-owned local project.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createHmac, randomUUID } from "node:crypto";
import { disposableWriterDb } from "./semantic-writer-db-support.ts";
import { semanticWriter, preparePublication, type Publication } from "../lib/semantic/writer.ts";
import { writerFixture } from "./semantic-writer-fixture.ts";
import { envelope } from "./semantic-test-support.ts";
import { WRITER_TABLES } from "../lib/semantic/writer-tables.ts";
import { canonicalJson } from "../lib/semantic/safety.ts";
import { digest } from "../lib/semantic/writer-rows.ts";
import { decodeJ, decodeM, decodeNumericFields } from "../lib/semantic/storage-codec.ts";
import { parseAnalysisJson } from "../lib/semantic/serialize.ts";

const workdir = process.argv[process.argv.indexOf("--workdir") + 1];
assert(process.argv.includes("--workdir"));
const db = disposableWriterDb(workdir), root = path.resolve(import.meta.dirname, "..");
const resume = process.argv.includes("--resume-tests");
const names = readdirSync(path.join(root, "supabase/migrations")).filter(n => n.endsWith(".sql") && n <= "20261115155856_publication_writer.sql").sort();
const writerName = names.find(n => n.endsWith("_publication_writer.sql"))!; assert(writerName);
const sqlOf = (ns: string[]) => ns.map(n => readFileSync(path.join(root, "supabase/migrations", n), "utf8")).join("\n");
let passed = 0;
async function check(name: string, run: () => unknown) { await run(); passed++; console.log(`PASS ${name}`); }
if (!resume) {
  assert.equal(db.query("select to_regclass('public.analyses') is null"), "t", "database is not fresh");
  await check("all combined migrations apply to fresh schema and rollback cleanly", () => {
    db.query(`begin;${sqlOf(names)};rollback;`);
    assert.equal(db.query("select to_regclass('public.analysis_publications') is null"), "t");
  });
  db.query(`begin;${sqlOf(names.filter(n => n !== writerName))};commit;`);
}
const A = "10000000-0000-0000-0000-000000000001", B = "20000000-0000-0000-0000-000000000001";
if (resume) db.query("delete from public.organizations where id in ('org_b453_a','org_b453_b');");
db.query(`insert into public.organizations(id) values('org_b453_a'),('org_b453_b');
insert into public.projects(id,organization_id,repo_owner,repo_name) values('${A}','org_b453_a','test','a'),('${B}','org_b453_b','test','b');
insert into public.analyses(id,organization_id,project_id) values('${A}','org_b453_a','${A}'),('${B}','org_b453_b','${B}');
insert into public.files(organization_id,analysis_id,path,module,lines,bytes,hash,fan_in,fan_out,exports,content_status) values('org_b453_a','${A}','historical.ts','.',1,0,repeat('0',64),0,0,'{}','absent');`);
const before = db.query(`select row_to_json(f) from public.files f where analysis_id='${A}'`);
if (!resume) await check("regression proof: baseline service cleanup deletes managed data before the new guard", () => {
  const pid = "30000000-0000-0000-0000-000000000001";
  const out = db.query(`begin;insert into public.analysis_publications(organization_id,analysis_id,publication_id,attempt,state,semantics_status,absent_reason,envelope_version,parser_version,semantic_version,revision_j,validation_policy_id_j,validation_policy_version_j) values('org_b453_a','${A}','${pid}',1,'staging','absent','not-requested',1,7,null,'"r"','"t"','"1"');
  insert into public.files(organization_id,analysis_id,publication_id,publication_key,input_ordinal,path,skip_reason,skip_detail,content_status) values('org_b453_a','${A}','${pid}','${pid}',0,'managed.ts','syntax-error','bad','absent');
  set local role service_role;delete from public.files where analysis_id='${A}';select count(*) from public.files where publication_id='${pid}';rollback;`);
  assert(out.split("\n").includes("0"));
});
if (!resume) db.query(`begin;${sqlOf([writerName])};commit;notify pgrst,'reload schema';`);
await check("populated upgrade preserves every historical row value", () => assert.equal(db.query(`select row_to_json(f) from public.files f where analysis_id='${A}'`), before));
await check("numeric columns widened to bigint", () => {
  const cols = { files: ["lines", "bytes", "fan_in", "fan_out"], edges: ["line"], routes: ["line"], symbols: ["line", "end_line"], dependencies: ["imported_by"], config_references: ["line"] };
  for (const [table, names] of Object.entries(cols)) for (const name of names) assert.equal(db.query(`select data_type from information_schema.columns where table_schema='public' and table_name='${table}' and column_name='${name}'`), "bigint");
});
await check("physical writer catalog matches actual columns, unique keys and FKs", () => {
  const allColumns = JSON.parse(db.query("select json_object_agg(t.table_name,t.cols) from (select table_name,json_agg(column_name order by ordinal_position) cols from information_schema.columns where table_schema='public' group by table_name) t"));
  const allKeys = JSON.parse(db.query("select json_agg(json_build_object('table',c.relname,'type',k.contype,'columns',(select json_agg(a.attname order by u.ord) from unnest(k.conkey) with ordinality u(n,ord) join pg_attribute a on a.attrelid=k.conrelid and a.attnum=u.n),'parent',r.relname,'references',(select json_agg(a.attname order by u.ord) from unnest(k.confkey) with ordinality u(n,ord) join pg_attribute a on a.attrelid=k.confrelid and a.attnum=u.n),'deferred',k.condeferrable)) from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace ns on ns.oid=c.relnamespace left join pg_class r on r.oid=k.confrelid where ns.nspname='public' and k.contype in('p','u','f')")) as ({ table: string } & typeof WRITER_TABLES[string]["keys"][number])[];
  for (const [name, table] of Object.entries(WRITER_TABLES)) {
    assert.deepEqual(allColumns[name], table.columns, name);
    for (const key of table.keys) assert(allKeys.some(k => k.table === name && canonicalJson({ type: k.type, columns: k.columns, parent: k.parent, references: k.references, deferred: k.deferred }) === canonicalJson(key)), `${name}/${key.type}`);
  }
});
// The data API may briefly retain its old schema after NOTIFY.
async function call(name: string, args: Record<string, unknown>, key = db.status.SERVICE_ROLE_KEY) {
  const response = await fetch(`${db.status.API_URL}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(args) });
  const text = await response.text(), data = text ? JSON.parse(text) : null; return response.ok ? { data, error: null } : { data: null, error: { message: `${data.code}: ${data.message}` } };
}
// Historical runner exercises 4B.5.3 before manifest installation existed.
const historicalWriter = semanticWriter((name, args) => {
  if (name === "install_publication_plan") return Promise.resolve({ data: { manifestDigest: "a".repeat(64) }, error: null });
  const legacyArgs = { ...args };
  delete legacyArgs.p_request_id;
  return call(name, legacyArgs);
});
const writer = { ...historicalWriter, create: (...args: [Parameters<typeof historicalWriter.create>[0], unknown, Parameters<typeof historicalWriter.create>[2]]) =>
  historicalWriter.create(...args, randomUUID()) }, owner = { organizationId: "org_b453_a", analysisId: A };
const policy = { revision: "revision\0\ud800", validationPolicy: { id: "test", version: "1" } };
const input = writerFixture();
let p!: Publication;
await check("valid creation returns staging ownership and attempt 1", async () => { p = await writer.create(owner, input, policy); assert.equal(p.attempt, 1); });
await check("creation links current attempt and hides prior legacy rows without deleting them", () => {
  assert.equal(db.query(`select active_publication_id from public.analyses where id='${A}'`), p.publicationId);
  assert.equal(db.query(`set role authenticated;set request.jwt.claims='{"org_id":"org_b453_a","role":"authenticated"}';select count(*) from public.files where analysis_id='${A}'`).split("\n").at(-1), "0");
  assert.equal(db.query(`select count(*) from public.files where analysis_id='${A}' and publication_id is null`), "1");
});
for (const wrong of [{ ...owner, organizationId: "org_b453_b" }, { ...owner, analysisId: "99999999-0000-0000-0000-000000000001" }]) await check("invalid creation ownership rejects", () => assert.rejects(writer.create(wrong, input, policy), /PW001/));
const planned = preparePublication(input, p), chunks = [...planned.chunks];
await check("successful semantic/compatibility chunk and identical retry", async () => {
  assert.equal((await writer.writeChunk(p, chunks[0])).duplicate, false);
  assert.equal((await writer.writeChunk(p, chunks[0])).duplicate, true);
});
await check("all 30 semantic families and 13 compatibility families persisted", () => {
  for (const name of Object.keys(WRITER_TABLES)) assert(Number(db.query(`select count(*) from public.${name} where ${name === "file_roles" ? `file_id in (select id from public.files where publication_id='${p.publicationId}')` : `publication_id='${p.publicationId}'`}`)) > 0, name);
});
await check("every lowered SQL field round-trips exactly, with original metadata encodings", () => {
  const operations = chunks.flatMap(c => JSON.parse(c.payload).operations) as { table: string; row: Record<string, unknown> }[];
  for (const [table, descriptor] of Object.entries(WRITER_TABLES)) {
    const actual = JSON.parse(db.query(`select coalesce(json_agg(t),'[]') from (select * from public.${table} where ${table === "file_roles" ? `file_id in(select id from public.files where publication_id='${p.publicationId}')` : `publication_id='${p.publicationId}'`}) t`)) as Record<string, unknown>[];
    const pk = descriptor.keys.find(k => k.type === "p")!.columns.filter(k => !["organization_id", "analysis_id", "publication_id"].includes(k));
    for (const operation of operations.filter(o => o.table === table)) {
      const stored = actual.find(a => pk.every(k => a[k] === operation.row[k])); assert(stored, table);
      for (const [key, value] of Object.entries(operation.row)) assert.deepEqual(stored[key], value, `${table}.${key}`);
    }
  }
});
await check("projects/coverage text and skipped diagnostics preserve NUL, lone surrogates and signed zero", () => {
  const metadata = JSON.parse(db.query(`select row_to_json(t) from public.analysis_compatibility_metadata t where publication_id='${p.publicationId}'`));
  assert.deepEqual(parseAnalysisJson(metadata.projects_json, {}), input.base.projects);
  assert.deepEqual(parseAnalysisJson(metadata.coverage_json, {}), input.base.coverage);
  const declarations = JSON.parse(db.query(`select json_agg(t) from public.semantic_declarations t where publication_id='${p.publicationId}'`));
  const d = declarations.find((d: { documentation_j: string }) => d.documentation_j === '"\\u0000\\ud800"'); assert(d);
  assert.equal(decodeJ(d.documentation_j), "\0\ud800"); assert(Object.is((decodeM(d.details_m).test as Record<string, unknown>).negativeZero, -0));
  assert.equal(db.query(`select end_line from public.symbols where publication_id='${p.publicationId}' and input_ordinal=0`), String(Number.MAX_SAFE_INTEGER));
  assert.equal(db.query(`select negative_zero_fields::text from public.files where publication_id='${p.publicationId}' and input_ordinal=0`), "{fanIn}");
  const file = JSON.parse(db.query(`select row_to_json(f) from public.files f where publication_id='${p.publicationId}' and input_ordinal=0`));
  assert(Object.is(decodeNumericFields({ values: { fanIn: file.fan_in }, negative_zero_fields: file.negative_zero_fields }, { fanIn: "integer" }).fanIn, -0));
});
await check("recursive container/declaration and type references survive deferred constraints", () => assert.equal(db.query(`select count(*) from public.semantic_containers c join public.semantic_declarations d on d.id=c.declaration_id and d.publication_id=c.publication_id where c.publication_id='${p.publicationId}'`), "1"));
await check("conflicting retry rejected with no changes", async () => {
  const payload = chunks[0].payload + " "; await assert.rejects(writer.writeChunk(p, { ...chunks[0], payload, digest: digest(payload), bytes: Buffer.byteLength(payload) }), /PW004/);
});
for (const wrong of [{ ...p, organizationId: "org_b453_b" }, { ...p, analysisId: B }, { ...p, publicationId: "99999999-0000-0000-0000-000000000001" }, { ...p, attempt: p.attempt + 1 }]) await check("wrong worker identity rejected", () => assert.rejects(writer.writeChunk(wrong, chunks[0]), /PW001/));
const service = (sql: string) => db.query(`begin;set local role service_role;${sql};commit;`);
await check("actual legacy analysis-wide cleanup and upsert cannot affect managed records", () => {
  for (const sql of [`delete from public.files where analysis_id='${A}'`, `update public.files set module='corrupt' where analysis_id='${A}'`, `insert into public.files(id,organization_id,analysis_id,path) select id,organization_id,analysis_id,path from public.files where publication_id='${p.publicationId}' on conflict(id) do update set path=excluded.path`, `update public.analyses set active_publication_id=null where id='${A}'`]) assert.throws(() => service(sql), /legacy writes cannot mutate managed analysis/);
  assert.equal(db.query(`select count(*) from public.analysis_publication_chunks where publication_id='${p.publicationId}'`), "1");
});
await check("legacy unmanaged ingestion and cleanup still work", () => {
  service(`insert into public.files(organization_id,analysis_id,path,skip_reason,skip_detail,content_status) values('org_b453_b','${B}','legacy.ts','syntax-error','bad','absent');delete from public.files where analysis_id='${B}'`);
});
await check("direct service writes cannot bypass normalized/control fences", () => {
  for (const table of ["semantic_sources", "analysis_publications", "analysis_publication_chunks", "analysis_publication_counts"]) assert.throws(() => service(`delete from public.${table}`), /permission denied/);
});
await check("actual anonymous/authenticated RPC execution and direct semantic writes are denied", async () => {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ role: "authenticated", org_id: "org_b453_a", exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
  const token = `${header}.${payload}.${createHmac("sha256", db.status.JWT_SECRET).update(`${header}.${payload}`).digest("base64url")}`;
  for (const key of [db.status.ANON_KEY, token]) {
    const result = await call("cancel_analysis_publication", { p_organization_id: owner.organizationId, p_analysis_id: A, p_publication_id: p.publicationId, p_attempt: p.attempt }, key);
    assert(result.error);
    const response = await fetch(`${db.status.API_URL}/rest/v1/semantic_sources`, { method: "POST", headers: { apikey: db.status.ANON_KEY, authorization: `Bearer ${key}`, "content-type": "application/json" }, body: "{}" }); assert.equal(response.status, key === token ? 403 : 401);
  }
});
await check("all RPC permissions, fixed paths, RLS and helper restrictions are explicit", () => {
  for (const name of ["create_analysis_publication", "write_analysis_publication_chunk", "fail_analysis_publication", "cancel_analysis_publication"]) {
    assert.equal(db.query(`select bool_and(has_function_privilege('service_role',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE') and p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='${name}'`), "t");
  }
  assert.equal(db.query("select has_function_privilege('service_role','public.publication_writer_lock(text,uuid,uuid,bigint)','EXECUTE')"), "f");
});
await check("concurrent creation allocates unique monotonic attempts and fences previous workers", async () => {
  const attempts = await Promise.all([writer.create(owner, input, policy), writer.create(owner, input, policy)]);
  assert.deepEqual(attempts.map(p => p.attempt).sort(), [2, 3]); p = attempts.find(p => p.attempt === 3)!;
  await assert.rejects(writer.writeChunk(attempts.find(x => x.attempt === 2)!, chunks[0]), /PW001/);
});
const c = [...preparePublication(input, p).chunks][0];
await check("concurrent identical chunks serialize to one data write and one receipt", async () => {
  const r = await Promise.all([writer.writeChunk(p, c), writer.writeChunk(p, c)]); assert.deepEqual(r.map(x => x.duplicate).sort(), [false, true]);
  assert.equal(db.query(`select count(*) from public.analysis_publication_chunks where publication_id='${p.publicationId}'`), "1");
});
await check("same path coexists across attempts; previous rows are retained", () => assert.equal(db.query(`select count(*) from public.files where analysis_id='${A}' and path='a.ts'`), "2"));
await check("invalid failure owner and bounded failure codes reject", async () => {
  await assert.rejects(writer.fail({ ...p, organizationId: "org_b453_b" }, "FAILED"), /PW001/);
  await assert.rejects(writer.fail(p, "unsafe\nsecret"), /bounded failure code/);
});
await check("failure prevents writes and cannot be revived directly", async () => {
  await writer.fail(p, "WRITER_FAILED"); await assert.rejects(writer.writeChunk(p, c), /PW001/);
  assert.throws(() => service(`update public.analysis_publications set state='staging',failure_code=null where publication_id='${p.publicationId}'`), /permission denied/);
});
p = await writer.create(owner, input, policy);
const valid = [...preparePublication(input, p).chunks][0];
function forged(operations: unknown[], chunkNo = 0) { const payload = canonicalJson({ inputDigest: p.inputDigest, operations }); return { ...valid, chunkNo, payload, digest: digest(payload), bytes: Buffer.byteLength(payload), rows: operations.length }; }
const ops = JSON.parse(valid.payload).operations;
await check("partial semantic/compatibility failure rolls back rows, counts and receipt", async () => {
  const bad = forged([...ops, { table: "semantic_sources", row: { id: "bad" } }]);
  await assert.rejects(writer.writeChunk(p, bad));
  assert.equal(db.query(`select count(*) from public.files where publication_id='${p.publicationId}'`), "0");
  assert.equal(db.query(`select count(*) from public.semantic_sources where publication_id='${p.publicationId}'`), "0");
  assert.equal(db.query(`select count(*) from public.analysis_publication_chunks where publication_id='${p.publicationId}'`), "0");
  assert.equal(db.query(`select coalesce(sum(actual_count),0) from public.analysis_publication_counts where publication_id='${p.publicationId}'`), "0");
  await writer.writeChunk(p, valid);
});
await check("same-publication duplicate rows reject without second receipt", async () => { await assert.rejects(writer.writeChunk(p, forged(ops, 1))); assert.equal(db.query(`select count(*) from public.analysis_publication_chunks where publication_id='${p.publicationId}'`), "1"); });
await check("oversized, malformed, forged-digest and out-of-order chunks reject", async () => {
  for (const bad of [{ ...valid, payload: "x".repeat(524289) }, { ...valid, digest: "0".repeat(64) }, forged([], 1), forged([ops[0]], 99)]) await assert.rejects(writer.writeChunk(p, bad), /PW002/);
});
await check("cancellation racing with a write serializes and permanently stops future writes", async () => {
  p = await writer.create(owner, input, policy); const chunk = [...preparePublication(input, p).chunks][0];
  await assert.rejects(writer.cancel({ ...p, organizationId: "org_b453_b" }), /PW001/);
  const result = await Promise.allSettled([writer.writeChunk(p, chunk), writer.cancel(p)]);
  assert.equal(result[1].status, "fulfilled");
  assert.equal(db.query(`select count(*) from public.analysis_publication_chunks where publication_id='${p.publicationId}'`), result[0].status === "fulfilled" ? "1" : "0");
  await assert.rejects(writer.writeChunk(p, chunk), /PW001/);
  assert.equal(db.query(`select state from public.analysis_publications where publication_id='${p.publicationId}'`), "cancelled");
});
await check("retry creates a new attempt and semantic absence stays explicit", async () => {
  const old = p; p = await writer.create(owner, envelope(), policy); assert(p.attempt > old.attempt);
  await writer.write(p, envelope());
  assert.equal(db.query(`select semantics_status||':'||absent_reason from public.analysis_publications where publication_id='${p.publicationId}'`), "absent:not-requested");
});
// Additional malicious chunks must pass the fence but fail real SQL constraints.
p = await writer.create(owner, input, policy);
await check("unsafe numeric boundary and cross-publication references reject transactionally", async () => {
  const good = [...preparePublication(input, p).chunks][0], source = JSON.parse(good.payload).operations;
  for (const mode of ["numeric", "context", "publication", "role-publication"]) {
    const changed = structuredClone(source);
    if (mode === "numeric") changed.find((o: { table: string }) => o.table === "files").row.fan_out = "9007199254740992";
    if (mode === "context") changed.find((o: { table: string }) => o.table === "semantic_declarations").row.context_id = `context_${"f".repeat(64)}`;
    if (mode === "publication") changed.find((o: { table: string }) => o.table === "edges").row.source_file_id = db.query(`select id from public.files where analysis_id='${A}' and path='a.ts' limit 1`);
    if (mode === "role-publication") changed.find((o: { table: string }) => o.table === "file_roles").row.file_id = db.query(`select id from public.files where analysis_id='${A}' and path='b.ts' limit 1`);
    await assert.rejects(writer.writeChunk(p, forged(changed)));
    assert.equal(db.query(`select count(*) from public.analysis_publication_chunks where publication_id='${p.publicationId}'`), "0");
  }
});
await check("multiple bounded chunks resume after a lost response without duplicate rows or counts", async () => {
  const large = envelope();
  for (let i = 0; i < 1200; i++) large.base.files.push({ path: `many/f${i}.ts`, module: ".", lines: 0, bytes: 0, hash: "0".repeat(64), fanIn: 0, fanOut: 0, reachedBy: null, role: null, exports: [] });
  large.base.coverage.files.found = large.base.coverage.files.parsed = 1200;
  p = await writer.create(owner, large, policy); const planned = [...preparePublication(large, p).chunks]; assert(planned.length >= 3);
  await writer.writeChunk(p, planned[0]); await writer.write(p, large);
  assert.equal(db.query(`select count(*) from public.files where publication_id='${p.publicationId}'`), "1200");
  assert.equal(db.query(`select actual_count from public.analysis_publication_counts where publication_id='${p.publicationId}' and collection='files'`), "1200");
  assert.equal(db.query(`select count(*) from public.analysis_publication_chunks where publication_id='${p.publicationId}'`), String(planned.length));
});
await check("new worker cannot change declared envelope identity", async () => {
  const e = envelope(); p = await writer.create(owner, e, policy); const c = [...preparePublication(e, p).chunks][0];
  const doc = JSON.parse(c.payload); doc.inputDigest = "0".repeat(64); const payload = canonicalJson(doc);
  await assert.rejects(writer.writeChunk(p, { ...c, payload, digest: digest(payload) }), /envelope identity mismatch/);
});
if (process.argv.includes("--generate-types")) {
  const generated = db.cli(["gen", "types", "--local", "--schema", "public", "--workdir", workdir]);
  const require = createRequire(import.meta.url); const ts = require("typescript") as typeof import("typescript");
  const target = path.join(root, "lib/supabase/database.types.ts"), old = readFileSync(target, "utf8");
  function sections(text: string) {
    const ast = ts.createSourceFile("types.ts", text, ts.ScriptTarget.Latest, true); const result = new Map<string, { start: number; end: number; text: string }>();
    function walk(node: import("typescript").Node, parents: string[]) {
      if (ts.isPropertySignature(node) && node.name) { const name = node.name.getText(ast).replaceAll('"', ""); const next = [...parents, name];
        if (parents.at(-1) === "Tables" || parents.at(-1) === "Functions") result.set(`${parents.at(-2)}/${parents.at(-1)}/${name}`, { start: node.getFullStart(), end: node.end, text: text.slice(node.getFullStart(), node.end) });
        node.forEachChild(child => walk(child, next));
      } else node.forEachChild(child => walk(child, parents));
    } walk(ast, []); return result;
  }
  const before = sections(old), after = sections(generated), edits: { start: number; end: number; text: string }[] = [];
  const newFunctions = ["publication_writer_lock", "create_analysis_publication", "write_analysis_publication_chunk", "fail_analysis_publication", "cancel_analysis_publication", "guard_managed_compatibility"];
  // Schema names are part of the key: graphql_public also has Functions.
  for (const key of ["public/Tables/analysis_compatibility_metadata", ...newFunctions.map(n => `public/Functions/${n}`)]) {
    const fresh = after.get(key); if (!fresh) { assert(key.endsWith("guard_managed_compatibility"), key); continue; }
    const existing = before.get(key);
    if (existing) edits.push({ start: existing.start, end: existing.end, text: fresh.text });
    else { const first = [...before.entries()].find(([k]) => k.startsWith("public/Functions/"))![1]; edits.push({ start: first.start, end: first.start, text: fresh.text }); }
  }
  // Remove only this batch's declarations misplaced by the initial generator
  // splice; retain every pre-existing declaration in other schemas.
  for (const [key, declaration] of before) if (newFunctions.some(n => key === `graphql_public/Functions/${n}`)) edits.push({ ...declaration, text: "" });
  let text = old; for (const edit of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  writeFileSync(target, text); console.log("PASS local generated writer function/header types synchronized; unrelated definitions retained"); passed++;
}
console.log(`Semantic writer database: ${passed} passed, 0 failed. No freeze, seal or completion.`);
