import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { loadStoredAnalysis } from "../lib/analysis/load.ts";
import { parseRepository, parseRepositoryEnvelope } from "../lib/parser/index.ts";
import { AlreadyRunningError, claimAnalysis, continueRun, SupersededError } from "../lib/pipeline/run.ts";
import { canonicalJson } from "../lib/semantic/safety.ts";
import { projectDurableEnvelope } from "../lib/semantic/storage-profile.ts";
import { semanticWriter, type PublicationRpc } from "../lib/semantic/writer.ts";
import type { Database } from "../lib/supabase/database.types.ts";
import { disposableWriterDb, sqlLiteral as quote } from "./semantic-writer-db-support.ts";

const index = process.argv.indexOf("--workdir");
assert(index !== -1);
const db = disposableWriterDb(process.argv[index + 1]);
const migrations = new URL("../supabase/migrations/", import.meta.url);
const files = readdirSync(migrations).filter(name => name.endsWith(".sql")).sort();
const sql = (names: string[]) => names.map(name => readFileSync(new URL(name, migrations), "utf8")).join("\n");
assert.equal(db.query("select to_regclass('public.analyses') is null"), "t");

const organization = "org_batch3";
const analysis = randomUUID(), empty = randomUUID();
const role = "anatomy_publication_validator_login";
const password = randomUUID();
db.query(`begin;
${sql(files.slice(0, -1))}
insert into public.organizations(id) values ('${organization}');
insert into public.projects(id,organization_id,repo_owner,repo_name) values
  ('${analysis}','${organization}','test','legacy'), ('${empty}','${organization}','test','empty');
insert into public.analyses(id,organization_id,project_id) values
  ('${analysis}','${organization}','${analysis}'), ('${empty}','${organization}','${empty}');
update public.analyses set status='complete',stage='store',commit_sha='legacy',schema_version=7,
  coverage='{}',detected_projects='[]',started_at=now(),finished_at=now() where id='${analysis}';
insert into public.files(organization_id,analysis_id,path,skip_reason,skip_detail)
  values ('${organization}','${analysis}','legacy.ts','too-large','historical fixture');
commit; notify pgrst,'reload schema';`);
const writer = createClient<Database>(db.status.API_URL, db.status.SERVICE_ROLE_KEY);
const snapshot = (id: string) => JSON.parse(db.query(`select to_jsonb(a)::text from public.analyses a where id='${id}'`));
assert(files.at(-1)?.endsWith("_managed_ingestion.sql"));
assert.match(snapshot(analysis).commit_sha, /^legacy$/);
await assert.rejects(claimAnalysis(writer, analysis), /claim_managed_ingestion/);
console.log("PASS regression reproduces without the Batch 3 migration");
db.query(`begin; ${sql(files.slice(-1))}
create role ${role} login password ${quote(password)};
grant anatomy_publication_validator to ${role};
commit; notify pgrst,'reload schema';`);
const validator = `postgresql://${role}:${password}@127.0.0.1:58322/postgres`;
process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL = validator;
for (let i = 0; ; i++) {
  const result = await writer.rpc("claim_managed_ingestion", { p_analysis: randomUUID() });
  if (result.error?.code === "PGRST202" && i < 40) {
    await wait(250);
    continue;
  }
  assert.equal(result.error, null);
  break;
}

const payload = Buffer.from(JSON.stringify({ role: "authenticated", o: { id: organization }, exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
const unsigned = `eyJhbGciOiJIUzI1NiJ9.${payload}`;
const token = unsigned + "." + createHmac("sha256", db.status.JWT_SECRET).update(unsigned).digest("base64url");
const reader = createClient<Database>(db.status.API_URL, db.status.ANON_KEY, { accessToken: async () => token });
const denied = await reader.rpc("claim_managed_ingestion", { p_analysis: analysis });
assert(denied.error);
console.log("PASS authenticated readers cannot claim an ingestion lease");

const before = snapshot(analysis);
const first = await claimAnalysis(writer, analysis);
await assert.rejects(claimAnalysis(writer, analysis), AlreadyRunningError);
assert.equal(snapshot(analysis).status, "complete");
assert.equal(snapshot(analysis).commit_sha, before.commit_sha);
const legacy = await reader.from("files").select("path").eq("analysis_id", analysis);
assert.equal(legacy.error, null);
assert.deepEqual(legacy.data, [{ path: "legacy.ts" }]);
console.log("PASS one claim wins and legacy serving metadata survives the claim");

const revision = "a".repeat(40);
let expected = "";
let durable: ReturnType<typeof projectDurableEnvelope>["envelope"];
let downloads = 0;
const archive = {
  resolveHeadCommit: async () => revision,
  downloadArchive: async (_repo: unknown, _revision: string, directory: string) => {
    downloads++;
    await writeFile(path.join(directory, "main.ts"), "export const answer = 42;\r\n");
    await writeFile(path.join(directory, "package.json"), '{"name":"batch-3"}');
    const legacy = parseRepository(directory);
    const envelope = parseRepositoryEnvelope(directory);
    assert.equal(JSON.stringify(envelope.base), JSON.stringify(legacy));
    durable = projectDurableEnvelope(envelope).envelope;
    expected = canonicalJson(durable.base);
  },
};
await Promise.all([continueRun(writer, first, archive), continueRun(writer, first, archive)]);
const published = snapshot(analysis);
const publishedBase = expected;
assert.equal(downloads, 1);
assert.equal(published.status, "complete");
assert.equal(published.commit_sha, revision);
assert.equal(published.managed_run_id, null);
assert.equal(published.candidate_publication_id, null);
assert(published.active_publication_id);
assert.equal(db.query(`select state||':'||semantics_status from public.analysis_publications where publication_id='${published.active_publication_id}'`), "sealed:present");
assert.equal(db.query(`select count(*) from public.file_contents where organization_id='${organization}'`), "1");
const load = () => loadStoredAnalysis(reader, {
  id: analysis, label: "batch3", coverage: published.coverage, projects: published.detected_projects,
  expectedPublicationId: published.active_publication_id,
});
assert.equal(canonicalJson((await load()).result), publishedBase);
console.log("PASS real production entry point runs once, stores verified source, and seals a ParseResult v7-compatible publication");

const bad = await claimAnalysis(writer, analysis);
process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL = validator.replace(password, "incorrect");
await assert.rejects(continueRun(writer, bad, archive), /Independent publication validation or seal failed/);
process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL = validator;
assert.deepEqual(snapshot(analysis), published);
assert.equal(db.query(`select state from public.analysis_publications where request_id='${bad.runId}'`), "failed");
assert.equal(canonicalJson((await load()).result), publishedBase);
console.log("PASS independent validator failure terminates the candidate and keeps the old publication eligible");

const cancelled = await claimAnalysis(writer, analysis);
await assert.rejects(continueRun(writer, cancelled, {
  ...archive,
  downloadArchive: async () => {
    const { error } = await writer.rpc("end_managed_ingestion", {
      p_analysis: analysis, p_org: organization, p_run: cancelled.runId, p_cancel: true,
    });
    assert.equal(error, null);
  },
}), SupersededError);
assert.deepEqual(snapshot(analysis), published);
console.log("PASS cancellation before staging fences the executing writer and keeps the old publication");

const stale = await claimAnalysis(writer, analysis);
const staleFence = { p_analysis: analysis, p_org: organization, p_run: stale.runId };
assert.equal((await writer.rpc("begin_managed_ingestion", staleFence)).data, true);
const stager = semanticWriter((name, args) => name === "create_analysis_publication"
  ? writer.rpc("create_managed_ingestion_publication", args as Database["public"]["Functions"]["create_managed_ingestion_publication"]["Args"])
  : writer.rpc(name, args as Database["public"]["Functions"][Exclude<PublicationRpc, "create_analysis_publication">]["Args"]));
const policy = { revision, validationPolicy: { id: "anatomy-physical-readback", version: "1" } };
const candidate = await stager.create({ analysisId: analysis, organizationId: organization }, durable!, policy, stale.runId);
const staged = await stager.write(candidate, durable!);
await stager.freeze(candidate, staged.manifestDigest);
db.query(`update public.analyses set managed_run_claimed_at=now()-interval '6 minutes' where id='${analysis}'`);
const replacement = await claimAnalysis(writer, analysis);
assert.equal(db.query(`select state from public.analysis_publications where publication_id='${candidate.publicationId}'`), "superseded");
assert.equal(canonicalJson((await load()).result), publishedBase);
await assert.rejects(stager.create({ analysisId: analysis, organizationId: organization }, durable!, policy, stale.runId), /fence rejected/);
assert.equal((await writer.rpc("end_managed_ingestion", { ...staleFence, p_cancel: true })).error, null);
assert.equal(snapshot(analysis).managed_run_id, replacement.runId);
const previousDownloads = downloads;
await continueRun(writer, stale, archive);
assert.equal(downloads, previousDownloads);
await continueRun(writer, replacement, archive);
assert.notEqual(snapshot(analysis).active_publication_id, published.active_publication_id);
assert.equal(snapshot(analysis).status, "complete");
console.log("PASS stale takeover fences the old callback and permits the next seal");

const initial = await claimAnalysis(writer, empty);
await assert.rejects(continueRun(writer, initial, {
  ...archive,
  resolveHeadCommit: async () => { throw Error("Fixture archive is unavailable"); },
}), /Fixture archive is unavailable/);
assert.equal(snapshot(empty).status, "failed");
assert.equal(snapshot(empty).active_publication_id, null);
assert.equal(snapshot(empty).managed_run_id, null);
console.log("PASS initial failure releases the lease and cannot become eligible");
console.log("Managed production ingestion database and integration: 8 checks passed");
