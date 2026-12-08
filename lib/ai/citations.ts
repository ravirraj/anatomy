// Pure citation extraction and verification, shared by the AI layer and the
// renderer so both agree on what counts as a repository path mention.
//
// Every token here is a *candidate*: a word that looks like it could be a
// citation or path. Whether it is allowed depends on the analysis the model was shown,
// which the caller supplies as the `allowed` set or evidence map.

import { supportedSourceExtensions } from "../ir/languages.ts";

// Code spans, bold and italic — the same subset the renderer permits.
const MARKUP = /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__/g;

// Suffix for line numbers: #L10-L25, #L10-25, #L10, :10-25, :10
const LINE_SUFFIX = /(?:#(?:L)?(\d+)(?:-(?:L)?(\d+))?|:(\d+)(?:-(\d+))?)$/;

export function stripLineSuffix(token: string): string {
  return token.replace(LINE_SUFFIX, "");
}

export function stripFencedCodeBlocks(text: string): string {
  return text.replace(/(?:```|~~~)[^\r\n]*\r?\n[\s\S]*?(?:\r?\n(?:```|~~~)|$)/g, "");
}

const LATIN_ABBREVIATIONS = new Set([
  "e.g.", "e.g", "i.e.", "i.e", "etc.", "etc", "vs.", "vs",
  "ex.", "ex", "al.", "al", "n.b.", "n.b", "fig.", "fig",
]);

export function isDirectoryReference(token: string): boolean {
  const stripped = stripLineSuffix(token.trim().replace(/^['"]|['"]$/g, ""));
  return stripped.endsWith("/") || stripped.endsWith("\\");
}

export function isNpmPackage(token: string): boolean {
  const stripped = stripLineSuffix(token.trim().replace(/^['"]|['"]$/g, ""));
  return stripped.startsWith("@") || stripped.startsWith("npm:") || stripped.startsWith("pnpm:");
}

export function isPlaceholderPath(token: string): boolean {
  return /<[^>]+>|\[\.\.\.[^\]]+\]|\*|\.\.\./.test(token);
}

export function isAbbreviation(token: string): boolean {
  const clean = token.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
  return LATIN_ABBREVIATIONS.has(clean);
}

// Extensions that read as a file path in prose. The source half is derived
// from the registry's admitted set — the parser's own vocabulary, `.mts` and
// `.cts` included — so a citation of a real indexed file is always path-like.
// The rest are non-code formats and unparsed languages that legitimately
// appear as paths in answers and stay listed exactly as before.
const CODE_EXTENSIONS = new Set([
  ...supportedSourceExtensions().map((extension) => extension.slice(1)),
  "json", "md", "sql", "css", "scss", "html", "yaml", "yml", "toml", "sh",
  "py", "go", "rs", "c", "cpp", "h", "graphql", "gql", "prisma", "env",
]);

export function hasFileExtension(path: string): boolean {
  const filename = path.split("/").pop() ?? path;
  if (filename === ".env" || filename.startsWith(".env.") || filename === ".gitignore") {
    return true;
  }
  const match = filename.match(/\.([a-zA-Z0-9_\-]+)$/);
  if (!match || !match[1]) return false;
  const ext = match[1].toLowerCase();
  if (/^\d+$/.test(ext)) return false;
  return CODE_EXTENSIONS.has(ext);
}

export function hasLineNumbers(token: string): boolean {
  return LINE_SUFFIX.test(token.trim());
}

/**
 * Recognizes HTTP endpoint paths (`/api/login`, `/sdk/register`) so they are
 * not mistaken for repository file citations. These appear in answers because
 * retrieved source contains route registrations, and describing endpoints is
 * legitimate; describing a *file* always involves an extension or line range.
 */
export function isRouteStylePath(stripped: string): boolean {
  return stripped.startsWith("/") && !hasFileExtension(stripped);
}

export const STANDARD_PROJECT_FILES = new Set([
  "package.json",
  "Cargo.toml",
  "go.mod",
  "pyproject.toml",
  "requirements.txt",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  "jsconfig.json",
  "README.md",
  "LICENSE",
  ".gitignore",
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  ".env.example",
]);

/**
 * Determines whether a candidate token qualifies as a path or citation to check.
 * Strictly separates actual citations and paths from directory references,
 * npm packages, placeholders, commands, and abbreviations.
 */
export function isCitationCandidate(
  token: string,
  inCodeSpan: boolean,
  isLegacySet = false,
): boolean {
  let raw = token.trim();
  if (inCodeSpan) {
    raw = raw.replace(/^['"]|['"]$/g, "");
  }
  if (!raw || /\s/.test(raw)) return false;
  if (isAbbreviation(raw)) return false;
  if (raw.startsWith("http://") || raw.startsWith("https://")) return false;
  if (isNpmPackage(raw)) return false;
  if (isPlaceholderPath(raw)) return false;

  // Relative import specifiers (./, ../, and Windows-style .\\ / ..\\) are
  // never repository paths on their own: their meaning depends on the importing
  // file's directory, which a citation does not carry. They must not be treated
  // as citations, otherwise the model's quoting of an import line becomes a
  // verification failure. The answer cites the canonical path named in the
  // `--- File:` header of the snippet instead.
  const strippedForRel = stripLineSuffix(raw);
  if (
    strippedForRel.startsWith("./") ||
    strippedForRel.startsWith("../") ||
    strippedForRel.startsWith(".\\") ||
    strippedForRel.startsWith("..\\")
  ) {
    return false;
  }

  if (isDirectoryReference(raw)) {
    // In code spans under legacy Set-based checking (explainFolder / explainFile),
    // directories are validated against the allowed set. In Q&A or prose, they are
    // directory references and excluded from code citation verification.
    return isLegacySet && inCodeSpan;
  }

  // If token has explicit line numbers (#L10-L25 or :10-25), it is an explicit citation candidate
  if (hasLineNumbers(raw)) return true;

  // A quoted argument inside an inline call is source code, not a file
  // citation (for example redirect('/login?error=Default')). Explicit line
  // citations above always remain subject to normal evidence verification.
  if (inCodeSpan && /^(?:!\s*)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*\(['"]/.test(raw)) return false;

  const stripped = stripLineSuffix(raw);

  // An extensionless token that begins with "/" reads as an HTTP endpoint
  // (`/api/login`, `/sdk/register`), not a repository file: stored paths are
  // relative and never carry a leading slash, and a file citation in an answer
  // always carries an extension or line numbers. Endpoint mentions in an
  // answer are REST vocabulary from the retrieved source, not citations, so
  // they never enter file verification. A token that pairs a route shape WITH
  // line numbers is still verified (the branch above).
  if (isRouteStylePath(stripped)) return false;

  // In code spans (`...`), require either a recognizable file extension or a path separator
  if (inCodeSpan) {
    return hasFileExtension(stripped) || stripped.includes("/");
  }

  // In bare prose (outside backticks), only treat as path candidate if it has
  // BOTH path separators AND a valid file extension, preventing English abbreviations,
  // version numbers, and conversational phrases from entering citation verification.
  return stripped.includes("/") && hasFileExtension(stripped);
}

export function pathTokens(body: string, isLegacySet = false): string[] {
  const cleanedBody = stripFencedCodeBlocks(body);
  const tokens: string[] = [];
  let last = 0;
  for (const m of cleanedBody.matchAll(MARKUP)) {
    const at = m.index ?? 0;
    if (at > last) tokens.push(...proseTokens(cleanedBody.slice(last, at)));
    if (m[1] !== undefined) {
      // A code span: check if the inner text is a valid citation candidate
      let inner = m[1].trim();
      inner = inner.replace(/^['"]|['"]$/g, "").trim();
      if (inner && isCitationCandidate(inner, true, isLegacySet)) tokens.push(inner);
    } else {
      // Bold: recurse so code spans and bare words inside it are found too
      const inner = m[2] ?? m[3] ?? "";
      tokens.push(...pathTokens(inner, isLegacySet));
    }
    last = at + m[0].length;
  }
  if (last < cleanedBody.length) tokens.push(...proseTokens(cleanedBody.slice(last)));
  return tokens;
}

// Prose between markup: italics lose their markers, stray backticks and
// asterisks go, then each whitespace-separated word is stripped of its
// surrounding punctuation.
function proseTokens(text: string): string[] {
  const cleaned = text
    .replace(/(^|[^\w*])\*(?=\S)([^*]+?)\*(?!\w)/g, "$1$2")
    .replace(/(^|[\w])_(?=\S)([^_]+?)_(?!\w)/g, "$1$2")
    .replace(/[`*]/g, "");
  const out: string[] = [];
  for (const word of cleaned.split(/\s+/)) {
    if (!word) continue;
    const match = word.match(/^([("'[]*)(.*?)([)"'\].,;:!?]*)$/);
    const core = match?.[2] ?? word;
    if (core && core.length > 2 && isCitationCandidate(core, false, false)) out.push(core);
  }
  return out;
}

// A caller-normalized form: `./lib/ai/tasks.ts` and `lib/ai/tasks.ts` name the
// same file; `src/` and `src` name the same directory. Exact match otherwise.
// Stored paths (from the parser) are already clean, so only the token side is
// normalized.
export function normalize(token: string): string {
  let p = stripLineSuffix(token.trim().replace(/^['"]|['"]$/g, ""));
  if (p.startsWith("./")) p = p.slice(2);
  if (p.endsWith("/") && p.length > 1) p = p.slice(0, -1);
  return p;
}

export type ParsedCitation = {
  raw: string;
  path: string;
  startLine?: number;
  endLine?: number;
};

/**
 * Parses a citation token into its normalized path and optional line ranges.
 * Supports:
 * - `path/to/file.ts#L10-L25`
 * - `path/to/file.ts#L10-25`
 * - `path/to/file.ts#L10`
 * - `path/to/file.ts:10-25`
 * - `path/to/file.ts:10`
 * - `path/to/file.ts`
 */
export function parseCitation(token: string): ParsedCitation {
  const raw = token.trim();
  const match = raw.match(/^(.*?)(?:#(?:L)?(\d+)(?:-(?:L)?(\d+))?|:(\d+)(?:-(\d+))?)$/);
  if (!match || !match[1]) {
    return { raw, path: normalize(raw) };
  }

  const basePath = normalize(match[1]);
  const s1 = match[2] ? parseInt(match[2], 10) : undefined;
  const e1 = match[3] ? parseInt(match[3], 10) : s1;

  const s2 = match[4] ? parseInt(match[4], 10) : undefined;
  const e2 = match[5] ? parseInt(match[5], 10) : s2;

  const startLine = s1 ?? s2;
  const endLine = e1 ?? e2;

  return {
    raw,
    path: basePath,
    ...(startLine !== undefined ? { startLine } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
  };
}

/**
 * Extracts and deduplicates parsed citations from markdown body text.
 */
export function extractCitations(body: string, options?: CitationOptions): ParsedCitation[] {
  const tokens = pathTokens(body);
  const citations: ParsedCitation[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const parsed = parseCitation(token);
    if (!seen.has(parsed.raw)) {
      seen.add(parsed.raw);
      if (options?.allAnalysisFiles) {
        const resolved = findMatchingPath(
          parsed.path,
          (p) => options.allAnalysisFiles!.has(p),
          options.allAnalysisFiles,
        );
        if (resolved) {
          parsed.path = resolved;
        }
      }
      citations.push(parsed);
    }
  }
  return citations;
}

export type FileEvidence = {
  lines?: number;
  contentHash?: string;
  windows?: { startLine: number; endLine: number }[];
};

export type AllowedCitations = Set<string> | Map<string, FileEvidence>;

export type CitationFailure = {
  paths: string[];
  details?: string[];
};

export type ManifestStatus =
  | "stored"
  | "absent"
  | "excluded"
  | "legacy_unclassified"
  | "unknown";

export type ManifestFile = {
  /** Canonical repository-relative manifest path, e.g. "package.json". */
  path: string;
  /** The analysis's tracked content state, if one exists; "unknown" when the
   * manifest table was not read for this answer (which makes the filename-only
   * bypass unavailable). */
  content_status: ManifestStatus;
  /** Analysis this manifest belongs to. */
  analysis_id?: string;
  /** Whether this manifest is included in rendered packaging evidence. */
  rendered?: boolean;
};

export type CitationOptions = {
  allAnalysisFiles?: Set<string>;
  analysisId?: string;
  /** Manifests actually rendered into the current answer's context. A standard
   * manifest path (e.g. "package.json") may only be cited bare when its parsed
   * row exists for this analysis and its content is field-trusted. Absent,
   * excluded and legacy-unclassified manifests are not eligible through this
   * exception. */
  manifestsByPath?: Map<string, ManifestFile>;
};

// Suffixes tried in order when a cited path carries none. The registry's
// admitted source extensions are the authority: this list used to carry them
// by hand and had already dropped `.mts`/`.cts` and the `/index.mjs`,
// `/index.cjs` variants, silently unresolving real indexed files. Historical
// candidates keep their original precedence; the registry-derived remainder
// follows in registry order, so existing resolution results cannot change.
const HISTORICAL_RESOLVE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
const HISTORICAL_RESOLVE_INDEXES = ["/index.ts", "/index.tsx", "/index.js"];
const RESOLVE_EXTENSIONS = [
  ...HISTORICAL_RESOLVE_EXTENSIONS,
  ...supportedSourceExtensions().filter((extension) => !HISTORICAL_RESOLVE_EXTENSIONS.includes(extension)),
  ...HISTORICAL_RESOLVE_INDEXES,
  ...supportedSourceExtensions()
    .filter((extension) => ![".ts", ".tsx", ".js"].includes(extension))
    .map((extension) => `/index${extension}`),
];

export function findMatchingPath(
  path: string,
  checker: (p: string) => boolean,
  allFiles?: Set<string>,
): string | null {
  const raw = path.trim();
  const isRelative = raw.startsWith("./") || raw.startsWith("../") || raw.startsWith(".\\") || raw.startsWith("..\\");
  const norm = normalize(path);
  // Relative specifiers are never resolved against the global file set: their
  // identity depends on the importing file's directory, which this verifier
  // does not have. Resolving them by suffix would silently convert an import
  // specifier into a possibly-unrelated canonical path.
  if (isRelative) {
    return checker(norm) ? norm : null;
  }
  if (checker(norm)) return norm;

  // Candidate path variants to check
  const variants: string[] = [norm];

  // If path ends in .js / .mjs / .cjs, TS ESM uses .js imports for .ts source files
  if (norm.endsWith(".js")) {
    const base = norm.slice(0, -3);
    variants.push(`${base}.ts`, `${base}.tsx`);
  } else if (norm.endsWith(".mjs")) {
    const base = norm.slice(0, -4);
    variants.push(`${base}.mts`, `${base}.ts`);
  } else if (norm.endsWith(".cjs")) {
    const base = norm.slice(0, -4);
    variants.push(`${base}.cts`, `${base}.ts`);
  } else if (!hasFileExtension(norm)) {
    for (const ext of RESOLVE_EXTENSIONS) {
      variants.push(`${norm}${ext}`);
    }
  }

  // 1. Check direct variants against checker
  for (const v of variants) {
    if (checker(v)) return v;
  }

  // 2. If allFiles set is available, check relative / suffix matches
  // e.g. "init.ts" or "cli/init.ts" matching "src/cli/init.ts"
  if (allFiles) {
    for (const v of variants) {
      const suffix = v.startsWith("/") ? v : `/${v}`;
      for (const filePath of allFiles) {
        if (filePath.endsWith(suffix) || filePath === v) {
          if (checker(filePath)) return filePath;
        }
      }
    }
  }

  return null;
}

/**
 * The standard root manifests (package.json, README.md, LICENSE, ...) are a
 * special browsing shortcut for directory/package/metadata questions: the
 * packaging block already shows these filenames as the repository's self-
 * declarations, so a bare mention of one is "explainable" only when that
 * manifest was actually included in the rendered context for this answer
 * AND it is field-trusted and not quarantined. Filenames alone are not
 * enough: absent manifests are not verified, quarantined manifests are
 * stopped, and manifests never rendered into this answer are not citable
 * through this tier.
 */
export function isManifestFileGrounded(
  normalizedPath: string,
  manifestsByPath?: Map<string, ManifestFile>,
  currentAnalysisId?: string,
): boolean {
  if (!manifestsByPath || !STANDARD_PROJECT_FILES.has(normalizedPath)) return false;
  const m = manifestsByPath.get(normalizedPath);
  if (!m) return false;
  if (!currentAnalysisId || !m.analysis_id || m.analysis_id !== currentAnalysisId) {
    return false;
  }
  if (m.rendered !== true) {
    return false;
  }
  if (m.content_status !== "stored") {
    return false;
  }
  return true;
}

/**
 * Merge served windows into maximal disjoint intervals with no retrievable
 * gap between them: overlapping windows collapse, and windows that are
 * adjacent (the next starts exactly where the previous one ended) fuse into
 * one continuous region. A gap of even a single unretrieved line keeps the
 * intervals apart. Input need not be sorted; output is sorted by start line.
 */
function mergeServedIntervals(
  windows: { startLine: number; endLine: number }[],
): { startLine: number; endLine: number }[] {
  const sorted = [...windows].sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
  const merged: { startLine: number; endLine: number }[] = [];
  for (const w of sorted) {
    const last = merged[merged.length - 1];
    if (last && w.startLine <= last.endLine + 1) {
      if (w.endLine > last.endLine) last.endLine = w.endLine;
    } else {
      merged.push({ startLine: w.startLine, endLine: w.endLine });
    }
  }
  return merged;
}

/**
 * Describe the first stretch of the cited range that no served window
 * covered, so a rejection names the exact unretrieved lines instead of just
 * the window list. Returns "" when every line is somehow covered (kept as a
 * guard: the caller only invokes this on a failed containment).
 */
function describeUncoveredLines(
  startLine: number,
  endLine: number,
  served: { startLine: number; endLine: number }[],
): string {
  let cursor = startLine;
  for (const w of served) {
    if (w.endLine < cursor) continue;
    if (w.startLine > cursor) {
      const gapEnd = Math.min(w.startLine - 1, endLine);
      return ` — unretrieved gap at line${gapEnd === cursor ? "" : "s"} ${cursor}${gapEnd === cursor ? "" : `-${gapEnd}`}`;
    }
    cursor = w.endLine + 1;
    if (cursor > endLine) return "";
  }
  if (cursor <= endLine) {
    return ` — unretrieved gap at line${endLine === cursor ? "" : "s"} ${cursor}${endLine === cursor ? "" : `-${endLine}`}`;
  }
  return "";
}

// Returns the offending mentions (empty when every path-shaped token names a
// file the model was shown and adheres to valid line bounds). The caller decides
// what to do with them — the AI layer refuses and never caches.
export function verifyCitations(
  body: string,
  allowed: AllowedCitations,
  options?: CitationOptions,
): CitationFailure {
  const offending = new Set<string>();
  const details: string[] = [];
  const isMap = allowed instanceof Map;
  const isLegacySet = !isMap && !options;

  for (const token of pathTokens(body, isLegacySet)) {
    const parsed = parseCitation(token);
    const normalizedPath = parsed.path;

    // Line-bound citations (#L10-L25 or :10-25) cite specific source lines and
    // must strictly be present in the allowed retrieved evidence
    if (parsed.startLine !== undefined && parsed.endLine !== undefined) {
      const allowedFiles = new Set(allowed instanceof Map ? Array.from(allowed.keys()) : Array.from(allowed));
      const matchedEvidencePath = findMatchingPath(normalizedPath, (p) => allowed.has(p), allowedFiles);
      if (!matchedEvidencePath) {
        offending.add(token);
        details.push(`Unknown file path or uncited evidence in "${token}": "${normalizedPath}" is not in retrieved evidence`);
        continue;
      }

      if (isMap) {
        const evidence = (allowed as Map<string, FileEvidence>).get(matchedEvidencePath);
        if (evidence) {
          if (parsed.startLine < 1) {
            offending.add(token);
            details.push(`Invalid line range in "${token}": start line ${parsed.startLine} must be >= 1`);
          } else if (parsed.startLine > parsed.endLine) {
            offending.add(token);
            details.push(`Invalid line range in "${token}": start line ${parsed.startLine} exceeds end line ${parsed.endLine}`);
          } else if (evidence.lines !== undefined && parsed.endLine > evidence.lines) {
            offending.add(token);
            details.push(`Invalid line range in "${token}": end line ${parsed.endLine} exceeds file length of ${evidence.lines} lines`);
          } else if (evidence.windows !== undefined && evidence.windows.length > 0) {
            // Union coverage (Phase 1D, V5): with maxWindowsPerFile=2 a file
            // is often served as several windows, and the model may cite a
            // range that spans them as long as every cited line was actually
            // retrieved. Merge the served intervals — overlapping windows
            // collapse, and windows that are adjacent (next starts exactly
            // where the previous ended) fuse into one continuous region —
            // then require the cited range to sit inside them. A range
            // spanning a real gap still fails closed, with the failure
            // naming the first unretrieved lines so the error stays
            // explainable.
            const served = mergeServedIntervals(evidence.windows);
            const covered = served.some(
              (w) => parsed.startLine! >= w.startLine && parsed.endLine! <= w.endLine,
            );
            if (!covered) {
              offending.add(token);
              const windowStr = served.map((w) => `${w.startLine}-${w.endLine}`).join(", ");
              details.push(
                `Line range outside retrieved evidence in "${token}": lines ${parsed.startLine}-${parsed.endLine} not within retrieved window(s) [${windowStr}]${describeUncoveredLines(parsed.startLine, parsed.endLine, served)}`,
              );
            }
          }
          continue;
        }
      }

      // Legacy Set tier (Phase 2, F8): explainFile and explainFolder verify
      // whole-path naming. Their served input names files and carries
      // structural metadata (roles, exports, import/importer edges, folder
      // membership, boundary endpoints) but never line-addressable evidence —
      // the file source is sent unnumbered and the folder message carries no
      // source at all. A line-cited token is therefore unverifiable here in
      // principle and fails closed, instead of silently skipping the ranges
      // check the Map branch runs above.
      if (isLegacySet) {
        offending.add(token);
        details.push(
          `Unverifiable line citation in "${token}": explanation answers verify whole-file paths only — cite the file by path, without line numbers`,
        );
      }
      continue;
    }

    const allowedFiles = new Set(allowed instanceof Map ? Array.from(allowed.keys()) : Array.from(allowed));
    const existsInAllowed = findMatchingPath(normalizedPath, (p) => allowed.has(p), allowedFiles);
    const isStandard = isManifestFileGrounded(normalizedPath, options?.manifestsByPath, options?.analysisId);

    // Bare file mentions without line numbers: must strictly be present in
    // retrieved evidence (allowedEvidence) or authorized rendered manifests.
    // A path's textual appearance inside the rendered context — in a comment,
    // string literal, documentation line or packaging row — is never evidence
    // of that file's content (Phase 2, F5): repository text of any kind can
    // name any path, so only the structured evidence map and the manifest
    // gate decide. Standard manifest filenames are specifically excluded
    // from any textual shortcut: packaging blocks always render their names,
    // so text presence could not distinguish an authorized manifest from an
    // absent, quarantined or foreign one — those stay governed solely by
    // isManifestFileGrounded.
    if (!existsInAllowed && !isStandard) {
      offending.add(token);
      const existsInAllFiles = options?.allAnalysisFiles
        ? findMatchingPath(normalizedPath, (p) => options.allAnalysisFiles!.has(p), options.allAnalysisFiles)
        : null;
      if (existsInAllFiles) {
        details.push(`Unretrieved repository file in "${token}": "${normalizedPath}" exists in the repository but was not retrieved into evidence`);
      } else {
        details.push(`Unknown file path: "${token}"`);
      }
    }
  }

  return {
    paths: Array.from(offending),
    ...(details.length > 0 ? { details } : {}),
  };
}

export class CitationError extends Error {
  readonly paths: string[];
  readonly details?: string[];
  constructor(paths: string[], details?: string[]) {
    const message = details && details.length > 0
      ? `Citation verification failed: ${details.join("; ")}`
      : `The answer names files that are not in this analysis: ${paths.join(", ")}`;
    super(message);
    this.name = "CitationError";
    this.paths = paths;
    this.details = details;
  }
}
