import type { SemanticOccurrenceReference, TargetWindow } from '../ai/retrieval-model.ts';
/** Opt-in server diagnostics. Candidate provenance is not citation authority. */
export type RetrievalTraceStage = 'lexical' | 'admitted' | 'fused' | 'expanded' | 'merged' | 'ordered' | 'costed' | 'served' | 'rejected' | 'final' | 'coverage-initial' | 'coverage-pass' | 'coverage-final';
export type RetrievalTraceCandidate = {
  fileId: string;
  path: string;
  contentHash: string;
  startLine: number;
  endLine: number;
  rank: number;
  score: number;
  effectiveScore?: number;
  fusionRank?: number;
  semanticCore?: TargetWindow['semanticCore'];
  coreStart?: number;
  coreEnd?: number;
  exactAnchor?: boolean;
  strategies?: string[];
  semanticOccurrences?: SemanticOccurrenceReference[];
  characters?: number;
  tokens?: number;
};
export type RetrievalTraceEvent = {
  stage: RetrievalTraceStage;
  queryId: string;
  candidates: readonly RetrievalTraceCandidate[];
  reason?: string;
};
