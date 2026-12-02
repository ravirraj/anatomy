// Private foundation for future stages; no language is admitted by importing it.
// prepare() is the explicit async boundary. Current parseRepository() and
// parseSelection() remain synchronous and do not initialize this runtime.
// A future caller must await prepare() before entering synchronous stage.parse.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Language, Parser, Tree } from "web-tree-sitter";
import type { LanguageStageOutput } from "../dispatch.ts";
import { GRAMMAR_ASSETS, TREE_SITTER_RUNTIME, grammarAsset, type GrammarId } from "./manifest.ts";
import { TreeSitterError } from "./errors.ts";
import { strictSyntaxIssue, type SyntaxIssue } from "./syntax.ts";
import { borrowSyntax, type SyntaxNode } from "./syntax-view.ts";

export { TreeSitterError } from "./errors.ts";
export type { GrammarId } from "./manifest.ts";
export type { SyntaxNode } from "./syntax-view.ts";
export type ParseOutcome = { status: "parsed"; facts: LanguageStageOutput } | { status: "syntax-error"; issue: SyntaxIssue };
export type ParseOptions = { signal?: AbortSignal; deadline?: number };
export const MAX_QUEUED_ANALYSES = 2;
// Kept equal to the walker's admission ceiling by the foundation tests.
export const MAX_SOURCE_BYTES = 1024 * 1024;

// One module singleton per worker/isolate, not a worker-spawning framework.
// Hosts must use one parsing worker per process. Inside it the lease/queue
// admits one analysis at a time. No global RSS limit is imposed here.
const ownership = new AsyncLocalStorage<symbol>();
let active: symbol | null = null;
const queue: { run: () => void }[] = [];
let closed = false;
let busy = false;
let parser: Parser | null = null;
let web: typeof import("web-tree-sitter") | undefined;
let initialization: Promise<void> | undefined;
const loading = new Map<GrammarId, Promise<Language>>();
const languages = new Map<GrammarId, Language>();
let initializationCount = 0;
const grammarLoads = new Map<GrammarId, number>();
let parserCreations = 0;
let treeCount = 0;

// Module-relative assets work in a plain Node worker from any cwd. Next's
// deployment trace includes these worker files and their scoped assets.
const assets = new URL("./assets/", import.meta.url);
const require = createRequire(import.meta.url);
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export function assertGrammarABI(actual: number, expected: number): void {
  if (actual !== expected || actual < TREE_SITTER_RUNTIME.minimumABI || actual > TREE_SITTER_RUNTIME.maximumABI) {
    throw new TreeSitterError("abi-mismatch", `Expected reviewed grammar ABI ${expected}, got ${actual}`);
  }
}

async function verifiedBytes(file: string | URL, expectedHash: string): Promise<Buffer> {
  let bytes: Buffer;
  try { bytes = await readFile(file); }
  catch (cause) { throw new TreeSitterError("asset-missing", `Cannot read Tree-sitter asset ${String(file)}`, cause); }
  if (sha256(bytes) !== expectedHash) throw new TreeSitterError("asset-integrity", `Tree-sitter asset hash mismatch: ${String(file)}`);
  return bytes;
}

function initialize(): Promise<void> {
  return initialization ??= (async () => {
    initializationCount++;
    try {
      const runtimeFile = require.resolve("web-tree-sitter/web-tree-sitter.wasm");
      const pkg: unknown = JSON.parse(await readFile(path.join(path.dirname(runtimeFile), "package.json"), "utf8"));
      if (!pkg || typeof pkg !== "object" || !("version" in pkg) || pkg.version !== TREE_SITTER_RUNTIME.version) {
        throw new TreeSitterError("asset-integrity", "Unexpected web-tree-sitter package version");
      }
      await verifiedBytes(runtimeFile, TREE_SITTER_RUNTIME.wasmSha256);
      web = await import("web-tree-sitter");
      await web.Parser.init({ locateFile: () => runtimeFile });
      if (web.MIN_COMPATIBLE_VERSION !== TREE_SITTER_RUNTIME.minimumABI || web.LANGUAGE_VERSION !== TREE_SITTER_RUNTIME.maximumABI) {
        throw new TreeSitterError("abi-mismatch", "Unexpected runtime grammar ABI range");
      }
    } catch (cause) {
      if (cause instanceof TreeSitterError) throw cause;
      throw new TreeSitterError("runtime-init", "Tree-sitter runtime initialization failed", cause);
    }
  })();
}

/** Coalesced, sticky failures: a corrupt deployment must not retry/substitute. */
export async function prepare(ids: readonly GrammarId[]): Promise<void> {
  if (closed) throw new TreeSitterError("closed", "Tree-sitter owner is closed");
  // Validate the entire request before starting I/O or creating cache entries.
  for (const id of ids) grammarAsset(id);
  if (ids.length === 0) return;
  await initialize();
  await Promise.all(ids.map((id) => {
    let promise = loading.get(id);
    if (!promise) {
      promise = (async () => {
        const asset = grammarAsset(id);
        grammarLoads.set(id, (grammarLoads.get(id) ?? 0) + 1);
        const bytes = await verifiedBytes(new URL(asset.filename, assets), asset.sha256);
        let language: Language;
        try { language = await web!.Language.load(bytes); }
        catch (cause) { throw new TreeSitterError("grammar-load", `Cannot load reviewed grammar ${id}`, cause); }
        assertGrammarABI(language.abiVersion, asset.abi);
        languages.set(id, language);
        return language;
      })();
      loading.set(id, promise);
    }
    return promise;
  }));
}

/** Analysis leases are bounded, FIFO, and cannot be acquired recursively. */
export function withAnalysis<T>(run: () => T | Promise<T>, signal?: AbortSignal): Promise<T> {
  if (closed) return Promise.reject(new TreeSitterError("closed", "Tree-sitter owner is closed"));
  if (ownership.getStore() === active && active !== null) return Promise.reject(new TreeSitterError("busy", "Nested Tree-sitter analysis lease"));
  if (active && queue.length >= MAX_QUEUED_ANALYSES) return Promise.reject(new TreeSitterError("queue-full", "Tree-sitter analysis queue is full"));
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      if (closed) { reject(new TreeSitterError("closed", "Tree-sitter owner is closed")); next(); return; }
      if (signal?.aborted) { reject(new TreeSitterError("cancelled", "Analysis cancelled before its lease")); next(); return; }
      const token = Symbol("analysis");
      active = token;
      ownership.run(token, async () => {
        try { resolve(await run()); } catch (error) { reject(error); }
        finally { active = null; next(); }
      });
    };
    if (active) queue.push({ run: start }); else start();
  });
}

function next(): void { queue.shift()?.run(); }

export function withParser(
  id: GrammarId, source: string, extractFacts: (root: SyntaxNode) => LanguageStageOutput, options: ParseOptions = {},
): ParseOutcome {
  if (closed) throw new TreeSitterError("closed", "Tree-sitter owner is closed");
  if (!active || ownership.getStore() !== active) throw new TreeSitterError("analysis-required", "An analysis lease is required");
  if (busy) throw new TreeSitterError("busy", "Parser already owned by an extraction callback");
  const language = languages.get(id);
  if (!language) throw new TreeSitterError("not-prepared", `Await prepare([${id}]) before synchronous parsing`);
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) throw new TreeSitterError("source-too-large", "Source exceeds the existing 1 MiB ceiling");
  const cancelled = () => Boolean(options.signal?.aborted || (options.deadline !== undefined && Date.now() >= options.deadline));
  if (cancelled()) throw new TreeSitterError("cancelled", "Parsing cancelled before it started");
  busy = true;
  let tree: Tree | null = null;
  let live = true;
  let discardParser = false;
  try {
    if (!parser) { parser = new web!.Parser(); parserCreations++; }
    parser.reset();
    parser.setLanguage(language);
    try { tree = parser.parse(source, null, { includedRanges: [], progressCallback: cancelled }); }
    catch (cause) { discardParser = true; throw new TreeSitterError("parse-failed", "Tree-sitter parsing failed", cause); }
    if (!tree) throw new TreeSitterError(cancelled() ? "cancelled" : "parse-failed", "Tree-sitter returned no tree");
    treeCount++;
    const issue = strictSyntaxIssue(tree, grammarAsset(id).rootType);
    if (issue) return { status: "syntax-error", issue };
    if (cancelled()) throw new TreeSitterError("cancelled", "Parsing cancelled before extraction");
    try {
      const facts = extractFacts(borrowSyntax(tree.rootNode, () => {
        if (!live) throw new TreeSitterError("extraction-failed", "Borrowed syntax is no longer live");
      }));
      if (facts && typeof facts === "object" && "then" in facts) throw new Error("Extraction must be synchronous");
      return { status: "parsed", facts };
    } catch (cause) { throw new TreeSitterError("extraction-failed", "Tree-sitter extraction callback failed", cause); }
  } catch (cause) {
    if (cause instanceof TreeSitterError) throw cause;
    discardParser = true;
    throw new TreeSitterError("parse-failed", "Tree-sitter infrastructure failed", cause);
  } finally {
    live = false;
    try { if (tree) { tree.delete(); treeCount--; } }
    catch (cause) {
      // Cleanup failure makes this owner terminal; do not create another
      // tree over an allocation whose deletion could not be confirmed.
      closed = true; discardParser = true;
      throw new TreeSitterError("parse-failed", "Tree-sitter tree cleanup failed; restart the owner", cause);
    }
    finally {
      try {
        if (discardParser) { parser?.delete(); parser = null; }
        else parser?.reset();
      }
      catch (cause) {
        // A failed reset must never leave a reusable mutable parser behind.
        closed = true;
        const failed = parser; parser = null;
        try { failed?.delete(); } catch { /* owner must be restarted if WASM cleanup trapped */ }
        throw new TreeSitterError("parse-failed", "Tree-sitter parser cleanup failed", cause);
      }
      finally { busy = false; }
    }
  }
}

/** Scalar diagnostics only; released handles are not proof of allocator reclamation. */
export function runtimeStats() {
  return { initializationCount, grammarLoads: Object.fromEntries(grammarLoads), parserCreations, liveTrees: treeCount, parserAllocated: parser !== null, busy, active: active !== null, queued: queue.length, reviewedGrammars: GRAMMAR_ASSETS.length };
}

export function close(): void {
  if (active || busy || queue.length) throw new TreeSitterError("busy", "Cannot close an active Tree-sitter owner");
  closed = true;
  const owned = parser; parser = null;
  try { owned?.delete(); }
  catch (cause) { throw new TreeSitterError("parse-failed", "Tree-sitter parser deletion failed; restart the owner", cause); }
}

// Useful to packaging verifiers without depending on the launch directory.
export const grammarAssetDirectory = fileURLToPath(assets);
