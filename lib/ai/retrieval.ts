import type { QAObserver } from "../qa/progress.ts";
import {createHash} from 'node:crypto';
import type { SemanticRequest } from '../embeddings/query.ts';
import { fuseSeedWindows, fusionPriority, explicitSymbolAnchor } from './hybrid-fusion.ts';
import { withinQuestionPublication } from "../analysis/question-publication.ts";
import { readComplete } from "../analysis/load.ts";
import type { SemanticFactsV1 } from "../semantic/types.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getFileLines, type BackfillDeps } from "../content/read.ts";
import type { Database } from "../supabase/database.types.ts";
import { planQuestion, type QuestionPlan } from "./planner.ts";
import { formatPackagingEvidence, loadPackagingEvidence, sanitizeEvidenceValue, scoreAgainst } from "./packaging.ts";
import type { ManifestFile } from "./citations.ts";
import { PRIMARY_MANIFEST_NAMES } from "../parser/screening.ts";
import { isCodeFile } from "../parser/walk.ts";
import { supportedSourceExtensions } from "../ir/languages.ts";
import { QUESTION_SYSTEM } from "./prompts.ts";
import { resolveBaseUrl } from "./client.ts";
import {
  estimateCodeTokens,
  estimateProseTokens,
  resolveModelProfile,
  type ModelContextProfile,
} from "./budget.ts";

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

/**
 * Shapes one raw `symbols` row (generated typings omit `end_line` and
 * enrichment columns, so every read is guarded) for retrieval consumption.
 * Stage A matching, the API-surface appendix, and the Phase-2 symbol listing
 * all share this coercion so they can never drift apart.
 */
function mapSymbolCandidateRow(row: Record<string, unknown>, path: string): NonNullable<RetrievalResult["symbols"]>[number] {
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
function documentationSuffix(documentation: string | undefined): string {
  if (!documentation) return "";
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
export function computeEvidenceLimits(
  budget: RetrievalBudget = {},
  rawQuery: string = "",
  packagingText: string = "",
): {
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

  const packagingTokens = packagingText ? estimateCodeTokens(packagingText) : 0;
  const packagingChars = packagingText ? packagingText.length : 0;

  const defaultReservedTokens = budget.reservedTokens ?? (systemTokens + questionTokens + framingTokens + packagingTokens);
  const defaultReservedCharacters = budget.reservedCharacters ?? (systemChars + questionChars + framingChars + packagingChars);

  if (profile) {
    const promptOverheadTokens = systemTokens + questionTokens + framingTokens;
    const promptOverheadChars = systemChars + questionChars + framingChars;

    const totalAvailableTokens = Math.max(0, profile.operationalInputTokens - promptOverheadTokens);
    const totalAvailableChars = Math.max(0, profile.maxInputCharacters - promptOverheadChars);

    const hasExplicitCodeTarget = /[a-zA-Z0-9_\-./]+\.(?:tsx?|jsx?|mjs|cjs|py|rs|go)\b/i.test(rawQuery);

    const minCodeChars = hasExplicitCodeTarget
      ? Math.min(3600, Math.floor(totalAvailableChars * 0.75))
      : Math.min(3200, Math.floor(totalAvailableChars * 0.65));
    const minCodeTokens = hasExplicitCodeTarget
      ? Math.min(1200, Math.floor(totalAvailableTokens * 0.75))
      : Math.min(1000, Math.floor(totalAvailableTokens * 0.65));

    const maxAllowedPackagingChars = Math.max(0, totalAvailableChars - minCodeChars);
    const maxAllowedPackagingTokens = Math.max(0, totalAvailableTokens - minCodeTokens);

    const effectivePkgChars = Math.min(packagingChars, maxAllowedPackagingChars);
    const effectivePkgTokens = Math.min(packagingTokens, maxAllowedPackagingTokens);

    const reservedTokens = budget.reservedTokens ?? (promptOverheadTokens + effectivePkgTokens);
    const reservedCharacters = budget.reservedCharacters ?? (promptOverheadChars + effectivePkgChars);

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

/**
 * General, vocabulary-free penalty for files that are unlikely to carry the
 * primary implementation evidence for a question: test harnesses, specs,
 * documentation, configuration and setup files. These still enter the package
 * when nothing better is available, but they never crowd out a same-or-lower
 * scored source file. Repository-adaptive: the patterns are file kinds, not
 * repository-specific words.
 */
export function supportFilePenalty(path: string): number {
  const lower = path.toLowerCase();
  const segments = lower.split("/");
  const filename = segments[segments.length - 1] ?? lower;
  let penalty = 0;
  if (segments.some((s) => s === "test" || s === "tests" || s === "__tests__" || s === "spec" || s === "specs" || s === "docs" || s === "doc")) penalty += 15;
  if (/\.(test|spec)\.[a-z]+$/.test(filename)) penalty += 15;
  if (/\.(config|conf)\.[a-z]+$/.test(filename)) penalty += 10;
  if (/(^|\.)(eslint|prettier|babel|jest|vitest|setup|mocks?|fixtures?)\b/.test(filename)) penalty += 10;
  return penalty;
}

/** Effective ranking score: raw score minus the support-file penalty. */
export function effectiveScore(win: { score: number; path: string }): number {
  return win.score - supportFilePenalty(win.path);
}

export type SemanticOccurrenceReference={unitId:string;chunkId:string;declarationId:string|null;extent:import('../semantic/types.ts').Span};
export type TargetWindow = {
  fusionRank?:number;
  semanticCore?:{startLine:number;endLine:number;rank:number};
  /** Discovery provenance only; citations still refer to the served line range. */
  semanticOccurrences?:SemanticOccurrenceReference[];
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

/**
 * Generic action verbs from the planner ("implement", "handle", …) name what
 * the asker wants done, not something to find evidence about. They still
 * match code, but a window that matched *only* through a generic verb pays
 * this demotion so verb-named files can never outrank concept evidence.
 */
const GENERIC_PENALTY = 25;

/** HTTP methods the query may spell out explicitly, in upper case only. */
const EXPLICIT_HTTP_METHODS = /\b(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|ALL)\b/g;

/**
 * What a route seed loses when the query names an explicit HTTP method the
 * route wasn't registered with. Mirrors the 50 the method match is worth, so
 * a wrong-method route never ranks as high as the right-method route for the
 * same path. Route-stage only; queries without an explicit method never
 * demote.
 */
const ROUTE_METHOD_MISMATCH_PENALTY = 50;

/**
 * Query concepts that ask where execution begins. This is a closed concept
 * list, not a growing synonym table: each word names the *structural* idea of
 * a program's beginning (starting, booting, initialising, entry points), the
 * same way PACKAGING_TERMS names declared facts. Deliberately absent:
 * "run"/"runs"/"running" are generic action verbs (GENERIC_QUERY_WORDS demotes
 * them), and "main"/"cli"/"bin" name files or symbols on their own — a query
 * about either is served by the concept stages that match them, not by
 * promoting every declared entry.
 */
const ENTRY_INTENT_WORDS = new Set([
  "start", "starts", "started", "starting", "startup",
  "boot", "boots", "booted", "booting", "bootstrap", "bootstraps", "bootstrapping",
  "launch", "launches", "launched", "launching",
  "init", "initialize", "initializes", "initialized", "initializing", "initialization",
  "initialise", "initialises", "initialised", "initialising", "initialisation",
  "entry", "entrypoint", "entrypoints",
]);

/**
 * How many distinct entry files one startup query may seed. The repository's
 * own declarations are the answer set; beyond a handful they stop being the
 * answer and start being noise in the budget.
 */
const MAX_ENTRY_SEEDS = 4;

/**
 * Whether the query asks where execution begins. A token qualifies when the
 * word itself, one of its identifier subtokens ("reInitialize" -> "initialize")
 * or one of its concept variants ("initializing" -> "initialize") is on the
 * concept list.
 */
function queryAsksForEntryPoints(tokens: readonly string[]): boolean {
  for (const token of tokens) {
    if (ENTRY_INTENT_WORDS.has(token)) return true;
    if (identifierSubtokens(token).some((sub) => ENTRY_INTENT_WORDS.has(sub))) return true;
    if (tokenVariants(token).some((v) => ENTRY_INTENT_WORDS.has(v.text))) return true;
  }
  return false;
}

/**
 * Serving-layer displacement margin. Within-margin score differences are
 * dominated by corroboration bonuses (+4/+8 per corroborating strategy,
 * +8/+12 for multiple query concepts) — badges the ranking layer itself
 * treats as a tie. When the post-serving rescue needs budget to admit a
 * starved candidate, it may therefore also displace a served window whose
 * effective score sits within this margin of the candidate's, in addition
 * to every strictly weaker one. Serving-only policy: ranking, ordering and
 * explicit-path priority are untouched.
 */
const SERVING_DISPLACEMENT_MARGIN = 15;

// Phase 4 relationship-expansion bounds. No ingestion and no schema
// involvement: expansion stays over the analysis's existing edges, and
// derivation only reads source that the pipeline has already verified.
/** Hard cap on transitive (2-hop) expansion windows per retrieval. */
export const MAX_TRANSITIVE_WINDOWS = 6;
/** Hard cap on windows derived from inspected source imports per retrieval. */
export const MAX_DERIVED_WINDOWS = 8;

export type DerivedReference = {
  specifier: string;
  kind: "import" | "require" | "dynamic-import" | "re-export";
};

const RELATIVE_SPECIFIER = /^\.{1,2}\//;

/**
 * Parses import-family statements out of inspected source text and returns
 * the project-relative specifiers they reference. Purely textual and
 * deterministic — it says nothing about whether a corresponding file exists;
 * the caller resolves candidates against the analysis's own file table.
 * Bare package specifiers ("react") are ignored: relationships are only
 * derived to files of the same analysis.
 */
export function deriveReferences(source: string): DerivedReference[] {
  const out: DerivedReference[] = [];
  const seen = new Set<string>();
  const push = (specifier: string, kind: DerivedReference["kind"]) => {
    if (!RELATIVE_SPECIFIER.test(specifier)) return;
    const key = `${kind}:${specifier}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ specifier, kind });
  };
  // import … from "x" and export … from "x" (re-exports)
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;"'\n]*from\s*["']([^"']+)["']/g)) {
    push(m[1]!, m[0]!.trimStart().startsWith("export") ? "re-export" : "import");
  }
  for (const m of source.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    push(m[1]!, "require");
  }
  for (const m of source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    push(m[1]!, "dynamic-import");
  }
  return out;
}

/**
 * Candidate repository paths a relative specifier may resolve to, tried in
 * order: the specifier itself, the registry's admitted source extensions,
 * then index files over the same set. The extension half is derived from the
 * registry — the hand list here had already drifted (`.mjs`/`.cjs`/`.mts`/
 * `.cts` and their index variants were silently unresolvable). Historical
 * candidates keep their original precedence; the registry-derived remainder
 * follows in registry order, so existing resolution results cannot change.
 */
const HISTORICAL_SPECIFIER_EXTENSIONS = [".js", ".ts", ".jsx", ".tsx"];
const HISTORICAL_SPECIFIER_INDEXES = ["/index.js", "/index.ts"];
export function specifierCandidates(specifier: string, sourcePath: string): string[] {
  const at = sourcePath.lastIndexOf("/");
  const dir = at === -1 ? "" : sourcePath.slice(0, at + 1);
  const parts = (dir + specifier).split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  const normalized = stack.join("/");
  const admitted = supportedSourceExtensions();
  return [
    normalized,
    ...HISTORICAL_SPECIFIER_EXTENSIONS.map((extension) => `${normalized}${extension}`),
    ...admitted.filter((extension) => !HISTORICAL_SPECIFIER_EXTENSIONS.includes(extension)).map((extension) => `${normalized}${extension}`),
    ...HISTORICAL_SPECIFIER_INDEXES.map((index) => `${normalized}${index}`),
    ...admitted.filter((extension) => ![".js", ".ts"].includes(extension)).map((extension) => `${normalized}/index${extension}`),
  ];
};

export type RetrievedWindow = {
  fusionRank?:number;
  semanticCore?:TargetWindow['semanticCore'];
  semanticOccurrences?:SemanticOccurrenceReference[];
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
  files: { fileId: string; path: string; contentHash: string; totalLines: number; windows?: { startLine: number; endLine: number }[] }[];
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

// Common English question words and stop-words to exclude from seed token matching
const STOP_WORDS = new Set([
  "a", "about", "across", "all", "an", "and", "any", "are", "as", "at",
  "be", "between", "both", "but", "by", "can", "do", "does", "each",
  "file", "files", "for", "from", "get", "has", "have", "how",
  "in", "is", "it", "its", "locate", "located", "make", "of", "on", "or", "over",
  "show", "tell", "that", "the", "their", "there", "this", "through",
  "to", "under", "up", "use", "used", "uses", "using",
  "what", "when", "where", "which", "who", "why",
  "with", "work", "works",
]);

const ONBOARDING_PATTERNS = [
  /\bexplain\b/i,
  /\boverview\b/i,
  /\barchitecture\b/i,
  /\bunderstand(?:ing)?\b/i,
  /\bcontribut(?:e|ing)\b/i,
  /\bonboard(?:ing)?\b/i,
  /\bhow to start\b/i,
  /\bget started\b/i,
  /\bwalkthrough\b/i,
  /\bstructure\b/i,
  /\bcodebase\b/i,
  /\brepository\b/i,
  /\brepo\b/i,
];

export function isOnboardingQuery(query: string): boolean {
  return ONBOARDING_PATTERNS.some((p) => p.test(query));
}

// --- Concept-aware query expansion ---------------------------------------
// A question names a *concept* ("authentication", "errors", "the database");
// the code names *implementations* ("AuthService", "verifyJWT", "connectDB").
// Retrieval closes that gap with three general mechanisms, in this order of
// strength: light suffix stemming, bidirectional subtoken matching against
// symbol names and path segments, and one small glossary of generic
// engineering vocabulary (abbreviations and concept clusters). None of it is
// question-specific: the same table serves "how are errors handled?" as
// "how does authentication work?".

// Longest-first so "authentication" strips "ication", not "ation".
const STEM_SUFFIXES = [
  "ication", "ization", "isation", "ation", "ition", "tion", "sion", "ion",
  "ities", "ility", "ing", "ies", "ied", "ed", "es", "s",
];

// Verbal derivations that form distinct-but-related words ("-ate", "-ize",
// "-ise"): "authenticate" ~ "authentication", "authorize" ~ "authorization".
// Used only in word-family checks, never for stemming.
const DERIVATIONAL_SUFFIXES = new Set(["ate", "ize", "ise"]);

const COMMON_INFLECTIONS = new Set([
  ...STEM_SUFFIXES,
  ...DERIVATIONAL_SUFFIXES,
  "d", "s", "r", "e", "ed", "es", "er", "ing", "ly", "al", "en", "or",
]);

/**
 * Tails accepted when one word ends where the other continues
 * (sameFamily's one-sided branch). Deliberately stricter than
 * COMMON_INFLECTIONS: a loose 2-char tail ("or" of word-author, "er" of
 * scheduler) is a different word, not an inflection of the consumed stem,
 * so "auth"~"author" must never family-match. Plurals, past tense,
 * gerunds and their stem-round forms are the whole set.
 */
const ONE_SIDED_INFLECTIONS = new Set(["s", "d", "es", "ed", "ing", "ies", "ied"]);

// Glossary values are alternative names for the same concept, read
// symmetrically at lookup time. Kept deliberately small and generic —
// it is vocabulary the *concept space* provides, not repository knowledge.
const GLOSSARY: Record<string, string[]> = {
  auth: ["authentication", "authorization", "login", "register", "session", "token", "signup", "oauth", "permission", "password"],
  authentication: ["auth", "login", "register", "session", "token", "jwt", "oauth", "password"],
  authorization: ["auth", "permission", "role", "authorize"],
  authorize: ["authorization", "permission", "role"],
  login: ["auth", "signin", "session"],
  signin: ["login", "auth"],
  logout: ["login", "auth", "session"],
  logged: ["login", "session", "auth"],
  signup: ["auth", "register"],
  register: ["auth", "signup"],
  error: ["exception", "failure", "throw", "catch"],
  errors: ["error", "exception", "failure", "throw", "catch"],
  exception: ["error", "throw", "catch"],
  handling: ["handler", "catch", "middleware"],
  upload: ["multipart", "attachment", "formdata", "storage"],
  uploads: ["upload", "multipart"],
  database: ["db", "connection", "migration"],
  db: ["database"],
  model: ["schema", "entity", "table"],
  schema: ["model", "migration"],
  config: ["configuration", "environment", "env"],
  configuration: ["config", "env"],
  cors: ["origin", "policy"],
  client: ["frontend", "browser", "ui"],
  frontend: ["client", "ui"],
  backend: ["server", "api"],
  server: ["backend", "api"],
  token: ["jwt", "session"],
  jwt: ["token", "auth"],
  cookie: ["session", "token"],
  cookies: ["cookie", "session"],
  redis: ["cache", "store"],
  cache: ["redis", "store"],
  queue: ["job", "worker", "background"],
  webhooks: ["webhook", "event"],
  sdk: ["client", "package", "packages", "library"],
  dependencies: ["dependency", "manifest", "package"],
  dependency: ["dependencies", "manifest", "package"],
  package: ["packages", "manifest"],
  packages: ["package", "workspace"],
  manifest: ["manifests", "cargo", "pyproject", "dependencies"],
  manifests: ["manifest", "cargo", "pyproject", "dependencies"],
  requirements: ["requirement", "manifest"],
  requirement: ["requirements", "manifest"],
  workspace: ["workspaces", "pnpm", "packages", "monorepo"],
  workspaces: ["workspace", "pnpm", "packages", "monorepo"],
};

// Role seeding hints: a query word that names an architecture concept maps to
// the pipe's recorded role for it. Every role listed here is one the parser
// can actually produce (lib/roles.ts) or a persisted legacy value legacy
// stored analyses may still carry (see FRONTEND_ROLES). One entry per role:
// the same file must never be pushed twice for the same hint words. Words are
// kept conservative — only words that name the architecture concept itself,
// so unrelated files cannot be seeded by accident.
const ROLE_HINTS: { words: string[]; role: string }[] = [
  { words: ["model", "schema", "database", "db", "query"], role: "model" },
  { words: ["route", "router", "endpoint", "api"], role: "router" },
  { words: ["page", "route"], role: "page-route" },
  { words: ["endpoint", "api"], role: "api-endpoint" },
  { words: ["action"], role: "server-action" },
  { words: ["middleware"], role: "middleware" },
  { words: ["controller", "handler"], role: "controller" },
  { words: ["resolver"], role: "resolver" },
  { words: ["gateway"], role: "gateway" },
  { words: ["guard", "authorization"], role: "guard" },
  { words: ["interceptor"], role: "interceptor" },
  { words: ["service"], role: "service" },
  { words: ["module"], role: "module" },
  { words: ["entity"], role: "entity" },
  { words: ["dto"], role: "dto" },
  { words: ["repository"], role: "repository" },
  { words: ["component", "widget"], role: "component" },
  // The client-side state words ("store", "state") name the hook layer in the
  // taxonomy — the taxonomy has no "store" role.
  { words: ["hook", "state", "store"], role: "hook" },
  { words: ["layout"], role: "layout" },
  { words: ["config", "configuration", "env"], role: "config" },
];

// Roles whose carriers behave like frontend files for the CLI-execution decay:
// rule-based UI and presentation code, plus the persisted legacy value for
// analyses stored under an older taxonomy ("frontend" is no longer producible).
const FRONTEND_ROLES = new Set(["component", "hook", "layout", "route-ui", "frontend"]);

/**
 * Splits an identifier into case/separator subtokens:
 * "verifyJWT" -> ["verify","jwt"], "AuthService" -> ["auth","service"],
 * "error_handler" -> ["error","handler"].
 */
export function identifierSubtokens(name: string): string[] {
  const spaced = name
    .replace(/[^A-Za-z0-9]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase();
  return spaced.split(/\s+/).filter((p) => p.length > 0);
}

const stemOf = (word: string): string | undefined => {
  for (const suffix of STEM_SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4) {
      return word.slice(0, -suffix.length);
    }
  }
  return undefined;
};

export type TokenVariant = { text: string; kind: "original" | "stem" | "glossary" | "qualified-part" };

/**
 * File extensions that mark a dot/slash token as a *file path* rather than a
 * qualified identifier ("route.ts", "package.json", "core/Cargo.toml"). Such
 * tokens stay whole: explicit path matching already handles real file lookups,
 * and decomposing them would turn an extension into a generic segment
 * ("ts", "json") that matches unrelated files.
 */
const FILE_EXTENSIONS = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "json", "yaml", "yml",
  "toml", "mod", "txt", "md", "css", "html", "env", "lock", "py", "go", "rs",
  "sh", "h", "c", "cpp", "java", "rb", "php", "vue", "svelte", "sum",
]);

/**
 * Components of a qualified identifier: "auth.service.verify" -> ["auth",
 * "service", "verify"], "AuthService.verify" -> the same three (camel and
 * separator boundaries unify through identifierSubtokens). Returns nothing
 * for plain tokens, for file-path tokens (extension last segment), and drops
 * extension-shaped or stop-word segments so no generic fragment leaks in.
 *
 * Slash tokens deliberately do not decompose: in JavaScript/TS repositories a
 * slash token ("monorepo/web", "auth/session") names a *path*, and the path
 * seeding stage already matches those through filename and directory
 * segments. Decomposing them turned directory words into concept matches and
 * flooded QA-07-style path queries with unrelated windows (regression caught
 * by the frozen golden baseline), so component variants are scoped to the
 * dotted qualified-identifier form.
 */
export function qualifiedTokenParts(token: string): string[] {
  if (!token.includes(".")) return [];
  const lastSegment = token.split(/[./]/).pop() ?? "";
  if (FILE_EXTENSIONS.has(lastSegment)) return [];
  return identifierSubtokens(token).filter(
    (part) => part.length >= 3 && !STOP_WORDS.has(part) && !FILE_EXTENSIONS.has(part),
  );
}

/**
 * Expands one query token into its concept variants: the token itself first
 * (exact matches score highest), then its stem, then glossary synonyms, then
 * — for qualified identifiers only — the separator-delimited components.
 * Each variant carries its kind so matches can be penalised by how far the
 * variant had to travel from the user's own wording. Component variants are
 * penalised at the glossary tier (KIND_PENALTY): a component is literally the
 * user's vocabulary, but it is only a *part* of what they named, so it must
 * never outrank a match made through the exact token.
 */
export function tokenVariants(token: string): TokenVariant[] {
  const out: TokenVariant[] = [{ text: token, kind: "original" }];
  const seen = new Set([token]);
  const stem = stemOf(token);
  if (stem !== undefined && !seen.has(stem)) {
    out.push({ text: stem, kind: "stem" });
    seen.add(stem);
  }
  for (const syn of GLOSSARY[token] ?? []) {
    if (!seen.has(syn)) {
      out.push({ text: syn, kind: "glossary" });
      seen.add(syn);
    }
  }
  for (const part of qualifiedTokenParts(token)) {
    if (!seen.has(part)) {
      out.push({ text: part, kind: "qualified-part" });
      seen.add(part);
    }
  }
  return out;
}

export const KIND_PENALTY: Record<TokenVariant["kind"], number> = {
  original: 0,
  stem: 6,
  glossary: 14,
  "qualified-part": 14,
};

/**
 * Two words may match through a shared prefix only when the leftover of the
 * longer word looks like an inflection of the same word — a stem suffix or a
 * 1-2 character tail (plural, truncation). This keeps word-family matching
 * while killing cross-concept leaks that plain "starts with" allowed:
 *
 *   "authentication" ~ "authenticate"  (remainder "ation")   ✓ same word
 *   "authorized"     ~ "authorize"     (remainder "d")       ✓ same word
 *   "authorize"      ~ "auth"          (remainder "orize")   ✗ different word
 *   "configuration"  ~ "config"        (remainder "uration") ✗ abbreviation —
 *      matched by the explicit glossary pair instead, so short forms stay
 *      deliberate vocabulary.
 */
/**
 * Word-family check through the shared stem. Two words relate when the text
 * they share is long enough to be a real stem and the leftovers on both
 * sides are inflectional shapes (stem suffixes in either language style,
 * verbal derivations like -ate/-ize, or a 1-2 character tail such as a
 * plural). What plain "starts with" allowed but this rejects:
 *
 *   "authentication" ~ "authenticate"  ("ation" / "ate")   ✓ one word family
 *   "authorized"     ~ "authorize"     ("d" / "")          ✓ one word family
 *   "authorize"      ~ "auth"          ("orize" / "")      ✗ different word
 *   "author"         ~ "auth"          ("or" / "")         ✗ different word
 *   "configuration"  ~ "config"        ("uration" / "")    ✗ abbreviation —
 *      handled by the explicit glossary pair, so short forms stay
 *      deliberate vocabulary, never accidental substrings.
 */
export function sameFamily(a: string, b: string): boolean {
  if (a === b) return true;
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++;
  if (shared < 4) return false;
  const ra = a.slice(shared);
  const rb = b.slice(shared);
  const tailFamily = (tail: string): boolean =>
    tail.length === 0 ||
    COMMON_INFLECTIONS.has(tail) ||
    (tail.length >= 3 && COMMON_INFLECTIONS.has(tail.slice(1)));
  // Both sides keep a tail: each tail must look inflectional on its own.
  if (ra.length > 0 && rb.length > 0) {
    return tailFamily(ra) && tailFamily(rb);
  }
  // One word ends where the other continues: the extension must be a true
  // inflection of the consumed word — never a loose 1–3 char tail that
  // merely shares letters ("auth" extended by the word-author "or", or by
  // a loose agentive "r"/"er", is a different word). Agentive extensions
  // ("scheduler" of "schedule") drop out by design; exact and stem
  // variants still cover those lookups.
  const rest = ra.length > 0 ? ra : rb;
  return ONE_SIDED_INFLECTIONS.has(rest);
}

const ENTRY_POINT_PATTERNS = [
  /(?:^|\/)(?:index|main|app|entry|cli|root|server)\.(?:tsx?|jsx?|mjs|cjs)$/i,
  /(?:^|\/)(?:page|layout)\.(?:tsx?|jsx?)$/i,
  /(?:^|\/)(?:route|router)\.(?:tsx?|jsx?)$/i,
  /(?:^|\/)(?:config|setup)\.(?:tsx?|jsx?|mjs|cjs)$/i,
];

/**
 * Normalizes query string and extracts candidate identifier tokens, path fragments,
 * and keywords across camelCase, snake_case, and kebab-case.
 */
export function extractQueryTokens(rawQuery: string): string[] {
  const query = rawQuery.trim();
  if (!query) return [];

  const tokens = new Set<string>();

  // Extract explicit path-like or dot-like tokens (e.g. "auth/session.ts", "lib/ai", "route.ts")
  const pathMatches = query.match(/[a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+/g) ?? [];
  for (const m of pathMatches) {
    const cleanPath = m.replace(/[.,:;!?]+$/, "");
    if (cleanPath) tokens.add(cleanPath.toLowerCase());
  }

  // Split into whitespace and punctuation separated words
  const words = query
    .replace(/[^\w\s\-./]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const word of words) {
    const cleanWord = word.replace(/[.\-]+$/, "");
    const lower = cleanWord.toLowerCase();
    if (lower.length >= 2 && !STOP_WORDS.has(lower)) {
      tokens.add(lower);
    }

    // Split camelCase and PascalCase identifiers (e.g. "createAdminSupabase" -> "create", "admin", "supabase")
    const camelParts = cleanWord.replace(/([a-z])([A-Z])/g, "$1 $2").split(/\s+/);
    if (camelParts.length > 1) {
      for (const part of camelParts) {
        const pLower = part.toLowerCase();
        if (pLower.length >= 2 && !STOP_WORDS.has(pLower)) {
          tokens.add(pLower);
        }
      }
    }

    // Split snake_case and kebab-case identifiers (e.g. "auth_middleware" -> "auth", "middleware")
    const splitParts = cleanWord.split(/[-_]/);
    if (splitParts.length > 1) {
      for (const part of splitParts) {
        const pLower = part.toLowerCase();
        if (pLower.length >= 2 && !STOP_WORDS.has(pLower)) {
          tokens.add(pLower);
        }
      }
    }
  }

  return [...tokens];
}

/**
 * Core deterministic retrieval engine:
 * 1. Discovers seeds across symbols, routes, and file paths.
 * 2. Ranks candidates by evidence match strength.
 * 3. Expands seeds through 1-hop dependency relationships.
 * 4. Merges overlapping windows.
 * 5. Retrieves bounded source code windows using the content read service.
 */
/** Request-local metadata and verified windows; never share across requests. */
export function createRetrievalSnapshot(db: Db, analysisId: string, publication: BackfillDeps["publication"]) {
  const entries = new Map<string, Promise<unknown>>();
  return {
    read<T>(key: string, load: () => Promise<T>): Promise<T> {
      const existing = entries.get(key);
      if (existing) return existing as Promise<T>;
      const pending = load();
      entries.set(key, pending);
      // Optional reads use undefined for a failed load, distinct from a
      // successful empty table. Neither failure may poison later passes.
      void pending.then(value => {
        if (value === undefined && entries.get(key) === pending) entries.delete(key);
      }, () => { if (entries.get(key) === pending) entries.delete(key); });
      return pending;
    },
    matches(candidate: Db, id: string, pin: BackfillDeps["publication"]) {
      return candidate === db && id === analysisId && pin === publication;
    },
  };
}

export async function retrieveGroundedContext(
  db: Db,
  analysisId: string,
  rawQuery: string,
  budget: RetrievalBudget = {},
  conceptIndex?: import("./concepts/index.ts").ConceptIndex | null,
  /**
   * Backfill dependencies for the window reads. An `absent` row's verified
   * content may still be served (and the row flipped to `stored`) through
   * this read; production uses the defaults (admin writer, commit-pinned
   * fetch, process cache). Tests inject a stub; every existing caller keeps
   * today's behavior untouched.
   */
  backfillDeps: BackfillDeps = {},
  semantics?: SemanticFactsV1,
  observer: QAObserver = {},
  snapshot?: ReturnType<typeof createRetrievalSnapshot>,
  semantic?: SemanticRequest,
): Promise<RetrievalResult> {
  const trace=(stage:string,candidates:readonly (TargetWindow & {text?:string})[],reason?:string)=>{
    if(!observer.onRetrievalTrace)return;
    observer.onRetrievalTrace({stage,queryId:createHash('sha256').update(rawQuery).digest('hex'),reason,
      candidates:candidates.map((w,i)=>({fileId:w.fileId,path:w.path,contentHash:w.contentHash,startLine:w.startLine,endLine:w.endLine,
        rank:i+1,score:w.score,effectiveScore:effectiveScore(w),fusionRank:w.fusionRank,semanticCore:w.semanticCore,coreStart:w.coreStart,coreEnd:w.coreEnd,exactAnchor:w.exactAnchor,
        strategies:w.strategies,semanticOccurrences:w.semanticOccurrences,
        ...(w.text!==undefined?{characters:w.text.length,tokens:estimateCodeTokens(w.text)}:{})}))});
  };
  const { publication } = backfillDeps;
  if (snapshot && !snapshot.matches(db, analysisId, publication)) throw new Error("Retrieval snapshot scope mismatch");
  const readMetadata = <T>(key: string, load: () => Promise<T>) => snapshot ? snapshot.read(key, load) : load();
  if (publication && publication.analysisId !== analysisId) throw new Error("Retrieval publication does not belong to the analysis");
  const readWindow = async (file: Pick<TargetWindow, "fileId" | "contentHash" | "path">, start: number, end: number) => {
    observer.signal?.throwIfAborted();
    const text = await readMetadata(JSON.stringify(["window", file.fileId, file.contentHash, start, end]), async () => {
      observer.onActivity?.({ type: "reading", path: file.path });
      const text = await getFileLines(db, file.fileId, start, end, publication ? { ...backfillDeps, expectedHash: file.contentHash } : backfillDeps);
      observer.signal?.throwIfAborted();
      if (text !== null) observer.onActivity?.({ type: "read", path: file.path });
      return text ?? undefined;
    });
    observer.signal?.throwIfAborted();
    return text ?? null;
  };
  const config = { ...DEFAULT_BUDGET, ...budget };
  const tokens = extractQueryTokens(rawQuery);
  const plan = planQuestion(rawQuery, conceptIndex ?? undefined);
  // The planner separates generic action verbs ("implement", "handle", …)
  // from concepts; retrieval keeps them eligible but demoted (§ stages).
  const genericTokens = new Set(
    plan.unusedTokens
      .filter((u) => u.reason === "generic-verb")
      .map((u) => u.word),
  );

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

  // Stage 1: Load indexed files for this analysis
  const fileQuery = () => withinQuestionPublication(db
    .from("files")
    .select("id, path, hash, lines, content_status, file_roles(role, source)", { count: "exact" })
    .eq("analysis_id", analysisId), publication)
    .is("skip_reason", null);
  const filesData = await readMetadata("files", () => readComplete(fileQuery(), (from, to) => fileQuery().order("id").range(from, to)));

  const fileMap = new Map<
    string,
    {
      id: string;
      path: string;
      hash: string;
      lines: number;
      role: string | null;
    }
  >();

  for (const f of filesData ?? []) {
    // CI-4 security gate: only field-trusted content may become retrieval
    // evidence. Excluded and legacy-unclassified files never enter the
    // candidate map at construction, so no later stage — symbol/route/path
    // seeding, graph expansion or derived-reference resolution, which all
    // resolve neighbours strictly against this map — can reintroduce them.
    // `stored` and `absent` stay candidates: an absent file's window is only
    // served after the content read service authorizes its verified backfill.
    // For code files, `stored` and `absent` stay candidates (lazy backfill).
    // For non-code files, strictly allow only eligible primary manifests that
    // are already securely stored. Absent, excluded, legacy-unclassified, or
    // unrecognized non-code files are never retrieval candidates.
    if (f.content_status === "excluded" || f.content_status === "legacy_unclassified") {
      continue;
    }

    const isCode = isCodeFile(f.path);
    const filename = f.path.split("/").pop() ?? f.path;
    const isPrimaryManifest = PRIMARY_MANIFEST_NAMES.has(filename);

    if (!isCode) {
      if (!isPrimaryManifest || f.content_status !== "stored") {
        continue;
      }
    }
    if (f.hash && typeof f.lines === "number") {
      const roleRow = f.file_roles?.[0];
      fileMap.set(f.id, {
        id: f.id,
        path: f.path,
        hash: f.hash,
        lines: f.lines,
        role: roleRow?.role ?? null,
      });
    }
  }

  if (fileMap.size === 0) {
    return {
      analysisId,
      query: rawQuery,
      tokens,
      plan,
      windows: [],
      files: [],
      totalCharacters: 0,
      insufficientEvidence: true,
    };
  }

  // Stage 2: Discover candidate seeds from symbols, routes, and files
  // Overlap optional discovery with lexical symbol/route/path reads, after
  // establishing an eligible file universe. Observe fatal errors immediately.
  const semanticWork=semantic?.discover().then(value=>({value}),error=>({error}));
  const seedWindows: TargetWindow[] = [];

  const GENERIC_QUERY_WORDS = new Set([
    "controller", "controllers", "handler", "handlers", "service", "services",
    "middleware", "middlewares", "model", "models", "schema", "schemas",
    "route", "routes", "router", "routers", "endpoint", "endpoints",
    "component", "components", "store", "stores",
    "file", "files", "function", "functions", "method", "methods",
    "class", "classes", "module", "modules", "type", "types",
    "code", "config", "configuration",
    "call", "create", "handle", "implement", "learn", "need", "run", "tell",
    "understand", "want", "write", "locate", "located", "find", "get", "use",
  ]);

  const repoTokens = new Set<string>();
  try {
    const { data: analysisData } = await db
      .from("analyses")
      .select("projects(repo_name, repo_owner)")
      .eq("id", analysisId)
      .single();
    if (analysisData?.projects) {
      const p = analysisData.projects as { repo_name?: string; repo_owner?: string };
      if (p.repo_name) {
        for (const st of identifierSubtokens(p.repo_name)) repoTokens.add(st.toLowerCase());
      }
      if (p.repo_owner) {
        for (const st of identifierSubtokens(p.repo_owner)) repoTokens.add(st.toLowerCase());
      }
    }
  } catch {
    // Offline fixtures or stub dbs may not have projects relation
  }

  const domainTokens = new Set(
    tokens.filter(
      (t) => !GENERIC_QUERY_WORDS.has(t) && !STOP_WORDS.has(t) && !repoTokens.has(t) && t.length >= 3,
    ),
  );
  const matchedDomainTokens = new Set<string>();

  // A. Search symbols, matched against both the full identifier and its
  // subtokens ("AuthService" -> ["auth","service"]) for every concept
  // variant the query token expands to.
  // The core span (end_line) is served from the same row when the runtime
  // schema exposes it (production does); the typed fallback keeps older
  // generated typings and mock rows readable, mirroring the Phase-2 read.
  const symbolRows = await readMetadata("symbols", async () => {
    let symbolRows: Record<string, unknown>[] = [];
    try {
      const query = () => withinQuestionPublication(db
        .from("symbols")
        .select("file_id, name, kind, line, end_line, exported", { count: "exact" })
        .eq("analysis_id", analysisId), publication);
      symbolRows = await readComplete(query(), (from, to) => query().order("id").range(from, to));
    } catch {
      symbolRows = [];
    }
    if (symbolRows.length === 0) {
      const query = () => withinQuestionPublication(db
        .from("symbols")
        .select("file_id, name, kind, line, exported", { count: "exact" })
        .eq("analysis_id", analysisId), publication);
      const initial = await query();
      if (initial.error) return undefined;
      symbolRows = await readComplete(Promise.resolve(initial), (from, to) => query().order("id").range(from, to));
    }
    return symbolRows;
  }) ?? [];

  const declarationRows: Record<string, unknown>[] = [];
  if (publication?.publicationId && semantics) {
    const sources = new Map(semantics.sources.map(source => [source.id, source]));
    const byPath = new Map([...fileMap.values()].map(file => [file.path, file]));
    const seen = new Set(symbolRows.map(row => JSON.stringify([row.file_id, row.name, row.line])));
    for (const declaration of semantics.declarations) {
      if (declaration.origin.kind !== "repository" || !declaration.name) continue;
      const name = declaration.name.toLowerCase();
      const parts = identifierSubtokens(declaration.name);
      if (!tokens.some(token => domainTokens.has(token) && (name === token || parts.includes(token)))) continue;
      for (const site of declaration.origin.sites) {
        const source = sources.get(site.extent.source);
        const file = source && byPath.get(source.path);
        const line = (site.name ?? site.extent).start.line;
        const key = JSON.stringify([file?.id, declaration.name, line]);
        if (!file || file.hash !== source?.sha256 || line < 1 || line > file.lines || seen.has(key)) continue;
        declarationRows.push({
          file_id: file.id, name: declaration.name, kind: declaration.kind, line,
          exported: declaration.exported === true, semantic: true,
        });
        seen.add(key);
        if (declarationRows.length >= 32) break;
      }
      if (declarationRows.length >= 32) break;
    }
  }

  if (symbolRows.length || declarationRows.length) {
    for (const row of [...symbolRows, ...declarationRows]) {
      const sym = {
        file_id: row.file_id as string,
        name: row.name as string,
        kind: row.kind as string,
        line: row.line as number,
        exported: row.exported as boolean,
        ...(typeof row.end_line === "number" ? { end_line: row.end_line } : {}),
      };
      const file = fileMap.get(sym.file_id);
      if (!file) continue;

      const nameLower = sym.name.toLowerCase();
      const subtokens = identifierSubtokens(sym.name);
      let bestConcept = 0;
      let bestGeneric = 0;
      let matchedToken = "";

      const matchedConceptTokens = new Set<string>();
      for (const token of tokens) {
        const generic = genericTokens.has(token) || repoTokens.has(token);
        for (const { text: variant, kind } of tokenVariants(token)) {
          const penalty = KIND_PENALTY[kind];
          let score = 0;
          if (nameLower === variant) {
            score = 100;
          } else if (subtokens.includes(variant)) {
            score = 95;
          } else {
            // Word-family prefixes only (see sameFamily): "authentication"
            // still matches "authenticate", but unrelated words that merely
            // share the beginning ("authorize"/"author" vs "auth") no longer
            // leak into the concept.
            const fullName = sameFamily(nameLower, variant);
            const sub = subtokens.some((st) => sameFamily(st, variant));
            if (fullName) score = 75;
            else if (sub) score = 55;
            else if (variant.length >= 5 && subtokens.some((st) => st.includes(variant))) score = 40;
          }
          if (score > 0 && !generic) {
            matchedConceptTokens.add(token);
          }
          const scored = score - penalty;
          // Concept evidence always outranks generic-verb evidence.
          if (generic) {
            if (scored > bestGeneric) {
              bestGeneric = scored;
              matchedToken = token;
            }
          } else if (scored > bestConcept) {
            bestConcept = scored;
            matchedToken = token;
          }
        }
      }
      // A window matched only through generic verbs ("implement", "handle"…)
      // is demoted so verb-named code cannot drown concept-named code.
      const genericOnly = bestConcept === 0 && bestGeneric > 0;
      let bestScore = genericOnly ? bestGeneric - GENERIC_PENALTY : bestConcept;
      if (bestScore > 0 && matchedConceptTokens.size >= 2) {
        bestScore += 12;
      }
      if (bestScore > 0 && plan.intent === "cli-execution") {
        const pLower = file.path.toLowerCase();
        const fn = pLower.split("/").pop() ?? pLower;
        const isExplicit = rawQuery.toLowerCase().includes(fn) || rawQuery.toLowerCase().includes(pLower);
        if (!isExplicit) {
          const isCli = pLower.includes("/cli/") || pLower.startsWith("cli/") || file.role === "cli" || pLower.includes("/bin/") || pLower.startsWith("bin/") || pLower.includes("/commands/") || pLower.includes("/cmd/");
          if (isCli) {
            bestScore += 20;
          } else if (pLower.includes("/components/") || pLower.includes("/ui/") || pLower.includes("/docs/") || pLower.includes("/examples/") || (file.role !== null && FRONTEND_ROLES.has(file.role))) {
            bestScore = 0;
          } else {
            bestScore = Math.min(bestScore, 40);
          }
        }
      }

      if (bestScore > 0) {
        if (domainTokens.has(matchedToken)) {
          matchedDomainTokens.add(matchedToken);
        }
        if (sym.exported) bestScore += 5;
        const isCliFile = plan.intent === "cli-execution" && (file.path.startsWith("cli/") || file.path.includes("/cli/") || file.role === "cli" || file.path.includes("/bin/"));
        const padBefore = isCliFile ? 5 : 15;
        const padAfter = isCliFile ? 20 : 25;
        const startLine = Math.max(1, sym.line - padBefore);
        // The matched evidence core: the symbol's own span, clamped to the
        // file. Whole-span conservation is a serving invariant — a window
        // can compact toward the core but never split or omit it.
        const coreEnd =
          typeof sym.end_line === "number" && sym.end_line > sym.line
            ? Math.min(sym.end_line, file.lines)
            : Math.min(file.lines, sym.line);
        const endLine = Math.min(file.lines, Math.max(sym.line + padAfter, coreEnd));
        seedWindows.push({
          fileId: file.id,
          path: file.path,
          contentHash: file.hash,
          totalLines: file.lines,
          startLine,
          endLine,
          score: bestScore,
          strategies: ["symbol"],
          ...(semantic&&tokens.includes(sym.name.toLowerCase())&&explicitSymbolAnchor(rawQuery,sym.name)?{exactAnchor:true}:{}),
          reason: `${row.semantic ? "indexed declaration" : "symbol"} "${sym.name}" (${sym.kind}) matches token "${matchedToken}"${genericOnly ? " (generic verb only, demoted)" : ""}`,
          coreStart: sym.line,
          coreEnd,
        });
      }
    }
  }

  // API-surface appendix per file path, prebuilt from the same symbol rows
  // Stage A already read. Every new serving phase below includes this block
  // cost in its budget check, so a full package never has to give up a whole
  // window just to make room for the appendix the prompt was always going to
  // attach to its line-1 windows.
  const apiBlockByPath = new Map<string, string>();
  {
    const symbolsByPathAll = new Map<string, NonNullable<RetrievalResult["symbols"]>>();
    for (const row of symbolRows) {
      const file = fileMap.get(row.file_id as string);
      if (!file) continue;
      const list = symbolsByPathAll.get(file.path) ?? [];
      list.push(mapSymbolCandidateRow(row, file.path));
      symbolsByPathAll.set(file.path, list);
    }
    for (const [path, syms] of symbolsByPathAll) {
      apiBlockByPath.set(path, formatApiSurfaceFor(syms));
    }
  }

  // B. Search routes
  const routeQuery = () => withinQuestionPublication(db
    .from("routes")
    .select("file_id, method, path, line", { count: "exact" })
    .eq("analysis_id", analysisId), publication);
  const routesData = await readMetadata("routes", async () => {
    const routeFirst = await routeQuery();
    if (routeFirst.error) return undefined;
    return readComplete(Promise.resolve(routeFirst), (from, to) => routeQuery().order("id").range(from, to));
  });

  // HTTP methods the query spells out in upper case ("GET /users"); see the
  // demotion in the loop below.
  const explicitMethods = new Set(
    (rawQuery.match(EXPLICIT_HTTP_METHODS) ?? []).map((m) => m.toLowerCase()),
  );

  if (routesData) {
    for (const route of routesData) {
      const file = fileMap.get(route.file_id);
      if (!file) continue;

      const routeLower = route.path.toLowerCase();
      const methodLower = route.method.toLowerCase();
      const segments = routeLower.split(/[^a-z0-9]+/).filter(Boolean);
      let bestConcept = 0;
      let bestGeneric = 0;
      let matchedToken = "";

      for (const token of tokens) {
        const generic = genericTokens.has(token) || repoTokens.has(token);
        for (const { text: variant, kind } of tokenVariants(token)) {
          const penalty = KIND_PENALTY[kind];
          let score = 0;
          if (segments.some((s) => s === variant)) {
            score = 100;
          } else if (variant.length >= 3 && routeLower.includes(variant)) {
            score = 65;
          } else if (methodLower === variant) {
            score = 50;
          } else continue;
          const scored = score - penalty;
          if (generic) {
            if (scored > bestGeneric) { bestGeneric = scored; matchedToken = token; }
          } else if (scored > bestConcept) {
            bestConcept = scored; matchedToken = token;
          }
        }
      }
      const genericOnly = bestConcept === 0 && bestGeneric > 0;
      let bestScore = genericOnly ? bestGeneric - GENERIC_PENALTY : bestConcept;
      // A method spelled in upper case in the query ("GET /users") is part of
      // what is asked for: a route registered for another method keeps its
      // path match but loses its standing as a full match. The tokenizer
      // can't carry this signal — "get" is a stop-word it drops, and lowercase
      // method words are ordinary English — so the explicitness is read from
      // the raw query's casing. Path-only queries match no methods and are
      // never demoted.
      let mismatchNote = "";
      if (bestScore > 0 && explicitMethods.size > 0 && !explicitMethods.has(methodLower)) {
        bestScore -= ROUTE_METHOD_MISMATCH_PENALTY;
        mismatchNote = " (explicit method mismatch, demoted)";
      }

      if (bestScore > 0) {
        if (domainTokens.has(matchedToken)) {
          matchedDomainTokens.add(matchedToken);
        }
        const startLine = Math.max(1, route.line - 10);
        const endLine = Math.min(file.lines, route.line + 30);
        seedWindows.push({
          fileId: file.id,
          path: file.path,
          contentHash: file.hash,
          totalLines: file.lines,
          startLine,
          endLine,
          score: bestScore,
          strategies: ["route"],
          reason: `route "${route.method} ${route.path}" matches token "${matchedToken}"${genericOnly ? " (generic verb only, demoted)" : ""}${mismatchNote}`,
        });
      }
    }
  }

  // C. Search file paths: matched against the filename (strongest), then any
  // path segment, using the same concept variants and identifier subtokens,
  // so "authentication" finds src/middlewares/auth.middleware.js and
  // "database" finds src/database/connectDB.js without substring noise.
  const explicitNamedPaths = new Set(
    (rawQuery.match(/[a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+/g) ?? []).map((p) => p.toLowerCase()),
  );
  const hasExplicitFileMatch = [...fileMap.values()].some((f) => {
    const p = f.path.toLowerCase();
    const fn = p.split("/").pop() ?? p;
    return explicitNamedPaths.has(p) || explicitNamedPaths.has(fn);
  });

  for (const file of fileMap.values()) {
    const pathLower = file.path.toLowerCase();
    const filename = pathLower.split("/").pop() ?? pathLower;
    const nameParts = [
      ...identifierSubtokens(filename),
      ...pathLower.split("/").flatMap((seg) => identifierSubtokens(seg)),
    ];
    const filenameParts = new Set([filename, ...identifierSubtokens(filename)]);
    const matchedVariants = new Set<string>();
    let bestConcept = 0;
    let bestGeneric = 0;
    let matchedToken = "";
    let matchedKind: TokenVariant["kind"] = "original";
    let genericOnly = false;

    for (const token of tokens) {
      const generic = genericTokens.has(token);
      for (const { text: variant, kind } of tokenVariants(token)) {
        const penalty = KIND_PENALTY[kind];
        let score = 0;
        if (filename === variant || pathLower === variant) {
          score = 85;
        } else if (filenameParts.has(variant)) {
          score = 80;
        } else if (variant.length >= 3 && nameParts.includes(variant)) {
          score = 70;
        } else if (variant.length >= 5 && pathLower.includes(variant)) {
          score = 45;
        }
        const scored = score - penalty;
        if (scored > (generic ? bestGeneric : bestConcept)) {
          if (generic) bestGeneric = scored;
          else {
            bestConcept = scored;
            genericOnly = false;
          }
          matchedToken = token;
          matchedKind = kind;
        }
        if (score > 0) matchedVariants.add(variant);
      }
      genericOnly = bestConcept === 0 && bestGeneric > 0;
    }
    let bestScore = genericOnly ? bestGeneric - GENERIC_PENALTY : bestConcept;
    // Corroboration: two distinct concept variants in one path (e.g. an SDK
    // client package matching both "packages" and "client") confirm the same
    // idea from different segments — a single segment hit alone does not.
    // Ranks the public client surface into the same band as weaker exact
    // matches rather than below every loosely-related support file.
    if (bestScore > 0 && matchedVariants.size >= 2) bestScore += 14;

    const isExplicitlyNamed = explicitNamedPaths.has(pathLower) || explicitNamedPaths.has(filename);
    if (isExplicitlyNamed) {
      bestScore = 120;
      matchedToken = filename;
    } else if (plan.intent === "cli-execution" && bestScore > 0) {
      const isCli = pathLower.includes("/cli/") || pathLower.startsWith("cli/") || file.role === "cli" || pathLower.includes("/bin/") || pathLower.startsWith("bin/") || pathLower.includes("/commands/") || pathLower.includes("/cmd/");
      if (isCli) {
        bestScore += 25;
      } else if (pathLower.includes("/components/") || pathLower.includes("/ui/") || pathLower.includes("/docs/") || pathLower.includes("/examples/") || (file.role !== null && FRONTEND_ROLES.has(file.role))) {
        bestScore = 0;
      } else {
        bestScore = Math.min(bestScore, 40);
      }
    }
    if (hasExplicitFileMatch && !isExplicitlyNamed && matchedKind === "glossary") {
      bestScore = 0;
    }

    if (bestScore > 0) {
      if (isExplicitlyNamed) {
        for (const dt of domainTokens) matchedDomainTokens.add(dt);
      } else if (domainTokens.has(matchedToken)) {
        matchedDomainTokens.add(matchedToken);
      }
      if (file.role) bestScore += 10;
      const explicitSymbols = isExplicitlyNamed
        ? seedWindows.filter(s => s.fileId === file.id && s.strategies?.includes("symbol"))
        : [];
      if (explicitSymbols.length > 0) {
        // Prefer the requested implementation to a file header that may
        // contain large assets or unrelated declarations.
        for (const symbol of explicitSymbols) {
          symbol.strategies = [...new Set([...(symbol.strategies ?? []), "explicit-path" as const, "path" as const])];
          symbol.score = Math.max(symbol.score, bestScore);
          symbol.reason = `file explicitly named in query ("${filename}"); ${symbol.reason}`;
        }
        continue;
      }
      const existingSymbol = plan.intent === "cli-execution" && seedWindows.find((s) => s.fileId === file.id && s.strategies?.includes("symbol"));
      if (existingSymbol && !isExplicitlyNamed) {
        if (!existingSymbol.strategies?.includes("path")) {
          existingSymbol.strategies = [...(existingSymbol.strategies ?? []), "path"];
        }
        existingSymbol.score = Math.max(existingSymbol.score, bestScore);
        existingSymbol.reason += `; file path matches token "${matchedToken}"`;
      } else {
        const endLine = Math.min(file.lines, 50);
        seedWindows.push({
          fileId: file.id,
          path: file.path,
          contentHash: file.hash,
          totalLines: file.lines,
          startLine: 1,
          endLine,
          score: bestScore,
          strategies: isExplicitlyNamed ? ["explicit-path", "path"] : ["path"],
          reason: isExplicitlyNamed
            ? `file explicitly named in query ("${filename}")`
            : `file path matches token "${matchedToken}"${genericOnly ? " (generic verb only, demoted)" : ""}`,
        });
      }
    }
  }

  // C3. Entry points the repository itself declares or infers. When the query
  // asks where execution begins ("Where does the application start?"), the
  // facts in entry_points are the answer even when no path or symbol spells
  // "start" — the parser recorded that a manifest names this file. Two gates
  // keep this from promoting unrelated files: the query must ask the
  // entry-point concept (ENTRY_INTENT_WORDS), and it must not already name a
  // file, which the explicit-path stage answers without extra candidates.
  // Unresolved declarations seed nothing — there is no file to open.
  if (queryAsksForEntryPoints(tokens) && !hasExplicitFileMatch) {
    let entryRows: {
      path: string;
      kind: string;
      source: string;
      manifest_path: string | null;
      detail: string | null;
      resolved: boolean;
    }[] = [];
    try {
      const { data, error } = await withinQuestionPublication(db
        .from("entry_points")
        .select("path, kind, source, manifest_path, detail, resolved")
        .eq("analysis_id", analysisId), publication);
      if (!error && Array.isArray(data)) {
        entryRows = data as typeof entryRows;
      }
    } catch {
      // Mock or legacy schemas may not serve entry_points; absence seeds
      // nothing, the same compatibility the symbol stage keeps.
    }
    const fileByPath = new Map(
      [...fileMap.values()].map((f) => [f.path.toLowerCase(), f] as const),
    );
    const candidates = entryRows
      .filter((e) => e.resolved)
      .map((e) => ({
        row: e,
        file: fileByPath.get(e.path.toLowerCase()),
        // How strongly the query names this entry: its path, its declaring
        // manifest or its bin name echoing a query word ranks the fact above
        // the other declared entries, the way "main" finds the main entry.
        relevance: scoreAgainst(tokens, [e.path, e.source, e.manifest_path ?? "", e.detail ?? ""]),
      }))
      .filter((c) => c.file !== undefined);

    // Deterministic order: declared facts before inferred ones, then the
    // entries the query names most directly, then a stable path/source order.
    // Duplicate declarations of one file collapse to the most canonical
    // source ("main" before "bin" before the rest).
    const sourceRank = (source: string) => (source.endsWith("main") ? 0 : source.endsWith("bin") ? 1 : 2);
    candidates.sort(
      (a, b) =>
        Number(b.row.kind === "declared") - Number(a.row.kind === "declared") ||
        b.relevance - a.relevance ||
        sourceRank(a.row.source) - sourceRank(b.row.source) ||
        a.row.path.localeCompare(b.row.path) ||
        a.row.source.localeCompare(b.row.source),
    );
    const byPath = new Map<string, (typeof candidates)[number]>();
    for (const candidate of candidates) {
      const key = candidate.row.path.toLowerCase();
      if (!byPath.has(key)) byPath.set(key, candidate);
    }

    for (const { row, file, relevance } of [...byPath.values()].slice(0, MAX_ENTRY_SEEDS)) {
      const bonus = relevance >= 90 ? 15 : relevance >= 50 ? 8 : 0;
      seedWindows.push({
        fileId: file!.id,
        path: file!.path,
        contentHash: file!.hash,
        totalLines: file!.lines,
        startLine: 1,
        endLine: Math.min(file!.lines, 50),
        score: (row.kind === "declared" ? 60 : 45) + bonus,
        strategies: ["entry-point"],
        reason: `${row.kind} entry point (${sanitizeEvidenceValue(row.source)}${
          row.detail ? `, ${sanitizeEvidenceValue(row.detail)}` : ""
        })`,
      });
    }

    // The concepts the query used to ask for entries ground the topic only
    // when the repository actually has entry evidence; without this the
    // domain-token gate below would discard the seeds the stage just earned.
    if (byPath.size > 0) {
      for (const token of tokens) {
        if (domainTokens.has(token) && queryAsksForEntryPoints([token])) {
          matchedDomainTokens.add(token);
        }
      }
    }
  }

  // C2. Role-aware seeding: the pipe already labels files by architectural
  // role (model, router, middleware, controller, service, ...); a question
  // that names an architecture concept should find those files even when no
  // path or symbol name echoes the wording. Ranks below name matches so it
  // only carries files into the budget that belong to the named concept.
  const broadQuery = isOnboardingQuery(rawQuery);
  const hasDirectSeeds = seedWindows.some((s) => !s.strategies?.includes("role"));
  if (broadQuery || hasDirectSeeds || budget.isIterativePass) {
  for (const hint of ROLE_HINTS) {
    const tokensForRole = tokens.filter(
      (token) => tokenVariants(token).some((v) => hint.words.includes(v.text)),
    );
    if (tokensForRole.length === 0) continue;

    for (const file of fileMap.values()) {
      if (file.role !== hint.role) continue;
      const endLine = Math.min(file.lines, 50);
      seedWindows.push({
        fileId: file.id,
        path: file.path,
        contentHash: file.hash,
        totalLines: file.lines,
        startLine: 1,
        endLine,
        score: 55,
        strategies: ["role"],
        reason: `file holds the "${hint.role}" role, which the question's topic names`,
      });
    }
  }

  // D. For broad repository or onboarding queries, prioritize foundational
  // entry points and hubs. These are *generic* seeds — they never displace
  // real concept matches. A specific question that matches no concept
  // vocabulary instead short-circuits to insufficient evidence rather than
  // being papered over with bootstrap files.
  }
  if (broadQuery) {
    type FileRecord = { id: string; path: string; hash: string; lines: number; role: string | null };
    const scoredFiles: { file: FileRecord; score: number; reason: string; strategy: string }[] = [];
    for (const file of fileMap.values()) {
      let score = 0;
      let reason = "";
      let strategy = "entry";

      const isEntry = ENTRY_POINT_PATTERNS.some((p) => p.test(file.path));
      if (isEntry) {
        score = 30;
        strategy = "entry";
        reason = "primary application entry point / core module";
      // Modern taxonomy roles name the repository's routable surfaces; they
      // seed like entry points for broad queries. "route"/"entry" stay for
      // analyses stored under an older taxonomy.
      } else if (
        file.role === "router" || file.role === "page-route" || file.role === "api-endpoint" ||
        file.role === "route" || file.role === "entry"
      ) {
        score = 28;
        strategy = "entry";
        reason = `core role "${file.role}"`;
      } else if (file.path.split("/").length <= 2) {
        score = 24;
        strategy = "entry";
        reason = "shallow repository structure file";
      }

      if (score > 0) {
        scoredFiles.push({ file, score, reason, strategy });
      }
    }

    scoredFiles.sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path));

    const maxEntrySeeds = broadQuery ? 4 : 2;
    for (const item of scoredFiles.slice(0, maxEntrySeeds)) {
      const endLine = Math.min(item.file.lines, 40);
      seedWindows.push({
        fileId: item.file.id,
        path: item.file.path,
        contentHash: item.file.hash,
        totalLines: item.file.lines,
        startLine: 1,
        endLine,
        score: item.score,
        strategies: [item.strategy],
        reason: item.reason,
      });
    }
  }

  // For specific (non-broad) queries: verify that the matched seeds actually
  // ground the question's specific domain concepts, rather than matching
  // only generic architecture vocabulary (e.g. "controller", "handler", "service")
  // or generic verbs when the core subject is absent from the repository.
  if (!broadQuery && !budget.isIterativePass && domainTokens.size > 0) {
    if (matchedDomainTokens.size === 0) {
      seedWindows.length = 0;
    }
  }

  // If no seeds found at all, return insufficient evidence early
  if(semanticWork) {
    const outcome=await semanticWork;
    if('error' in outcome)throw outcome.error;
    observer.signal?.throwIfAborted();
    const semanticWindows:TargetWindow[]=[];
    for(const [semanticRank,candidate] of outcome.value.candidates.entries()) {
      const file=fileMap.get(candidate?.file_id);
      if(!file)continue;
      const admitted=await semantic!.admit(candidate,file);
      if(admitted)semanticWindows.push({...admitted,...(admitted.semanticCore?{semanticCore:{...admitted.semanticCore,rank:semanticRank}}:{})});
      else trace('rejected',[{fileId:file.id,path:file.path,contentHash:file.hash,totalLines:file.lines,
        startLine:0,endLine:0,score:0,reason:''}],'source-admission-rejected');
    }
    if(semanticWindows.length) {
      observer.onMetric?.('lexicalCandidates',seedWindows.length);
      const at=performance.now();
      const lexical=[...seedWindows].sort((a,b)=>effectiveScore(b)-effectiveScore(a)||a.path.localeCompare(b.path));
      trace('lexical',lexical);
      trace('admitted',semanticWindows);
      const fused=fuseSeedWindows(lexical,semanticWindows);
      trace('fused',fused);
      seedWindows.splice(0,seedWindows.length,...fused);
      observer.onMetric?.('fusionMs',performance.now()-at);
    }
  }
  if (seedWindows.length === 0) {
    return {
      analysisId,
      query: rawQuery,
      tokens,
      plan,
      windows: [],
      files: [],
      totalCharacters: 0,
      insufficientEvidence: true,
    };
  }

  // Sort seed windows by score descending, then path ascending
  seedWindows.sort((a, b) => fusionPriority(a,b) || effectiveScore(b) - effectiveScore(a) || a.path.localeCompare(b.path));

  // Stage 3: Dependency Graph Expansion (indexed relationships only)
  // Expand the top seed files to their 1-hop neighbours over the analysis's
  // existing import/re-export/dynamic-import/require edges, plus a bounded
  // transitive second hop. Every expansion window is labelled provenance
  // "indexed" — backed by an edge row in this analysis's edges table (the
  // queries filter by analysis_id, so other organizations' graphs are
  // unreachable) — and never claims a relationship kind the schema does
  // not store.
  const topSeedFiles = [
    ...new Set(seedWindows.slice(0, config.seedLimit).map((s) => s.fileId)),
  ];

  const loadEdgeRows = async (focus: string[]) => {
    if (focus.length === 0) return [];
    const { data, error } = await withinQuestionPublication(db
      .from("edges")
      .select("source_file_id, target_file_id, kind")
      .eq("analysis_id", analysisId), publication)
      .or(
        `source_file_id.in.(${focus.join(",")}),target_file_id.in.(${focus.join(",")})`,
      );
    if (error) return [];
    return data ?? [];
  };

  const expandedWindows: TargetWindow[] = [];
  const seenIds = new Set(topSeedFiles);
  if (process.env.RETRIEVAL_DEBUG) {
    console.error(`roots: ${topSeedFiles.map((id) => fileMap.get(id)?.path).join("; ")}`);
  }
  if (topSeedFiles.length > 0) {
    const topSeedSet = new Set(topSeedFiles);
    const hop1Files: string[] = [];

    for (const edge of await loadEdgeRows(topSeedFiles)) {
      const isOutgoing = topSeedSet.has(edge.source_file_id);
      const seedId = isOutgoing ? edge.source_file_id : edge.target_file_id;
      const neighbourId = isOutgoing ? edge.target_file_id : edge.source_file_id;

      // Self-loops, duplicate edge rows and fan-in deduplicate here; edges
      // naming a file of another analysis (or a deleted file) resolve to no
      // local record and are skipped — a missing target can never crash or
      // leak into the window list.
      if (neighbourId === seedId || topSeedSet.has(neighbourId) || seenIds.has(neighbourId)) {
        continue;
      }
      const neighbour = fileMap.get(neighbourId);
      const seedFile = fileMap.get(seedId);
      if (!neighbour || !seedFile) continue;
      observer.signal?.throwIfAborted();
      observer.onActivity?.({ type: "traversal", source: fileMap.get(edge.source_file_id)!.path, target: fileMap.get(edge.target_file_id)!.path });
      seenIds.add(neighbourId);
      hop1Files.push(neighbourId);

      expandedWindows.push({
        fileId: neighbour.id,
        path: neighbour.path,
        contentHash: neighbour.hash,
        totalLines: neighbour.lines,
        startLine: 1,
        endLine: Math.min(neighbour.lines, 45),
        score:
          (edge.kind === "call" ? (isOutgoing ? 42 : 37) : isOutgoing ? 35 : 30) +
          (plan.intent === "cli-execution" && (neighbour.path.startsWith("cli/") || neighbour.path.includes("/cli/") || neighbour.role === "cli" || neighbour.path.includes("/bin/")) ? 80 : 0),
        strategies: ["expansion"],
        provenance: "indexed",
        reason: `1-hop dependency connected to seed "${seedFile.path}" (indexed ${edge.kind} edge)`,
        coreStart: 1,
        coreEnd: Math.min(neighbour.lines, 20),
      });
    }

    // Bounded transitive expansion: exactly one extra hop out of the
    // reached neighbourhood, hard-capped at MAX_TRANSITIVE_WINDOWS windows.
    // Within the cap the planner's expected evidence categories come first
    // (a question that expects "controllers"/"routes"/... evidence prefers
    // relationship targets that live in such paths), then plain path order
    // keeps the choice deterministic. Score 18 keeps every transitive
    // window below all direct and 1-hop evidence; deeper hops are never
    // followed.
    if (hop1Files.length > 0 && plan.intent !== "locate-implementation") {
      const focus = [...topSeedFiles, ...hop1Files].slice(0, 60);
      const hop2IdSeen = new Set(seenIds);
      const hop2Candidates: {
        neighbour: { id: string; path: string; hash: string; lines: number };
        seedFile: { path: string };
        kind: string;
        source: string;
        target: string;
        relevant: boolean;
      }[] = [];
      for (const edge of await loadEdgeRows(focus)) {
        const left = fileMap.get(edge.source_file_id);
        const right = fileMap.get(edge.target_file_id);
        if (!left || !right) continue;
        const seedIsLeft = topSeedSet.has(edge.source_file_id) || hop1Files.includes(edge.source_file_id);
        const seedId = seedIsLeft ? edge.source_file_id : edge.target_file_id;
        const neighbour = seedIsLeft ? right : left;
        const seedFile = seedIsLeft ? left : right;
        if (seedId === neighbour.id || hop2IdSeen.has(neighbour.id)) continue;
        const lower = neighbour.path.toLowerCase();
        hop2Candidates.push({
          neighbour,
          seedFile,
          kind: edge.kind,
          source: left.path, target: right.path,
          relevant: plan.expectedEvidence.some((c) => lower.includes(c.toLowerCase())),
        });
        hop2IdSeen.add(neighbour.id);
      }
      hop2Candidates.sort(
        (a, b) =>
          Number(b.relevant) - Number(a.relevant) ||
          a.neighbour.path.localeCompare(b.neighbour.path),
      );
      for (const { neighbour, seedFile, kind, relevant, source, target } of hop2Candidates.slice(
        0,
        MAX_TRANSITIVE_WINDOWS,
      )) {
        observer.signal?.throwIfAborted();
        observer.onActivity?.({ type: "traversal", source, target });
        seenIds.add(neighbour.id);
        expandedWindows.push({
          fileId: neighbour.id,
          path: neighbour.path,
          contentHash: neighbour.hash,
          totalLines: neighbour.lines,
          startLine: 1,
          endLine: Math.min(neighbour.lines, 45),
          score: kind === "call" ? 22 : 18,
          strategies: ["expansion"],
          provenance: "indexed",
          reason: `2-hop dependency connected to seed "${seedFile.path}" (indexed ${kind} edge, transitive${relevant ? ", expected-evidence priority" : ""})`,
        });
      }
    }
  }

  // Stage 3.5: relationship hints derived from inspected windows.
  // Sources are the top seed windows whose text the pipeline reads through
  // the hash- and size-verified content read service; each contributes at
  // most its own import-family statements. Candidates resolve strictly
  // against this analysis's own file table — specifiers naming files the
  // analysis does not index (packages, missing files, other organizations)
  // produce nothing. Every derived window carries provenance "derived",
  // is worded as a hint ("derived, not an indexed edge"), and is ranked at
  // score 20, below all indexed evidence; presenting a derived
  // relationship as an indexed fact is impossible by construction.
  const derivedWindows: TargetWindow[] = [];
  {
    const inspectedIds = new Set<string>();
    const pathToFile = new Map([...fileMap.values()].map((f) => [f.path, f.id]));
    const derivedSeen = new Set<string>();
    let derivedUsed = 0;
    const inspected = [...seedWindows].sort(
      (a, b) => b.score - a.score || a.path.localeCompare(b.path),
    );
    for (const seed of inspected) {
      if (derivedUsed >= MAX_DERIVED_WINDOWS || inspectedIds.size >= config.seedLimit) break;
      if (inspectedIds.has(seed.fileId)) continue;
      inspectedIds.add(seed.fileId);
      let source: string | null = null;
      try {
        source = await readWindow(seed, seed.startLine, seed.endLine);
      } catch {
        source = null;
      }
      if (!source) continue;
      for (const ref of deriveReferences(source)) {
        if (derivedUsed >= MAX_DERIVED_WINDOWS) break;
        const targetId = specifierCandidates(ref.specifier, seed.path)
          .map((p) => pathToFile.get(p) ?? "")
          .find((id) => id && id !== seed.fileId && !derivedSeen.has(id));
        const target = targetId ? fileMap.get(targetId) : undefined;
        if (!target) continue;
        derivedSeen.add(target.id);
        derivedUsed += 1;
        derivedWindows.push({
          fileId: target.id,
          path: target.path,
          contentHash: target.hash,
          totalLines: target.lines,
          startLine: 1,
          endLine: Math.min(target.lines, 45),
          score: 20,
          strategies: ["derive"],
          provenance: "derived",
          reason: `derived ${ref.kind} reference to "${target.path}" in inspected window of "${seed.path}" (derived, not an indexed edge)`,
        });
      }
    }
  }

  // Stage 4: Deduplicate and merge overlapping line ranges per file
  const allWindows = [...seedWindows, ...expandedWindows, ...derivedWindows];
  trace('expanded',allWindows);
  const mergedWindows = mergeCandidateWindows(allWindows);
  trace('merged',mergedWindows);

  // Sort merged windows by effective score descending (support files demoted)
  const servingPriority = (a: TargetWindow, b: TargetWindow): number =>
    Number(b.strategies?.includes("explicit-path") ?? false) - Number(a.strategies?.includes("explicit-path") ?? false)
    || fusionPriority(a,b) || effectiveScore(b) - effectiveScore(a) || a.path.localeCompare(b.path);
  mergedWindows.sort(servingPriority);

  // Stage 5: Retrieve actual source text and enforce budget.
  // Breadth first: every file gets its best window served before any file
  // claims a second one, so one dense file cannot eat the character budget —
  // a spread of related files grounds answers better than one deep file.
  const order = [...mergedWindows].sort(
    servingPriority,
  );
  const rounds: TargetWindow[][] = [];
  const grouped = new Map<string, { windows: TargetWindow[]; best: TargetWindow }>();
  for (const win of order) {
    const entry = grouped.get(win.fileId);
    if (!entry) {
      grouped.set(win.fileId, { windows: [win], best: win });
      rounds.push([win]);
    } else {
      entry.windows.push(win);
    }
  }
  // Round 1: one window per file in best-score order.
  const allBest = rounds
    .map((group) => group[0]!)
    .sort(servingPriority);
  // Remaining rounds: extra windows per file, interleaved by score so the
  // strongest leftovers land before weaker extras.
  const extras: TargetWindow[] = [];
  {
    const leftovers = order.filter((w) => w !== (grouped.get(w.fileId)?.best ?? w));
    const perFile = new Map<string, TargetWindow[]>();
    for (const w of leftovers) {
      const list = perFile.get(w.fileId) ?? [];
      list.push(w);
      perFile.set(w.fileId, list);
    }
    const queues = [...perFile.values()].map((ws) =>
      ws.sort((a, b) => fusionPriority(a,b) || effectiveScore(b) - effectiveScore(a) || a.startLine - b.startLine),
    );
    let rest = true;
    while (rest) {
      rest = false;
      for (const q of queues) {
        const next = q.shift();
        if (next !== undefined) {
          extras.push(next);
          rest = true;
        }
      }
    }
  }

  // Per-directory breadth rule, applied greedily in score order: the highest
  // remaining candidate wins the next slot unless its directory already holds
  // its round-1 share. A heavily-matched directory cannot claim the budget
  // before other matched directories get in (a cross-file question wants
  // spread over the whole feature — the server side AND the client package
  // side), while a question concentrated in one directory fills every slot
  // with the same files the plain score order would pick. Skipped candidates
  // resume score order right after.
  const orderedForBudget: TargetWindow[] = [];
  const dirCounts = new Map<string, number>();
  const available = [...allBest];
  while (available.length > 0) {
    let picked = -1;
    for (let i = 0; i < available.length; i++) {
      const slash = available[i].path.lastIndexOf("/");
      const dir = slash === -1 ? "" : available[i].path.slice(0, slash);
      const isExplicit = available[i].strategies?.includes("explicit-path");
      const isCliDir = plan.intent === "cli-execution" && (dir === "cli" || dir.endsWith("/cli") || dir.includes("/cli/") || dir.includes("/bin"));
      const maxDir = isCliDir ? 4 : config.maxFilesPerDirectory;
      if (isExplicit || (dirCounts.get(dir) ?? 0) < maxDir) {
        picked = i;
        break;
      }
    }
    if (picked === -1) break;
    const [win] = available.splice(picked, 1);
    const slash = win.path.lastIndexOf("/");
    const dir = slash === -1 ? "" : win.path.slice(0, slash);
    dirCounts.set(dir, (dirCounts.get(dir) ?? 0) + 1);
    orderedForBudget.push(win);
  }
  orderedForBudget.push(...available, ...extras);
  trace('ordered',orderedForBudget);
  if (process.env.RETRIEVAL_DEBUG) {
    for (const [i, win] of orderedForBudget.slice(0, Number(process.env.RETRIEVAL_DEBUG) || 30).entries()) {
      console.error(`budget[${i}] ${win.score} ${win.provenance ?? "-"} ${win.path} ${win.startLine}-${win.endLine} :: ${win.reason.slice(0, 160)}`);
    }
  }

  // Packaging facts ride alongside the code windows. Loaded upfront so the evidence
  // budget accounts for packaging text before candidate window selection.
  const packagingEvidence = await loadPackagingEvidence(db, analysisId, rawQuery, publication);
  let packagingText = formatPackagingEvidence(packagingEvidence);

  const hasExplicitCodeTarget = /[a-zA-Z0-9_\-./]+\.(?:tsx?|jsx?|mjs|cjs|py|rs|go)\b/i.test(rawQuery) || hasExplicitFileMatch;
  const profile = budget.profile ?? (budget.model ? resolveModelProfile(budget.model, resolveBaseUrl()) : undefined);
  if (profile) {
    const promptOverhead = QUESTION_SYSTEM.length + rawQuery.length + 1500;
    const totalEvidenceBudget = Math.max(0, profile.maxInputCharacters - promptOverhead);
    const minCodeReserved = hasExplicitCodeTarget
      ? Math.min(3600, Math.floor(totalEvidenceBudget * 0.75))
      : Math.min(3200, Math.floor(totalEvidenceBudget * 0.65));
    const maxPkgAllowance = Math.max(0, totalEvidenceBudget - minCodeReserved);
    if (packagingText.length > maxPkgAllowance) {
      if (maxPkgAllowance >= 400) {
        const slice = packagingText.slice(0, maxPkgAllowance);
        const lastNewline = slice.lastIndexOf("\n");
        packagingText = lastNewline > 0 ? slice.slice(0, lastNewline) : "";
      } else {
        packagingText = "";
      }
    }
  }

  const limits = computeEvidenceLimits(budget, rawQuery, packagingText);

  // Explicit handling of zero or insufficient remaining evidence budget:
  if (limits.maxCharacters <= 0 || limits.maxTokens <= 0) {
    return {
      analysisId,
      query: rawQuery,
      tokens,
      plan,
      windows: [],
      files: [],
      symbols: [],
      totalCharacters: 0,
      totalTokens: 0,
      renderedCharacters: 0,
      insufficientEvidence: true,
    };
  }

  // Packaging only enters the package if it fits cleanly within the available evidence budget.
  const pkgChars = packagingText.length;
  const pkgTokens = estimateCodeTokens(packagingText);
  const includePackaging = packagingText !== "" && pkgChars + 2 <= limits.maxCharacters && pkgTokens <= limits.maxTokens && (profile ? limits.reservedCharacters <= profile.maxInputCharacters : true);
  const effectivePackagingText = includePackaging ? packagingText : "";

  const retrievedWindows: RetrievedWindow[] = [];
  const includedFilesMap = new Map<
    string,
    { fileId: string; path: string; contentHash: string; totalLines: number; windows: { startLine: number; endLine: number }[] }
  >();
  const fileWindowCounts = new Map<string, number>();
  // Exact per-window serving costs (character header included). Every phase
  // below adds and removes windows through these figures, so character,
  // token and raw-code accounting can never drift between phases.
  const servedCosts = new Map<string, { chars: number; tokens: number }>();
  const servedExplicit = new Set<string>();
  // Per-served-window serving context: the candidate's original bounds and
  // its full already-fetched text. Compacted kernels grow back inside those
  // bounds only, so pad expansion never needs another source read.
  const servedContext = new Map<string, { candidate: TargetWindow; candidateText: string }>();
  const windowKey = (w: { fileId: string; startLine: number; endLine: number }): string =>
    `${w.fileId}|${w.startLine}|${w.endLine}`;
  // The header embeds the full canonical content hash (no truncation): two
  // repositories cannot share window identity by grinding an 8-hex prefix
  // (Phase 2, B2). Keep this template byte-identical to the render in
  // formatRetrievedContext below and to windowHeaderCost in retrieval-loop.ts.
  const headerCostOf = (path: string, contentHash: string, startLine: number, endLine: number): number =>
    `--- File: ${path} (lines ${startLine}-${endLine}) [hash: ${contentHash}] ---\n`.length + 2;
  const windowCostOf = (
    path: string,
    contentHash: string,
    startLine: number,
    endLine: number,
    text: string,
  ): { chars: number; tokens: number } => ({
    chars: text.length + headerCostOf(path, contentHash, startLine, endLine),
    tokens: estimateCodeTokens(text) + estimateProseTokens(path) + 15,
  });
  // Appendix overhead the final prompt attaches to any window containing
  // line 1. Ledger costs count window text and header only; fit checks
  // charge this overhead on top, so the total the prompt sees is exactly
  // what every serving phase respects.
  const apiBlockCostOf = (path: string, startLine: number): { chars: number; tokens: number } => {
    if (startLine !== 1) return { chars: 0, tokens: 0 };
    const block = apiBlockByPath.get(path) ?? "";
    return block ? { chars: block.length, tokens: estimateCodeTokens(block) } : { chars: 0, tokens: 0 };
  };
  // Packaging shares the evidence envelope with source windows. Reserve its
  // separator too; the renderer omits it only when no source window survives.
  let currentCharacters = effectivePackagingText ? pkgChars + 2 : 0;
  let currentTokens = effectivePackagingText ? pkgTokens : 0;
  let rawCodeCharacters = 0;

  const serveWindow = (
    candidate: TargetWindow,
    startLine: number,
    endLine: number,
    text: string,
    candidateText: string,
  ): void => {
    const cost = windowCostOf(candidate.path, candidate.contentHash, startLine, endLine, text);
    const key = windowKey({ fileId: candidate.fileId, startLine, endLine });
    servedCosts.set(key, cost);
    if (candidate.strategies?.includes("explicit-path")) servedExplicit.add(key);
    servedContext.set(key, { candidate, candidateText });
    currentCharacters += cost.chars;
    currentTokens += cost.tokens;
    rawCodeCharacters += text.length;
    fileWindowCounts.set(candidate.fileId, (fileWindowCounts.get(candidate.fileId) ?? 0) + 1);
    const existingFile = includedFilesMap.get(candidate.fileId);
    if (existingFile) {
      existingFile.windows.push({ startLine, endLine });
    } else {
      includedFilesMap.set(candidate.fileId, {
        fileId: candidate.fileId,
        path: candidate.path,
        contentHash: candidate.contentHash,
        totalLines: candidate.totalLines,
        windows: [{ startLine, endLine }],
      });
    }
    retrievedWindows.push({
      fileId: candidate.fileId,
      path: candidate.path,
      contentHash: candidate.contentHash,
      totalLines: candidate.totalLines,
      startLine,
      endLine,
      score: candidate.score,
      text,
      reason: candidate.reason,
      // Pure data passthrough for diagnostics: the served window carries the
      // strategies its candidate was seeded by. Nothing downstream reads this
      // for selection or scoring; hand-constructed candidates may omit it.
      ...(candidate.strategies ? { strategies: candidate.strategies } : {}),
      ...(candidate.semanticOccurrences?{semanticOccurrences:candidate.semanticOccurrences}:{}),
      ...(candidate.fusionRank!==undefined?{fusionRank:candidate.fusionRank}:{}),
      ...(candidate.semanticCore?{semanticCore:candidate.semanticCore}:{}),
      provenance: candidate.provenance,
    });
    trace('served',[retrievedWindows[retrievedWindows.length-1]]);
  };

  // Phase B — bounded core compaction (single window, no budget change):
  // the whole padded candidate does not fit, so serve the matched evidence
  // core instead. The core — the matched symbol's whole line span — is
  // served without splitting or omission, and the recorded bounds stay
  // inside the already-fetched slice, so citation ranges and slice content
  // always agree. Core-less candidates keep today's atomic rejection and
  // become a rescue candidate instead.
  const coreWindowWithin = (
    candidate: TargetWindow,
    candidateText: string,
  ): { startLine: number; endLine: number; text: string } | null => {
    if(candidate.semanticCore)candidate={...candidate,coreStart:candidate.semanticCore.startLine,coreEnd:candidate.semanticCore.endLine};
    if (
      candidate.coreStart === undefined ||
      candidate.coreEnd === undefined ||
      candidate.coreStart < candidate.startLine ||
      candidate.coreEnd > candidate.endLine ||
      candidate.coreStart > candidate.coreEnd
    ) {
      return null;
    }
    const lines = candidateText.split("\n");
    return {
      startLine: candidate.coreStart,
      endLine: candidate.coreEnd,
      text: lines.slice(candidate.coreStart - candidate.startLine, candidate.coreEnd - candidate.startLine + 1).join("\n"),
    };
  };

  // The single most valuable candidate that could not fit at all (compact
  // kernel included). First-in-order candidate wins score ties, keeping the
  // walk fully deterministic.
  const missState: { best: { candidate: TargetWindow; text: string } | null } = { best: null };
  const noteMiss = (candidate: TargetWindow, text: string): void => {
    trace('rejected',[{...candidate,text}],'budget-does-not-fit');
    if (
      missState.best === null ||
      servingPriority(candidate, missState.best.candidate) < 0
    ) {
      missState.best = { candidate, text };
    }
  };

  // Round 1 — same walk as before: full windows in serve priority order.
  for (const win of orderedForBudget) {
    if (currentCharacters >= limits.maxCharacters || currentTokens >= limits.maxTokens) break;

    const isNewFile = !includedFilesMap.has(win.fileId);
    if (isNewFile && includedFilesMap.size >= limits.maxFiles) {
      trace('rejected',[win],'file-cap');
      continue;
    }

    const currentWindowsForFile = fileWindowCounts.get(win.fileId) ?? 0;
    if (currentWindowsForFile >= limits.maxWindowsPerFile) {
      trace('rejected',[win],'per-file-window-cap');
      continue;
    }

    try {
      const text = await readWindow(win, win.startLine, win.endLine);
      if (text === null) {trace('rejected',[win],'source-unavailable');continue;}
      trace('costed',[{...win,text}]);

      // Allocate verified direct cores before spending remaining budget on
      // surrounding context. Existing pad expansion runs after core admission.
      const preferred=win.semanticCore?coreWindowWithin(win,text):null;
      if(preferred){
        const cost=windowCostOf(win.path,win.contentHash,preferred.startLine,preferred.endLine,preferred.text);
        const block=apiBlockCostOf(win.path,preferred.startLine);
        if(currentCharacters+cost.chars+block.chars<=limits.maxCharacters&&currentTokens+cost.tokens+block.tokens<=limits.maxTokens){
          serveWindow(win,preferred.startLine,preferred.endLine,preferred.text,text);continue;
        }
      }

      const candidateCost = windowCostOf(win.path, win.contentHash, win.startLine, win.endLine, text);
      if (
        currentCharacters + candidateCost.chars <= limits.maxCharacters &&
        currentTokens + candidateCost.tokens <= limits.maxTokens
      ) {
        serveWindow(win, win.startLine, win.endLine, text, text);
        continue;
      }

      const remainingChars = limits.maxCharacters - currentCharacters;
      const remainingTokens = limits.maxTokens - currentTokens;
      const core = coreWindowWithin(win, text);
      if (core) {
        const coreCost = windowCostOf(win.path, win.contentHash, core.startLine, core.endLine, core.text);
        const blockOverhead = apiBlockCostOf(win.path, core.startLine);
        if (
          coreCost.chars + blockOverhead.chars <= remainingChars &&
          coreCost.tokens + blockOverhead.tokens <= remainingTokens
        ) {
          serveWindow(win, core.startLine, core.endLine, core.text, text);
          continue;
        }
      }
      noteMiss(win, text);
    } catch {
      // Content unavailable or unreadable, continue to next candidate
      trace('rejected',[win],'source-read-failed');
      continue;
    }
  }

  // Phase C — pad expansion: leftover budget flows back into the served
  // windows round-robin (serve order), one line at a time, always inside the
  // candidate's original bounds. A window grows only while each added line
  // still fits the remaining budget, so the leftover is shared by all served
  // files instead of one large file claiming it. Stops when a full round
  // grows nothing.
  const expandServedPads = (): void => {
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < retrievedWindows.length; i++) {
        if (currentCharacters >= limits.maxCharacters || currentTokens >= limits.maxTokens) return;
        const served = retrievedWindows[i]!;
        const key = windowKey(served);
        const contextEntry = servedContext.get(key);
        if (!contextEntry) continue;
        const candidate = contextEntry.candidate;
        if (served.startLine <= candidate.startLine && served.endLine >= candidate.endLine) continue;
        for (const side of ["before", "after"] as const) {
          if (side === "before" ? served.startLine <= candidate.startLine : served.endLine >= candidate.endLine) {
            continue;
          }
          const nextStart = side === "before" ? served.startLine - 1 : served.startLine;
          const nextEnd = side === "after" ? served.endLine + 1 : served.endLine;
          const candidateLines = contextEntry.candidateText.split("\n");
          const nextText = candidateLines
            .slice(nextStart - candidate.startLine, nextEnd - candidate.startLine + 1)
            .join("\n");
          const nextCost = windowCostOf(served.path, served.contentHash, nextStart, nextEnd, nextText);
          const prevCost = servedCosts.get(key)!;
          const deltaChars = nextCost.chars - prevCost.chars;
          const deltaTokens = nextCost.tokens - prevCost.tokens;
          // The window's appendix (if grown bounds cover line 1) counts on
          // top of the window cost, mirroring the final prompt total.
          let blockChars = 0;
          let blockTokens = 0;
          for (const w of retrievedWindows) {
            const block = apiBlockCostOf(w.path, w === served ? nextStart : w.startLine);
            blockChars += block.chars;
            blockTokens += block.tokens;
          }
          if (
            currentCharacters + deltaChars + blockChars > limits.maxCharacters ||
            currentTokens + deltaTokens + blockTokens > limits.maxTokens
          ) {
            continue;
          }
          // Apply the one-line growth atomically across the ledgers.
          const nextKey = windowKey({ fileId: served.fileId, startLine: nextStart, endLine: nextEnd });
          servedCosts.delete(key);
          servedCosts.set(nextKey, nextCost);
          if (servedExplicit.has(key)) {
            servedExplicit.delete(key);
            servedExplicit.add(nextKey);
          }
          servedContext.delete(key);
          servedContext.set(nextKey, contextEntry);
          currentCharacters += deltaChars;
          currentTokens += deltaTokens;
          rawCodeCharacters += nextText.length - served.text.length;
          const record = includedFilesMap.get(served.fileId)!;
          record.windows = record.windows.map((w) =>
            w.startLine === served.startLine && w.endLine === served.endLine
              ? { startLine: nextStart, endLine: nextEnd }
              : w,
          );
          served.startLine = nextStart;
          served.endLine = nextEnd;
          served.text = nextText;
          grew = true;
          break;
        }
      }
    }
  };
  expandServedPads();

  // Phase D — bounded displacement rescue, simulated transactionally before
  // any mutation: serve the single most valuable starved candidate by
  // dropping a minimal set of strictly weaker served windows (or, within
  // SERVING_DISPLACEMENT_MARGIN, windows whose corroboration-inflated score
  // the ranking layer itself treats as a tie). Cross-file coverage is
  // preserved by construction: a file's last window is dropped only when the
  // rescued candidate introduces a new file (net file count preserved, at
  // most one such swap), and explicit-path windows are never displaced. If
  // no plan is feasible, nothing changes — the package is exactly as the
  // walk left it.
  if (missState.best) {
    const miss = missState.best.candidate;
    const missText = missState.best.text;
    const missEff = effectiveScore({ score: miss.score, path: miss.path });
    const missIsNewFile = !includedFilesMap.has(miss.fileId);
    const capsAllow = missIsNewFile
      ? includedFilesMap.size < limits.maxFiles
      : (fileWindowCounts.get(miss.fileId) ?? 0) < limits.maxWindowsPerFile;
    if (capsAllow) {
      let rescueSucceeded = false;
      const droppedInRescue = new Set<string>();
      const dropPool = retrievedWindows
        .map((w, index) => ({ w, index }))
        .filter(({ w }) => {
          if (servedExplicit.has(windowKey(w))) return false;
          if (plan.intent === "cli-execution" && (w.path.startsWith("cli/") || w.path.includes("/cli/") || w.path.includes("/bin/"))) {
            return false;
          }
          const wEff = effectiveScore({ score: w.score, path: w.path });
          if(miss.fusionRank!==undefined||w.fusionRank!==undefined)return fusionPriority(miss,w)<0;
          return wEff < missEff || wEff - missEff <= SERVING_DISPLACEMENT_MARGIN;
        })
        // Substitute the costliest evidence first: fewer, larger drops keep
        // the many small files in the package and free budget fastest.
        .sort(
          (a, b) =>
            b.w.text.length - a.w.text.length ||
            effectiveScore({ score: b.w.score, path: b.w.path }) -
              effectiveScore({ score: a.w.score, path: a.w.path }) ||
            a.w.path.localeCompare(b.w.path) ||
            a.w.startLine - b.w.startLine,
        );

      // Serving variants, most complete first: the full candidate window,
      // then (when available) the compacted evidence core.
      const missLines = missText.split("\n");
      const variants: { startLine: number; endLine: number; text: string; cost: { chars: number; tokens: number } }[] = [
        {
          startLine: miss.startLine,
          endLine: miss.endLine,
          text: missText,
          cost: windowCostOf(miss.path, miss.contentHash, miss.startLine, miss.endLine, missText),
        },
      ];
      const semanticRescue=miss.semanticCore?coreWindowWithin(miss,missText):null;
      if(semanticRescue)variants.push({...semanticRescue,cost:windowCostOf(miss.path,miss.contentHash,semanticRescue.startLine,semanticRescue.endLine,semanticRescue.text)});
      if (miss.coreStart !== undefined && miss.coreEnd !== undefined && miss.coreStart >= miss.startLine && miss.coreEnd <= miss.endLine) {
        const coreText = missLines
          .slice(miss.coreStart - miss.startLine, miss.coreEnd - miss.startLine + 1)
          .join("\n");
        variants.push({
          startLine: miss.coreStart,
          endLine: miss.coreEnd,
          text: coreText,
          cost: windowCostOf(miss.path, miss.contentHash, miss.coreStart, miss.coreEnd, coreText),
        });
      } else if (miss.coreStart !== undefined && miss.coreEnd !== undefined) {
        const coreText = await readWindow(miss, miss.coreStart, miss.coreEnd);
        if (coreText !== null) {
          variants.push({
            startLine: miss.coreStart,
            endLine: miss.coreEnd,
            text: coreText,
            cost: windowCostOf(miss.path, miss.contentHash, miss.coreStart, miss.coreEnd, coreText),
          });
        }
      }

      for (const variant of variants) {
        // Simulation over a copied ledger: no mutation happens until a plan
        // is feasible, so an infeasible rescue restores the exact original
        // package (nothing was ever changed). Figures include the appendix
        // overhead of every final line-1 window.
        const liveCounts = new Map(fileWindowCounts);
        const variantBlock = apiBlockCostOf(miss.path, variant.startLine);
        let projectedChars = currentCharacters + variant.cost.chars;
        let projectedTokens = currentTokens + variant.cost.tokens;
        let blockChars = variantBlock.chars;
        let blockTokens = variantBlock.tokens;
        const chosen: RetrievedWindow[] = [];
        let emptiedFiles = 0;
        for (const w of retrievedWindows) {
          if (w.startLine === 1) {
            const block = apiBlockCostOf(w.path, 1);
            blockChars += block.chars;
            blockTokens += block.tokens;
          }
        }
        if (
          projectedChars + blockChars > limits.maxCharacters ||
          projectedTokens + blockTokens > limits.maxTokens
        ) {
          for (const entry of dropPool) {
            if (
              projectedChars + blockChars <= limits.maxCharacters &&
              projectedTokens + blockTokens <= limits.maxTokens
            ) {
              break;
            }
            const w = entry.w;
            const live = liveCounts.get(w.fileId) ?? 1;
            const isFileEmptying = live <= 1;
            if (isFileEmptying && (!missIsNewFile || emptiedFiles >= 1)) continue;
            const cost = servedCosts.get(windowKey(w));
            if (!cost) continue;
            liveCounts.set(w.fileId, live - 1);
            if (isFileEmptying) emptiedFiles += 1;
            chosen.push(w);
            projectedChars -= cost.chars;
            projectedTokens -= cost.tokens;
            if (w.startLine === 1) {
              const block = apiBlockCostOf(w.path, 1);
              blockChars -= block.chars;
              blockTokens -= block.tokens;
            }
          }
        }
        if (
          projectedChars + blockChars <= limits.maxCharacters &&
          projectedTokens + blockTokens <= limits.maxTokens
        ) {
          // Apply the whole plan atomically: every drop and the add together.
          for (const w of chosen) {
            const key = windowKey(w);
            droppedInRescue.add(key);
            const cost = servedCosts.get(key)!;
            servedCosts.delete(key);
            servedExplicit.delete(key);
            servedContext.delete(key);
            currentCharacters -= cost.chars;
            currentTokens -= cost.tokens;
            rawCodeCharacters -= w.text.length;
            fileWindowCounts.set(w.fileId, Math.max(0, (fileWindowCounts.get(w.fileId) ?? 1) - 1));
            const index = retrievedWindows.indexOf(w);
            retrievedWindows.splice(index, 1);
            const record = includedFilesMap.get(w.fileId);
            if (record) {
              record.windows = record.windows.filter(
                (r) => !(r.startLine === w.startLine && r.endLine === w.endLine),
              );
              if (record.windows.length === 0) includedFilesMap.delete(w.fileId);
            }
          }
          serveWindow(miss, variant.startLine, variant.endLine, variant.text, missText);
          rescueSucceeded = true;
          break;
        }
      }
      // The rescued window takes its effective-score position in the serve
      // order, so later low-value compaction still pops strictly weaker
      // windows before it ever reaches the rescue.
      const last = retrievedWindows[retrievedWindows.length - 1];
      if (retrievedWindows.length > 1 && last && last.fileId === miss.fileId) {
        const servedEff = effectiveScore({ score: last.score, path: last.path });
        let insertAfter = -1;
        for (let i = 0; i < retrievedWindows.length - 1; i++) {
          const w = retrievedWindows[i]!;
          if(last.fusionRank!==undefined?fusionPriority(w,last)<=0:effectiveScore({ score: w.score, path: w.path }) >= servedEff) insertAfter = i;
        }
        // -1 means the rescue outranks everything still served: it belongs
        // at the front of the serve order instead of the pop-tail.
        const insertAt = insertAfter === -1 ? 0 : insertAfter + 1;
        if (insertAt !== retrievedWindows.length - 1) {
          retrievedWindows.splice(retrievedWindows.length - 1, 1);
          retrievedWindows.splice(insertAt === 0 ? 0 : insertAt, 0, last);
        }
      }

      // Stage 5 second-chance sweep: after successful R2 rescue frees budget,
      // candidates that were skipped earlier in the walk get a second chance
      // to fit into the remaining budget before pad expansion.
      if (rescueSucceeded && currentCharacters < limits.maxCharacters && currentTokens < limits.maxTokens) {
        for (const win of orderedForBudget) {
          if (currentCharacters >= limits.maxCharacters || currentTokens >= limits.maxTokens) break;
          const key = windowKey(win);
          if (droppedInRescue.has(key)) continue;
          if (includedFilesMap.has(win.fileId)) continue;

          const isNewFile = !includedFilesMap.has(win.fileId);
          if (isNewFile && includedFilesMap.size >= limits.maxFiles) continue;

          try {
            const text = await readWindow(win, win.startLine, win.endLine);
            if (text === null) continue;

            const candidateCost = windowCostOf(win.path, win.contentHash, win.startLine, win.endLine, text);
            if (
              currentCharacters + candidateCost.chars <= limits.maxCharacters &&
              currentTokens + candidateCost.tokens <= limits.maxTokens
            ) {
              serveWindow(win, win.startLine, win.endLine, text, text);
              continue;
            }

            const remainingChars = limits.maxCharacters - currentCharacters;
            const remainingTokens = limits.maxTokens - currentTokens;
            const core = coreWindowWithin(win, text);
            if (core) {
              const coreCost = windowCostOf(win.path, win.contentHash, core.startLine, core.endLine, core.text);
              const blockOverhead = apiBlockCostOf(win.path, core.startLine);
              if (
                coreCost.chars + blockOverhead.chars <= remainingChars &&
                coreCost.tokens + blockOverhead.tokens <= remainingTokens
              ) {
                serveWindow(win, core.startLine, core.endLine, core.text, text);
                continue;
              }
            }
          } catch {
            continue;
          }
        }
      }
    }
  }
  expandServedPads();

  // Enriched symbol/API surface for the retrieved files (Phase 2). Loaded
  // after budget selection so only retrieved files pay the query cost.
  let retrievedSymbols: RetrievalResult["symbols"] = [];
  const retrievedFileIds = [...includedFilesMap.keys()];
  if (retrievedFileIds.length > 0) {
    const symData = await readMetadata("enrichedSymbols", async () => {
      let symData: Record<string, unknown>[] = [];
      try {
        const query = () => withinQuestionPublication(db
          .from("symbols")
          .select("file_id, name, kind, line, end_line, exported, export_kind, signature, return_type, documentation", { count: "exact" })
          .eq("analysis_id", analysisId), publication);
        const initial = await query();
        if (initial.error) return undefined;
        symData = await readComplete(Promise.resolve(initial), (from, to) => query().order("id").range(from, to));
      } catch {
        const query = () => withinQuestionPublication(db
          .from("symbols")
          .select("file_id, name, kind, line, exported", { count: "exact" })
          .eq("analysis_id", analysisId), publication);
        const initial = await query();
        if (initial.error) return undefined;
        symData = await readComplete(Promise.resolve(initial), (from, to) => query().order("id").range(from, to));
      }
      return symData;
    });
    if (symData) {
      const retrievedSet = new Set(retrievedFileIds);
      const pathById = new Map([...includedFilesMap.values()].map((f) => [f.fileId, f.path]));
      retrievedSymbols = symData
        .filter((s: Record<string, unknown>) => retrievedSet.has(s.file_id as string))
        .map((s: Record<string, unknown>) => mapSymbolCandidateRow(s, pathById.get(s.file_id as string) ?? ""))
        .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.name.localeCompare(b.name));
    }
  }

  // Calculate API surface footprint and verify total evidence bounds.
  // The per-file appendix itself is precomputed above (apiBlockByPath) from
  // the same symbol rows; here it is attached to line-1 windows of the final
  // package, which is why every serving-phase budget check reserves it.

  // Enrichment may add signatures/documentation absent from the discovery rows.
  // Final accounting must use exactly the symbols the renderer will receive.
  for (const file of includedFilesMap.values()) {
    apiBlockByPath.set(file.path, formatApiSurfaceFor(retrievedSymbols.filter(sym => sym.path === file.path)));
  }
  const getApiSurfaceBlock = (path: string): string => apiBlockByPath.get(path) ?? "";

  let totalEvidenceChars = currentCharacters;
  let totalEvidenceTokens = currentTokens;
  for (const win of retrievedWindows) {
    if (win.startLine === 1) {
      const block = getApiSurfaceBlock(win.path);
      if (block) {
        totalEvidenceChars += block.length;
        totalEvidenceTokens += estimateCodeTokens(block);
      }
    }
  }

  // Post-retrieval compaction: If API surface pushes total evidence beyond the operational budget,
  // atomically drop lowest-scoring candidate windows from the tail until the prompt budget is satisfied.
  // Original whole-window line bounds are strictly preserved (no partial line truncations).
  while (
    retrievedWindows.length > 0 &&
    (totalEvidenceChars > limits.maxCharacters || totalEvidenceTokens > limits.maxTokens)
  ) {
    const dropped = retrievedWindows.pop()!;
    const headerCost = headerCostOf(dropped.path, dropped.contentHash, dropped.startLine, dropped.endLine);
    const droppedChars = dropped.text.length + headerCost;
    const droppedTokens = estimateCodeTokens(dropped.text) + estimateProseTokens(dropped.path) + 15;
    totalEvidenceChars -= droppedChars;
    totalEvidenceTokens -= droppedTokens;
    rawCodeCharacters -= dropped.text.length;

    if (dropped.startLine === 1) {
      const block = getApiSurfaceBlock(dropped.path);
      if (block) {
        totalEvidenceChars -= block.length;
        totalEvidenceTokens -= estimateCodeTokens(block);
      }
    }

    // Synchronize includedFilesMap and symbols
    const fileRecord = includedFilesMap.get(dropped.fileId);
    if (fileRecord) {
      fileRecord.windows = fileRecord.windows.filter(
        (w) => !(w.startLine === dropped.startLine && w.endLine === dropped.endLine),
      );
      if (fileRecord.windows.length === 0) {
        includedFilesMap.delete(dropped.fileId);
        apiBlockByPath.delete(dropped.path);
        retrievedSymbols = retrievedSymbols.filter((s) => s.fileId !== dropped.fileId);
      }
    }
  }

  trace('final',retrievedWindows);
  return {
    analysisId,
    query: rawQuery,
    tokens,
    plan,
    windows: retrievedWindows,
    files: [...includedFilesMap.values()],
    symbols: retrievedSymbols,
    totalCharacters: rawCodeCharacters,
    totalTokens: totalEvidenceTokens,
    renderedCharacters: totalEvidenceChars,
    insufficientEvidence: retrievedWindows.length === 0 && effectivePackagingText === "",
    ...(effectivePackagingText ? { packaging: effectivePackagingText } : {}),
    ...(includePackaging && packagingEvidence.manifests ? { manifests: packagingEvidence.manifests } : {}),
  };
}

/**
 * Merges overlapping or close line windows on the same file. The merged
 * window keeps the strongest score and unions the retrieval strategies that
 * produced it — evidence confirmed by two independent strategies (say, a
 * symbol match *and* a path match) gets a small corroboration bonus, which
 * is what lifts cross strategy-confirmed files above generic setup files
 * at comparable scores.
 */
export function mergeCandidateWindows(windows: TargetWindow[]): TargetWindow[] {
  const byFile = new Map<string, TargetWindow[]>();

  for (const win of windows) {
    const sourceKey=JSON.stringify([win.fileId,win.path,win.contentHash]);
    const list = byFile.get(sourceKey) ?? [];
    list.push(win);
    byFile.set(sourceKey, list);
  }

  const merged: TargetWindow[] = [];

  for (const list of byFile.values()) {
    // Sort by start line ascending
    list.sort((a, b) => a.startLine - b.startLine);

    let current = list[0]!;
    for (let i = 1; i < list.length; i++) {
      const next = list[i]!;
      // If windows overlap or are within 5 lines of each other, merge them
      if (next.startLine <= current.endLine + 5) {
        const strategies = [...new Set([...(current.strategies ?? []), ...(next.strategies ?? [])])];
        // The merged window must keep every input core whole: union of the
        // spans (candidates carry at most one core each; a core-less input
        // contributes nothing).
        const cores = [current, next].filter(
          (w) => w.coreStart !== undefined && w.coreEnd !== undefined,
        );
        const core =
          cores.length === 0
            ? {}
            : {
                coreStart: Math.min(...cores.map((w) => w.coreStart!)),
                coreEnd: Math.max(...cores.map((w) => w.coreEnd!)),
              };
        const corroboration = Math.min(8, Math.max(0, strategies.length - 1) * 4);
        // Provenance stays honest under merging: a window is "derived" only
        // when every input was derived, and treats any undefined input as
        // neither — the moment indexed evidence backs the file it is
        // "indexed"; the derived hint additionally survives in the reason.
        const provenance =
          current.provenance === "indexed" || next.provenance === "indexed"
            ? ("indexed" as const)
            : (current.provenance ?? next.provenance);
        const tokensMatched = new Set(
          Array.from(`${current.reason}; ${next.reason}`.matchAll(/matches token "([^"]+)"/g)).map((m) => m[1]),
        );
        const multiTokenBonus = tokensMatched.size >= 2 ? 8 : 0;
        current = {
          fileId: current.fileId,
          path: current.path,
          contentHash: current.contentHash,
          totalLines: current.totalLines,
          startLine: Math.min(current.startLine, next.startLine),
          endLine: Math.max(current.endLine, next.endLine),
          score: Math.max(current.score, next.score) + corroboration + multiTokenBonus,
          strategies,
          ...((current.fusionRank!==undefined||next.fusionRank!==undefined)?{fusionRank:Math.min(current.fusionRank??Infinity,next.fusionRank??Infinity)}:{}),
          ...((current.semanticCore||next.semanticCore)?{semanticCore:[current.semanticCore,next.semanticCore].filter(c=>c!==undefined).sort((a,b)=>a.rank-b.rank)[0]}:{}),
          ...((current.semanticOccurrences||next.semanticOccurrences)?{semanticOccurrences:[...new Map([...(current.semanticOccurrences??[]),...(next.semanticOccurrences??[])].map(o=>[o.chunkId,o])).values()]}:{}),
          provenance,
          ...core,
          reason: next.reason === current.reason
            ? current.reason
            : `${current.reason}; ${next.reason}${corroboration > 0 ? ` (+${corroboration} from ${strategies.length} strategies)` : ""}${multiTokenBonus > 0 ? ` (+${multiTokenBonus} from multiple query concepts)` : ""}`,
        };
      } else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
  }

  return merged;
}

/**
 * Formats retrieved code windows into structured markdown context for the prompt.
 */
export function formatRetrievedContext(result: RetrievalResult, options?: { numberLines?: boolean }): string {
  if (result.windows.length === 0 && !result.packaging) {
    return "No relevant code snippets were found in the stored analysis for this query.";
  }

  const sections: string[] = [];
  // Packaging facts come first: they are statements the repository makes about
  // itself, and a code window is easier to read once you know what the project
  // declares it depends on and where it starts.
  if (result.packaging) sections.push(result.packaging);
  // Group symbols by file for an API-surface appendix (Phase 2 enrichment).
  const symbolsByFile = new Map<string, NonNullable<RetrievalResult["symbols"]>>();
  const sortedSymbols = [...(result.symbols ?? [])].sort(
    (a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.name.localeCompare(b.name),
  );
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
    if (syms && syms.length > 0 && win.startLine === 1) {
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
