import "server-only";
import { MODELS, tracingStatus } from "@/lib/ai/client";
import type { ManifestFile } from "@/lib/ai/citations";
import type { QuestionInput } from "@/lib/ai/prompts";
import { computeEvidenceLimits, formatRetrievedContext } from "@/lib/ai/retrieval";
import { retrieveWithCoverageLoop } from "@/lib/ai/retrieval-loop";
import { answerQuestion, INSUFFICIENT_EVIDENCE_ANSWER } from "@/lib/ai/tasks";
import { allowedAnalysisPaths } from "@/lib/analysis/context";
import { checkQuestionFiles, checkQuestionPublication, pinQuestionPublication } from "@/lib/analysis/question-publication";
import { loadServingAnalysis, servingPublicationCache } from "@/lib/analysis/serving";
import { createAiCache } from "@/lib/supabase/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import type { QAObserver } from "@/lib/qa/progress";
import type { QAResult } from "@/app/(workspace)/analyses/[id]/actions";

export async function answerRepositoryQuestion(analysisId: string, question: string, expectedPublicationId?: string | null, observer: QAObserver & { onDelta?: (text: string) => void } = {}): Promise<QAResult> {
  const t0 = performance.now();
  try {
    observer.signal?.throwIfAborted();
    const trimmed = question.trim();
    if (!trimmed || trimmed.length > 2000) {
      return { ok: false, error: "Question must contain 1–2,000 characters" };
    }

    const db = await createServerSupabase({ renewForLongRequest: true });
    const publication = await pinQuestionPublication(db, analysisId, expectedPublicationId);
    const tPin = performance.now();
    const managed = publication.publicationId !== null
      ? await loadServingAnalysis(db, { ...publication, kind: "managed" }, { includeSemantics: true, cache: servingPublicationCache })
      : undefined;
    const semantics = managed?.semantics?.status === "present" ? managed.semantics.facts : undefined;

    const tServing = performance.now();

    // 1. Deterministic retrieval, then bounded targeted passes for any
    //    category the coverage evaluation could not establish. No model call.
    observer.onActivity?.({ type: "stage", stage: "searching" });
    const evidenceLimits = computeEvidenceLimits({ model: MODELS.question }, trimmed);
    const loop = await retrieveWithCoverageLoop(db, analysisId, trimmed, {
      model: MODELS.question,
      // Leave room for original line prefixes in the formatted evidence.
      maxCharacters: Math.floor(evidenceLimits.maxCharacters * 0.8),
      maxTokens: Math.floor(evidenceLimits.maxTokens * 0.75),
    }, { publication, semantics, observer });
    const retrieved = loop.result;
    const recheck = async () => {
      observer.signal?.throwIfAborted();
      await checkQuestionFiles(db, publication, retrieved.files);
      await checkQuestionPublication(db, publication);
    };
    const tRetrieval = performance.now();

    // Deterministic abstention: when retrieval finds genuinely no usable evidence
    // (zero code windows AND zero packaging facts), return immediately without
    // dispatching an LLM request or writing to cache.
    if (retrieved.insufficientEvidence) {
      await recheck();
      const tTotal = performance.now();
      console.log(
        `[Q&A Timing] analysisId=${analysisId} pinMs=${Math.round(tPin - t0)} servingMs=${Math.round(tServing - tPin)} retrievalMs=${Math.round(tRetrieval - tServing)} llmMs=0 totalMs=${Math.round(tTotal - t0)} retrievedFiles=0 insufficientEvidence=true passes=${loop.passes.length} stop=${loop.stoppedBecause} (abstained)`,
      );
      return {
        ok: true,
        body: INSUFFICIENT_EVIDENCE_ANSWER,
        model: MODELS.question,
        cached: false,
        tracing: tracingStatus(),
        citations: [],
        retrieval: {
          totalCharacters: 0,
          files: [],
          insufficientEvidence: true,
          coverage: loop.coverage.summary,
          stoppedBecause: loop.stoppedBecause,
          passes: loop.passes.length,
        },
      };
    }

    const contextText = formatRetrievedContext(retrieved);

    // Coverage -> synthesis-friendly layer lists (concept-agnostic union).
    const coverageLayers = { verified: new Set<string>(), partial: new Set<string>(), unknown: new Set<string>() };
    for (const concept of loop.coverage.concepts) {
      for (const cat of concept.categories) {
        if (cat.status === "found") coverageLayers.verified.add(cat.category);
        else if (cat.status === "partial") coverageLayers.partial.add(cat.category);
        else coverageLayers.unknown.add(cat.category);
      }
    }
    // A layer is only "unknown" if no concept verified or partially found it.
    for (const layer of coverageLayers.verified) coverageLayers.partial.delete(layer);
    for (const layer of coverageLayers.verified) coverageLayers.unknown.delete(layer);
    for (const layer of coverageLayers.partial) coverageLayers.unknown.delete(layer);

    // 2. The citation allowlist, read after the retrieval loop completes: only
    // `stored`, non-skipped paths of this analysis may be cited outside the
    // evidence actually retrieved. Excluded and legacy-unclassified paths are
    // never in this set, and an absent path only becomes citable by being
    // successfully read into the answer's evidence map (the first tier of the
    // verification below).
    const allAnalysisFiles = await allowedAnalysisPaths(db, analysisId, publication);
    const manifestsByPath = new Map<string, ManifestFile>(
      (retrieved.manifests ?? []).map((m) => [m.path, m]),
    );

    // 3. Answer question using bounded grounded context
    const questionInput: QuestionInput = {
      question: trimmed,
      contextText,
      files: retrieved.files.map((f) => ({
        path: f.path,
        contentHash: f.contentHash,
        totalLines: f.totalLines,
        ...(f.windows ? { windows: f.windows } : {}),
      })),
      coverage: {
        verified: [...coverageLayers.verified].sort(),
        partial: [...coverageLayers.partial].sort(),
        unknown: [...coverageLayers.unknown].sort(),
        unknownNote: loop.coverage.unknownNote,
      },
      insufficientEvidence: retrieved.insufficientEvidence,
    };

    const cache = createAiCache(db, publication.organizationId);
    const tLlm = performance.now();
    let firstTokenMs: number | null = null;
    const answer = await answerQuestion(questionInput, {
      cache,
      signal: observer.signal,
      onDelta: observer.onDelta ? text => {
        firstTokenMs ??= Math.round(performance.now() - tLlm);
        observer.onDelta?.(text);
      } : undefined,
      onStage: stage => observer.onActivity?.({ type: "stage", stage }),
      allAnalysisFiles,
      manifestsByPath,
      analysisId,
      cacheScope: [
        publication.organizationId, analysisId, publication.publicationId, publication.revision,
        publication.startedAt, publication.finishedAt,
        ...(publication.publicationId === null ? [] : [publication.attempt, publication.freezeToken]),
      ],
      recheck,
      numberedContext: formatRetrievedContext(retrieved, { numberLines: true }),
    });
    await recheck();
    const tLlmEnd = performance.now();
    const tTotal = performance.now();

    console.log(
      `[Q&A Timing] analysisId=${analysisId} pinMs=${Math.round(tPin - t0)} servingMs=${Math.round(tServing - tPin)} retrievalMs=${Math.round(tRetrieval - tServing)} prepareMs=${Math.round(tLlm - tRetrieval)} answerMs=${Math.round(tLlmEnd - tLlm)} firstTokenMs=${firstTokenMs ?? "n/a"} cached=${answer.cached} totalMs=${Math.round(tTotal - t0)} retrievedFiles=${retrieved.files.length} insufficientEvidence=${retrieved.insufficientEvidence} passes=${loop.passes.length} stop=${loop.stoppedBecause}`,
    );

    return {
      ok: true,
      body: answer.body,
      model: answer.model,
      cached: answer.cached,
      tracing: tracingStatus(),
      citations: answer.citations,
      sourceIdentity: { revision: publication.revision, startedAt: publication.startedAt, finishedAt: publication.finishedAt },
      retrieval: {
        totalCharacters: retrieved.totalCharacters,
        files: retrieved.files.map((f) => ({
          fileId: f.fileId,
          path: f.path,
          totalLines: f.totalLines,
          contentHash: f.contentHash,
          ...(f.windows ? { windows: f.windows } : {}),
        })),
        insufficientEvidence: retrieved.insufficientEvidence,
        coverage: loop.coverage.summary,
        stoppedBecause: loop.stoppedBecause,
        passes: loop.passes.length,
      },
    };
  } catch (error) {
    console.error(`Asking question on ${analysisId} failed:`, error);
    return { ok: false, error: messageOf(error) };
  }
}


function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
