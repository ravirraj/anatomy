// Explicit opt-in only. Never reads .env, links a project, or contacts remote DBs.
// Create a fresh Supabase workdir with project_id anatomy-b452-<8 hex>, separate
// ports, then start it. --workdir must identify that disposable project exactly.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { RELATIONAL_PROFILE, COMPATIBILITY_PUBLICATION_PROFILE } from "../lib/semantic/storage-profile.ts";

const root = path.resolve(import.meta.dirname, "..");
const workdir = process.argv[process.argv.indexOf("--workdir") + 1];
assert(process.argv.includes("--workdir") && workdir, "explicit disposable --workdir required");
const config = readFileSync(path.join(workdir, "supabase/config.toml"), "utf8");
const project = /^project_id = "(anatomy-b452-[0-9a-f]{8})"/m.exec(config)?.[1];
assert(project && path.basename(workdir) === `batch452-local-${project.slice(-8)}`, "not a task-owned disposable workdir");
const container = `supabase_db_${project}`;
function command(binary: string, args: string[], input?: string) {
  const result = spawnSync(binary, args, { encoding: "utf8", input, maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${binary} failed (${result.status}): ${(result.stderr ?? result.error?.message ?? "unknown error").slice(-1800)}`);
  return result.stdout;
}
const cli = (args: string[]) => process.platform === "win32"
  ? command(process.execPath, [path.join(process.env.APPDATA!, "npm/node_modules/supabase/dist/supabase.js"), ...args])
  : command("supabase", args);
const inspected = JSON.parse(command("docker", ["inspect", container]))[0];
assert.equal(inspected.Name, `/${container}`);
assert.equal(inspected.Config.Labels["com.supabase.cli.project"], project);
assert(inspected.State.Running);
assert(inspected.Mounts.every((m: { Name?: string }) => !m.Name || m.Name.endsWith(project)), "foreign volume attached");
const port = inspected.NetworkSettings.Ports["5432/tcp"][0].HostPort;
assert.equal(port, "58322", "unexpected database endpoint");
const statusText = cli(["status", "--workdir", workdir, "-o", "json"]);
const status = JSON.parse(statusText.slice(statusText.indexOf("{")));
assert.equal(status.DB_URL, "postgresql://postgres:postgres@127.0.0.1:58322/postgres");
assert.equal(status.API_URL, "http://127.0.0.1:58321");
assert(status.JWT_SECRET && status.ANON_KEY && status.SERVICE_ROLE_KEY);
console.log(`ISOLATED ${project}: container ${inspected.Id.slice(0, 12)}, DB 127.0.0.1:${port}, API 127.0.0.1:58321`);
const query = (sql: string) => command("docker", ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], sql);
assert.equal(query("select current_database()||':'||current_setting('port');").trim(), "postgres:5432");
const resume = process.argv.includes("--resume-tests");
if (!resume) assert.equal(query("select count(*) from pg_catalog.pg_tables where schemaname='public' and tablename='analyses';").trim(), "0", "database is not fresh; refusing to overwrite it");
else assert.equal(query("select to_regclass('public.analysis_publications') is not null;").trim(), "t", "resume requires this disposable project's migrated schema");

let passed = 0;
function check(name: string, body: () => void) { body(); passed++; console.log(`PASS ${name}`); }
function fails(sql: string, expected: string) {
  const r = spawnSync("docker", ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-At"], { input: sql, encoding: "utf8" });
  assert.notEqual(r.status, 0, "invalid SQL was accepted"); assert(r.stderr.includes(expected), `expected SQLSTATE ${expected}: ${r.stderr.slice(-500)}`);
}
// Historical 4B.5.2 foundation contract: later writer migrations deliberately
// revoke service DML. The combined current schema is tested by writer-db.
const migrations = readdirSync(path.join(root, "supabase/migrations")).filter(n => n.endsWith(".sql") && n <= "20261115000200_semantic_rls.sql").sort();
const oldNames = migrations.filter(n => n < "20261115000000");
const newNames = migrations.filter(n => n >= "20261115000000");
assert.equal(newNames.length, 3);
const sqlOf = (names: string[]) => names.map(n => readFileSync(path.join(root, "supabase/migrations", n), "utf8")).join("\n");
const semanticTables = Object.values(RELATIONAL_PROFILE).map(p => p.table);
const extraTables = ["analysis_publications", "analysis_publication_chunks", "analysis_publication_counts", "analysis_compatibility_metadata", "analysis_compatibility_symbol_extras", "analysis_compatibility_dependency_extras", "analysis_compatibility_text_overrides"];
const newTables = [...semanticTables, ...extraTables];
const quotedTables = newTables.map(n => `'${n}'`).join(",");
if (!resume) check("fresh migration succeeds transactionally on empty public schema", () => {
  const result = query(`begin;\n${sqlOf(migrations)}\nselect 'TABLES='||count(*) from pg_catalog.pg_tables where schemaname='public' and tablename in (${quotedTables}); rollback;`);
  assert(result.includes(`TABLES=${newTables.length}`));
  assert.equal(query("select to_regclass('public.analysis_publications') is null;").trim(), "t");
});
if (!resume) query(`begin;\n${sqlOf(oldNames)}\ncommit;`);
const A = "10000000-0000-0000-0000-000000000001", A2 = "10000000-0000-0000-0000-000000000002", B = "20000000-0000-0000-0000-000000000001";
const p1 = "30000000-0000-0000-0000-000000000001", p2 = "30000000-0000-0000-0000-000000000002", pb = "40000000-0000-0000-0000-000000000001";
const f0 = "50000000-0000-0000-0000-000000000001", f1 = "50000000-0000-0000-0000-000000000002", f2 = "50000000-0000-0000-0000-000000000003";
const c1 = `context_${"1".repeat(64)}`, c2 = `context_${"2".repeat(64)}`, co = `container_${"1".repeat(64)}`, d1 = `declaration_${"1".repeat(64)}`, d2 = `declaration_${"2".repeat(64)}`;
if (resume) query("update public.analyses set active_publication_id=null where organization_id in ('org_b452_a','org_b452_b'); delete from public.organizations where id in ('org_b452_a','org_b452_b');");
query(`insert into public.organizations(id) values('org_b452_a'),('org_b452_b');
insert into public.projects(id,organization_id,repo_owner,repo_name) values('${A}','org_b452_a','test','one'),('${A2}','org_b452_a','test','two'),('${B}','org_b452_b','test','one');
insert into public.analyses(id,organization_id,project_id) values('${A}','org_b452_a','${A}'),('${A2}','org_b452_a','${A2}'),('${B}','org_b452_b','${B}');
insert into public.files(id,organization_id,analysis_id,path,module,lines,bytes,hash,fan_in,fan_out,exports,content_status)
values('${f0}','org_b452_a','${A}','same.ts','.',1,0,repeat('a',64),0,0,'{}','absent');`);
const before = query(`select row_to_json(x) from (select id,organization_id,analysis_id,path,module,lines,bytes,hash,fan_in,fan_out,exports,content_status from public.files) x;`).trim();
if (!resume) query(`begin;\n${sqlOf(newNames)}\ncommit; notify pgrst,'reload schema';`);
check("populated historical-schema upgrade preserves original values", () => {
  assert.equal(query(`select row_to_json(x) from (select id,organization_id,analysis_id,path,module,lines,bytes,hash,fan_in,fan_out,exports,content_status from public.files where id='${f0}') x;`).trim(), before);
  assert.equal(query(`select publication_id is null from public.files where id='${f0}';`).trim(), "t");
});
for (const table of newTables) check(`catalog ${table}: PK, RLS, ownership FK, grants, checks and indexes`, () => {
  const r = JSON.parse(query(`select json_build_object('pk',exists(select 1 from pg_constraint where conrelid='public.${table}'::regclass and contype='p'), 'rls',(select relrowsecurity from pg_class where oid='public.${table}'::regclass),'fk',exists(select 1 from pg_constraint where conrelid='public.${table}'::regclass and contype='f'),'checks',exists(select 1 from pg_constraint where conrelid='public.${table}'::regclass and contype='c'),'member_write',has_table_privilege('authenticated','public.${table}','INSERT,UPDATE,DELETE'),'anon_read',has_table_privilege('anon','public.${table}','SELECT'),'service',has_table_privilege('service_role','public.${table}','SELECT,INSERT,UPDATE,DELETE'));`).trim());
  assert(r.pk && r.rls && r.fk && r.service && !r.member_write && !r.anon_read);
  // Link-only tables rely on FK/PK checks; richer records additionally have CHECKs.
  if (!["semantic_memberships","semantic_incomplete_targets"].includes(table)) assert(r.checks || /extras|metadata|targets|parameters|returns|spans|premises|names|roots|bases|files|diagnostics|arguments|reasons/.test(table));
});
check("all new FKs are validated and child-side lookup indexes exist", () => {
  assert.equal(query(`select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid where t.relnamespace='public'::regnamespace and t.relname in (${quotedTables}) and not c.convalidated;`).trim(),"0");
  assert.equal(query(`select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid where c.contype='f' and t.relnamespace='public'::regnamespace and t.relname in (${quotedTables}) and not exists(select 1 from pg_index i where i.indrelid=c.conrelid and i.indisvalid and i.indpred is null and array(select x from unnest(i.indkey::smallint[]) with ordinality u(x,ord) where ord<=cardinality(c.conkey) order by ord)=c.conkey);`).trim(),"0");
});
const publication = (id: string, org: string, analysis: string, attempt: number) => `insert into public.analysis_publications(organization_id,analysis_id,publication_id,attempt,state,semantics_status,envelope_version,parser_version,semantic_version,revision_j,validation_policy_id_j,validation_policy_version_j) values('${org}','${analysis}','${id}',${attempt},'staging','present',1,7,1,'"test"','"test"','"1"');`;
query(publication(p1,"org_b452_a",A,1)+publication(p2,"org_b452_a",A,2)+publication(pb,"org_b452_b",B,1));
const managedFile = (id: string, pub: string, filePath = "same.ts", analysis = A, org = "org_b452_a", ordinal = 0) => `insert into public.files(id,organization_id,analysis_id,publication_id,publication_key,input_ordinal,path,module,lines,bytes,hash,fan_in,fan_out,exports,content_status) values('${id}','${org}','${analysis}','${pub}','${pub}',${ordinal},'${filePath}','.',1,0,repeat('a',64),0,0,'{}','absent');`;
check("same file path coexists in legacy and two managed publications", () => { query(managedFile(f1,p1)+managedFile(f2,p2)); assert.equal(query(`select count(*) from public.files where analysis_id='${A}' and path='same.ts';`).trim(),"3"); });
check("same-publication and legacy duplicate paths reject", () => {
  fails(managedFile("50000000-0000-0000-0000-000000000004",p1,"same.ts",A,"org_b452_a",1),"23505");
  fails(`insert into public.files(organization_id,analysis_id,path,skip_reason,skip_detail) values('org_b452_a','${A}','same.ts','too-large','test');`,"23505");
});
check("publication owner organization/analysis mismatch rejects", () => {
  fails(managedFile("50000000-0000-0000-0000-000000000004",p1,"wrong.ts",A2),"23503");
  fails(managedFile("50000000-0000-0000-0000-000000000004",p1,"wrong.ts",B,"org_b452_b"),"23503");
});
const edge = (pub: string|null, source: string, target: string, ordinal=0) => `insert into public.edges(organization_id,analysis_id,publication_id,publication_key,input_ordinal,source_file_id,target_file_id,kind,specifier,type_only,line) values('org_b452_a','${A}',${pub?`'${pub}'`:"null"},'${pub??"00000000-0000-0000-0000-000000000000"}',${ordinal},'${source}','${target}','import','./same',false,1);`;
check("independent publication-scoped edges succeed and duplicates reject", () => { query(edge(p1,f1,f1)+edge(p2,f2,f2)); fails(edge(p1,f1,f1),"23505"); });
check("managed and legacy edges cannot cross publication boundaries", () => { fails(edge(p1,f1,f2,1),"23503"); fails(edge(null,f0,f1),"23503"); });
check("physical edge uniqueness equals the amended TypeScript profile", () => {
  const names=JSON.parse(query("select json_agg(a.attname order by u.ord) from pg_constraint c cross join lateral unnest(c.conkey) with ordinality u(attnum,ord) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=u.attnum where c.conname='edges_publication_unique';").trim());
  assert.deepEqual(names,COMPATIBILITY_PUBLICATION_PROFILE.uniqueness.edges);
});
check("checked publication key cannot lie about legacy/managed state", () => { fails(`update public.files set publication_key='${p2}' where id='${f1}';`,"23514"); });
check("managed symbols/routes and inherited file roles stay within their parent scope", () => {
  query(`insert into public.symbols(organization_id,analysis_id,publication_id,publication_key,input_ordinal,file_id,name,kind,line,exported) values('org_b452_a','${A}','${p1}','${p1}',0,'${f1}','F','function',1,false);
  insert into public.file_roles(organization_id,file_id,role,source) values('org_b452_a','${f1}','util','convention');
  insert into public.routes(organization_id,analysis_id,publication_id,publication_key,input_ordinal,file_id,method,path,line) values('org_b452_a','${A}','${p1}','${p1}',0,'${f1}','GET','/one',1);`);
  fails(`insert into public.symbols(organization_id,analysis_id,publication_id,publication_key,input_ordinal,file_id,name,kind,line,exported) values('org_b452_a','${A}','${p1}','${p1}',1,'${f2}','F','function',1,false);`,"23503");
  fails(`insert into public.routes(organization_id,analysis_id,publication_id,publication_key,input_ordinal,file_id,method,path,line) values('org_b452_a','${A}','${p1}','${p1}',1,'${f2}','GET','/two',1);`,"23503");
  fails(`insert into public.file_roles(organization_id,file_id,role,source) values('org_b452_b','${f2}','util','convention');`,"23503");
});
check("managed presence flags distinguish absent, false and empty strings", () => {
  fails(`update public.symbols set signature='' where publication_id='${p1}';`,"23514");
  query(`update public.symbols set signature='',present_fields=array['signature'] where publication_id='${p1}';
  insert into public.analysis_compatibility_symbol_extras(organization_id,analysis_id,publication_id,input_ordinal,is_public_api_present,is_public_api) values('org_b452_a','${A}','${p1}',0,true,false);`);
  fails(`update public.analysis_compatibility_symbol_extras set is_public_api_present=false where publication_id='${p1}';`,"23514");
});
check("allowlisted lossless compatibility leaves use typed parent FKs", () => {
  query(`insert into public.analysis_compatibility_text_overrides(organization_id,analysis_id,publication_id,collection,input_ordinal,field_path,value_j,symbols_ordinal) values('org_b452_a','${A}','${p1}','symbols',0,'documentation','"\\u0000\\ud800"',0);`);
  fails(`insert into public.analysis_compatibility_text_overrides(organization_id,analysis_id,publication_id,collection,input_ordinal,field_path,value_j,symbols_ordinal) values('org_b452_a','${A}','${p2}','symbols',0,'documentation','"x"',0);`,"23503");
  fails(`update public.analysis_compatibility_text_overrides set field_path='nonCodeCandidates/content' where publication_id='${p1}';`,"23514");
});
check("same-path manifests coexist; dependencies cannot borrow another publication's manifest", () => {
  query(`insert into public.manifests(organization_id,analysis_id,publication_id,publication_key,input_ordinal,path,dir,project,ecosystem) values('org_b452_a','${A}','${p1}','${p1}',0,'package.json','.','.','npm'),('org_b452_a','${A}','${p2}','${p2}',0,'package.json','.','.','npm');
  insert into public.dependencies(organization_id,analysis_id,publication_id,publication_key,input_ordinal,manifest_path,dir,name,kind) values('org_b452_a','${A}','${p1}','${p1}',0,'package.json','.','dep','runtime');`);
  fails(`insert into public.dependencies(organization_id,analysis_id,publication_id,publication_key,input_ordinal,manifest_path,dir,name,kind) values('org_b452_a','${A}','${p1}','${p1}',1,'other.json','.','dep','runtime');`,"23503");
});
check("guarded config and entry-point path FKs respect publication scope", () => {
  query(`insert into public.config_references(organization_id,analysis_id,publication_id,publication_key,input_ordinal,file_path,variable,line,kind,detail_present,file_reference_path) values('org_b452_a','${A}','${p1}','${p1}',0,'same.ts','KEY',1,'process.env',false,'same.ts');
  insert into public.entry_points(organization_id,analysis_id,publication_id,publication_key,input_ordinal,path,kind,source,resolved,resolved_file_path,manifest_path,managed_manifest_path) values('org_b452_a','${A}','${p1}','${p1}',0,'same.ts','declared','test',true,'same.ts','package.json','package.json');`);
  fails(`update public.config_references set file_path='other.ts',file_reference_path='other.ts' where publication_id='${p1}';`,"23503");
  fails(`update public.entry_points set path='other.ts',resolved_file_path='other.ts' where publication_id='${p1}';`,"23503");
});
check("reserved legacy UUID cannot become a real publication", () => { fails(publication("00000000-0000-0000-0000-000000000000","org_b452_a",A,9),"23514"); });
const prefix = `'org_b452_a','${A}','${p1}'`, ctx = `${prefix},'${c1}'`;
const context = (id: string, ordinal: number) => `insert into public.semantic_contexts(organization_id,analysis_id,publication_id,id,input_ordinal,repository_key_j,revision_j,language,analyzer_name_j,analyzer_version_j,fact_rules_version_j,input_manifest_hash,dependency_resolution_hash,workspace_selection_hash,environment_fingerprint,tests,generated_policy,options_m) values(${prefix},'${id}',${ordinal},'"repo:test"','"test"','go','"test"','"1"','"1"',repeat('a',64),repeat('a',64),repeat('a',64),repeat('a',64),'excluded','exclude','{}');`;
query(context(c1,0)+context(c2,1));
query(`insert into public.semantic_containers(organization_id,analysis_id,publication_id,context_id,id,input_ordinal,kind,name_j,native_key_j,origin_kind) values(${ctx},'${co}',0,'package','"p"','"p"','repository');`);
const declaration = (id: string, ordinal: number, contextId = c1) => `insert into public.semantic_declarations(organization_id,analysis_id,publication_id,context_id,id,input_ordinal,container_id,kind,name_j,visibility,origin_kind) values(${prefix},'${contextId}','${id}',${ordinal},'${co}','record','"A"','public','repository');`;
check("same-context declarations succeed", () => { query(declaration(d1,0)+declaration(d2,1)); });
check("canonical source paths and all three span signed-zero slots are checked", () => {
  query(`insert into public.semantic_sources(organization_id,analysis_id,publication_id,id,input_ordinal,path,sha256,bytes,generated,negative_zero_fields) values(${prefix},'source_${"1".repeat(64)}',0,'empty.go',repeat('a',64),0,false,array['bytes']);
  insert into public.semantic_spans(organization_id,analysis_id,publication_id,span_no,source_id,start_byte,end_byte,start_line,end_line,start_column,end_column,negative_zero_fields,start_negative_zero_fields,end_negative_zero_fields) values(${prefix},0,'source_${"1".repeat(64)}',0,0,1,1,0,0,array['endByte','startByte'],array['column'],array['column']);`);
  fails(`update public.semantic_sources set path='bad'||chr(92)||'path' where publication_id='${p1}';`,"23514");
  fails(`update public.semantic_spans set end_negative_zero_fields=array['ordinal'] where publication_id='${p1}';`,"23514");
  // Match repositoryPath's precise C0/DEL exclusion, not a broader Unicode
  // control class that would silently narrow the existing TypeScript contract.
  query(`insert into public.semantic_sources(organization_id,analysis_id,publication_id,id,input_ordinal,path,sha256,bytes,generated) values(${prefix},'source_${"2".repeat(64)}',1,'unicode'||chr(133)||'.go',repeat('b',64),0,false);`);
});
check("cross-context container and duplicate semantic IDs reject", () => { fails(declaration(`declaration_${"3".repeat(64)}`,2,c2),"23503"); fails(declaration(d1,2),"23505"); });
check("self ownership and self container parent reject", () => { fails(`update public.semantic_declarations set owner_id=id where id='${d1}';`,"23514"); fails(`update public.semantic_containers set parent_id=id where id='${co}';`,"23514"); });
check("recursive type bindings remain valid", () => {
  query(`insert into public.semantic_resolutions(organization_id,analysis_id,publication_id,context_id,resolution_no,status) values(${ctx},0,'resolved'),(${ctx},1,'resolved');
  insert into public.semantic_resolution_targets(organization_id,analysis_id,publication_id,context_id,resolution_no,declaration_id,ordinal) values(${ctx},0,'${d2}',0),(${ctx},1,'${d1}',0);`);
});
check("cross-context resolution targets and malformed IDs reject", () => {
  fails(`insert into public.semantic_resolution_targets(organization_id,analysis_id,publication_id,context_id,resolution_no,declaration_id,ordinal) values(${prefix},'${c2}',0,'${d1}',0);`,"23503");
  fails(declaration("invalid-id",3),"23514");
});
check("resolution reason vocabulary and nonempty dynamic reasons reject invalid rows", () => {
  fails(`insert into public.semantic_resolutions(organization_id,analysis_id,publication_id,context_id,resolution_no,status,reason_j) values(${ctx},3,'unresolved','"invented"');`,"23514");
  fails(`insert into public.semantic_resolutions(organization_id,analysis_id,publication_id,context_id,resolution_no,status,reason_j) values(${ctx},3,'dynamic','""');`,"23514");
});
check("non-self ownership cycles remain a deferred sealing invariant", () => {
  query(`begin; update public.semantic_declarations set owner_id='${d2}' where id='${d1}'; update public.semantic_declarations set owner_id='${d1}' where id='${d2}'; rollback;`);
});
check("assessment units use bounded internal hashes rather than source-list keys", () => {
  query(`insert into public.semantic_assessments(organization_id,analysis_id,publication_id,context_id,unit_key,input_ordinal,container_id,semantics) values(${ctx},repeat('a',64),0,'${co}','partial');`);
  fails(`insert into public.semantic_assessments(organization_id,analysis_id,publication_id,context_id,unit_key,input_ordinal,container_id,semantics) values(${ctx},'raw-source-list',1,'${co}','partial');`,"23514");
});
check("typed relation endpoint kind claims are checked by real FKs", () => {
  fails(`insert into public.semantic_relations(organization_id,analysis_id,publication_id,context_id,id,input_ordinal,kind,from_declaration_id,to_declaration_id,from_kind,to_kind) values(${ctx},'relation_${"1".repeat(64)}',0,'overrides','${d1}','${d2}','method','method');`,"23503");
  query(`insert into public.semantic_relations(organization_id,analysis_id,publication_id,context_id,id,input_ordinal,kind,from_declaration_id,to_declaration_id,from_kind,to_kind) values(${ctx},'relation_${"1".repeat(64)}',0,'extends','${d1}','${d2}','record','record');`);
});
check("J text preserves NUL escapes/lone surrogates without JSONB conversion", () => {
  query(`update public.semantic_declarations set documentation_j='"\\u0000\\ud800"' where id='${d1}';`);
  assert.equal(query(`select documentation_j from public.semantic_declarations where id='${d1}';`).trim(), '"\\u0000\\ud800"');
});
check("signed-zero markers require approved fields and actual zero values", () => {
  fails(`insert into public.semantic_assessment_capabilities(organization_id,analysis_id,publication_id,context_id,unit_key,capability,status,emitted,omitted,negative_zero_fields) values(${ctx},'missing','calls','partial',1,null,array['emitted']);`,"23514");
});
check("visibility helper has fixed search path and narrow execute grants", () => {
  assert.equal(query(`select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='public.analysis_publication_visible(text,uuid,uuid)'::regprocedure;`).trim(),"t");
  assert.equal(query(`select has_function_privilege('anon','public.analysis_publication_visible(text,uuid,uuid)','EXECUTE');`).trim(),"f");
});
function token(org: string) {
  const b = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url"), now = Math.floor(Date.now()/1000);
  const unsigned = `${b({ alg:"HS256",typ:"JWT" })}.${b({ role:"authenticated", sub:"b452-test", aud:"authenticated", iat:now, exp:now+300, o:{id:org}, org_id:org })}`;
  return `${unsigned}.${createHmac("sha256",status.JWT_SECRET).update(unsigned).digest("base64url")}`;
}
async function rest(table: string, jwt: string, method="GET", body?: unknown) {
  return fetch(`${status.API_URL}/rest/v1/${table}`, { method, headers: { apikey:status.ANON_KEY, Authorization:`Bearer ${jwt}`, "Content-Type":"application/json" }, ...(body === undefined ? {} : { body:JSON.stringify(body) }) });
}
async function rows(table: string, jwt: string) { const r = await rest(table,jwt); assert.equal(r.status,200,await r.clone().text()); return await r.json() as unknown[]; }
// Allow PostgREST to receive NOTIFY; this is bounded startup synchronization.
await new Promise(r => setTimeout(r,1000));
const aToken=token("org_b452_a"), bToken=token("org_b452_b");
assert.equal((await rows("files?select=id",aToken)).length,1); passed++; console.log("PASS authenticated HTTP legacy rows remain visible; staging rows hidden");
assert.equal((await rows("semantic_declarations?select=id",aToken)).length,0); passed++; console.log("PASS authenticated HTTP unsealed semantic facts hidden");
query(`update public.analysis_publications set state='sealed',frozen_at=now(),sealed_at=now(),manifest_digest=repeat('a',64),base_digest=repeat('b',64),envelope_digest=repeat('c',64),semantic_digest=repeat('d',64) where publication_id='${p1}';
update public.analyses set active_publication_id='${p1}',status='complete',stage='store',started_at=now(),finished_at=now(),coverage='{}',detected_projects='[]',schema_version=7,commit_sha=repeat('a',40) where id='${A}';`);
assert.equal((await rows("files?select=id",aToken)).length,1); assert.equal((await rows("semantic_declarations?select=id",aToken)).length,2); passed++; console.log("PASS authenticated HTTP active sealed publication visible, other attempts and legacy hidden");
assert.equal((await rows("files?select=id,file_roles(role,source)",aToken)).length,1);
assert.equal((await rows("edges?select=id,source:files!edges_source_file_id_organization_id_fkey(path),target:files!edges_target_file_id_organization_id_fkey(path)",aToken)).length,1);
passed++; console.log("PASS existing file-role embedding and named edge relationships remain compatible");
assert.equal((await rows("semantic_declarations?select=id",bToken)).length,0); passed++; console.log("PASS authenticated HTTP organization B cannot read organization A");
const inactive = await rows("analysis_publications?select=publication_id",aToken); assert.equal(inactive.length,1); passed++; console.log("PASS inactive publication metadata hidden");
for (const method of ["POST","PATCH","DELETE"]) {
  const r=await rest("semantic_declarations",aToken,method,method==="DELETE"?undefined:{ name_j:'"forbidden"' }); assert(r.status>=400,`${method} unexpectedly allowed`); passed++; console.log(`PASS authenticated HTTP ${method} denied`);
}
const anon=await rows("semantic_declarations?select=id",status.SERVICE_ROLE_KEY); assert.equal(anon.length,2); passed++; console.log("PASS service-role HTTP reads bypass RLS as documented");
const anonymous=await rest("semantic_declarations",status.ANON_KEY); assert(anonymous.status>=400); passed++; console.log("PASS anonymous semantic read denied");
check("analysis/org cascades remove whole semantic publications", () => {
  const result=query(`begin; delete from public.organizations where id='org_b452_a'; select 'REMAINING='||count(*) from public.semantic_declarations where organization_id='org_b452_a'; rollback;`);
  assert(result.includes("REMAINING=0"));
});
if (process.argv.includes("--generate-types")) {
  const generated = cli(["gen","types","--local","--schema","public","--workdir",workdir]);
  const require = createRequire(import.meta.url);
  const ts = require("typescript") as typeof import("typescript");
  const target = path.join(root,"lib/supabase/database.types.ts"), old=readFileSync(target,"utf8");
  function schema(text: string) { const file=ts.createSourceFile("types.ts",text,ts.ScriptTarget.Latest,true); const db=file.statements.find(n=>ts.isTypeAliasDeclaration(n)&&n.name.text==="Database") as import("typescript").TypeAliasDeclaration;
    assert(db && ts.isTypeLiteralNode(db.type)); const pub=db.type.members.find(n=>ts.isPropertySignature(n)&&n.name.getText(file).replaceAll('"',"")==="public") as import("typescript").PropertySignature;
    assert(pub && pub.type && ts.isTypeLiteralNode(pub.type)); return { file,pub }; }
  const current=schema(old), fresh=schema(generated), edits: {start:number;end:number;text:string}[]=[];
  const changed=new Set([...newTables,"analyses","files","edges","symbols","routes","manifests","dependencies","config_references","entry_points"]);
  for (const group of ["Tables","Functions"]) {
    const section=(s: ReturnType<typeof schema>) => { assert(s.pub.type&&ts.isTypeLiteralNode(s.pub.type)); const p=s.pub.type.members.find(n=>ts.isPropertySignature(n)&&n.name.getText(s.file).replaceAll('"',"")===group) as import("typescript").PropertySignature; assert(p?.type&&ts.isTypeLiteralNode(p.type)); return p.type; };
    const a=section(current),b=section(fresh), keys=group==="Tables"?changed:new Set(["semantic_json_text","semantic_zero_markers","semantic_repository_path","analysis_publication_visible"]);
    const additions: string[]=[];
    for (const member of b.members) { assert(ts.isPropertySignature(member)); const name=member.name.getText(fresh.file).replaceAll('"',""); if(!keys.has(name))continue;
      const previous=a.members.find(n=>ts.isPropertySignature(n)&&n.name.getText(current.file).replaceAll('"',"")===name);
      const text=member.getText(fresh.file);
      if(previous)edits.push({start:previous.getStart(current.file),end:previous.end,text}); else additions.push(text);
    }
    if(additions.length) {
      const lineStart=old.lastIndexOf("\n",a.end-2)+1;
      const at=/^[\t ]*$/.test(old.slice(lineStart,a.end-1))?lineStart:a.end-1;
      edits.push({start:at,end:at,text:`\n${additions.join("\n")}\n`});
    }
  }
  let updated=old; for(const e of edits.sort((a,b)=>b.start-a.start))updated=updated.slice(0,e.start)+e.text+updated.slice(e.end);
  // Remove only blank indentation at newly generated member boundaries.
  updated=updated.replace(/\n[\t ]+\r?\n(?="(?:analysis_compatibility_|analysis_publication_visible|semantic_))/g,"\n\n");
  // Only the local generator's affected declarations are copied. Keep old
  // unrelated schema/type definitions byte-for-byte, not a hand-authored type.
  writeFileSync(target,updated); console.log(`PASS local generated types synchronized for ${changed.size} affected tables and 4 helpers; unrelated definitions retained`); passed++;
}
console.log(`Semantic database: ${passed} passed, 0 failed. Publication rows were seeded manually; no lifecycle RPC exists.`);
// Cleanup is a separate explicit CLI stop --project-id <verified project>
// --no-backup after type generation/regression checks. Never stop --all.
