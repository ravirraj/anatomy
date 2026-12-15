import { withinQuestionPublication, type QuestionPublication } from "../analysis/question-publication.ts";
// Packaging, configuration and entry-point evidence for retrieval.
//
// This module answers one question: given a query and an analysis, which of
// the repository's *declared* facts are worth putting in front of the model?
//
// It is deliberately not a second retrieval engine. It reads the same
// analysis, ranks with the same token machinery the file retrieval uses, and
// hands back plain text blocks that travel alongside the code windows. The
// model is told, in the block itself, whether a fact was declared or inferred
// and whether a dependency was merely listed or actually imported — so an
// answer can never quietly upgrade a declaration into a usage claim.
//
// Nothing here is keyed to a question's wording. A query earns the packaging
// block two ways: it touches packaging vocabulary, or it names something the
// repository itself declares — a dependency, a manifest's package name, a
// configuration variable. A query that does neither gets no block; a query
// that does gets the facts, ranked by how well they match, not by which
// question was asked.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types.ts";
import { isManifestFileGrounded, type ManifestFile, type ManifestStatus } from "./citations.ts";
import { matchWorkspaceGlobs } from "../parser/manifests.ts";
import { extractQueryTokens, identifierSubtokens, tokenVariants } from "./retrieval-query.ts";

type Db = SupabaseClient<Database>;

/**
 * Vocabulary that makes packaging facts relevant to a question. These are
 * *concepts*, not question templates: any question touching one of them gets
 * the same evidence, and a question touching none gets none. Kept small and
 * generic — every entry is a word about how software is packaged, configured
 * or started, not about any particular repository.
 */
const PACKAGING_TERMS = new Set([
  "dependency", "dependencies", "depend", "package", "packages", "manifest",
  "install", "installation", "version", "versions", "requirement", "requirements",
  "library", "libraries", "module", "modules", "npm", "pnpm", "yarn", "cargo",
  "golang", "python", "pip", "poetry", "workspace", "workspaces", "monorepo",
  "config", "configuration", "configure", "configured", "environment", "env",
  "variable", "variables", "setting", "settings", "secret", "secrets", "dotenv",
  "entry", "entrypoint", "entrypoints", "start", "starts", "starting", "run",
  "runs", "running", "boot", "bootstrap", "main", "bin", "cli", "executable",
  "export", "exports", "expose", "exposes", "exposed", "publish", "published",
  "integrate", "integration", "consume", "consumer", "usage", "use", "setup",
]);

/** How many rows of each kind one retrieval may carry. */
const MAX_DEPENDENCIES = 40;
const MAX_CONFIG = 30;
const MAX_ENTRIES = 20;
const MAX_MANIFESTS = 8;

export type PackagingEvidence = {
  /** True when the query touched packaging vocabulary at all. */
  relevant: boolean;
  /** Rendered blocks, in the order they should appear. */
  blocks: string[];
  /** What was included, for the retrieval result's own accounting. */
  counts: { manifests: number; dependencies: number; config: number; entries: number };
  /** Manifests actually rendered into the packaging block, with authoritative content status. */
  manifests?: ManifestFile[];
};

const NOT_RELEVANT: PackagingEvidence = {
  relevant: false,
  blocks: [],
  counts: { manifests: 0, dependencies: 0, config: 0, entries: 0 },
};

/**
 * True when the query names something this module knows about. Exported so a
 * caller can decide whether to pay for the queries at all.
 */
export function queryTouchesPackaging(rawQuery: string): boolean {
  for (const token of extractQueryTokens(rawQuery)) {
    if (PACKAGING_TERMS.has(token)) return true;
    for (const sub of identifierSubtokens(token)) if (PACKAGING_TERMS.has(sub)) return true;
    for (const variant of tokenVariants(token)) if (PACKAGING_TERMS.has(variant.text)) return true;
  }
  return false;
}

/** A JSONB column read back as the string array it was written as, or []. */
function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/**
 * Longest raw repository-controlled value one packaging row may carry. Real
 * package names, versions, globs and paths sit far below this; the cap is a
 * budget backstop for pathological fields (and documented here so nothing is
 * dropped silently), with every cut marked by a trailing ellipsis.
 */
const MAX_VALUE_CHARS = 120;

/**
 * One serialization rule for repository-controlled values rendered next to
 * app-owned prompt structure: the packaging blocks' rows (Manifests,
 * Dependencies, Configuration references, Entry points) and the
 * `[API surface]` appendix's per-symbol documentation slice. Phase 2,
 * B3 — audit findings F2/F3 — and B4 (F4) route both channels through this
 * single authority, so no second, subtly different transform can exist.
 *
 * The blocks' structural currency is line breaks and three-character
 * sequences: the answer envelope opens and closes on `<<<` / `>>>`, window
 * headers open on `--- File:`, and one row is one line. Nothing a manifest or
 * package.json says may mint any of those. Repo-controlled strings are the
 * parse products of arbitrary JSON/TOML/YAML values, so "name" here includes
 * strings containing newlines, null bytes, half a header or a whole
 * instruction paragraph.
 *
 * The transform is deliberately:
 * - **line-flat** — `\r\n`, stray `\r` and `\n` become a space, plus tab /
 *   vertical tab / form feed; a value can never start another prompt line,
 *   forge a row or claim a structural prefix (`---`, `workspaces:`-style
 *   labels are app-rendered literals, not value text);
 * - **token-free** — every `>>>` and `<<<` inside the value is removed and
 *   any run of three or more hyphens collapses to two, so no rendered line
 *   can equal or open with the envelope tokens or a window header;
 * - **control-strip** — remaining C0/C1 control characters (null bytes among
 *   them) are dropped outright: they have no text semantics for the model;
 * - **capped, with a reason** — over-length values are cut at a code-point
 *   boundary (no lone surrogate) to `MAX_VALUE_CHARS` including one
 *   ellipsis, so honest metadata stays readable and a cut is visible rather
 *   than silent; normal values untouched.
 *
 * Legitimate content survives verbatim otherwise: unicode, ordinary spaces,
 * version ranges, globs. The transform is deterministic and idempotent, and
 * every producer applies it before the text is measured, so the rendered
 * packaging rows and appendix lines, the evidence budget's character/token
 * accounting and the message the model sees all describe the same
 * already-sanitized text.
 */
export function sanitizeEvidenceValue(raw: string): string {
  let safe = raw
    .replace(/\r\n?/g, " ")
    .replace(/\n/g, " ")
    .replace(/[\t\v\f]/g, " ")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/>>>/g, " ")
    .replace(/<<</g, " ")
    .replace(/-{3,}/g, "--")
    .trim();
  if (safe.length > MAX_VALUE_CHARS) {
    // Cut just short of the cap, back up when the cut would split a
    // surrogate pair, and mark the loss with one ellipsis. A second pass
    // sees at most the cap and changes nothing: idempotent.
    let cut = MAX_VALUE_CHARS - 1;
    const last = safe.charCodeAt(cut - 1);
    if (last !== undefined && last >= 0xd800 && last <= 0xdbff) cut -= 1;
    safe = `${safe.slice(0, cut)}\u2026`;
  }
  return safe;
}

/** A JSONB scripts column read back as { name, command } pairs. */
function scriptList(value: unknown): { name: string; command: string }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const name = Reflect.get(entry, "name");
    const command = Reflect.get(entry, "command");
    return typeof name === "string" && typeof command === "string" ? [{ name, command }] : [];
  });
}

/**
 * Scores a row against the query tokens. The same shape as file retrieval's
 * name matching, so a dependency called "react" scores highest for the token
 * "react" and a manifest named "package.json" scores for "package".
 */
/**
 * Scores how strongly a query's concept variants hit a row's identifying
 * fields: exact field equality 100, identifier-subtoken equality 90, loose
 * substring 50, each discounted for derived variants (stem -6, glossary -14)
 * so a verbatim naming always outranks an approximate one.
 */
export function scoreAgainst(tokens: readonly string[], fields: readonly string[]): number {
  let best = 0;
  const lowered = fields.map((f) => f.toLowerCase());
  for (const token of tokens) {
    for (const { text: variant, kind } of tokenVariants(token)) {
      const penalty = kind === "original" ? 0 : kind === "stem" ? 6 : 14;
      for (const field of lowered) {
        let score = 0;
        if (field === variant) score = 100;
        else if (identifierSubtokens(field).includes(variant)) score = 90;
        else if (field.includes(variant) && variant.length >= 3) score = 50;
        if (score - penalty > best) best = score - penalty;
      }
    }
  }
  return best;
}

/**
 * Loads the packaging evidence for one query. Reads with the caller's client,
 * so the analysis's organization policy decides what comes back.
 *
 * Every query filters by analysis_id, so nothing from another organization's
 * analysis can be reached even if an id were guessed.
 *
 * The reads happen for every query: relevance is decided from what comes
 * back (the vocabulary gate, or a declared fact the query names by name),
 * and neither signal can be known before reading. A read that fails — a
 * mock or schema without the table — omits that block rather than throwing,
 * the same treatment an error row gets.
 */
type ManifestRow = {
  path: string;
  dir: string;
  ecosystem: string;
  name: string | null;
  workspaces: unknown;
  scripts: unknown;
  problems: unknown;
};
type DependencyRow = {
  name: string;
  version: string | null;
  kind: string;
  manifest_path: string;
  dir: string;
  imported_by: number;
};
type ConfigRow = { file_path: string; variable: string; line: number; kind: string; detail: string | null };
type EntryRow = {
  path: string;
  kind: string;
  source: string;
  manifest_path: string | null;
  detail: string | null;
  resolved: boolean;
  unresolved_reason: string | null;
  via: unknown;
};

/**
 * Whether the query's own words name a declared fact verbatim: the word (as
 * written in the query) equals the fact's name or one of its identifier
 * subtokens ("stripe" ~ "STRIPE_API_KEY"). Stems and glossary synonyms do not
 * count — a query that merely talks *about* a name's subject did not name it.
 */
function queryNamesDeclaredFact(tokens: readonly string[], field: string): boolean {
  const lowered = field.toLowerCase();
  if (lowered.length === 0) return false;
  const subtokens = identifierSubtokens(lowered);
  return tokens.some((token) => lowered === token || subtokens.includes(token));
}

export async function loadPackagingEvidence(
  db: Db,
  analysisId: string,
  rawQuery: string,
  publication?: QuestionPublication,
): Promise<PackagingEvidence> {
  const tokens = extractQueryTokens(rawQuery);
  if (tokens.length === 0) return NOT_RELEVANT;

  // A failed read is not an empty repository. Each block is omitted rather
  // than rendered as "none", so an answer can never claim absence from a
  // query that did not run.
  type PackagingTable = "manifests" | "dependencies" | "config_references" | "entry_points";
  const read = async <T>(table: PackagingTable, columns: string): Promise<T[] | null> => {
    try {
      const { data, error } = await withinQuestionPublication(db.from(table).select(columns).eq("analysis_id", analysisId), publication);
      if (error) return null;
      return (data ?? []) as T[];
    } catch {
      return null;
    }
  };
  const [manifests, dependencies, config, entries] = await Promise.all([
    read<ManifestRow>("manifests", "path, dir, ecosystem, name, workspaces, scripts, problems"),
    read<DependencyRow>("dependencies", "name, version, kind, manifest_path, dir, imported_by"),
    read<ConfigRow>("config_references", "file_path, variable, line, kind, detail"),
    read<EntryRow>("entry_points", "path, kind, source, manifest_path, detail, resolved, unresolved_reason, via"),
  ]);

  // Relevance: packaging vocabulary in the query, or a declared fact the
  // query names by name — the query's own word must equal the declared name
  // or one of its identifier subtokens. Stem echoes ("expressed" ~ the
  // "express" package) and loose substrings ("dot" ~ "dotenv") earn nothing:
  // naming a fact is verbatim, not approximate.
  const touchesPackaging = queryTouchesPackaging(rawQuery);
  if (!touchesPackaging) {
    const namesDeclared = [
      ...(dependencies ?? []).map((d) => d.name),
      ...(manifests ?? []).map((m) => m.name ?? ""),
      ...(config ?? []).map((c) => c.variable),
    ];
    if (!namesDeclared.some((field) => queryNamesDeclaredFact(tokens, field))) return NOT_RELEVANT;
  }

  const blocks: string[] = [];
  const counts = { manifests: 0, dependencies: 0, config: 0, entries: 0 };

  const renderedManifests: ManifestFile[] = [];

  // ---- Manifests ----
  if (manifests && manifests.length > 0) {
    const ranked = manifests
      .map((m) => ({ m, score: scoreAgainst(tokens, [m.path, m.ecosystem, m.name ?? "", m.dir]) }))
      .sort((a, b) => b.score - a.score || a.m.path.localeCompare(b.m.path))
      .slice(0, MAX_MANIFESTS);

    const manifestPaths = ranked.map(({ m }) => m.path);
    const { data: fileRows } = await withinQuestionPublication(db
      .from("files")
      .select("path, content_status")
      .eq("analysis_id", analysisId), publication)
      .in("path", manifestPaths);
    const statusByPath = new Map<string, ManifestStatus>(
      (fileRows ?? []).map((f) => [f.path, f.content_status as ManifestStatus]),
    );
    for (const { m } of ranked) {
      renderedManifests.push({
        path: m.path,
        content_status: statusByPath.get(m.path) ?? "absent",
        analysis_id: analysisId,
        rendered: true,
      });
    }
    const manifestCitations = new Map(renderedManifests.map(m => [m.path, m]));
    const lines = ranked.map(({ m }) => {
      const name = m.name ? sanitizeEvidenceValue(m.name) : "";
      const parts = [
        `- ${sanitizeEvidenceValue(m.path)} (${sanitizeEvidenceValue(m.ecosystem)}${name ? `, declares "${name}"` : ""})`,
        isManifestFileGrounded(m.path, manifestCitations, analysisId)
          ? "filename citation: permitted (bare path only)"
          : "filename citation: unavailable (metadata-only path; use retrieved source citations instead)",
      ];
      const workspaces = stringArray(m.workspaces).map(sanitizeEvidenceValue);
      const scripts = scriptList(m.scripts);
      const problems = stringArray(m.problems).map(sanitizeEvidenceValue);
      if (workspaces.length > 0) {
        // The glob is the declaration; the directories it resolves to among
        // this analysis's manifests are the fact. A glob matching nothing
        // renders with no invented members.
        const members = matchWorkspaceGlobs(
          stringArray(m.workspaces),
          manifests.map((row) => row.dir),
        ).map(sanitizeEvidenceValue);
        parts.push(
          `workspaces: ${workspaces.join(", ")}${members.length > 0 ? ` (matches ${members.join(", ")})` : ""}`,
        );
      }
      if (scripts.length > 0) parts.push(`commands: ${scripts.map((s) => sanitizeEvidenceValue(s.name)).join(", ")}`);
      if (problems.length > 0) parts.push(`COULD NOT READ: ${problems.join("; ")}`);
      return parts.join("; ");
    });
    blocks.push(
      `[Manifests — declared by the repository]\n${lines.join("\n")}\n` +
        `A manifest states what the repository asks for. It does not show what is installed.`,
    );
    counts.manifests = ranked.length;
  }

  // ---- Dependencies ----
  if (dependencies && dependencies.length > 0) {
    const scoredDeps = dependencies
      .map((d) => ({
        d,
        score: scoreAgainst(tokens, [d.name, d.kind, d.dir, d.manifest_path]),
      }))
      .filter((item) => touchesPackaging || item.score > 0);
    const ranked = scoredDeps
      .sort((a, b) => b.score - a.score || b.d.imported_by - a.d.imported_by || a.d.name.localeCompare(b.d.name))
      .slice(0, touchesPackaging ? MAX_DEPENDENCIES : 8);
    if (ranked.length > 0) {
      const lines = ranked.map(({ d }) => {
        const version = d.version === null ? "no version declared" : sanitizeEvidenceValue(d.version);
        const reach =
          d.imported_by > 0
            ? `imported by ${d.imported_by} indexed file${d.imported_by === 1 ? "" : "s"}`
            : "not imported by any indexed file (this does not prove it is unused)";
        return `- ${sanitizeEvidenceValue(d.name)} ${version} [${sanitizeEvidenceValue(d.kind)}] declared in ${sanitizeEvidenceValue(d.manifest_path)}; ${reach}`;
      });
      blocks.push(
        `[Dependencies — declared in manifests, not verified as installed]\n${lines.join("\n")}\n` +
          `These are declarations. Nothing here was read from a lockfile or an installed package tree, ` +
          `so "declared" never means "installed", and "not imported by any indexed file" never means "unused".`,
      );
      counts.dependencies = ranked.length;
    }
  }

  // ---- Configuration ----
  if (config && config.length > 0) {
    const scoredConfig = config
      .map((c) => ({ c, score: scoreAgainst(tokens, [c.variable, c.kind, c.file_path, c.detail ?? ""]) }))
      .filter((item) => touchesPackaging || item.score > 0);
    const ranked = scoredConfig
      .sort((a, b) => b.score - a.score || a.c.variable.localeCompare(b.c.variable) || a.c.file_path.localeCompare(b.c.file_path))
      .slice(0, touchesPackaging ? MAX_CONFIG : 5);
    if (ranked.length > 0) {
      const lines = ranked.map(({ c }) => {
        const where =
          c.line > 0 ? `${sanitizeEvidenceValue(c.file_path)}#L${c.line}` : sanitizeEvidenceValue(c.file_path);
        const detail = c.detail ? ` (${sanitizeEvidenceValue(c.detail)})` : "";
        return `- ${sanitizeEvidenceValue(c.variable)} — ${sanitizeEvidenceValue(c.kind)}${detail} at ${where}`;
      });
      blocks.push(
        `[Configuration references — variable NAMES only, never values]\n${lines.join("\n")}\n` +
          `A reference means this file names this key. It does not mean the key is set, required or read at runtime. ` +
          `No configuration value is stored or shown.`,
      );
      counts.config = ranked.length;
    }
  }

  // ---- Entry points ----
  if (entries && entries.length > 0) {
    const ranked = entries
      .map((e) => ({
        e,
        score: scoreAgainst(tokens, [e.path, e.source, e.kind, e.detail ?? ""]),
      }))
      // Declared entries outrank inferred ones at equal relevance: a manifest
      // naming a file is stronger evidence than a convention suggesting one.
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(b.e.kind === "declared") - Number(a.e.kind === "declared") ||
          a.e.path.localeCompare(b.e.path),
      )
      .slice(0, MAX_ENTRIES);
    const lines = ranked.map(({ e }) => {
      const state = e.resolved
        ? "resolves to an indexed file"
        : e.unresolved_reason === "not-indexed"
          ? "exists but is not code this parser indexes"
          : "nothing is at that path";
      const detail = e.detail ? ` (${sanitizeEvidenceValue(e.detail)})` : "";
      const via =
        Array.isArray(e.via) && e.via.length > 0
          ? `; re-exports ${e.via.filter((v): v is string => typeof v === "string").map(sanitizeEvidenceValue).join(", ")}`
          : "";
      return `- ${sanitizeEvidenceValue(e.path)} — ${sanitizeEvidenceValue(e.kind)} by ${sanitizeEvidenceValue(e.source)}${detail}; ${state}${via}`;
    });
    blocks.push(
      `[Entry points — declared and inferred, kept distinct]\n${lines.join("\n")}\n` +
        `"declared" means a manifest names this file. "inferred" means a structural convention does. ` +
        `An entry that does not resolve is a declaration that did not land, not an absence of one.`,
    );
    counts.entries = ranked.length;
  }

  return { relevant: true, blocks, counts, ...(renderedManifests.length > 0 ? { manifests: renderedManifests } : {}) };
}

/**
 * Renders the evidence for the model. Empty string when there is nothing to
 * say, which is different from saying "there is nothing".
 */
export function formatPackagingEvidence(evidence: PackagingEvidence): string {
  return evidence.blocks.join("\n\n");
}
