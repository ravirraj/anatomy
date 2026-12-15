"use server";

import { answerRepositoryQuestion } from "@/lib/analysis/answer-question";
import { createHash } from "node:crypto";
import { tracingStatus, type TracingStatus } from "@/lib/ai/client";
import { type ParsedCitation } from "@/lib/ai/citations";
import { type IterativeRetrievalResult } from "@/lib/ai/retrieval-loop";
import { classifyFile, explainFile, explainFolder } from "@/lib/ai/tasks";
import { loadFileInput, loadFolderInput } from "@/lib/analysis/context";
import { loadCitationSource, type CitationSourceTarget } from "@/lib/analysis/citation-source";
import { checkExplanationPublication, pinExplanationPublication } from "@/lib/analysis/explanation-publication";
import { classifyManagedExplanation } from "@/lib/analysis/managed-classification";
import { AnalysisLoadError } from "@/lib/analysis/serving";
import { getFileContent } from "@/lib/content/read";
import { persistAnnotationRole } from "@/lib/db/annotation-writer";
import { fetchFileAt, resolveHeadCommit } from "@/lib/pipeline/github";
import type { ModelRole } from "@/lib/roles";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createAiCache } from "@/lib/supabase/cache";
import { createServerSupabase } from "@/lib/supabase/server";

export type ExplainResult =
  | {
      ok: true;
      body: string;
      model: string;
      cached: boolean;
      tracing: TracingStatus;
      /** Set when this call labelled a file no convention identified. */
      labelled: { role: ModelRole | null } | null;
      /** Why labelling failed, when it did; the explanation still stands. */
      labelError: string | null;
    }
  | { ok: false; error: string };

export type QAResult =
  | {
      ok: true;
      body: string;
      model: string;
      cached: boolean;
      tracing: TracingStatus;
      citations: ParsedCitation[];
      answerSource?: "indexed" | "model";
      retrieval: {
        totalCharacters: number;
        files: { fileId: string; path: string; totalLines: number; contentHash: string }[];
        insufficientEvidence: boolean;
        /** Category counts from the coverage evaluation of the final package. */
        coverage: { found: number; partial: number; unknown: number };
        /** Why the bounded retrieval loop stopped. */
        stoppedBecause: IterativeRetrievalResult["stoppedBecause"] | "structured-lookup";
        passes: number;
      };
      sourceIdentity?: Pick<CitationSourceTarget, "revision" | "startedAt" | "finishedAt">;
    }
  | { ok: false; error: string };

export type HeadResult = { ok: true; head: string; analysed: string } | { ok: false; error: string };
export type FileAtHead = { ok: true; state: "unchanged" | "changed" | "deleted" } | { ok: false; error: string };

type Db = Awaited<ReturnType<typeof createServerSupabase>>;
type Analysis = {
  id: string;
  organizationId: string;
  commitSha: string;
  activePublicationId: string | null;
  repository: { owner: string; name: string };
};

export async function explainFileAction(analysisId: string, path: string): Promise<ExplainResult> {
  let checkManaged: (() => Promise<void>) | undefined;
  try {
    const db = await createServerSupabase();
    const analysis = await readAnalysis(db, analysisId);
    const pin = await pinExplanationPublication(db, analysis.id, analysis.organizationId);
    const managed = pin.publicationId !== null;
    if (managed) checkManaged = () => checkExplanationPublication(db, pin);
    const loaded = await loadFileInput(db, analysis.id, path, pin);
    const recheck = () => checkExplanationPublication(db, pin, loaded?.file);
    if (managed) checkManaged = recheck;
    await recheck();
    if (!loaded) return { ok: false, error: `${path} isn't a file in this analysis` };
    const cache = cacheFor(db, analysis.organizationId);
    const source = sourceForFile(db, loaded.file.id, path, managed ? recheck : undefined);

    // Labelling comes first so the explanation's question includes the role,
    // and asks the same question next time, when the role is read back stored.
    let labelled: { role: ModelRole | null } | null = null;
    let labelError: string | null = null;
    const input = loaded.input;
    if (input.role === null && pin.publicationId !== null) {
      const target = { ...pin, publicationId: pin.publicationId, fileId: loaded.file.id };
      ({ labelled, labelError } = await classifyManagedExplanation({
        classify: () => classifyFile(loaded.classify, { cache, source }),
        persist: role => persistAnnotationRole(target, role),
        recheck,
      }));
      input.role = labelled?.role ?? null;
    } else if (input.role === null) {
      try {
        const { role } = await classifyFile(loaded.classify, { cache, source });
        labelled = { role };
        if (role !== null) {
          await storeModelRole(analysis.organizationId, loaded.file.id, role);
          input.role = role;
        }
      } catch (error) {
        labelError = messageOf(error);
      }
    }

    if (managed) await recheck();
    const answer = await explainFile(input, { cache, source });
    await recheck();
    return { ok: true, ...answer, tracing: tracingStatus(), labelled, labelError };
  } catch (error) {
    console.error(`Explaining ${path} failed:`, error);
    return explainFailure(error, checkManaged, "The file explanation could not be loaded.");
  }
}

export async function explainFolderAction(analysisId: string, dir: string): Promise<ExplainResult> {
  let checkManaged: (() => Promise<void>) | undefined;
  try {
    const db = await createServerSupabase();
    const analysis = await readAnalysis(db, analysisId);
    const pin = await pinExplanationPublication(db, analysis.id, analysis.organizationId);
    const recheck = () => checkExplanationPublication(db, pin);
    if (pin.publicationId !== null) checkManaged = recheck;
    const input = await loadFolderInput(db, analysis.id, dir, pin);
    await recheck();
    if (!input) return { ok: false, error: `${dir} isn't a folder on this map` };
    const answer = await explainFolder(input, { cache: cacheFor(db, analysis.organizationId) });
    await recheck();
    return { ok: true, ...answer, tracing: tracingStatus(), labelled: null, labelError: null };
  } catch (error) {
    console.error(`Explaining folder ${dir} failed:`, error);
    return explainFailure(error, checkManaged, "The folder explanation could not be loaded.");
  }
}

export async function askQuestionAction(analysisId: string, question: string, expectedPublicationId?: string | null): Promise<QAResult> {
  return answerRepositoryQuestion(analysisId, question, expectedPublicationId);
}

export async function readCitationSourceAction(analysisId: string, publicationId: string | null, target: CitationSourceTarget) {
  try {
    const db = await createServerSupabase();
    return { ok: true as const, source: await loadCitationSource(db, analysisId, publicationId, target) };
  } catch (error) {
    return { ok: false as const, error: error instanceof AnalysisLoadError ? error.message : "Could not open the cited source." };
  }
}

// One GitHub API call; the pane asks once per page load, not once per file.
export async function repositoryHeadAction(analysisId: string): Promise<HeadResult> {
  try {
    const analysis = await readAnalysis(await createServerSupabase(), analysisId);
    return { ok: true, head: await resolveHeadCommit(analysis.repository), analysed: analysis.commitSha };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

// Only asked once the repository has moved past the analysed commit: the
// file's bytes at the new head, against the hash the parser stored.
export async function fileAtHeadAction(analysisId: string, path: string, head: string): Promise<FileAtHead> {
  try {
    if (!/^[0-9a-f]{40}$/.test(head)) return { ok: false, error: "That isn't a commit" };
    const db = await createServerSupabase();
    const analysis = await readAnalysis(db, analysisId);
    let fileQuery = db.from("files").select("hash").eq("analysis_id", analysis.id).eq("path", path);
    fileQuery = analysis.activePublicationId
      ? fileQuery.eq("publication_id", analysis.activePublicationId)
      : fileQuery.is("publication_id", null);
    const { data: file, error } = await fileQuery.maybeSingle();
    if (error) throw new Error(`Reading ${path} failed: ${error.message}`);
    if (!file?.hash) return { ok: false, error: `${path} isn't a parsed file in this analysis` };
    const bytes = await fetchFileAt(analysis.repository, head, path);
    if (bytes === null) return { ok: true, state: "deleted" };
    return { ok: true, state: sha256(bytes) === file.hash ? "unchanged" : "changed" };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

// Read under the caller's policies: another organization's analysis isn't
// there, and nothing after this runs for it.
async function readAnalysis(db: Db, analysisId: string): Promise<Analysis> {
  const { data, error } = await db
    .from("analyses")
    .select("id, organization_id, status, commit_sha, active_publication_id, project:projects(repo_owner, repo_name)")
    .eq("id", analysisId)
    .maybeSingle();
  if (error) throw new Error("Reading the analysis failed.");
  if (!data?.project) throw new Error("Analysis not found");
  if (data.status !== "complete" || !data.commit_sha) throw new Error("This analysis isn't complete");
  return {
    id: data.id,
    organizationId: data.organization_id,
    commitSha: data.commit_sha,
    activePublicationId: data.active_publication_id,
    repository: { owner: data.project.repo_owner, name: data.project.repo_name },
  };
}

const cacheFor = createAiCache;

async function storeModelRole(organizationId: string, fileId: string, role: ModelRole): Promise<void> {
  // A convention role is never replaced: the file only reaches here without one.
  const { error } = await createAdminSupabase()
    .from("file_roles")
    .upsert({ organization_id: organizationId, file_id: fileId, role, source: "model" }, { onConflict: "file_id", ignoreDuplicates: true });
  if (error) throw new Error(`Storing the role failed: ${error.message}`);
}

// Fetched at most once per request, and only if a cache miss needs it. The
// bytes must be the ones the parser read; if GitHub's copy hashes differently,
// explaining it would describe code that isn't on the map.
function sourceForFile(db: Db, fileId: string, path: string, recheck?: () => Promise<void>): () => Promise<string> {
  let pending: Promise<string> | null = null;
  return () => {
    pending ??= (async () => {
      await recheck?.();
      const text = await getFileContent(db, fileId, { preserveFileStatus: recheck !== undefined });
      await recheck?.();
      if (text === null) {
        throw new Error(`Content for ${path} is unavailable in this analysis`);
      }
      return text;
    })();
    return pending;
  };
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function explainFailure(error: unknown, checkManaged: (() => Promise<void>) | undefined, fallback: string): Promise<ExplainResult> {
  if (error instanceof AnalysisLoadError && error.code === "publication-turnover") return { ok: false, error: error.message };
  if (checkManaged) {
    try {
      await checkManaged();
    } catch (current) {
      if (current instanceof AnalysisLoadError && current.code === "publication-turnover") {
        return { ok: false, error: current.message };
      }
    }
    if (!(error instanceof AnalysisLoadError)) return { ok: false, error: fallback };
  }
  return { ok: false, error: messageOf(error) };
}
