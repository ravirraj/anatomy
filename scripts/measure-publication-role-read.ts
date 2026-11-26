import assert from "node:assert/strict";
import pg from "pg";
import { createAdminSupabase } from "../lib/supabase/admin.ts";

// Read-only diagnostic on the explicitly disposable Phase 7 stack. The
// validator credential is used in-process and is never printed or widened.
assert(process.env.ANATOMY_SUPABASE_INTERNAL_URL?.includes("supabase-anatomy-phase7-check"));
const [analysisId, publicationId] = process.argv.slice(2);
assert(/^[a-f0-9-]{36}$/.test(analysisId) && /^[a-f0-9-]{36}$/.test(publicationId));
const { data, error } = await createAdminSupabase().from("analyses")
  .select("organization_id").eq("id", analysisId).single();
assert.ifError(error);
const client = new pg.Client({ connectionString: process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL,
  statement_timeout: 8_000, query_timeout: 10_000 });
await client.connect();
try {
  assert.equal((await client.query("select current_user as identity")).rows[0].identity, "anatomy_publication_validator_login");
  for (const [name, sql] of [
    ["existing-exists", `select t.id from public.file_roles t where t.organization_id=$1
      and exists (select 1 from public.files f where f.id=t.file_id and f.organization_id=$1 and f.analysis_id=$2 and f.publication_id=$3)
      order by t.id::text collate "C" limit 16`],
    ["scoped-join", `select t.id from public.files f join public.file_roles t on t.file_id=f.id and t.organization_id=f.organization_id
      where f.organization_id=$1 and f.analysis_id=$2 and f.publication_id=$3 and t.organization_id=$1
      order by t.id::text collate "C" limit 16`],
    ["scoped-lateral", `select t.id from public.files f cross join lateral
      (select r.* from public.file_roles r where r.file_id=f.id and r.organization_id=$1 offset 0) t
      where f.organization_id=$1 and f.analysis_id=$2 and f.publication_id=$3 and t.organization_id=$1
      order by t.id::text collate "C" limit 16`],
  ]) {
    const started = performance.now();
    try {
      const result = await client.query("explain (analyze,buffers,format text) " + sql, [data.organization_id, analysisId, publicationId]);
      console.log(JSON.stringify({ name, milliseconds: Math.round(performance.now() - started),
        plan: result.rows.map(row => row["QUERY PLAN"]) }));
    } catch (failure) {
      console.log(JSON.stringify({ name, milliseconds: Math.round(performance.now() - started),
        code: failure && typeof failure === "object" && "code" in failure ? failure.code : "query-failure" }));
    }
  }
} finally {
  await client.end();
}
