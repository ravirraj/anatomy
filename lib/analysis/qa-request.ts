import type { QAResult } from "@/app/(workspace)/analyses/[id]/actions";
import type { ManifestFile } from "@/lib/ai/citations";
import { tracingStatus } from "@/lib/ai/client";
import type { QuestionInput } from "@/lib/ai/prompts";
import { answerQuestion, verifySavedQuestionAnswer } from "@/lib/ai/tasks";
import { allowedAnalysisPaths } from "@/lib/analysis/context";
import { checkQuestionFiles, checkQuestionPublication, withinQuestionPublication } from "@/lib/analysis/question-publication";
import { loadServingAnalysis, servingPublicationCache, type ServingSnapshot } from "@/lib/analysis/serving";
import type { QAObserver } from "@/lib/qa/progress";
import { traceable } from "langsmith/traceable";
import "server-only";
import { traceConfig } from "../ai/client.ts";
import { answerIndexedQuestion, type IndexedQuestionAnswer } from "../ai/deterministic.ts";
import { structuredQuestion } from "../ai/planner.ts";
import { getFileContent } from "../content/read.ts";
import { resolveSymbols } from "../ir/convert.ts";
import { QaAnswerCache, digestQaInput, earlyAnswerKey } from "./qa-cache.ts";
import type { CoverageEvaluation } from '../ai/coverage.ts';
import type { Db, RetrievalResult } from '../ai/retrieval.ts';
import { supportFilePenalty } from '../ai/retrieval-windows.ts';
import type { QuestionPublication } from './question-publication.ts';
const stableLookupFallbacks = new Set(["no-unique-match", "incomplete-index", "unsupported-resolved-version", "unsafe-fact", "lookup-too-large"]);
type EarlyAnswer = {
  result: Extract<QAResult, {
    ok: true;
  }>;
  files: QuestionInput["files"];
  allFiles: string[];
  manifests: ManifestFile[];
  planningClass?: string;
  deterministicFallback?: string;
};
export const earlyQuestionAnswers = new QaAnswerCache<EarlyAnswer>();
type QuestionScope = {
  analysisId: string;
  db: Db;
  publication: QuestionPublication;
  initialSnapshot?: ServingSnapshot;
  assertCaller: () => Promise<void>;
  observer: QAObserver;
};
type Managed = Awaited<ReturnType<typeof loadServingAnalysis>>;
type Timing = (name: string, ms: number) => void;
/** Request-local routing policy. Indexed facts always retain their cache path. */
export function questionRequestPolicy(semanticEnabled: boolean) {
  return {
    semanticEnabled,
    generationCache: (cache: Parameters<typeof answerQuestion>[1]['cache']) => semanticEnabled ? { read: async () => null, write: async () => { }, delete: async () => { } } : cache,
    keepGeneralAnswer: (structured: boolean, reason: string) => !semanticEnabled && (!structured || stableLookupFallbacks.has(reason)),
  };
}
export async function resolveEarlyAnswer(scope: QuestionScope, input: {
  earlyKey: ReturnType<typeof earlyAnswerKey>;
  indexedKey: ReturnType<typeof earlyAnswerKey>;
  managed: Managed | undefined;
  validatedInputs: string | undefined;
  structured: boolean;
  semanticEnabled: boolean;
}, timing: Timing, route: {
  planningClass: string;
}) {
  const { analysisId, db, publication, assertCaller, observer } = scope;
  const { earlyKey, indexedKey, managed, validatedInputs, structured, semanticEnabled } = input;
  return await traceable(async () => {
    if (!earlyKey || !managed)
      return undefined;
    const cacheStarted = performance.now();
    let key = earlyKey;
    let entry = indexedKey ? earlyQuestionAnswers.get(indexedKey) : undefined;
    if (entry)
      key = indexedKey!;
    else {
      entry = semanticEnabled ? undefined : earlyQuestionAnswers.get(earlyKey);
      // A transient lookup failure must not hide a recovered deterministic
      // answer behind a model hit on the next request.
      if (structured && (!entry?.deterministicFallback || !stableLookupFallbacks.has(entry.deterministicFallback)))
        entry = undefined;
    }
    timing("cacheMs", performance.now() - cacheStarted);
    if (!entry)
      return undefined;
    try {
      observer.signal?.throwIfAborted();
      const paths = await allowedAnalysisPaths(db, analysisId, publication);
      if (digestQaInput([...paths].sort()) !== digestQaInput(entry.allFiles))
        throw new Error("Evidence eligibility changed");
      if (entry.manifests.length) {
        const { data, error } = await withinQuestionPublication(db.from("files").select("path,content_status")
          .eq("analysis_id", analysisId), publication).in("path", entry.manifests.map(m => m.path));
        if (error)
          throw new Error("Manifest eligibility unavailable");
        const statuses = new Map((data ?? []).map(row => [row.path, row.content_status]));
        if (entry.manifests.some(m => (statuses.get(m.path) ?? "absent") !== m.content_status))
          throw new Error("Manifest eligibility changed");
      }
      const verifyStarted = performance.now();
      const citations = verifySavedQuestionAnswer(entry.result.body, entry.files, {
        allAnalysisFiles: paths, manifestsByPath: new Map(entry.manifests.map(m => [m.path, m])), analysisId,
      });
      timing("verificationMs", performance.now() - verifyStarted);
      // Re-read annotations and authenticated serving eligibility, even on a hit.
      const current = await loadServingAnalysis(db, { ...publication, kind: "managed", publicationId: publication.publicationId! }, {
        includeSemantics: true,
        cache: servingPublicationCache,
        ...(scope.initialSnapshot ? { initialSnapshot: scope.initialSnapshot } : {}),
      });
      if (digestQaInput([current.result, current.modelRoles]) !== validatedInputs)
        throw new Error("Annotations changed");
      await checkQuestionFiles(db, publication, entry.result.retrieval.files);
      await checkQuestionPublication(db, publication);
      await assertCaller();
      route.planningClass = entry.planningClass ?? route.planningClass;
      return { ...entry.result, cached: true, citations, tracing: tracingStatus() };
    }
    catch {
      if (key)
        earlyQuestionAnswers.delete(key);
      observer.signal?.throwIfAborted();
      // A stale/unverifiable entry takes the normal fail-closed pipeline.
      return undefined;
    }
  }, traceConfig("answer-question-early-cache"))();
}
/** Lookup only; the caller retains final verification and cache-write ordering. */
export async function lookupIndexedQuestion(scope: QuestionScope, structured: NonNullable<ReturnType<typeof structuredQuestion>>, managed: Managed) {
  const { analysisId, db, publication, observer } = scope;
  let answer: IndexedQuestionAnswer;
  let lookupReadFailed = false;
  try {
    answer = await answerIndexedQuestion(structured, {
      ...managed.result, relationships: managed.result.edges,
      symbols: structured.kind === "symbol" ? resolveSymbols(managed.result.symbols) : managed.result.symbols
    }, async (path) => {
      observer.signal?.throwIfAborted();
      const { data, error } = await withinQuestionPublication(db.from("files")
        .select("id,path,hash,lines,content_status").eq("analysis_id", analysisId), publication)
        .eq("path", path).is("skip_reason", null).maybeSingle();
      if (error) {
        lookupReadFailed = true;
        return null;
      }
      if (!data?.hash || data.content_status !== "stored" || !Number.isSafeInteger(data.lines) || data.lines! < 1)
        return null;
      observer.onActivity?.({ type: "reading", path });
      observer.signal?.throwIfAborted();
      const text = await getFileContent(db, data.id, { publication, expectedHash: data.hash });
      observer.signal?.throwIfAborted();
      if (text === null)
        return null;
      observer.onActivity?.({ type: "read", path });
      return { fileId: data.id, path: data.path, contentHash: data.hash, totalLines: data.lines!, text };
    }, observer.signal);
  }
  catch {
    observer.signal?.throwIfAborted();
    lookupReadFailed = true;
    answer = { ok: false, reason: "unverified-source" };
  }
  return { answer, lookupReadFailed };
}
export function groundedQuestionInput(question: string, contextText: string, retrieved: RetrievalResult, coverage: CoverageEvaluation): QuestionInput {
  // Coverage -> synthesis-friendly layer lists (concept-agnostic union).
  // Distinguish implementation evidence from test/support-only vocabulary hits.
  const coverageLayers = { verified: new Set<string>(), partial: new Set<string>(), unknown: new Set<string>() };
  const hasImplEvidence = (evidence: { path: string }[]) =>
    evidence.length > 0
      ? evidence.some((ev) => supportFilePenalty(ev.path) === 0)
      : retrieved.windows.some((w) => supportFilePenalty(w.path) === 0);
  for (const concept of coverage.concepts) {
    for (const cat of concept.categories) {
      if (cat.status === "found" && hasImplEvidence(cat.evidence))
        coverageLayers.verified.add(cat.category);
      else if (cat.status === "found" || cat.status === "partial")
        coverageLayers.partial.add(cat.category);
      else
        coverageLayers.unknown.add(cat.category);
    }
  }
  // A layer is only "unknown" if no concept verified or partially found it.
  for (const layer of coverageLayers.verified)
    coverageLayers.partial.delete(layer);
  for (const layer of coverageLayers.verified)
    coverageLayers.unknown.delete(layer);
  for (const layer of coverageLayers.partial)
    coverageLayers.unknown.delete(layer);
  return {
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
      unknownNote: coverage.unknownNote,
    },
    insufficientEvidence: retrieved.insufficientEvidence,
  };
}
