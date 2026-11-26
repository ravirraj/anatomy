import assert from "node:assert/strict";
import { createAdminSupabase } from "../lib/supabase/admin.ts";
import { readComplete } from "../lib/analysis/load.ts";
import type { QuestionPublication } from "../lib/analysis/question-publication.ts";
import { retrieveWithCoverageLoop } from "../lib/ai/retrieval-loop.ts";
import { computeEvidenceLimits } from "../lib/ai/retrieval.ts";
import { MODELS } from "../lib/ai/client.ts";

// Administrative, publication-scoped retrieval diagnostic, not browser/auth
// acceptance and not a substitute for the required live-model workflow.
assert(process.env.ANATOMY_SUPABASE_INTERNAL_URL?.includes("supabase-anatomy-phase7-check"));
const [analysisId, question, verification] = process.argv.slice(2);
assert(/^[a-f0-9-]{36}$/.test(analysisId) && question);
const db = createAdminSupabase();
const { data: analysis, error } = await db.from("analyses")
  .select("organization_id,active_publication_id,commit_sha,started_at,finished_at").eq("id", analysisId).single();
assert.ifError(error);
assert(analysis.active_publication_id && analysis.commit_sha);
const { data: publication, error: publicationError } = await db.from("analysis_publications")
  .select("attempt,manifest_digest").eq("publication_id", analysis.active_publication_id).single();
assert.ifError(publicationError);
assert(publication.manifest_digest);
const pin: QuestionPublication = { organizationId: analysis.organization_id, analysisId,
  publicationId: analysis.active_publication_id, revision: analysis.commit_sha, attempt: publication.attempt,
  freezeToken: publication.manifest_digest, startedAt: analysis.started_at, finishedAt: analysis.finished_at };
const query = () => db.from("files").select("id,path", { count: "exact" }).eq("analysis_id", analysisId)
  .eq("organization_id", pin.organizationId).eq("publication_id", pin.publicationId!).is("skip_reason", null);
const first = await query();
const complete = await readComplete(Promise.resolve(first), (from, to) => query().order("id").range(from, to));
const evidence = computeEvidenceLimits({ model: MODELS.question }, question);
const started = performance.now();
const loop = await retrieveWithCoverageLoop(db, analysisId, question, { model: MODELS.question,
  maxCharacters: Math.floor(evidence.maxCharacters * 0.8), maxTokens: Math.floor(evidence.maxTokens * 0.75) }, { publication: pin });
console.log(JSON.stringify({ analysisId, initialFiles: first.data?.length, totalFiles: first.count, completeFiles: complete.length,
  evidenceCharacters: evidence.maxCharacters, evidenceTokens: evidence.maxTokens,
  retrievalMs: Math.round(performance.now() - started), stoppedBecause: loop.stoppedBecause,
  files: loop.result.files.map(file => file.path), windows: loop.result.windows.map(window => ({ path: window.path,
    start: window.startLine, end: window.endLine, characters: window.text.length, reason: window.reason })) }));
if (verification === "--verify-login") {
  assert.equal(pin.revision, "4d9558622eb6d3909c6f449e966641239b5fea8d");
  const form = loop.result.windows.filter(window => window.path === "components/auth/login-form.tsx").map(window => window.text).join("\n");
  const action = loop.result.windows.filter(window => window.path === "lib/actions/auth.ts").map(window => window.text).join("\n");
  assert(form.includes("onSubmit={() => setPendingId(provider.id)}"), "must retrieve the actual client submission guard");
  assert(form.includes("disabled={pendingId !== null}"), "must retrieve the actual duplicate prevention condition");
  assert(action.includes("if (!provider) redirect('/login?error=Default')"), "must retrieve the server-side provider rejection");
  console.log("PASS pinned real-source multi-file implementation windows and complete file metadata");
}
