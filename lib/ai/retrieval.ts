import { createHash } from 'node:crypto';
import type { BackfillDeps } from '../content/read.ts';
import type { SemanticRequest } from '../embeddings/query.ts';
import type { QAObserver } from '../qa/progress.ts';
import type { RetrievalTraceStage } from '../qa/retrieval-trace.ts';
import type { SemanticFactsV1 } from '../semantic/types.ts';
import { estimateCodeTokens } from './budget.ts';
import { planQuestion } from './planner.ts';
import { discoverCandidates } from './retrieval-discovery.ts';
import { selectEvidence } from './retrieval-evidence.ts';
import { expandCandidates } from './retrieval-expansion.ts';
import { DEFAULT_BUDGET, type Db, type RetrievalBudget, type RetrievalResult, type TargetWindow } from './retrieval-model.ts';
import { extractQueryTokens } from './retrieval-query.ts';
import { createRetrievalSnapshot, createRetrievalSource, type ScopedAnalysisReader } from './retrieval-source.ts';
import { effectiveScore, mergeCandidateWindows, servingPriority } from './retrieval-windows.ts';
export async function retrieveGroundedContext(db: Db, analysisId: string, rawQuery: string, budget: RetrievalBudget = {}, conceptIndex?: import("./concepts/index.ts").ConceptIndex | null,
  /**
   * Backfill dependencies for the window reads. An `absent` row's verified
   * content may still be served (and the row flipped to `stored`) through
   * this read; production uses the defaults (admin writer, commit-pinned
   * fetch, process cache). Tests inject a stub; every existing caller keeps
   * today's behavior untouched.
   */
  backfillDeps: BackfillDeps = {}, semantics?: SemanticFactsV1, observer: QAObserver = {}, snapshot?: ReturnType<typeof createRetrievalSnapshot>, semantic?: SemanticRequest, reader?: ScopedAnalysisReader): Promise<RetrievalResult> {
  const trace = (stage: RetrievalTraceStage, candidates: readonly (TargetWindow & {
    text?: string;
  })[], reason?: string) => {
    if (!observer.onRetrievalTrace)
      return;
    observer.onRetrievalTrace({
      stage, queryId: createHash('sha256').update(rawQuery).digest('hex'), reason,
      candidates: candidates.map((w, i) => ({
        fileId: w.fileId, path: w.path, contentHash: w.contentHash, startLine: w.startLine, endLine: w.endLine,
        rank: i + 1, score: w.score, effectiveScore: effectiveScore(w), fusionRank: w.fusionRank, semanticCore: w.semanticCore, coreStart: w.coreStart, coreEnd: w.coreEnd, exactAnchor: w.exactAnchor,
        strategies: w.strategies, semanticOccurrences: w.semanticOccurrences,
        ...(w.text !== undefined ? { characters: w.text.length, tokens: estimateCodeTokens(w.text) } : {})
      }))
    });
  };
  const source = reader ?? createRetrievalSource(db, analysisId, backfillDeps, observer, snapshot);
  if (source.scope.analysisId !== analysisId) {
    throw new Error('ScopedAnalysisReader analysisId mismatch');
  }
  const tokens = extractQueryTokens(rawQuery);
  const plan = planQuestion(rawQuery, conceptIndex ?? undefined);
  if (tokens.length === 0) {
    return {
      analysisId,
      query: rawQuery,
      tokens: [],
      plan,
      windows: [],
      files: [],
      totalCharacters: 0,
      totalTokens: 0,
      renderedCharacters: 0,
      insufficientEvidence: true,
    };
  }
  const query = { analysisId, rawQuery, tokens, plan };
  const { fileMap, seedWindows, apiBlockByPath, hasExplicitFileMatch } = await discoverCandidates(query, budget, source, semantics, observer, trace, semantic);
  if (fileMap.size === 0 || seedWindows.length === 0)
    return { analysisId, query: rawQuery, tokens, plan, windows: [], files: [], totalCharacters: 0, insufficientEvidence: true };
  const allWindows = await expandCandidates(query, seedWindows, fileMap, { ...DEFAULT_BUDGET, ...budget }, source, observer);
  trace('expanded', allWindows);
  const mergedWindows = mergeCandidateWindows(allWindows);
  trace('merged', mergedWindows);
  mergedWindows.sort(servingPriority);
  return selectEvidence(db, query, budget, source, { mergedWindows, apiBlockByPath, hasExplicitFileMatch }, trace);
}
export { deriveReferences, MAX_DERIVED_WINDOWS, MAX_TRANSITIVE_WINDOWS, specifierCandidates } from './retrieval-expansion.ts';
export type { DerivedReference } from './retrieval-expansion.ts';
export { computeEvidenceLimits, DEFAULT_BUDGET, formatApiSurfaceFor, formatRetrievedContext } from './retrieval-model.ts';
export type { CoreRetrievalBudget, Db, RetrievalBudget, RetrievalResult, RetrievedWindow, SemanticOccurrenceReference, TargetWindow } from './retrieval-model.ts';
export { extractQueryTokens, identifierSubtokens, isOnboardingQuery, KIND_PENALTY, qualifiedTokenParts, sameFamily, tokenVariants } from './retrieval-query.ts';
export type { TokenVariant } from './retrieval-query.ts';
export { createRetrievalSnapshot } from './retrieval-source.ts';
export { effectiveScore, mergeCandidateWindows, supportFilePenalty } from './retrieval-windows.ts';
