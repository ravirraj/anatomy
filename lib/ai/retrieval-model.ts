import type { SupabaseClient } from '@supabase/supabase-js';
import type { BackfillDeps } from '../content/read.ts';
import type { RetrievalTraceStage } from '../qa/retrieval-trace.ts';
import type { Database } from '../supabase/database.types.ts';
import type { ModelContextProfile } from './budget.ts';
import { estimateCodeTokens, estimateProseTokens, parseEvidenceTarget, resolveModelProfile } from './budget.ts';
import type { ManifestFile } from './citations.ts';
import { resolveBaseUrl } from './client.ts';
import { sanitizeEvidenceValue } from './packaging.ts';
import type { QuestionPlan } from './planner.ts';
import { QUESTION_SYSTEM } from './prompts.ts';
export type Db = SupabaseClient<Database>;
export type CoreRetrievalBudget = {
  maxCharacters: number;
  maxFiles: number;
  /**
   * Soft cap on files from one directory in round 1. A concept that lives in
   * a heavily-matched directory must not claim the whole budget before other
   * matched directories get a slot; deferred files are appended in score
   * order, so a question concentrated in one directory still fills every
   * slot exactly as without the cap.
   */
  maxFilesPerDirectory: number;
  maxWindowsPerFile: number;
  seedLimit: number;
};
export type RetrievalBudget = Partial<CoreRetrievalBudget> & {
  /** Operational target for evidence tokens */
  maxTokens?: number;
  /** Model context profile resolving context limits and token targets */
  profile?: ModelContextProfile;
  /** Model identifier used to resolve profile if profile is not directly supplied */
  model?: string;
  /** Explicit token reservation for prompt framing and system instructions */
  reservedTokens?: number;
  /** Explicit character reservation for prompt framing and system instructions */
  reservedCharacters?: number;
  /** Whether this retrieval is an internal iterative category drill pass */
  isIterativePass?: boolean;
};
export const DEFAULT_BUDGET: CoreRetrievalBudget = {
  maxCharacters: 28000,
  maxFiles: 16,
  maxFilesPerDirectory: 1,
  maxWindowsPerFile: 2,
  seedLimit: 5,
};

/** One production envelope for lexical and hybrid retrieval, including focused passes. */
export function resolveQuestionEvidenceBudget(model: string, question: string, env: Record<string, string | undefined> = process.env): RetrievalBudget & { maxCharacters: number; maxTokens: number } {
  const profile = resolveModelProfile(model, resolveBaseUrl(env), env);
  const target = parseEvidenceTarget(env);
  const limits = computeEvidenceLimits({ profile }, question);
  if (target === undefined) {
    // Preserve the original line-prefix/formatting reserve when not configured.
    return { model, profile, maxCharacters: Math.floor(limits.maxCharacters * 0.8), maxTokens: Math.floor(limits.maxTokens * 0.75) };
  }
  // Code-density question estimate matches the final user-message estimator.
  const questionAdjustment = estimateCodeTokens(question) - estimateProseTokens(question);
  const remainingTokens = profile.operationalInputTokens - limits.reservedTokens - questionAdjustment;
  const tokens = Math.max(0, Math.min(target, limits.maxTokens, remainingTokens));
  return { model, profile, maxCharacters: Math.min(limits.maxCharacters, tokens * 3), maxTokens: tokens };
}

/** Canonical effective caps, never the spelling of an environment value. */
export function questionEvidenceIdentity(model: string, question: string, env: Record<string, string | undefined> = process.env) {
  if (parseEvidenceTarget(env) === undefined) return undefined;
  const actual = resolveQuestionEvidenceBudget(model, question, env);
  const legacy = resolveQuestionEvidenceBudget(model, question, { ...env, AI_EVIDENCE_TARGET_TOKENS: undefined });
  if (actual.maxCharacters === legacy.maxCharacters && actual.maxTokens === legacy.maxTokens) return undefined;
  return { maxCharacters: actual.maxCharacters, maxTokens: actual.maxTokens };
}
/**
 * Shapes one raw `symbols` row (generated typings omit `end_line` and
 * enrichment columns, so every read is guarded) for retrieval consumption.
 * Stage A matching, the API-surface appendix, and the Phase-2 symbol listing
 * all share this coercion so they can never drift apart.
 */
export function mapSymbolCandidateRow(row: Record<string, unknown>, path: string): NonNullable<RetrievalResult["symbols"]>[number] {
  return {
    fileId: row.file_id as string,
    path,
    name: row.name as string,
    kind: row.kind as string,
    line: row.line as number,
    ...(typeof row.end_line === "number" ? { endLine: row.end_line as number } : {}),
    exported: row.exported as boolean,
    ...(row.export_kind ? { exportKind: row.export_kind as string } : {}),
    ...(row.signature ? { signature: row.signature as string } : {}),
    ...(row.return_type ? { returnType: row.return_type as string } : {}),
    ...(row.documentation ? { documentation: row.documentation as string } : {}),
  };
}
/**
 * The documentation slice of one `[API surface]` row (Phase 2, B4 — audit
 * finding F4). Repository text — a JSDoc summary — is the one free-text slot
 * the appendix renders, so it obeys the same structural rule as every
 * packaging row, via the same shared sanitizer (`sanitizeEvidenceValue`):
 * one line, no envelope tokens, no forged window header, a bounded length cut
 * with a visible ellipsis. First line only, as the appendix has always read
 * the summary; a first line that is empty or whitespace-only contributes no
 * documentation at all. Signature, name, kind and export kind are untouched:
 * they leave the parser as identifiers, enums or compiler type text, and a
 * nested-generic type can legitimately contain `>>>`.
 */
export function documentationSuffix(documentation: string | undefined): string {
  if (!documentation)
    return "";
  const firstLine = sanitizeEvidenceValue(documentation.split("\n")[0]!);
  return firstLine ? ` — ${firstLine}` : "";
}
/**
 * The `[API surface]` appendix a prompt attaches under a file's line-1
 * window: exported symbols of that file. Shared by the post-serving block,
 * the serving-phase budget checks (which must reserve the same text), and
 * the iterative merge's appendix accounting, which must reserve what the
 * final prompt renders.
 */
export function formatApiSurfaceFor(syms: NonNullable<RetrievalResult["symbols"]>): string {
  // Row order is fixed by the same (path, line, name) sort the final prompt
  // uses to group symbols, so the helper's output is byte-stable whatever
  // order its caller came by the rows in — and the accounting mirror that
  // measures this text always reserves the exact rendered bytes.
  const api = [...syms]
    .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.name.localeCompare(b.name))
    .filter((s) => s.exported)
    .map((s) => {
      const sig = s.signature ?? s.name;
      const doc = documentationSuffix(s.documentation);
      return `- ${s.name} (${s.kind})${s.exportKind && s.exportKind !== "named" ? ` [${s.exportKind}]` : ""}: ${sig}${doc}`;
    })
    .join("\n");
  return api ? `\n\n[API surface]\n${api}` : "";
}
/**
 * Computes net evidence limits (characters, tokens, files) accounting for prompt framing,
 * system instructions, question length, and model context profile.
 */
export function computeEvidenceLimits(budget: RetrievalBudget = {}, rawQuery: string = "", packagingText: string = ""): {
  maxCharacters: number;
  maxTokens: number;
  maxFiles: number;
  maxFilesPerDirectory: number;
  maxWindowsPerFile: number;
  seedLimit: number;
  reservedCharacters: number;
  reservedTokens: number;
  isProfileBound: boolean;
} {
  const profile = budget.profile ?? (budget.model ? resolveModelProfile(budget.model, resolveBaseUrl()) : undefined);
  const maxFiles = budget.maxFiles ?? DEFAULT_BUDGET.maxFiles;
  const maxFilesPerDirectory = budget.maxFilesPerDirectory ?? DEFAULT_BUDGET.maxFilesPerDirectory;
  const maxWindowsPerFile = budget.maxWindowsPerFile ?? DEFAULT_BUDGET.maxWindowsPerFile;
  const seedLimit = budget.seedLimit ?? DEFAULT_BUDGET.seedLimit;
  const systemPrompt = QUESTION_SYSTEM;
  const systemTokens = estimateProseTokens(systemPrompt);
  const systemChars = systemPrompt.length;
  const questionTokens = estimateProseTokens(rawQuery);
  const questionChars = rawQuery.length;
  const framingTokens = 500;
  const framingChars = 1500;
  // Packaging is part of the evidence package and charged by its ledger once.
  // Keep the argument for existing callers; it is not additional prompt overhead.
  void packagingText;
  const defaultReservedTokens = budget.reservedTokens ?? (systemTokens + questionTokens + framingTokens);
  const defaultReservedCharacters = budget.reservedCharacters ?? (systemChars + questionChars + framingChars);
  if (profile) {
    const promptOverheadTokens = systemTokens + questionTokens + framingTokens;
    const promptOverheadChars = systemChars + questionChars + framingChars;
    const reservedTokens = budget.reservedTokens ?? promptOverheadTokens;
    const reservedCharacters = budget.reservedCharacters ?? promptOverheadChars;
    const availableTokens = Math.max(0, profile.operationalInputTokens - reservedTokens);
    const availableCharsCeiling = Math.max(0, profile.maxInputCharacters - reservedCharacters);
    const availableCharsTokens = Math.floor(availableTokens * 3.0);
    const availableChars = Math.min(availableCharsCeiling, availableCharsTokens);
    const targetCharCap = budget.maxCharacters !== undefined
      ? budget.maxCharacters
      : Math.min(availableChars, DEFAULT_BUDGET.maxCharacters);
    const targetTokenCap = budget.maxTokens !== undefined
      ? budget.maxTokens
      : Math.min(availableTokens, Math.ceil(targetCharCap / 3.0));
    const maxCharacters = Math.min(availableChars, targetCharCap);
    const maxTokens = Math.min(availableTokens, targetTokenCap);
    return {
      maxCharacters,
      maxTokens,
      maxFiles,
      maxFilesPerDirectory,
      maxWindowsPerFile,
      seedLimit,
      reservedCharacters,
      reservedTokens,
      isProfileBound: true,
    };
  }
  const maxCharacters = budget.maxCharacters ?? DEFAULT_BUDGET.maxCharacters;
  const maxTokens = budget.maxTokens ?? Math.ceil(maxCharacters / 3.0);
  return {
    maxCharacters,
    maxTokens,
    maxFiles,
    maxFilesPerDirectory,
    maxWindowsPerFile,
    seedLimit,
    reservedCharacters: defaultReservedCharacters,
    reservedTokens: defaultReservedTokens,
    isProfileBound: false,
  };
}
export type SemanticOccurrenceReference = {
  unitId: string;
  chunkId: string;
  declarationId: string | null;
  extent: import('../semantic/types.ts').Span;
};
export type TargetWindow = {
  executableOwner?: import('./retrieval-owner.ts').ExecutableOwner;
  fusionRank?: number;
  semanticCore?: {
    startLine: number;
    endLine: number;
    rank: number;
  };
  /** Discovery provenance only; citations still refer to the served line range. */
  semanticOccurrences?: SemanticOccurrenceReference[];
  /** Ranking protection only; never evidence or an additional discovery vote. */
  exactAnchor?: boolean;
  fileId: string;
  path: string;
  contentHash: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  score: number;
  reason: string;
  /**
   * Which retrieval strategies produced this window ("symbol", "route",
   * "path", "role", "entry", "expansion", "derive"). Set individually by
   * every seed stage and unioned when windows merge: evidence a file earned
   * through two independent strategies outranks single-strategy evidence.
   */
  strategies?: string[];
  /**
   * Provenance of the relationship that pulled this window in: "indexed"
   * means an existing edge row in the analysis's edges table; "derived"
   * means the relationship was inferred at query time from inspected,
   * hash-verified source text. A derived window is a hint, never an
   * indexed fact, and is ranked below all indexed evidence.
   */
  provenance?: "indexed" | "derived";
  /**
   * The matched evidence core inside this candidate: the matched symbol's
   * own line span. The candidate's startLine/endLine pad that span
   * generously for serving context. When budget-constrained serving cannot
   * fit the whole padded window, serving compacts toward the core — the
   * core's own lines are always served whole (never split, never omitted),
   * recorded bounds stay inside the candidate's original bounds, so
   * citation line ranges and slice content can never diverge.
   * Candidates seeded without a symbol anchor have no core and are never
   * compacted.
   */
  coreStart?: number;
  coreEnd?: number;
};
export type RetrievedWindow = {
  /** Optional metadata omitted atomically to retain executable source. */
  omitApiSurface?: boolean;
  executableOwner?: TargetWindow['executableOwner'];
  fusionRank?: number;
  semanticCore?: TargetWindow['semanticCore'];
  semanticOccurrences?: SemanticOccurrenceReference[];
  fileId: string;
  path: string;
  contentHash: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  score: number;
  text: string;
  reason: string;
  /**
   * Which retrieval strategies produced this window ("symbol", "route",
   * "path", "explicit-path", "role", "entry", "expansion", "derive"),
   * carried through from the candidate that was served (unioned when
   * candidates merged). Diagnostic only: selection and scoring never read
   * it here, and hand-constructed results may omit it.
   */
  strategies?: string[];
  /** Relationship provenance of the window ("indexed" | "derived"). */
  provenance?: "indexed" | "derived";
};
export type RetrievalResult = {
  analysisId: string;
  query: string;
  tokens: string[];
  /** The deterministic planner output behind this retrieval (explainable). */
  plan: QuestionPlan;
  windows: RetrievedWindow[];
  files: {
    fileId: string;
    path: string;
    contentHash: string;
    totalLines: number;
    windows?: {
      startLine: number;
      endLine: number;
    }[];
  }[];
  /**
   * Enriched symbol/API surface for the retrieved files, when available.
   * Optional and additive: older callers and tests may omit it.
   */
  symbols?: {
    fileId: string;
    path: string;
    name: string;
    kind: string;
    line: number;
    endLine?: number;
    exported: boolean;
    exportKind?: string;
    signature?: string;
    returnType?: string;
    documentation?: string;
  }[];
  totalCharacters: number;
  totalTokens?: number;
  renderedCharacters?: number;
  insufficientEvidence: boolean;
  /**
   * Packaging, configuration and entry-point evidence, rendered for the model.
   * Additive and optional: it is present only when the query touched packaging
   * vocabulary and the analysis has such facts stored. Its absence means "not
   * asked about", never "the repository has none".
   */
  packaging?: string;
  manifests?: ManifestFile[];
};
/**
 * Formats retrieved code windows into structured markdown context for the prompt.
 */
export function formatRetrievedContext(result: RetrievalResult, options?: {
  numberLines?: boolean;
}): string {
  if (result.windows.length === 0 && !result.packaging) {
    return "No relevant code snippets were found in the stored analysis for this query.";
  }
  const sections: string[] = [];
  // Packaging facts come first: they are statements the repository makes about
  // itself, and a code window is easier to read once you know what the project
  // declares it depends on and where it starts.
  if (result.packaging)
    sections.push(result.packaging);
  // Group symbols by file for an API-surface appendix (Phase 2 enrichment).
  const symbolsByFile = new Map<string, NonNullable<RetrievalResult["symbols"]>>();
  const sortedSymbols = [...(result.symbols ?? [])].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.name.localeCompare(b.name));
  for (const sym of sortedSymbols) {
    const list = symbolsByFile.get(sym.path) ?? [];
    list.push(sym);
    symbolsByFile.set(sym.path, list);
  }
  for (const win of result.windows) {
    const text = options?.numberLines
      ? win.text.split("\n").map((line, offset) => `${win.startLine + offset} | ${line}`).join("\n")
      : win.text;
    let section = `--- File: ${win.path} (lines ${win.startLine}-${win.endLine}) [hash: ${win.contentHash}] ---\n${text}`;
    const syms = symbolsByFile.get(win.path);
    if (syms && syms.length > 0 && win.startLine === 1 && !win.omitApiSurface) {
      // Append the API surface once, on the first window of the file. The
      // text delegates to `formatApiSurfaceFor`, the same authority every
      // accounting mirror (serving-phase budget check, merge ledger) uses,
      // so what is rendered is exactly what was reserved.
      section += formatApiSurfaceFor(syms);
    }
    sections.push(section);
  }
  return sections.join("\n\n");
}
/** Conservative rendered cost, including physical citation prefixes and full hash.
 * Both numbered and plain renderers fit this one shared envelope. */
export function windowEvidenceCost(w: Pick<RetrievedWindow, 'path' | 'contentHash' | 'startLine' | 'endLine' | 'text'>) {
  const numbered = w.text.split('\n').map((line, offset) => `${w.startLine + offset} | ${line}`).join('\n');
  const rendered = `--- File: ${w.path} (lines ${w.startLine}-${w.endLine}) [hash: ${w.contentHash}] ---\n${numbered}\n\n`;
  return { chars: rendered.length, tokens: estimateCodeTokens(rendered) };
}
export type EligibleFile = {
  id: string;
  path: string;
  hash: string;
  lines: number;
  role: string | null;
};
export type EligibleFiles = Map<string, EligibleFile>;
export type RetrievalQuery = {
  analysisId: string;
  rawQuery: string;
  tokens: string[];
  plan: QuestionPlan;
};
export type RetrievalSource = {
  publication: BackfillDeps['publication'];
  readMetadata: <T>(key: string, load: () => Promise<T>) => Promise<T>;
  readWindow: (file: Pick<TargetWindow, 'fileId' | 'contentHash' | 'path'>, start: number, end: number) => Promise<string | null>;
  /** Verified original bytes for structural slicing; each call revalidates access. */
  readContent?: (file: Pick<TargetWindow, 'fileId' | 'contentHash' | 'path'>) => Promise<string | null>;
  prefetch?: (files: readonly Pick<TargetWindow, 'fileId' | 'contentHash' | 'path'>[]) => Promise<void>;
};
export type CandidateTrace = (stage: RetrievalTraceStage, candidates: readonly (TargetWindow & {
  text?: string;
})[], reason?: string) => void;
