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
import { QaAnswerCache, earlyAnswerKey, digestQaInput, qaConfiguration } from "./qa-cache.ts";
import { traceable } from "langsmith/traceable";
import { traceConfig } from "../ai/client.ts";
import { structuredQuestion } from "../ai/planner.ts";
import { answerIndexedQuestion, type IndexedQuestionAnswer } from "../ai/deterministic.ts";
import { getFileContent } from "../content/read.ts";
import { resolveSymbols } from "../ir/convert.ts";
import {createSemanticRequest,semanticQueriesEnabled} from '../embeddings/query.ts';
import {queryEmbeddingProvider} from '../embeddings/query-owner.ts';
import {FUSION_POLICY} from '../ai/hybrid-fusion.ts';

const stableLookupFallbacks = new Set(["no-unique-match", "incomplete-index", "unsupported-resolved-version", "unsafe-fact", "lookup-too-large"]);

type EarlyAnswer = { result: Extract<QAResult, { ok: true }>; files: QuestionInput["files"];
  allFiles: string[]; manifests: ManifestFile[]; planningClass?: string; deterministicFallback?: string };
export const earlyQuestionAnswers = new QaAnswerCache<EarlyAnswer>();

export async function answerRepositoryQuestion(analysisId: string, question: string, expectedPublicationId?: string | null, observer: QAObserver & { onDelta?: (text: string) => void } = {}): Promise<QAResult> {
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
    if (!session.userId || !session.orgId) throw new Error("Sign in required");
    const assertCaller = async () => {
      observer.signal?.throwIfAborted();
      const current = await auth();
      if (current.userId !== session.userId || current.orgId !== session.orgId) throw new Error("Authorization changed");
      observer.signal?.throwIfAborted();
    };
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
    const routingStarted = performance.now();
    const structured = structuredQuestion(question);
    const semanticEnabled=semanticQueriesEnabled();
    if (structured) { route.selectedRoute = structured.kind; route.reason = "exact-question-form"; route.planningClass = "structured"; }
    metrics.routingMs = performance.now() - routingStarted;
    const validatedInputs = managed ? digestQaInput([managed.result, managed.modelRoles]) : undefined;
    const earlyKey = earlyAnswerKey(session.userId, publication, question, validatedInputs);
    const indexedKey = structured ? earlyAnswerKey(session.userId, publication, question, validatedInputs, undefined, `indexed:${structured.kind}`) : undefined;
    // This lookup stays inside a trace, after caller-authorized serving reads.
    const early = await traceable(async () => {
      if (!earlyKey || !managed) return undefined;
      const cacheStarted = performance.now();
      let key = earlyKey;
      let entry = indexedKey ? earlyQuestionAnswers.get(indexedKey) : undefined;
      if (entry) key = indexedKey!;
      else {
        entry = semanticEnabled?undefined:earlyQuestionAnswers.get(earlyKey);
        // A transient lookup failure must not hide a recovered deterministic
        // answer behind a model hit on the next request.
        if (structured && (!entry?.deterministicFallback || !stableLookupFallbacks.has(entry.deterministicFallback))) entry = undefined;
      }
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
        await assertCaller();
        route.planningClass = entry.planningClass ?? route.planningClass;
        return { ...entry.result, cached: true, citations, tracing: tracingStatus() };
      } catch {
        if (key) earlyQuestionAnswers.delete(key);
        observer.signal?.throwIfAborted();
        // A stale/unverifiable entry takes the normal fail-closed pipeline.
        return undefined;
      }
    }, traceConfig("answer-question-early-cache"))();
    if (early) {
      if (structured) route.deterministic = early.answerSource === "indexed" ? "cached-success" : "cached-fallback";
      console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
        totalMs: performance.now() - t0, earlyHit: true, retrievalPasses: 0 }));
      return early;
    }

    if (structured && managed) {
      route.deterministic = "attempting";
      failedAt = "deterministic";
      const started = performance.now();
      let answer: IndexedQuestionAnswer;
      let lookupReadFailed = false;
      try {
        answer = await answerIndexedQuestion(structured, { ...managed.result, relationships: managed.result.edges,
          symbols: structured.kind === "symbol" ? resolveSymbols(managed.result.symbols) : managed.result.symbols }, async path => {
          observer.signal?.throwIfAborted();
          const { data, error } = await withinQuestionPublication(db.from("files")
            .select("id,path,hash,lines,content_status").eq("analysis_id", analysisId), publication)
            .eq("path", path).is("skip_reason", null).maybeSingle();
          if (error) { lookupReadFailed = true; return null; }
          if (!data?.hash || data.content_status !== "stored" || !Number.isSafeInteger(data.lines) || data.lines! < 1) return null;
          observer.onActivity?.({ type: "reading", path });
          observer.signal?.throwIfAborted();
          const text = await getFileContent(db, data.id, { publication, expectedHash: data.hash });
          observer.signal?.throwIfAborted();
          if (text === null) return null;
          observer.onActivity?.({ type: "read", path });
          return { fileId: data.id, path: data.path, contentHash: data.hash, totalLines: data.lines!, text };
        }, observer.signal);
      } catch {
        observer.signal?.throwIfAborted();
        lookupReadFailed = true;
        answer = { ok: false, reason: "unverified-source" };
      }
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
          const result: Extract<QAResult, { ok: true }> = {
            ok: true, body: answer.body, model: "indexed repository facts", cached: false, answerSource: "indexed",
            tracing: tracingStatus(), citations,
            sourceIdentity: { revision: publication.revision, startedAt: publication.startedAt, finishedAt: publication.finishedAt },
            retrieval: { totalCharacters: answer.totalCharacters, files: answer.files, insufficientEvidence: false,
              coverage: { found: 0, partial: 0, unknown: 0 }, stoppedBecause: "structured-lookup", passes: 0 },
          };
          if (indexedKey) earlyQuestionAnswers.set(indexedKey, { result, files: answer.files, allFiles: [...paths].sort(), manifests: [], planningClass: route.planningClass });
          route.deterministic = "success";
          console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
            totalMs: performance.now() - t0, earlyHit: false }));
          return result;
        } catch {
          observer.signal?.throwIfAborted();
          route.reason = "citation-or-publication-check-failed";
        }
      } else route.reason = lookupReadFailed ? "lookup-read-failure" : answer.reason;
      route.deterministic = "fallback";
    } else if (structured) { route.deterministic = "fallback"; route.reason = "unmanaged-publication"; }

    // 1. Deterministic retrieval, then bounded targeted passes for any
    //    category the coverage evaluation could not establish. No model call.
    observer.onActivity?.({ type: "stage", stage: "searching" });
    failedAt = "retrieval";
    const evidenceLimits = computeEvidenceLimits({ model: MODELS.question }, trimmed);
    const semantic=semanticEnabled?createSemanticRequest(db,publication,trimmed,{
      provider:queryEmbeddingProvider,assertCaller,signal:observer.signal,
      metric:(name,value)=>{metrics[name]=(metrics[name]??0)+value;observer.onMetric?.(name,value);},
    }):undefined;
    const loop = await retrieveWithCoverageLoop(db, analysisId, trimmed, {
      model: MODELS.question,
      // Leave room for original line prefixes in the formatted evidence.
      maxCharacters: Math.floor(evidenceLimits.maxCharacters * 0.8),
      maxTokens: Math.floor(evidenceLimits.maxTokens * 0.75),
    }, { publication, semantics, semantic, observer: { ...observer, onMetric: (name, value) => { metrics[name] = value; observer.onMetric?.(name, value); } },
      validatedScope: validatedInputs ? digestQaInput([session.userId, publication.organizationId, validatedInputs]) : undefined });
    const retrieved = loop.result;
    route.evidenceOutcome = retrieved.insufficientEvidence ? "insufficient" : "available";
    if (!structured && ["trace-flow", "diagnose-behavior", "explain-architecture"].includes(retrieved.plan.intent)) route.planningClass = "investigation";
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
      console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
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
      // Enabled retrieval deliberately bypasses model caches: unavailable or
      // transient lexical fallback must not suppress a later ready hybrid run.
      cache:semanticEnabled?{read:async()=>null,write:async()=>{},delete:async()=>{}}:cache,
      onTiming: timing,
      signal: observer.signal,
      onDelta: observer.onDelta ? text => {
        firstTokenMs ??= Math.round(performance.now() - tLlm);
        requestFirstTokenMs ??= Math.round(performance.now() - t0);
        observer.onDelta?.(text);
      } : undefined,
      onStage: stage => { if (stage === "generating") metrics.providerCalls++; failedAt = stage === "generating" ? "provider" : "verification"; observer.onActivity?.({ type: "stage", stage }); },
      allAnalysisFiles,
      manifestsByPath,
      analysisId,
      cacheScope: [
        earlyKey ?? digestQaInput([qaConfiguration(), "model"]),
        ...(semanticEnabled?['semantic-enabled',FUSION_POLICY]:[]),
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

    console.log(
      `[Q&A Timing] analysisId=${analysisId} pinMs=${Math.round(tPin - t0)} servingMs=${Math.round(tServing - tPin)} retrievalMs=${Math.round(tRetrieval - tServing)} prepareMs=${Math.round(tLlm - tRetrieval)} answerMs=${Math.round(tLlmEnd - tLlm)} firstTokenMs=${firstTokenMs ?? "n/a"} cached=${answer.cached} totalMs=${Math.round(tTotal - t0)} retrievedFiles=${retrieved.files.length} insufficientEvidence=${retrieved.insufficientEvidence} passes=${loop.passes.length} stop=${loop.stoppedBecause}`,
    );

    const result: Extract<QAResult, { ok: true }> = {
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
    if (!semanticEnabled && earlyKey && managed && (!structured || stableLookupFallbacks.has(route.reason))) earlyQuestionAnswers.set(earlyKey, { result, files: questionInput.files,
      allFiles: [...allAnalysisFiles].sort(), manifests: [...manifestsByPath.values()], planningClass: route.planningClass,
      ...(structured ? { deterministicFallback: route.reason } : {}) });
    console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, ...route, pinMs: tPin - t0, servingMs: tServing - tPin,
      retrievalMs: tRetrieval - tServing, firstTokenMs, requestFirstTokenMs, totalMs: performance.now() - t0, earlyHit: false }));
    return result;
  } catch (error) {
    if (route.deterministic === "attempting") route.deterministic = observer.signal?.aborted ? "cancelled" : "failed";
    console.log("[Q&A Metrics]", JSON.stringify({ ...metrics, ...route, totalMs: performance.now() - t0, failed: true, failedAt }));
    console.error(`Asking question on ${analysisId} failed:`, error);
    return { ok: false, error: messageOf(error) };
  }
}


function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
