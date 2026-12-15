import { createHash } from "node:crypto";
import type { Ir, IrSymbol } from "../ir/types.ts";
import type { StructuredQuestion } from "./planner.ts";
import type { QuestionInput } from "./prompts.ts";
import { isContentHash } from "../content/store.ts";
import { countLines } from "../parser/walk.ts";

/** A view of the existing IR facts, not another persistence/index schema.
 * The validated compatibility projection can supply the same structural view. */
export type IndexedQuestionFacts = Pick<Ir, "files" | "routes" | "relationships" | "dependencies" | "manifests" | "entryPoints" | "coverage"> & {
  symbols: (Pick<IrSymbol, "name" | "file" | "line" | "endLine"> & Partial<Pick<IrSymbol, "leafName" | "scope">>)[];
};
export type VerifiedQuestionSource = { fileId: string; path: string; contentHash: string; totalLines: number; text: string };
export type LookupFallback = "no-unique-match" | "incomplete-index" | "unsupported-resolved-version" | "unverified-source" | "unsafe-fact" | "lookup-too-large";
export type IndexedQuestionAnswer = {
  ok: true; body: string; files: (QuestionInput["files"][number] & { fileId: string })[]; totalCharacters: number;
} | { ok: false; reason: LookupFallback };
type Location = { path: string; line: number | { find: string[]; wholeFile?: boolean }; anchor?: string; literal?: string; ignoreCase?: boolean };
type Fact = { locations: Location[]; render: (citations: string[]) => string };
class CannotLookup extends Error {
  reason: LookupFallback;
  constructor(reason: LookupFallback) { super(reason); this.reason = reason; }
}
const stop = (reason: LookupFallback): never => { throw new CannotLookup(reason); };
const safe = (value: string) => {
  if (!value || value.length > 512 || /[\r\n\x00-\x1f`<>]/.test(value)) stop("unsafe-fact");
  return value;
};
const containsFactToken = (text: string, term: string) => {
  if (!term) return false;
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    const before = text[at - 1] ?? "", after = text[at + term.length] ?? "";
    if (!/[\p{L}\p{N}_./@-]/u.test(before) && !/[\p{L}\p{N}_./@-]/u.test(after)) return true;
  }
  return false;
};
const containsName = (text: string, name: string) => {
  if (!name) return false;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? "", after = text[at + name.length] ?? "";
    if (!/[\p{L}\p{N}_$/]/u.test(before) && !/[\p{L}\p{N}_$/]/u.test(after)) return true;
  }
  return false;
};

/** No name expansion, syntax parsing, transitive inference or absence claims.
 * Every result is cited to bytes supplied by the caller's authorized reader. */
export async function answerIndexedQuestion(
  question: StructuredQuestion,
  index: IndexedQuestionFacts,
  read: (path: string) => Promise<VerifiedQuestionSource | null>,
  signal?: AbortSignal,
): Promise<IndexedQuestionAnswer> {
  signal?.throwIfAborted();
  try {
    const file = (name: string) => {
      const exact = index.files.filter(f => f.path === name);
      const matches = exact.length ? exact : index.files.filter(f => f.path.split("/").at(-1) === name);
      if (matches.length !== 1) return stop("no-unique-match");
      return matches[0];
    };
    let facts: Fact[];
    if (question.kind === "resolved-version") return { ok: false, reason: "unsupported-resolved-version" };
    if (question.kind === "symbol") {
      const matches = index.symbols.filter(s => s.name === question.name && (!question.file || s.file === file(question.file).path));
      if (matches.length !== 1) return stop("no-unique-match");
      const s = matches[0];
      const locations: Location[] = [{ path: s.file, line: s.line, anchor: safe(s.leafName ?? s.name) }];
      // Native names/scopes come from canonical IR, never from a new
      // language-specific name splitter or source parser in this renderer.
      if (s.leafName && s.name !== s.leafName && !s.scope?.length) return stop("unverified-source");
      for (const [depth, scope] of (s.scope ?? []).entries()) {
        const parents = index.symbols.filter(p => p.file === s.file && p.leafName === scope.name
          && p.scope?.length === depth && p.line <= s.line && p.endLine !== undefined && p.endLine >= (s.endLine ?? s.line));
        if (!scope.container || parents.length !== 1) return stop("unverified-source");
        locations.push({ path: s.file, line: parents[0].line, anchor: safe(scope.name) });
      }
      facts = [{ locations, render: c => `${safe(s.name)} is defined at ${c[0]}${c.length > 1 ? ` (enclosing scope: ${c.slice(1).join(", ")})` : ""}.` }];
    } else if (question.kind === "file") {
      const f = file(question.file);
      facts = [{ locations: [{ path: f.path, line: 1 }], render: c => `The indexed file is at ${c[0]}.` }];
    } else if (question.kind === "imports" || question.kind === "importers") {
      const f = file(question.file);
      // Unresolved/excluded imports can hide applicable endpoints. Do not
      // convert an incomplete graph into a complete list or a negative claim.
      if (index.coverage.imports.unresolved.length || index.coverage.imports.total.excluded || index.coverage.files.skipped) return stop("incomplete-index");
      const edges = index.relationships.filter(e => ["import", "require", "dynamic-import"].includes(e.kind)
        && (question.kind === "imports" ? e.source === f.path : e.target === f.path));
      facts = edges.map(e => ({ locations: [{ path: e.source, line: e.line, literal: safe(e.specifier ?? "") }, { path: e.target, line: 1 }],
        render: c => `${c[0]} directly imports ${c[1]}${e.typeOnly ? " (type-only)" : ""}${e.kind === "dynamic-import" ? " (dynamic import)" : ""}.` }));
    } else if (question.kind === "declared-version") {
      const matches = index.dependencies.filter(d => d.name === question.name && (!question.manifest || d.manifest === question.manifest));
      if (matches.length !== 1 || !matches[0].version) return stop("no-unique-match");
      const d = matches[0], version = safe(d.version!);
      const manifests = index.manifests.filter(m => m.path === d.manifest);
      if (manifests.length !== 1 || manifests[0].problems.length) return stop("incomplete-index");
      facts = [{ locations: [{ path: d.manifest, line: { find: [safe(d.name), version], wholeFile: true } }],
        render: c => `Declared dependency range for ${safe(d.name)}: ${version} (${d.kind}), recorded at ${c[0]}. This is a declaration, not a resolved or installed version.` }];
    } else if (question.kind === "routes") {
      if (index.coverage.routes.omitted.length || index.coverage.routes.withheld.length) return stop("incomplete-index");
      const matches = index.routes.filter(r => (!question.method || r.method === question.method)
        && (!question.pattern || r.pattern === question.pattern) && (!question.file || r.file === file(question.file).path));
      const identities = new Set(matches.map(r => `${r.method}\0${r.pattern}`));
      if (identities.size !== matches.length || (question.pattern && matches.length !== 1)) return stop("no-unique-match");
      facts = matches.map(r => ({ locations: [{ path: r.file, line: r.line, anchor: safe(r.method), ignoreCase: true, literal: safe(r.pattern) }],
        render: c => `Indexed HTTP route ${safe(r.method)} ${safe(r.pattern)} is declared at ${c[0]}.` }));
    } else {
      if (index.entryPoints.some(e => !e.resolved)) return stop("incomplete-index");
      facts = index.entryPoints.map(e => {
        const locations: Location[] = [{ path: e.path, line: 1 }];
        if (e.kind === "declared") {
          if (!e.manifest) return stop("incomplete-index");
          const dir = e.manifest.split("/").slice(0, -1).join("/");
          const relative = dir && e.path.startsWith(dir + "/") ? e.path.slice(dir.length + 1) : e.path;
          locations.push({ path: e.manifest, line: { find: [relative], wholeFile: true } });
        }
        return { locations, render: c => `Indexed ${e.kind} entry point: ${c[0]}${c[1] ? `, declared at ${c[1]}` : ""}.` };
      });
    }
    if (!facts.length) return stop("no-unique-match");
    if (facts.length > 16 || new Set(facts.flatMap(f => f.locations.map(l => l.path))).size > 16) return stop("lookup-too-large");
    const sources = new Map<string, VerifiedQuestionSource>();
    const evidence = new Map<string, QuestionInput["files"][number] & { fileId: string }>();
    let totalCharacters = 0;
    const lines: string[] = [];
    for (const fact of facts) {
      const citations: string[] = [];
      for (const location of fact.locations) {
        signal?.throwIfAborted();
        safe(location.path);
        let source = sources.get(location.path);
        if (!source) {
          const loaded = await read(location.path);
          if (!loaded || loaded.path !== location.path || !isContentHash(loaded.contentHash)
            || createHash("sha256").update(loaded.text).digest("hex") !== loaded.contentHash
            || !Number.isSafeInteger(loaded.totalLines) || countLines(loaded.text) !== loaded.totalLines) return stop("unverified-source");
          const indexed = index.files.find(f => f.path === location.path);
          if (indexed && (indexed.hash !== loaded.contentHash || indexed.lines !== loaded.totalLines)) return stop("unverified-source");
          source = loaded;
          sources.set(location.path, source);
        }
        signal?.throwIfAborted();
        let line: number;
        const sourceLines = source.text.split("\n");
        if (typeof location.line === "number") line = location.line;
        else {
          const terms = location.line.find;
          const hits = sourceLines.flatMap((text, i) => terms.every(term => containsFactToken(text, term)) ? [i + 1] : []);
          if (hits.length !== 1) return stop("unverified-source");
          line = hits[0];
        }
        if (!Number.isSafeInteger(line) || line < 1 || line > source.totalLines || line > sourceLines.length) return stop("unverified-source");
        const cited = sourceLines[line - 1];
        if (location.anchor && !containsName(location.ignoreCase ? cited.toLowerCase() : cited,
          location.ignoreCase ? location.anchor.toLowerCase() : location.anchor)) return stop("unverified-source");
        if (location.literal && !containsFactToken(cited, location.literal)) return stop("unverified-source");
        // Manifest facts have file-level provenance, not indexed field spans.
        // Cite the verified manifest rather than pretending a text match is
        // an authoritative declaration span. Keep citation previews valid.
        const wholeFile = typeof location.line !== "number" && location.line.wholeFile;
        const startLine = wholeFile ? 1 : line, endLine = wholeFile ? source.totalLines : line;
        if (endLine - startLine >= 250) return stop("lookup-too-large");
        const entry = evidence.get(source.path) ?? { fileId: source.fileId, path: source.path, contentHash: source.contentHash,
          totalLines: source.totalLines, windows: [] };
        if (!entry.windows!.some(w => w.startLine === startLine && w.endLine === endLine)) {
          entry.windows!.push({ startLine, endLine });
          totalCharacters += sourceLines.slice(startLine - 1, endLine).join("\n").length;
        }
        evidence.set(source.path, entry);
        citations.push(`\`${source.path}:${startLine}${endLine === startLine ? "" : `-${endLine}`}\``);
      }
      lines.push(fact.render(citations));
    }
    signal?.throwIfAborted();
    return { ok: true, body: lines.map(line => `- ${line}`).join("\n"), files: [...evidence.values()], totalCharacters };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof CannotLookup) return { ok: false, reason: error.reason };
    throw error;
  }
}
