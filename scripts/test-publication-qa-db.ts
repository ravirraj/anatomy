// Run after test-managed-ingestion-db.ts, against the same task-owned stack.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { formatRetrievedContext } from "../lib/ai/retrieval.ts";
import { retrieveWithCoverageLoop } from "../lib/ai/retrieval-loop.ts";
import { answerQuestion, type Cache } from "../lib/ai/tasks.ts";
import { allowedAnalysisPaths } from "../lib/analysis/context.ts";
import { checkQuestionFiles, checkQuestionPublication, pinQuestionPublication } from "../lib/analysis/question-publication.ts";
import { AnalysisLoadError, loadServingAnalysis } from "../lib/analysis/serving.ts";
import { getFileContent } from "../lib/content/read.ts";
import { claimAnalysis, continueRun } from "../lib/pipeline/run.ts";
import type { Database } from "../lib/supabase/database.types.ts";
import { disposableWriterDb, sqlLiteral as quote } from "./semantic-writer-db-support.ts";

const index = process.argv.indexOf("--workdir");
assert(index !== -1);
const db = disposableWriterDb(process.argv[index + 1]);
const org = "org_batch3";
const analysisId = db.query(`select a.id from public.analyses a join public.projects p on p.id=a.project_id
  where a.organization_id='${org}' and p.repo_name='legacy'`);
assert.match(analysisId, /^[0-9a-f-]{36}$/);
const payload = Buffer.from(JSON.stringify({ role: "authenticated", o: { id: org }, exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
const unsigned = `eyJhbGciOiJIUzI1NiJ9.${payload}`;
const token = unsigned + "." + createHmac("sha256", db.status.JWT_SECRET).update(unsigned).digest("base64url");
const reader = createClient<Database>(db.status.API_URL, db.status.ANON_KEY, { accessToken: async () => token });
const writer = createClient<Database>(db.status.API_URL, db.status.SERVICE_ROLE_KEY);

const pin = await pinQuestionPublication(reader, analysisId);
assert(pin.publicationId);
const snapshot = await loadServingAnalysis(reader, { ...pin, kind: "managed" }, { includeSemantics: true });
assert(snapshot.semantics?.status === "present");
const { result } = await retrieveWithCoverageLoop(reader, analysisId, "Where is answer defined in main.ts?", {}, {
  publication: pin, semantics: snapshot.semantics.facts, backfill: { writer },
});
assert.deepEqual(result.files.map(f => f.path), ["main.ts"]);
assert.match(formatRetrievedContext(result), /answer = 42/);
const staleFile = db.query(`select f.id from public.files f join public.analysis_publications p using (publication_id)
  where f.organization_id='${org}' and f.analysis_id='${analysisId}' and p.state='sealed'
    and f.publication_id<>'${pin.publicationId}' and f.path='main.ts' limit 1`);
assert.match(staleFile, /^[0-9a-f-]{36}$/);
assert.equal(await getFileContent(reader, staleFile, { publication: pin }), null);
const allowlist = await allowedAnalysisPaths(reader, analysisId, pin);
assert(!allowlist.has("legacy.ts"));
console.log("PASS caller-authorized retrieval uses physical facts and pinned verified source; stale file IDs are refused");

const password = randomUUID();
db.query("alter role anatomy_publication_validator_login password " + quote(password));
process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL =
  `postgresql://anatomy_publication_validator_login:${password}@127.0.0.1:58322/postgres`;
let writes = 0;
const cache: Cache = { read: async () => null, write: async () => { writes++; }, delete: async () => {} };
const turnover = (error: unknown) => error instanceof AnalysisLoadError && error.code === "publication-turnover";
await assert.rejects(answerQuestion({
  question: "answer", contextText: formatRetrievedContext(result), files: result.files,
}, {
  cache, analysisId, allAnalysisFiles: allowlist, cacheScope: [pin.publicationId],
  recheck: async () => {
    await checkQuestionFiles(reader, pin, result.files);
    await checkQuestionPublication(reader, pin);
  },
  complete: async () => {
    const replacement = await claimAnalysis(writer, analysisId);
    await continueRun(writer, replacement, {
      resolveHeadCommit: async () => pin.revision,
      downloadArchive: async (_repo, _revision, workdir) => {
        await writeFile(path.join(workdir, "main.ts"), "export const answer = 42;\r\n");
        await writeFile(path.join(workdir, "package.json"), '{"name":"batch-3"}');
      },
    });
    return "See \x60main.ts#L1\x60.";
  },
}), turnover);
assert.equal(writes, 0);
await assert.rejects(pinQuestionPublication(reader, analysisId, pin.publicationId), turnover);
const next = await pinQuestionPublication(reader, analysisId);
assert.equal(next.revision, pin.revision);
assert.notEqual(next.publicationId, pin.publicationId);
console.log("PASS real seal at the same revision during the model call fences the answer, old file scope and cache write");
console.log("Publication-pinned Q&A database integration: 2 checks passed");
