import assert from "node:assert/strict";
import { createAdminSupabase } from "../lib/supabase/admin.ts";
import { submitRepository } from "../lib/pipeline/submit.ts";
import { claimAnalysis, continueRun } from "../lib/pipeline/run.ts";
import { downloadArchive } from "../lib/pipeline/github.ts";

assert(process.env.ANATOMY_SUPABASE_INTERNAL_URL?.includes("supabase-anatomy-phase7-check"),
  "Requires the explicitly disposable Phase 7 stack");
const [repository, revision] = process.argv.slice(2);
assert(repository && /^[a-f0-9]{40}$/.test(revision), "Specify a public GitHub URL and pinned revision");
const db = createAdminSupabase();
const { analysisId } = await submitRepository(db, "org_phase7_pinned_backend", repository);
const started = performance.now();
try {
  await continueRun(db, await claimAnalysis(db, analysisId), {
    resolveHeadCommit: async () => revision,
    downloadArchive,
  });
  console.log(JSON.stringify({ analysisId, elapsedMs: Math.round(performance.now() - started),
    peakRssKiB: process.resourceUsage().maxRSS }));
} catch (error) {
  console.log(JSON.stringify({ analysisId, elapsedMs: Math.round(performance.now() - started),
    error: String(error), cause: error instanceof Error ? String(error.cause ?? "") : "" }));
  process.exitCode = 1;
}
const result = await db.from("analyses").select("status,error,active_publication_id,candidate_publication_id")
  .eq("id", analysisId).single();
assert.ifError(result.error);
console.log(result.data);
