import "server-only";
import { auth } from "@clerk/nextjs/server";
import { MODELS, tracingStatus } from "@/lib/ai/client";
import type { ManifestFile } from "@/lib/ai/citations";
import type { QuestionInput } from "@/lib/ai/prompts";
import { computeEvidenceLimits, formatRetrievedContext } from "@/lib/ai/retrieval";
import { retrieveWithCoverageLoop } from "@/lib/ai/retrieval-loop";
import { answerQuestion, verifySavedQuestionAnswer, INSUFFICIENT_EVIDENCE_ANSWER } from "@/lib/ai/tasks";
import { allowedAnalysisPaths } from "@/lib/analysis/context";
import { checkQuestionFiles, checkQuestionPublication, pinQuestionPublication, withinQuestionPublication } from "@/lib/analysis/question-publication";
import { loadServingAnalysis, servingPublicationCache } from "@/lib/analysis/serving";
import { createAiCache } from "@/lib/supabase/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import type { QAObserver } from "@/lib/qa/progress";
import type { QAResult } from "@/app/(workspace)/analyses/[id]/actions";
import { QaAnswerCache, earlyAnswerKey, digestQaInput } from "./qa-cache.ts";
import { traceable } from "langsmith/traceable";
import { traceConfig } from "../ai/client.ts";

type EarlyAnswer = { result: Extract<QAResult, { ok: true }>; files: QuestionInput["files"];
  allFiles: string[]; manifests: ManifestFile[] };
export const earlyQuestionAnswers = new QaAnswerCache<EarlyAnswer>();

export async function answerRepositoryQuestion(analysisId: string, question: string, expectedPublicationId?: string | null, observer: QAObserver & { onDelta?: (text: string) => void } = {}): Promise<QAResult> {
  const t0 = performance.now();
  const metrics: Record<string, number> = { dbQueries: 0, cacheMs: 0, packingMs: 0, generationMs: 0, verificationMs: 0, conceptMs: 0 };
  let failedAt = "authorization";
  const timing = (name: string, ms: number) => { metrics[name] = (metrics[name] ?? 0) + ms; };
  try {
    observer.signal?.throwIfAborted();
    const trimmed = question.trim();
    if (!trimmed || trimmed.length > 2000) {
      return { ok: false, error: "Question must contain 1–2,000 characters" };
    }

    const session = await auth();
    if (!session.userId || !session.orgId) throw new Error("Sign in required");
    const db = await createServerSupabase({ renewForLongRequest: true, onQuery: () => metrics.dbQueries++ });
    const publication = await pinQuestionPublication(db, analysisId, expectedPublicationId);
    if (publication.organizationId !== session.orgId) throw new Error("Analysis organization changed");
    const tPin = performance.now();
    failedAt = "serving";
    const managed = publication.publicationId !== null
      ? await loadServingAnalysis(db, { ...publication, kind: "managed" }, { includeSemantics: true, cache: servingPublicationCache })
      : undefined;
    const semantics = managed?.semantics?.status === "present" ? managed.semantics.facts : undefined;

    const tServing = performance.now();
    const validatedInputs = managed ? digestQaInput([managed.result, managed.modelRoles]) : undefined;
    const earlyKey = earlyAnswerKey(session.userId, publication, question, validatedInputs);
    // This lookup stays inside a trace, after caller-authorized serving reads.
    const early = await traceable(async () => {
      if (!earlyKey || !managed) return undefined;
      const cacheStarted = performance.now();
      const entry = earlyQuestionAnswers.get(earlyKey);
      timing("cacheMs", performance.now() - cacheStarted);
      if (!entry) return undefined;
      try {
        observer.signal?.throwIfAborted();
        const paths = await allowedAnalysisPaths(db, analysisId, publication);
        if (digestQaInput([...paths].sort()) !== digestQaInput(entry.allFiles)) throw new Error("Evidence eligibility changed");
        if (entry.manifests.length) {
          const { data, error } = await withinQuestionPublication(db.from("files").select("path,content_status")
            .eq("analysis_id", analysisId), publication).in("path", entry.manifests.map(m => m.path));
          if (error) throw new Error("Manifest eligibility unavailable");
          const statuses = new Map((data ?? []).map(row => [row.path, row.content_status]));
          if (entry.manifests.some(m => (statuses.get(m.path) ?? "absent") !== m.content_status)) throw new Error("Manifest eligibility changed");
        }
        const verifyStarted = performance.now();
        const citations = verifySavedQuestionAnswer(entry.result.body, entry.files, {
          allAnalysisFiles: paths, manifestsByPath: new Map(entry.manifests.map(m => [m.path, m])), analysisId,
        });
        timing("verificationMs", performance.now() - verifyStarted);
        // Re-read annotations and authenticated serving eligibility, even on a hit.
        const current = await loadServingAnalysis(db, { ...publication, kind: "managed", publicationId: publication.publicationId! },
          { includeSemantics: true, cache: servingPublicationCache });
        if (digestQaInput([current.result, current.modelRoles]) !== validatedInputs) throw new Error("Annotations changed");
        await checkQuestionFiles(db, publication, entry.result.retrieval.files);
        await checkQuestionPublication(db, publication);
        const currentSession = await auth();
        if (currentSession.userId !== session.userId || currentSession.orgId !== session.orgId) throw new Error("Authorization changed");
        observer.signal?.throwIfAborted();
        return { ...entry.result, cached: true, citations, tracing: tracingStatus() };
      } catch {
        earlyQuestionAnswers.delete(earlyKey);
        observer.signal?.throwIfAborted();
        // A stale/unverifiable entry takes the normal fail-closed pipeline.
        return undefined;
      }
    }, traceConfig("answer-question-early-cache"))();
    if (early) {
      console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, pinMs: tPin - t0, servingMs: tServing - tPin,
        totalMs: performance.now() - t0, earlyHit: true, retrievalPasses: 0 }));
      return early;
    }

    // 1. Deterministic retrieval, then bounded targeted passes for any
    //    category the coverage evaluation could not establish. No model call.
    observer.onActivity?.({ type: "stage", stage: "searching" });
    failedAt = "retrieval";
    const evidenceLimits = computeEvidenceLimits({ model: MODELS.question }, trimmed);
    const loop = await retrieveWithCoverageLoop(db, analysisId, trimmed, {
      model: MODELS.question,
      // Leave room for original line prefixes in the formatted evidence.
      maxCharacters: Math.floor(evidenceLimits.maxCharacters * 0.8),
      maxTokens: Math.floor(evidenceLimits.maxTokens * 0.75),
    }, { publication, semantics, observer: { ...observer, onMetric: (name, value) => { metrics[name] = value; observer.onMetric?.(name, value); } },
      validatedScope: validatedInputs ? digestQaInput([session.userId, publication.organizationId, validatedInputs]) : undefined });
    const retrieved = loop.result;
    const recheck = async () => {
      observer.signal?.throwIfAborted();
      await checkQuestionFiles(db, publication, retrieved.files);
      await checkQuestionPublication(db, publication);
    };
    const tRetrieval = performance.now();
    metrics.retrievalPasses = loop.passes.length;

    // Deterministic abstention: when retrieval finds genuinely no usable evidence
    // (zero code windows AND zero packaging facts), return immediately without
    // dispatching an LLM request or writing to cache.
    if (retrieved.insufficientEvidence) {
      await recheck();
      const tTotal = performance.now();
      console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, pinMs: tPin - t0, servingMs: tServing - tPin,
        retrievalMs: tRetrieval - tServing, totalMs: tTotal - t0, insufficientEvidence: true }));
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

    const packingStarted = performance.now();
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
    timing("packingMs", performance.now() - packingStarted);
    const allAnalysisFiles = await allowedAnalysisPaths(db, analysisId, publication);
    const manifestsByPath = new Map<string, ManifestFile>(
      (retrieved.manifests ?? []).map((m) => [m.path, m]),
    );

    // 3. Answer question using bounded grounded context
    const inputPackingStarted = performance.now();
    const questionInput: QuestionInput = {
      question,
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

    const cache = createAiCache(db, publication.organizationId, { onQuery: () => metrics.dbQueries++ });
    timing("packingMs", performance.now() - inputPackingStarted);
    const tLlm = performance.now();
    let firstTokenMs: number | null = null;
    let requestFirstTokenMs: number | null = null;
    failedAt = "cache";
    const answer = await answerQuestion(questionInput, {
      cache,
      onTiming: timing,
      signal: observer.signal,
      onDelta: observer.onDelta ? text => {
        firstTokenMs ??= Math.round(performance.now() - tLlm);
        requestFirstTokenMs ??= Math.round(performance.now() - t0);
        observer.onDelta?.(text);
      } : undefined,
      onStage: stage => { failedAt = stage === "generating" ? "provider" : "verification"; observer.onActivity?.({ type: "stage", stage }); },
      allAnalysisFiles,
      manifestsByPath,
      analysisId,
      cacheScope: [
        earlyKey ?? "legacy-stage1b",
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

    const result: Extract<QAResult, { ok: true }> = {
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
    observer.signal?.throwIfAborted();
    if (earlyKey && managed) earlyQuestionAnswers.set(earlyKey, { result, files: questionInput.files,
      allFiles: [...allAnalysisFiles].sort(), manifests: [...manifestsByPath.values()] });
    console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, pinMs: tPin - t0, servingMs: tServing - tPin,
      retrievalMs: tRetrieval - tServing, firstTokenMs, requestFirstTokenMs, totalMs: performance.now() - t0, earlyHit: false }));
    return result;
  } catch (error) {
    console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, totalMs: performance.now() - t0, failed: true, failedAt }));
    console.error(`Asking question on ${analysisId} failed:`, error);
    return { ok: false, error: messageOf(error) };
  }
}


function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
