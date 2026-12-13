import { createHash } from 'node:crypto';
import { readComplete } from "../analysis/load.ts";
import { withinQuestionPublication, type QuestionPublication } from "../analysis/question-publication.ts";
import type { BackfillDeps } from "../content/read.ts";
import type { SemanticRequest } from '../embeddings/query.ts';
import type { QAObserver } from "../qa/progress.ts";
import type { RetrievalTraceStage } from "../qa/retrieval-trace.ts";
import type { SemanticFactsV1 } from "../semantic/types.ts";
import { collectFocusedEvidence, createCoveragePolicy, mergeIterationWindows, missingCategories, windowServingCost } from './retrieval-coverage.ts';
import { mapSymbolCandidateRow } from "./retrieval-model.ts";
export { CATEGORY_QUERY_WORDS, mergeIterationWindows, windowAffiliation } from './retrieval-coverage.ts';
/**
 * Bounded iterative retrieval (Phase 6 of the coverage-driven Q&A plan).
 * Runs the existing deterministic retrieval pipeline, evaluates coverage
 * (lib/ai/coverage.ts) and, while the plan's expected evidence is not yet
 * established, performs targeted retrieval passes for the missing
 * (partial/unknown) categories — using the same indexed data and
 * relationship machinery, never an LLM.
 *
 * Guarantees:
 *  - Duplicate-free merging: exact or overlapping ranges skip; per-file
 *    window cap and global caps hold; existing stronger (or protected)
 *    evidence is never displaced by weaker targeted candidates. Weaker
 *    evidence moves out only through an atomic, simulate-then-commit
 *    replacement that leaves the package untouched when infeasible.
 *  - The 16-file / 28k-character budget and the per-file window cap stay
 *    intact across all passes, including the window headers and line-1
 *    `[API surface]` appendices the final prompt renders.
 *  - At most `maxPasses` (default 3) additional retrieval passes; stops
 *    early on sufficient coverage, on missing useful candidates, or on an
 *    exhausted budget. "unknown" is treated as unproven, never as
 *    nonexistence: it merely feeds the next targeted pass.
 *  - Provenance and content hashes of every window flow through unchanged
 *    (citation verification downstream is untouched).
 *  - Direct single-pass behaviour is unchanged: with no missing categories
 *    the loop performs exactly one retrieval call and returns its result.
 */
import { estimateCodeTokens } from "./budget.ts";
import { buildConceptIndexForAnalysis } from "./concepts/loader.ts";
import type { ConceptIndex } from "./concepts/types.ts";
import { type CoverageEvaluation } from "./coverage.ts";
import { DEFAULT_BUDGET, computeEvidenceLimits, createRetrievalSnapshot, formatApiSurfaceFor, retrieveGroundedContext, type Db, type RetrievalBudget, type RetrievalResult, type RetrievedWindow } from "./retrieval.ts";
export type RetrievalLoopBudget = RetrievalBudget & {
  /**
   * Maximum number of ADDITIONAL retrieval passes after the first one.
   */
  maxPasses?: number;
  /**
   * Minimum candidate window score for a NEW file to enter the package;
   * lower-ranked relationship-only evidence may never displace or pad
   * stronger direct evidence when the file budget is contested.
   */
  scoreFloor?: number;
  /**
   * Use repository-derived concept discovery (buildConceptIndex) instead of
   * the hardcoded CONCEPT_CATEGORIES vocabulary. Defaults to true in production.
   * Tests of the lexical fallback path may set this to false.
   */
  adaptive?: boolean;
  /**
   * A pre-built ConceptIndex. When provided, the loop skips loading one.
   */
  conceptIndex?: ConceptIndex | null;
};
const DEFAULT_LOOP: Required<Pick<RetrievalLoopBudget, "maxPasses" | "scoreFloor">> = {
  maxPasses: 3,
  scoreFloor: 50,
};
/** Category vocabulary that drives the focused retrieval queries. Planner
 * categories (plural) and adaptive coverage categories (raw role ids from the
 * concept index) both land here. Role ids without an entry still fall back to
 * the raw category name, so unknown future roles keep working. */
export type IterationPass = {
  pass: number;
  /** The focused retrieval queries issued for the still-missing categories. */
  queries: string[];
  categories: string[];
  addedWindows: number;
  addedFiles: number;
  /** Existing files displaced by strictly stronger targeted evidence. */
  replacedFiles: number;
  ms: number;
  // ── Phase 3B.2 trace (additive, optional; evaluation-only consumers) ────────
  /** Candidates that entered the merge's fold loop this pass. */
  candidatesConsidered?: number;
  /** Candidates skipped because an identical/overlapping slice was already
   * served ("already covered" — never restamped, never counted as additions). */
  rejectedOverlap?: number;
  /** Candidates skipped by the per-file window cap. */
  rejectedPerFileCap?: number;
  /** New-file candidates rejected by the score floor (quality rejection —
   * deliberately NOT a budget rejection; see the 3B.2 stop-reason fix). */
  rejectedQuality?: number;
  /** Candidates rejected by a genuine budget or cap limit: file cap after a
   * failed replacement, character/token overflow (including truncation
   * failures). A pass whose only rejections are quality ones must NOT read
   * as budget exhaustion. */
  rejectedBudget?: number;
  /** Actual post-pass window state (the merge's adopted result). Historical
   * snapshots; windows later replaced or removed do not appear here.
   * Batch 3: snapshots carry the window's strategy list and reason when the
   * window has them, so a diagnostic can attribute strategies to files that
   * were later displaced. Evaluation-only; additive and optional. */
  windowsAfterPass?: {
    fileId: string;
    path: string;
    startLine: number;
    endLine: number;
    strategies?: string[];
    reason?: string;
  }[];
  /** Enforced-ledger figures immediately before the merge. */
  charactersBefore?: number;
  renderedCharactersBefore?: number;
  tokensBefore?: number;
  /** Enforced-ledger figures immediately after the merge (before → after
   * deltas and the remaining budget are derived from these pairs). */
  charactersAfter?: number;
  renderedCharactersAfter?: number;
  tokensAfter?: number;
  /** Served cost released by committed replacements (removed windows'
   * header/appendix-inclusive figures). */
  replacedCharacters?: number;
  replacedTokens?: number;
  /** Remaining evidence budget after the pass: limits minus the after figures. */
  remainingCharacters?: number;
  remainingTokens?: number;
  /** Full candidate funnel (3B.2): focusedWindowsSeen = affiliationRejected +
   * intraPassDuplicates + candidatesCollected; collected candidates then flow
   * into `candidatesConsidered` at the merge. */
  focusedWindowsSeen?: number;
  affiliationRejected?: number;
  intraPassDuplicates?: number;
  candidatesCollected?: number;
  // ── Phase 4 Batch 3 trace (additive, optional; evaluation-only) ─────────────
  /** Distinct file paths seen across this pass's focused retrievals, before
   * the affiliation gate (the `affiliationRejected` windows' files included).
   * Sorted alphabetically; evaluation-only — selection never reads it. */
  candidateFilesSeen?: string[];
  /** Distinct file paths among candidates the affiliation gate collected,
   * before the merge (the merge's candidate set). Sorted alphabetically;
   * evaluation-only. */
  collectedCandidateFiles?: string[];
};
/** Per-window pass attribution from actual loop merge events (Phase 3B.2).
 * `originPass` 0 = the base retrieval; k = the targeted pass whose merge
 * first contributed the window. Overlap-skipped candidates are never
 * restamped; replaced/removed windows drop out of the ledger with the state
 * they were removed from, so the ledger always mirrors the final retained
 * window set. Evaluation-specific (gold-free); additive and optional. */
export type WindowProvenanceEntry = {
  fileId: string;
  path: string;
  startLine: number;
  endLine: number;
  originPass: number;
};
export type IterativeRetrievalResult = {
  /** The final merged evidence package (itself a RetrievalResult). */
  result: RetrievalResult;
  /** Coverage evaluation of the final package against the base plan. */
  coverage: CoverageEvaluation;
  passes: IterationPass[];
  stoppedBecause: "sufficient-coverage" | "no-candidates" | "max-passes" | "budget-exhausted"
  /** An explicitly-named file anchors the question; leftover self-named
   * (out-of-vocabulary) concepts are left honestly unknown instead of
   * drilling broad path noise (Phase 1D, V10). */
  | "explicit-anchor";
  totalMs: number;
  // ── Phase 3B.2 trace (additive, optional; evaluation-only consumers) ────────
  /** The pass-0 window state the loop started from (base retrieval output,
   * minimal descriptors plus — Batch 3 — each window's strategy list and
   * reason when present, so anchor classification reads base windows only).
   * Absent only for hand-constructed results. */
  initialWindows?: {
    fileId: string;
    path: string;
    startLine: number;
    endLine: number;
    strategies?: string[];
    reason?: string;
  }[];
  /** Final retained-window pass attribution; always mirrors
   * `result.windows` (same set, keyed by fileId + line range). */
  windowProvenance?: WindowProvenanceEntry[];
};
export async function retrieveWithCoverageLoop(db: Db, analysisId: string, rawQuery: string, budget: RetrievalLoopBudget = {}, context?: {
  observer?: QAObserver;
  publication: QuestionPublication;
  semantics?: SemanticFactsV1;
  backfill?: Omit<BackfillDeps, "publication">;
  validatedScope?: string;
  semantic?: SemanticRequest;
}): Promise<IterativeRetrievalResult> {
  const publication = context?.publication;
  const backfill = { ...context?.backfill, publication };
  const snapshot = createRetrievalSnapshot(db, analysisId, publication);
  const startedAt = performance.now();
  const { maxPasses, scoreFloor, adaptive, conceptIndex: providedIndex, ...retrievalBudget } = budget;
  const useAdaptive = adaptive !== false;
  const config = {
    maxPasses: maxPasses ?? DEFAULT_LOOP.maxPasses,
    scoreFloor: scoreFloor ?? DEFAULT_LOOP.scoreFloor,
  };
  // Build the repository-derived concept index once (Phase 1 integration).
  let conceptIndex: ConceptIndex | null = null;
  const conceptStarted = performance.now();
  if (useAdaptive) {
    if (providedIndex !== undefined) {
      conceptIndex = providedIndex ?? null;
    }
    else {
      try {
        conceptIndex = await buildConceptIndexForAnalysis(db, analysisId, publication, context?.validatedScope);
      }
      catch {
        conceptIndex = null;
      }
    }
  }
  context?.observer?.onMetric?.("conceptMs", performance.now() - conceptStarted);
  // Pass 0: the unchanged deterministic pipeline, now concept-aware.
  const base = await retrieveGroundedContext(db, analysisId, rawQuery, retrievalBudget, conceptIndex, backfill, context?.semantics, context?.observer, snapshot, context?.semantic);
  const traceCoverage = (stage: RetrievalTraceStage, list: readonly RetrievedWindow[], reason?: string) => {
    if (!context?.observer?.onRetrievalTrace)
      return;
    context.observer.onRetrievalTrace({
      stage, reason, queryId: createHash('sha256').update(rawQuery).digest('hex'),
      candidates: list.map((w, i) => ({
        fileId: w.fileId, path: w.path, contentHash: w.contentHash, startLine: w.startLine, endLine: w.endLine,
        rank: i + 1, score: w.score, strategies: w.strategies, characters: w.text.length, tokens: estimateCodeTokens(w.text), semanticOccurrences: w.semanticOccurrences
      }))
    });
  };
  traceCoverage('coverage-initial', base.windows);
  let windows: RetrievedWindow[] = [...base.windows];
  let totalCharacters = base.totalCharacters;
  // Phase 3B.2 trace: pass-0 window attribution and the stable window
  // identity (fileId + line range) the merge events update. Provenance is
  // maintained from actual merge events only: overlap-skipped candidates are
  // never restamped, and a committed replacement rebuilds the ledger from the
  // adopted state so removed windows drop out together with their origin.
  const windowKeyOf = (w: {
    fileId: string;
    startLine: number;
    endLine: number;
  }): string => `${w.fileId}#${w.startLine}-${w.endLine}`;
  let provenance = new Map<string, WindowProvenanceEntry>(base.windows.map((w) => [
    windowKeyOf(w),
    { fileId: w.fileId, path: w.path, startLine: w.startLine, endLine: w.endLine, originPass: 0 },
  ]));
  const minimalWindows = (list: RetrievedWindow[]) => list.map((w) => ({
    fileId: w.fileId,
    path: w.path,
    startLine: w.startLine,
    endLine: w.endLine,
    // Batch 3 diagnostic passthrough: strategy list and reason when the
    // window carries them (served windows do; hand-built ones may not).
    ...(w.strategies ? { strategies: w.strategies } : {}),
    ...(w.reason ? { reason: w.reason } : {}),
  }));
  // Symbol knowledge for appendix accounting: every retrieval pass (base and
  // focused alike) loads the symbol rows of the files it served, and
  // `formatRetrievedContext` attaches the same `[API surface]` text under
  // every line-1 window whose file has exported symbols in the final result.
  // Keep the best-known rows per path so the merge can reserve exactly what
  // the final prompt will render. Base rows win: rows for an already-served
  // file are identical in every later load, so the first entry is kept and
  // no appendix is ever counted twice.
  const symbolKnowledge = new Map<string, NonNullable<RetrievalResult["symbols"]>>();
  for (const sym of base.symbols ?? []) {
    const list = symbolKnowledge.get(sym.path) ?? [];
    list.push(sym);
    symbolKnowledge.set(sym.path, list);
  }
  const appendixOf = (w: {
    path: string;
    omitApiSurface?: boolean;
  }): {
    chars: number;
    tokens: number;
  } => {
    const syms = w.omitApiSurface ? undefined : symbolKnowledge.get(w.path);
    if (!syms || syms.length === 0)
      return { chars: 0, tokens: 0 };
    const block = formatApiSurfaceFor(syms);
    return block ? { chars: block.length, tokens: estimateCodeTokens(block) } : { chars: 0, tokens: 0 };
  };
  let totalTokens = base.totalTokens
    ?? [...base.windows].reduce((acc, w) => acc + windowServingCost(w).tokens + appendixOf(w).tokens, 0);
  // Enforced as-served character ledger (headers + line-1 appendices), the
  // exact figure the base pipeline finished counting; threaded through every
  // merge pass so no appendix cost already paid for is counted twice.
  let renderedCharacters: number | undefined = base.renderedCharacters ?? undefined;
  let symbolsState: RetrievalResult["symbols"] = base.symbols ?? [];
  let symbolsStale = false;
  // Single unified evidence budget: Pass 0, iterative passes, packaging, and API surface share one allocation.
  const retrievalLimits = computeEvidenceLimits(retrievalBudget, rawQuery, base.packaging ?? "");
  const pkgChars = base.packaging ? base.packaging.length : 0;
  const pkgTokens = base.packaging ? estimateCodeTokens(base.packaging) : 0;
  const availableCodeChars = retrievalLimits.maxCharacters;
  const availableCodeTokens = retrievalLimits.maxTokens;
  const limits = {
    maxFiles: retrievalBudget.maxFiles ?? DEFAULT_BUDGET.maxFiles,
    maxWindowsPerFile: retrievalBudget.maxWindowsPerFile ?? DEFAULT_BUDGET.maxWindowsPerFile,
    maxCharacters: availableCodeChars,
    maxTokens: availableCodeTokens,
    scoreFloor: config.scoreFloor,
  };
  const { evaluateCurrent, affiliate, useAdaptiveCoverage } = createCoveragePolicy(base, conceptIndex);
  let coverage = evaluateCurrent(base);
  const buildResult = (): RetrievalResult => {
    traceCoverage('coverage-final', windows);
    return ({
      analysisId: base.analysisId,
      query: base.query,
      tokens: base.tokens,
      plan: base.plan,
      windows: [...windows],
      files: [...new Set(windows.map((w) => w.fileId))].map((fileId) => {
        const first = windows.find((w) => w.fileId === fileId)!;
        return {
          fileId,
          path: first.path,
          contentHash: first.contentHash,
          totalLines: first.totalLines,
          windows: windows
            .filter((w) => w.fileId === fileId)
            .map((w) => ({ startLine: w.startLine, endLine: w.endLine })),
        };
      }),
      symbols: symbolsState,
      totalCharacters,
      totalTokens,
      ...(renderedCharacters !== undefined ? { renderedCharacters } : {}),
      insufficientEvidence: windows.length === 0 && !base.packaging,
      // Packaging evidence is query-level, not window-level: it does not change
      // as the loop adds windows, so it is carried through unchanged.
      ...(base.packaging ? { packaging: base.packaging } : {}),
      ...(base.manifests ? { manifests: base.manifests } : {}),
    });
  };
  const passes: IterationPass[] = [];
  let stoppedBecause: IterativeRetrievalResult["stoppedBecause"] = "max-passes";
  // Phase 1D (V10): when pass 0 already served a file the question names
  // outright ("file explicitly named in query"), the question's target is
  // explicit and the named file is the scope. Leftover missing categories —
  // self-named oov concepts (structural tokens the planner extracted from
  // the named path itself, e.g. "package" from package.json) as much as
  // planner/adaptive category pairs — must not be punched into the
  // repository: their focused queries match broad path or glossary noise
  // rather than anything scoped to the question, and the honest outcome —
  // the named file, plus unknown for every coverage claim the package
  // cannot establish — is already on the table. Drill widening resumes for
  // questions that do not name a file.
  const explicitAnchor = base.windows.some((w) => w.reason.startsWith("file explicitly named in query"));
  if (missingCategories(coverage).length === 0) {
    return {
      result: buildResult(),
      coverage,
      passes,
      stoppedBecause: "sufficient-coverage",
      totalMs: Math.round(performance.now() - startedAt),
      initialWindows: minimalWindows(base.windows),
      windowProvenance: [...provenance.values()],
    };
  }
  for (let pass = 1;pass <= config.maxPasses;pass += 1) {
    const missing = missingCategories(coverage);
    // (V10) An explicit anchor holds the question and its named file: no
    // speculative drills of any kind. Coverage keeps reporting every
    // unestablished claim as unknown; nothing new goes into the package.
    if (explicitAnchor) {
      stoppedBecause = missing.length > 0 ? "explicit-anchor" : "sufficient-coverage";
      break;
    }
    if (missing.length === 0) {
      stoppedBecause = "sufficient-coverage";
      break;
    }
    const pairs = missing.slice(0, 2);
    const passStartedAt = performance.now();
    const { queries, candidates, focusedSeenPaths, focusedWindowsSeen, affiliationRejected, intraPassDuplicates } = await collectFocusedEvidence(pairs, query => retrieveGroundedContext(db, analysisId, query, { ...retrievalBudget, isIterativePass: true }, conceptIndex, backfill, context?.semantics, context?.observer, snapshot, context?.semantic), symbolKnowledge, { useAdaptiveCoverage, affiliate });
    // Protected files: source-text contributors to currently verified categories.
    const protectedFiles = new Set<string>();
    for (const concept of coverage.concepts) {
      for (const cat of concept.categories) {
        if (cat.status !== "found")
          continue;
        for (const ev of cat.evidence) {
          if (ev.signal !== "source-text")
            continue;
          const f = buildResult().files.find((x) => x.path === ev.path);
          if (f)
            protectedFiles.add(f.fileId);
        }
      }
    }
    const charactersBefore = totalCharacters;
    const renderedCharactersBefore = renderedCharacters;
    const tokensBefore = totalTokens;
    const merged = mergeIterationWindows({
      windows,
      totalCharacters,
      totalTokens,
      ...(renderedCharacters !== undefined ? { renderedCharacters } : {}),
    }, candidates, limits, { allowReplacement: true, protectedFiles, replacementMargin: 10, appendixOf });
    traceCoverage('coverage-pass', merged.windows, JSON.stringify({
      pass, added: merged.added, replacedFiles: merged.replacedFiles,
      rejectedOverlap: merged.rejectedOverlap, rejectedBudget: merged.rejectedBudget, rejectedQuality: merged.rejectedQuality
    }));
    passes.push({
      pass,
      queries,
      categories: pairs.map((p) => p.category),
      addedWindows: merged.added,
      addedFiles: merged.addedFiles,
      replacedFiles: merged.replacedFiles,
      ms: Math.round(performance.now() - passStartedAt),
      // Phase 3B.2 trace (additive): candidate accounting, post-pass window
      // state and enforced-ledger deltas from actual merge events.
      candidatesConsidered: merged.candidatesConsidered,
      rejectedOverlap: merged.rejectedOverlap,
      rejectedPerFileCap: merged.rejectedPerFileCap,
      rejectedQuality: merged.rejectedQuality,
      rejectedBudget: merged.rejectedBudget,
      windowsAfterPass: minimalWindows(merged.windows),
      charactersBefore,
      charactersAfter: merged.totalCharacters,
      renderedCharactersBefore,
      renderedCharactersAfter: merged.renderedCharacters,
      tokensBefore,
      tokensAfter: merged.totalTokens,
      replacedCharacters: merged.replacedCharacters,
      replacedTokens: merged.replacedTokens,
      remainingCharacters: limits.maxCharacters - merged.renderedCharacters,
      remainingTokens: limits.maxTokens - merged.totalTokens,
      // Full candidate funnel (3B.2): focusedWindowsSeen = affiliationRejected
      // + intraPassDuplicates + candidatesCollected; collected candidates then
      // flow into `candidatesConsidered` at the merge.
      focusedWindowsSeen,
      affiliationRejected,
      intraPassDuplicates,
      candidatesCollected: candidates.length,
      // Phase 4 Batch 3 trace (additive): candidate file identities at both
      // funnel stages, so a diagnostic can distinguish a file the focused
      // queries saw from one the affiliation gate let through to the merge.
      candidateFilesSeen: [...new Set(focusedSeenPaths)].sort(),
      collectedCandidateFiles: [...new Set(candidates.map((c) => c.path))].sort(),
    });
    if (merged.added === 0) {
      // Phase 3B.2: `merged.rejectedBudget` now counts only genuine budget or
      // cap rejections — score-floor rejections are counted separately in
      // `rejectedQuality`, so a quality-only dry pass can no longer surface
      // as budget exhaustion.
      stoppedBecause =
        merged.candidatesConsidered === 0
          ? "no-candidates"
          : merged.rejectedBudget > 0
            ? "budget-exhausted"
            : "no-candidates";
      break;
    }
    windows = merged.windows;
    totalCharacters = merged.totalCharacters;
    totalTokens = merged.totalTokens;
    renderedCharacters = merged.renderedCharacters;
    // Provenance rebuild from the adopted merge state: surviving windows keep
    // their original origin pass; newly accepted windows (including a
    // replacement's stronger candidate, possibly a truncated slice) gain this
    // pass; removed windows drop out with the state they left.
    {
      const nextProvenance = new Map<string, WindowProvenanceEntry>();
      for (const w of merged.windows) {
        const key = windowKeyOf(w);
        nextProvenance.set(key, provenance.get(key) ?? {
          fileId: w.fileId,
          path: w.path,
          startLine: w.startLine,
          endLine: w.endLine,
          originPass: pass,
        });
      }
      provenance = nextProvenance;
    }
    symbolsStale = true;
    coverage = evaluateCurrent(buildResult());
    if (missingCategories(coverage).length === 0) {
      stoppedBecause = "sufficient-coverage";
      break;
    }
    if (merged.added !== 0 && pass === config.maxPasses) {
      stoppedBecause = "max-passes";
    }
  }
  if (symbolsStale) {
    const ids = [...new Set(windows.map((w) => w.fileId))];
    if (ids.length === 0) {
      symbolsState = [];
    }
    else {
      const idSet = new Set(ids);
      try {
        const query = () => withinQuestionPublication(db
          .from("symbols")
          .select("file_id, name, kind, line, end_line, exported, export_kind, signature, return_type, documentation", { count: "exact" })
          .eq("analysis_id", analysisId), publication);
        const rows = await readComplete(query(), (from, to) => query().order("id").range(from, to));
        const pathById = new Map(windows.map((w) => [w.fileId, w.path]));
        symbolsState = rows
          .filter((s) => idSet.has(s.file_id as string))
          .map((s) => mapSymbolCandidateRow(s, pathById.get(s.file_id as string) ?? ""))
          .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.name.localeCompare(b.name));
      }
      catch {
        symbolsState = base.symbols ?? [];
      }
    }
  }
  return {
    result: buildResult(),
    coverage,
    passes,
    stoppedBecause,
    totalMs: Math.round(performance.now() - startedAt),
    initialWindows: minimalWindows(base.windows),
    windowProvenance: [...provenance.values()],
  };
}
