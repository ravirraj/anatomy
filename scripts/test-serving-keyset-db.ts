import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// Explicit disposable stack only. SQL role simulation tests RLS; it does not
// substitute for the signed-in browser acceptance check.
const container = process.env.ANATOMY_TEST_DATABASE_CONTAINER;
assert.equal(container, "supabase_db_supabase-anatomy-phase7-check");
const analysis = "4a8fe6a2-26b4-4763-bb54-27a2eef426f8";
const publication = "905b3078-6d01-42bd-9781-f365200e042e";
const run = (sql: string) => execFileSync("docker", ["exec", "-i", container!, "psql", "-XqAt",
  "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], { input: sql, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
const setup = `begin read only;
do $$ declare org text; begin
  select organization_id into strict org from public.analyses where id='${analysis}';
  perform set_config('request.jwt.claims',json_build_object('role','authenticated','org_id',org)::text,true);
end $$;
set local role authenticated;`;
const filter = `organization_id=(select auth.jwt()->>'org_id') and analysis_id='${analysis}' and publication_id='${publication}'`;
const families = [
  ["symbols", '(id::text) collate "C"'],
  ["edges", '(id::text) collate "C"'],
  ["files", '(id::text) collate "C"'],
  ["semantic_declarations", 'context_id collate "C",id collate "C"'],
  ["semantic_declaration_sites", 'context_id collate "C",declaration_id collate "C",ordinal'],
  ["semantic_sources", 'id collate "C"'],
  ["semantic_assessment_files", 'context_id collate "C",unit_key collate "C",source_id collate "C"'],
] as const;
let checks = 0;
for (const [family, order] of families) {
  const query = `select * from public.${family} where ${filter} order by ${order} limit 17`;
  const plan = JSON.parse(run(`${setup} explain (analyze,buffers,format json) ${query}; rollback;`));
  assert(JSON.stringify(plan).includes(`${family}_serving_keyset_idx`), `${family}: missing cursor index; regression scans/sorts the publication`);
  assert(!JSON.stringify(plan).includes('"Node Type":"Sort"'), `${family}: page must use ordered index access`);
  const fingerprint = `select json_build_object('rows',count(*),'digest',md5(string_agg(row_to_json(t)::text,E'\\n' order by ${order}))) from public.${family} t where ${filter}`;
  const before = run(`${setup} set local enable_indexscan=off; set local enable_indexonlyscan=off; ${fingerprint}; rollback;`);
  const after = run(`${setup} ${fingerprint}; rollback;`);
  assert.deepEqual(JSON.parse(after), JSON.parse(before), `${family}: indexes must preserve all physical rows and exact ordering`);
  console.log(JSON.stringify({ result: "PASS ordered RLS keyset + exact physical fingerprint", family,
    rows: JSON.parse(after).rows, milliseconds: plan[0]["Execution Time"] }));
  checks += 2;
}
const foreign = run(`begin read only; set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","org_id":"org_unrelated_keyset_test"}',true) is not null;
select count(*) from public.symbols where analysis_id='${analysis}' and publication_id='${publication}'; rollback;`);
assert.equal(foreign.split("\n").at(-1), "0"); checks++;
assert.throws(() => run(`${setup} select public.read_serving_publication_page(
  (select auth.jwt()->>'org_id'),'${analysis}','00000000-0000-4000-8000-000000000001',1,repeat('a',64),'symbols',null,16); rollback;`),
  /serving publication unavailable/); checks++;
const limits = run(`select json_build_object('definition',pg_get_functiondef(
  'public.read_serving_publication_page(text,uuid,uuid,bigint,text,text,jsonb,integer)'::regprocedure));`);
assert(JSON.parse(limits).definition.includes('p_limit not between 1 and 16')); checks++;
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const pin = JSON.parse(run(`${setup} select public.read_serving_publication((select auth.jwt()->>'org_id'),'${analysis}'); rollback;`));
function pageSql(batch: boolean, after: unknown, pages = 16) {
  const args = `${literal(pin.organizationId)},${literal(pin.analysisId)}::uuid,${literal(pin.publicationId)}::uuid,
    ${Number(pin.attempt)}::bigint,${literal(pin.freezeToken)},'symbols',${after === null ? "null" : literal(JSON.stringify(after)) + "::jsonb"},16`;
  return `select public.${batch ? "read_serving_publication_batch" : "read_serving_publication_page"}(${args}${batch ? "," + pages : ""});`;
}
const batch = JSON.parse(run(`${setup} ${pageSql(true,null)} rollback;`));
assert(batch.pages.length > 1 && batch.pages.length <= 16);
assert(Buffer.byteLength(JSON.stringify(batch)) <= 524288); checks += 2;
let cursor = null;
for (const frame of batch.pages) {
  assert(frame.rows.length <= 16);
  const single = JSON.parse(run(`${setup} ${pageSql(false,cursor)} rollback;`));
  assert.deepEqual(frame, single, "each batch frame must exactly equal the original RPC's owned rows, bytes and cursor");
  cursor = single.nextCursor;
}
checks++;
assert.throws(() => run(`${setup} ${pageSql(true,null,17)} rollback;`), /invalid serving batch request/); checks++;
const grants = JSON.parse(run(`select json_build_object('anon',has_function_privilege('anon',
  'public.read_serving_publication_batch(text,uuid,uuid,bigint,text,text,jsonb,integer,integer)','execute'),
  'authenticated',has_function_privilege('authenticated',
  'public.read_serving_publication_batch(text,uuid,uuid,bigint,text,text,jsonb,integer,integer)','execute'));`));
assert.deepEqual(grants, { anon: false, authenticated: true }); checks++;
console.log(`Serving keyset/batch database: ${checks} checks passed; no data or policies changed.`);
