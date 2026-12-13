import type { QAResult } from "@/app/(workspace)/analyses/[id]/actions";
import type { ManifestFile } from "@/lib/ai/citations";
import { MODELS, tracingStatus } from "@/lib/ai/client";
import { computeEvidenceLimits, formatRetrievedContext } from "@/lib/ai/retrieval";
import { retrieveWithCoverageLoop } from "@/lib/ai/retrieval-loop";
import { INSUFFICIENT_EVIDENCE_ANSWER, answerQuestion, verifySavedQuestionAnswer } from "@/lib/ai/tasks";
import { allowedAnalysisPaths } from "@/lib/analysis/context";
import { checkQuestionFiles, checkQuestionPublication, pinQuestionPublication } from "@/lib/analysis/question-publication";
import { loadServingAnalysis, servingPublicationCache } from "@/lib/analysis/serving";
import type { QAObserver } from "@/lib/qa/progress";
import { createAiCache } from "@/lib/supabase/cache";
import { createServerSupabase } from "@/lib/supabase/server";
import { auth } from "@clerk/nextjs/server";
import "server-only";
import { FUSION_POLICY } from '../ai/hybrid-fusion.ts';
import { structuredQuestion } from "../ai/planner.ts";
import { queryEmbeddingProvider } from '../embeddings/query-owner.ts';
import { createSemanticRequest, semanticQueriesEnabled } from '../embeddings/query.ts';
import { digestQaInput, earlyAnswerKey, qaConfiguration } from "./qa-cache.ts";
import { earlyQuestionAnswers, groundedQuestionInput, lookupIndexedQuestion, questionRequestPolicy, resolveEarlyAnswer } from './qa-request.ts';
export { earlyQuestionAnswers } from './qa-request.ts';
export async function answerRepositoryQuestion(analysisId: string, question: string, expectedPublicationId?: string | null, observer: QAObserver & {
  onDelta?: (text: string) => void;
} = {}): Promise<QAResult> {
  const t0 = performance.now();
  const metrics: Record<string, number> = { dbQueries: 0, cacheMs: 0, packingMs: 0, generationMs: 0, verificationMs: 0, conceptMs: 0, providerCalls: 0, retrievalPasses: 0 };
  const route = { selectedRoute: "grounded", reason: "non-structured-question", deterministic: "not-attempted", planningClass: "normal", evidenceOutcome: "not-retrieved" };
  let failedAt = "authorization";
  const timing = (name: string, ms: number) => { metrics[name] = (metrics[name] ?? 0) + ms; };
  try {
    observer.signal?.throwIfAborted();
    const trimmed = question.trim();
    if (!trimmed || trimmed.length > 2000) {
      return { ok: false, error: "Question must contain 1–2,000 characters" };
    }
    const session = await auth();
    if (!session.userId || !session.orgId)
      throw new Error("Sign in required");
    const assertCaller = async () => {
      observer.signal?.throwIfAborted();
      const current = await auth();
      if (current.userId !== session.userId || current.orgId !== session.orgId)
        throw new Error("Authorization changed");
      observer.signal?.throwIfAborted();
    };
    const db = await createServerSupabase({ renewForLongRequest: true, onQuery: () => metrics.dbQueries++ });
    const publication = await pinQuestionPublication(db, analysisId, expectedPublicationId);
    if (publication.organizationId !== session.orgId)
      throw new Error("Analysis organization changed");
    const tPin = performance.now();
    failedAt = "serving";
    const managed = publication.publicationId !== null
      ? await loadServingAnalysis(db, { ...publication, kind: "managed" }, { includeSemantics: true, cache: servingPublicationCache })
      : undefined;
    const semantics = managed?.semantics?.status === "present" ? managed.semantics.facts : undefined;
    const tServing = performance.now();
    const routingStarted = performance.now();
    const structured = structuredQuestion(question);
    const policy = questionRequestPolicy(semanticQueriesEnabled());
    const semanticEnabled = policy.semanticEnabled;
    if (structured) {
      route.selectedRoute = structured.kind;
      route.reason = "exact-question-form";
      route.planningClass = "structured";
    }
    metrics.routingMs = performance.now() - routingStarted;
    const validatedInputs = managed ? digestQaInput([managed.result, managed.modelRoles]) : undefined;
    const earlyKey = earlyAnswerKey(session.userId, publication, question, validatedInputs);
    const indexedKey = structured ? earlyAnswerKey(session.userId, publication, question, validatedInputs, undefined, `indexed:${structured.kind}`) : undefined;
    // This lookup stays inside a trace, after caller-authorized serving reads.
    const scope = { analysisId, db, publication, assertCaller, observer };
    const early = await resolveEarlyAnswer(scope, { earlyKey, indexedKey, managed, validatedInputs, structured: !!structured, semanticEnabled }, timing, route);
    if (early) {
      if (structured)
        route.deterministic = early.answerSource === "indexed" ? "cached-success" : "cached-fallback";
      console.log("[Q&A Metrics]", JSON.stringify({
        ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
        totalMs: performance.now() - t0, earlyHit: true, retrievalPasses: 0
      }));
      return early;
    }
    if (structured && managed) {
      route.deterministic = "attempting";
      failedAt = "deterministic";
      const started = performance.now();
      const { answer, lookupReadFailed } = await lookupIndexedQuestion(scope, structured, managed);
      metrics.deterministicMs = performance.now() - started;
      if (answer.ok) {
        try {
          observer.onActivity?.({ type: "stage", stage: "verifying" });
          const paths = await allowedAnalysisPaths(db, analysisId, publication);
          const verificationStarted = performance.now();
          const citations = verifySavedQuestionAnswer(answer.body, answer.files, { allAnalysisFiles: paths, analysisId });
          timing("verificationMs", performance.now() - verificationStarted);
          await checkQuestionFiles(db, publication, answer.files);
          await checkQuestionPublication(db, publication);
          await assertCaller();
          const result: Extract<QAResult, {
            ok: true;
          }> = {
            ok: true, body: answer.body, model: "indexed repository facts", cached: false, answerSource: "indexed",
            tracing: tracingStatus(), citations,
            sourceIdentity: { revision: publication.revision, startedAt: publication.startedAt, finishedAt: publication.finishedAt },
            retrieval: {
              totalCharacters: answer.totalCharacters, files: answer.files, insufficientEvidence: false,
              coverage: { found: 0, partial: 0, unknown: 0 }, stoppedBecause: "structured-lookup", passes: 0
            },
          };
          if (indexedKey)
            earlyQuestionAnswers.set(indexedKey, { result, files: answer.files, allFiles: [...paths].sort(), manifests: [], planningClass: route.planningClass });
          route.deterministic = "success";
          console.log("[Q&A Metrics]", JSON.stringify({
            ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
            totalMs: performance.now() - t0, earlyHit: false
          }));
          return result;
        }
        catch {
          observer.signal?.throwIfAborted();
          route.reason = "citation-or-publication-check-failed";
        }
      }
      else
        route.reason = lookupReadFailed ? "lookup-read-failure" : answer.reason;
      route.deterministic = "fallback";
    }
    else if (structured) {
      route.deterministic = "fallback";
      route.reason = "unmanaged-publication";
    }
    // 1. Deterministic retrieval, then bounded targeted passes for any
    //    category the coverage evaluation could not establish. No model call.
    observer.onActivity?.({ type: "stage", stage: "searching" });
    failedAt = "retrieval";
    const evidenceLimits = computeEvidenceLimits({ model: MODELS.question }, trimmed);
    const semantic = semanticEnabled ? createSemanticRequest(db, publication, trimmed, {
      provider: queryEmbeddingProvider, assertCaller, signal: observer.signal,
      metric: (name, value) => { metrics[name] = (metrics[name] ?? 0) + value; observer.onMetric?.(name, value); },
    }) : undefined;
    const loop = await retrieveWithCoverageLoop(db, analysisId, trimmed, {
      model: MODELS.question,
      // Leave room for original line prefixes in the formatted evidence.
      maxCharacters: Math.floor(evidenceLimits.maxCharacters * 0.8),
      maxTokens: Math.floor(evidenceLimits.maxTokens * 0.75),
    }, {
      publication, semantics, semantic, observer: { ...observer, onMetric: (name, value) => { metrics[name] = value; observer.onMetric?.(name, value); } },
      validatedScope: validatedInputs ? digestQaInput([session.userId, publication.organizationId, validatedInputs]) : undefined
    });
    const retrieved = loop.result;
    route.evidenceOutcome = retrieved.insufficientEvidence ? "insufficient" : "available";
    if (!structured && ["trace-flow", "diagnose-behavior", "explain-architecture"].includes(retrieved.plan.intent))
      route.planningClass = "investigation";
    const recheck = async () => {
      await assertCaller();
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
      console.log("[Q&A Metrics]", JSON.stringify({
        ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
        retrievalMs: tRetrieval - tServing, totalMs: tTotal - t0, insufficientEvidence: true
      }));
      console.log(`[Q&A Timing] analysisId=${analysisId} pinMs=${Math.round(tPin - t0)} servingMs=${Math.round(tServing - tPin)} retrievalMs=${Math.round(tRetrieval - tServing)} llmMs=0 totalMs=${Math.round(tTotal - t0)} retrievedFiles=0 insufficientEvidence=true passes=${loop.passes.length} stop=${loop.stoppedBecause} (abstained)`);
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
    // 2. The citation allowlist, read after the retrieval loop completes: only
    // `stored`, non-skipped paths of this analysis may be cited outside the
    // evidence actually retrieved. Excluded and legacy-unclassified paths are
    // never in this set, and an absent path only becomes citable by being
    // successfully read into the answer's evidence map (the first tier of the
    // verification below).
    timing("packingMs", performance.now() - packingStarted);
    const allAnalysisFiles = await allowedAnalysisPaths(db, analysisId, publication);
    const manifestsByPath = new Map<string, ManifestFile>((retrieved.manifests ?? []).map((m) => [m.path, m]));
    // 3. Answer question using bounded grounded context
    const inputPackingStarted = performance.now();
    const questionInput = groundedQuestionInput(question, contextText, retrieved, loop.coverage);
    const cache = createAiCache(db, publication.organizationId, { onQuery: () => metrics.dbQueries++ });
    timing("packingMs", performance.now() - inputPackingStarted);
    const tLlm = performance.now();
    let firstTokenMs: number | null = null;
    let requestFirstTokenMs: number | null = null;
    failedAt = "cache";
    const answer = await answerQuestion(questionInput, {
      // Enabled retrieval deliberately bypasses model caches: unavailable or
      // transient lexical fallback must not suppress a later ready hybrid run.
      cache: policy.generationCache(cache),
      onTiming: timing,
      signal: observer.signal,
      onDelta: observer.onDelta ? text => {
        firstTokenMs ??= Math.round(performance.now() - tLlm);
        requestFirstTokenMs ??= Math.round(performance.now() - t0);
        observer.onDelta?.(text);
      } : undefined,
      onStage: stage => {
        if (stage === "generating")
          metrics.providerCalls++; failedAt = stage === "generating" ? "provider" : "verification"; observer.onActivity?.({ type: "stage", stage });
      },
      allAnalysisFiles,
      manifestsByPath,
      analysisId,
      cacheScope: [
        earlyKey ?? digestQaInput([qaConfiguration(), "model"]),
        ...(semanticEnabled ? ['semantic-enabled', FUSION_POLICY] : []),
        publication.organizationId, analysisId, publication.publicationId, publication.revision,
        publication.startedAt, publication.finishedAt,
        ...(publication.publicationId === null ? [] : [publication.attempt, publication.freezeToken]),
      ],
      recheck,
      numberedContext: formatRetrievedContext(retrieved, { numberLines: true }),
    });
    await recheck();
    const fallbackNote = structured && route.deterministic === "fallback"
      ? route.reason === "unsupported-resolved-version"
        ? "Resolved dependency versions are not indexed. Declared ranges do not establish locked or installed versions."
        : route.reason === "no-unique-match"
          ? "The indexed records do not establish an unambiguous match for this lookup."
          : undefined
      : undefined;
    const body = fallbackNote ? `${fallbackNote}\n\n${answer.body}` : answer.body;
    const citations = fallbackNote
      ? verifySavedQuestionAnswer(body, questionInput.files, { allAnalysisFiles, manifestsByPath, analysisId })
      : answer.citations;
    const tLlmEnd = performance.now();
    const tTotal = performance.now();
    console.log(`[Q&A Timing] analysisId=${analysisId} pinMs=${Math.round(tPin - t0)} servingMs=${Math.round(tServing - tPin)} retrievalMs=${Math.round(tRetrieval - tServing)} prepareMs=${Math.round(tLlm - tRetrieval)} answerMs=${Math.round(tLlmEnd - tLlm)} firstTokenMs=${firstTokenMs ?? "n/a"} cached=${answer.cached} totalMs=${Math.round(tTotal - t0)} retrievedFiles=${retrieved.files.length} insufficientEvidence=${retrieved.insufficientEvidence} passes=${loop.passes.length} stop=${loop.stoppedBecause}`);
    const result: Extract<QAResult, {
      ok: true;
    }> = {
      ok: true,
      body,
      model: answer.model,
      cached: answer.cached,
      tracing: tracingStatus(),
      citations,
      answerSource: "model",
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
    if (policy.keepGeneralAnswer(!!structured, route.reason) && earlyKey && managed)
      earlyQuestionAnswers.set(earlyKey, {
        result, files: questionInput.files,
        allFiles: [...allAnalysisFiles].sort(), manifests: [...manifestsByPath.values()], planningClass: route.planningClass,
        ...(structured ? { deterministicFallback: route.reason } : {})
      });
    console.log("[Q&A Metrics]", JSON.stringify({
      ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
      retrievalMs: tRetrieval - tServing, firstTokenMs, requestFirstTokenMs, totalMs: performance.now() - t0, earlyHit: false
    }));
    return result;
  }
  catch (error) {
    if (route.deterministic === "attempting")
      route.deterministic = observer.signal?.aborted ? "cancelled" : "failed";
    console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, ...route, totalMs: performance.now() - t0, failed: true, failedAt }));
    console.error(`Asking question on ${analysisId} failed:`, error);
    return { ok: false, error: messageOf(error) };
  }
}
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
