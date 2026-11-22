// Phase 6, P8.1: registry-aware file admission and the parser dispatch seam.
// Phase 6, P8.3: the seam is language-neutral — no parser-specific type and
// no syntax tree crosses it, the framework views are built inside the stage
// that owns the parse handles, and the generic assembly consumes only facts.
//
// Pins the four admission states the batches established and never lets them
// conflate: recognized (the registry owns the extension), supported (that
// language's `adapter` is non-null), admitted (the walker takes the file),
// and parsed (a dispatch stage processed it). The JS/TS parser's unchanged
// behavior is proven by the fixture suite (byte-identical expected.json) and
// the rest of the battery; these tests pin the seam itself:
//
//   - the registry is the only authority for extension ownership, `.h`
//     included, and no extension is claimed twice;
//   - the walker admits exactly the extensions of languages with a supported
//     parser — a recognized-but-unsupported extension is never admitted,
//     never counted, never parsed, and never given invented facts;
//   - the dispatch routes candidates to stages by stage (not by language id),
//     refuses an admitted-but-unstageable candidate loudly, and merges
//     multiple stage outputs into one assembly;
//   - the seam carries no parser handle: dispatch types and the generic
//     assembly name no ts-morph, no SourceFile and no syntax access, while
//     the JS/TS stage privately owns all of it, emits source text equal to
//     what its parse handle reports, and builds every project's view itself;
//   - a run with no admitted candidates still hands the adapters a view per
//     project (empty files, the walk's skips carried along), so a route
//     reader's withhold logic over unparsed files is unchanged;
//   - the shared downstream predicate (isCodeFile, as used by the loader and
//     the retrieval gate) keeps the parser's historical case contract.

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Project } from "ts-morph";
import {
  detectLanguage,
  isLanguageSupported,
  LANGUAGE_REGISTRY,
  supportedSourceExtensions,
  validateLanguageRegistry,
} from "../lib/ir/languages.ts";
import {
  emptyStageOutput,
  groupByStage,
  mergeStageOutputs,
  stageFor,
  validateDispatch,
  type LanguageStageInput,
  type LanguageStageOutput,
  type LanguageStageShared,
} from "../lib/parser/dispatch.ts";
import { isCodeFile, walkRepository, withinProject } from "../lib/parser/walk.ts";
import { parseRepository } from "../lib/parser/index.ts";
import { deserializeParseResult, serializeParseResult } from "../lib/parser/contract.ts";
import { jsTsStage } from "../lib/parser/js-ts.ts";
import { buildFrameworkView } from "../lib/parser/adapters/view.ts";
import { createResolver } from "../lib/parser/resolve.ts";
import { FIXTURES } from "./test-fixtures-shared.ts";
import type { CandidateFile } from "../lib/parser/walk.ts";
import type { ConfigReport, Coverage, Edge, ParseResult, SkippedFile } from "../lib/parser/types.ts";

const ok: string[] = [];
const failed: string[] = [];

function check(name: string, body: () => void): void {
  try {
    body();
    ok.push(name);
  } catch (error) {
    failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function throws(name: string, body: () => void, problem: string): void {
  try {
    body();
    failed.push(`${name}: expected a throw containing "${problem}", got none`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes(problem)) ok.push(name);
    else failed.push(`${name}: threw, but the message does not mention "${problem}": ${message}`);
  }
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function deepEqual(a: unknown, b: unknown, note?: string): void {
  assert(
    JSON.stringify(a) === JSON.stringify(b),
    `${note ? `${note}: ` : ""}not equal: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`,
  );
}

// ---- 1. Registry and ownership ----

check("registry: the registry's own invariants hold", () => {
  validateLanguageRegistry();
});

check("registry: every registered extension resolves to its owning language", () => {
  for (const entry of LANGUAGE_REGISTRY) {
    for (const extension of entry.extensions) {
      assert(
        detectLanguage(`pkg/module${extension}`) === entry.id,
        `${extension} should resolve to ${entry.id}, got ${detectLanguage(`pkg/module${extension}`)}`,
      );
    }
  }
});

check("registry: .h remains owned by C, the unambiguous C++ family by C++", () => {
  assert(detectLanguage("src/x.h") === "c", `.h should be C, got ${detectLanguage("src/x.h")}`);
  assert(detectLanguage("src/x.c") === "c", `.c should be C, got ${detectLanguage("src/x.c")}`);
  for (const extension of [".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx"]) {
    assert(detectLanguage(`src/x${extension}`) === "cpp", `${extension} should be C++`);
  }
});

check("registry: unknown extensions are not classified", () => {
  for (const file of ["src/x.xyz", "src/data.txt", "README", "src/noext"]) {
    assert(detectLanguage(file) === null, `${file} should be unclassified, got ${detectLanguage(file)}`);
  }
});

check("registry: classification is case-insensitive, by its documented contract", () => {
  assert(detectLanguage("src/X.PY") === "python", "detectLanguage lowercases the extension");
  assert(detectLanguage("src/X.H") === "c", "detectLanguage lowercases the extension");
});

check("admission: exactly the extensions of supported languages, no others", () => {
  const supported = [...supportedSourceExtensions()].sort();
  deepEqual(supported, [".cjs", ".js", ".jsx", ".mts", ".cts", ".ts", ".tsx", ".mjs"].sort());
  for (const entry of LANGUAGE_REGISTRY) {
    if (entry.adapter !== null) continue;
    for (const extension of entry.extensions) {
      assert(
        !supportedSourceExtensions().includes(extension),
        `${extension} is owned by unsupported ${entry.id} and must not be admitted`,
      );
    }
  }
});

check("admission: recognized is not supported", () => {
  assert(isLanguageSupported("python") === false, "python is recognized, not supported");
  assert(isLanguageSupported("typescript") === true, "typescript is supported");
  assert(stageFor("python") === null, "python has no stage");
  assert(stageFor("go") === null, "go has no stage");
  assert(stageFor("rust") === null, "rust has no stage");
  assert(stageFor("java") === null, "java has no stage");
  assert(stageFor("c") === null, "c has no stage");
  assert(stageFor("cpp") === null, "cpp has no stage");
});

check("dispatch: the stage table and the registry agree, both directions", () => {
  validateDispatch();
});

check("dispatch: JavaScript and TypeScript share one stage", () => {
  assert(stageFor("javascript") === jsTsStage, "javascript dispatches to the JS/TS stage");
  assert(stageFor("typescript") === jsTsStage, "typescript dispatches to the same JS/TS stage instance");
});

// ---- 2. The shared predicate keeps the parser's historical case contract ----

check("predicate: admitted extensions pass, unsupported and mixed-case do not", () => {
  assert(isCodeFile("src/a.ts") === true, "a.ts is admitted");
  assert(isCodeFile("src/a.tsx") === true, "a.tsx is admitted");
  assert(isCodeFile("src/a.mts") === true, "a.mts is admitted");
  assert(isCodeFile("src/a.js") === true, "a.js is admitted");
  assert(isCodeFile("src/a.mjs") === true, "a.mjs is admitted");
  assert(isCodeFile("src/a.d.ts") === true, "a.d.ts is admitted (declaration gating is separate)");
  assert(isCodeFile("src/a.py") === false, "a.py is recognized but unsupported");
  assert(isCodeFile("src/a.pyi") === false, "a.pyi is recognized but unsupported");
  assert(isCodeFile("src/a.go") === false, "a.go is recognized but unsupported");
  assert(isCodeFile("src/a.rs") === false, "a.rs is recognized but unsupported");
  assert(isCodeFile("src/a.java") === false, "a.java is recognized but unsupported");
  assert(isCodeFile("src/a.c") === false, "a.c is recognized but unsupported");
  assert(isCodeFile("src/a.h") === false, "a.h is owned by C and unsupported");
  assert(isCodeFile("src/a.cc") === false, "a.cc is recognized but unsupported");
  assert(isCodeFile("src/a.hpp") === false, "a.hpp is recognized but unsupported");
  assert(isCodeFile("src/a.xyz") === false, "a.xyz is unknown");
  assert(isCodeFile("src/a.txt") === false, "a.txt is unknown");
  assert(isCodeFile("src/X.TS") === false, "the historical case contract holds: X.TS is not admitted");
  assert(isCodeFile("src/X.JS") === false, "the historical case contract holds: X.JS is not admitted");
});

// ---- 3. Walker: honest classification of unsupported languages ----

function candidateOf(absoluteDir: string, relativePath: string): CandidateFile {
  return {
    path: relativePath,
    absolutePath: path.join(absoluteDir, relativePath),
    module: path.posix.dirname(relativePath) || ".",
    content: "",
    bytes: 0,
    lines: 0,
    hash: "0".repeat(64),
    reachedBy: null,
    project: ".",
  };
}

check("walker: mixed-language repository classifies every state honestly", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "p81-admission-"));
  try {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "demo", main: "./app.py" }, null, 2));
    writeFileSync(
      path.join(dir, "index.ts"),
      `export const main = () => 1;\n`,
    );
    writeFileSync(path.join(dir, "app.py"), `class UserService:\n    def save(self): return True\n`);
    writeFileSync(path.join(dir, "server.go"), `package main\n`);
    writeFileSync(path.join(dir, "lib.rs"), `pub struct S;\n`);
    writeFileSync(path.join(dir, "header.h"), `int f(void);\n`);
    writeFileSync(path.join(dir, "util.cc"), `int f() { return 0; }\n`);
    writeFileSync(path.join(dir, "requirements.txt"), `flask==3.0.0\n`);

    const walk = walkRepository(dir);

    // Admitted: exactly the supported source file.
    deepEqual(walk.candidates.map((c) => c.path), ["index.ts"]);
    assert(walk.found === 1, `found should count only admitted files, got ${walk.found}`);
    deepEqual(walk.skipped, []);

    // Recognized but unsupported: remembered as otherFiles, never candidates,
    // never counted, never skipped with a fabricated reason.
    for (const unsupported of ["app.py", "server.go", "lib.rs", "header.h", "util.cc"]) {
      assert(walk.otherFiles.has(unsupported), `${unsupported} should be recorded as an otherFile`);
    }

    // Manifest discovery stays independent of source parser support.
    const ecosystems = walk.manifests.map((m) => m.manifest.ecosystem).sort();
    deepEqual(ecosystems, ["npm", "python-requirements"]);

    // The parse result states the same facts: one parsed file, no skipped
    // files, no fabricated symbols, and the declared entry that points at
    // Python stays listed and honestly unresolved as "not indexed".
    const result = parseRepository(dir);
    assert(result.coverage.files.found === 1, `coverage.found should be 1, got ${result.coverage.files.found}`);
    assert(result.coverage.files.parsed === 1, `coverage.parsed should be 1, got ${result.coverage.files.parsed}`);
    assert(result.coverage.files.skipped === 0, `coverage.skipped should be 0, got ${result.coverage.files.skipped}`);
    for (const symbol of result.symbols) {
      assert(symbol.file === "index.ts", `fabricated symbol for ${symbol.file}: ${symbol.name}`);
    }
    const declared = result.entryPoints.find((e) => e.path === "app.py");
    assert(declared !== undefined, "the entry point that names app.py must stay listed");
    assert(declared.resolved === false, "app.py is not indexed, so the entry is unresolved");
    assert(declared.unresolvedReason === "not-indexed", `expected not-indexed, got ${declared.unresolvedReason}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 4. Dispatch: grouping and refusal ----

check("dispatch: mixed JS/TS candidates group into one stage invocation", () => {
  const candidates = ["src/a.ts", "src/b.js", "src/c.tsx", "src/d.mjs"].map((p) => candidateOf(tmpdir(), p));
  const groups = groupByStage(candidates);
  assert(groups.size === 1, `expected one group, got ${groups.size}`);
  const group = [...groups.entries()][0]!;
  assert(group[0] === jsTsStage, "the group belongs to the JS/TS stage");
  assert(group[1].length === 4, `the stage receives all four candidates, got ${group[1].length}`);
});

throws(
  "dispatch: an admitted candidate with no stage fails loudly, never silently",
  () => groupByStage([candidateOf(tmpdir(), "app.py")]),
  "no parser stage for python",
);

throws(
  "dispatch: an admitted candidate the registry does not classify fails loudly",
  () => groupByStage([candidateOf(tmpdir(), "src/data.xyz")]),
  "not classified by the language registry",
);

// ---- 5. Merge: multiple stage outputs reassemble exactly ----

function outputOf(name: string, seen: number, edges: Edge[], unresolved: Coverage["imports"]["unresolved"], viewProject: string = name): LanguageStageOutput {
  const imports: Coverage["imports"] = {
    total: { seen, internal: seen, external: 0, excluded: 0, unresolved: unresolved.length },
    byKind: {
      import: { seen, internal: seen, external: 0, excluded: 0, unresolved: 0 },
      "re-export": { seen: 0, internal: 0, external: 0, excluded: 0, unresolved: 0 },
      "dynamic-import": { seen: 0, internal: 0, external: 0, excluded: 0, unresolved: 0 },
      require: { seen: 0, internal: 0, external: 0, excluded: 0, unresolved: 0 },
      call: { seen: 0, internal: 0, external: 0, excluded: 0, unresolved: 0 },
    },
    external: { package: 0, builtin: 0, "outside-root": 0 },
    excluded: {},
    unresolvedByReason: {},
    unresolved,
  };
  const skipped: SkippedFile[] = [{ path: `skipped-${name}.ts`, reason: "syntax-error", detail: "test" }];
  return {
    parsed: [{ candidate: candidateOf(tmpdir(), `parsed-${name}.ts`), sourceText: "export const x = 1;\n" }],
    syntaxSkipped: skipped,
    configs: [],
    views: new Map([[viewProject, { viewVersion: 1, project: viewProject, files: [], skipped: [] }]]),
    exportsByFile: new Map([[`parsed-${name}.ts`, ["x"]]]),
    symbolsByFile: new Map([[`parsed-${name}.ts`, []]]),
    barePackagesByFile: new Map([[`parsed-${name}.ts`, new Set(["pkg-a"])]]),
    edges,
    imports,
    calls: { total: 2, resolved: 1, unresolved: 1, unresolvedCalls: [{ from: `parsed-${name}.ts`, callee: "f", line: 3, reason: "unresolved-call" }] },
  };
}

check("merge: counts sum, lists concatenate, maps stay disjoint", () => {
  const a = outputOf("a", 3, [{ source: "parsed-a.ts", target: "parsed-a.ts", kind: "import", typeOnly: false, specifier: "./x", line: 1 }], [
    { from: "parsed-a.ts", specifier: "a", kind: "import", line: 2, reason: "file-not-found", detail: "d" },
  ]);
  const b = outputOf("b", 5, [{ source: "parsed-b.ts", target: "parsed-b.ts", kind: "call", typeOnly: false, specifier: "f", line: 9 }], []);
  const merged = mergeStageOutputs([a, b]);
  assert(merged.parsed.length === 2, `parsed should concatenate, got ${merged.parsed.length}`);
  assert(merged.parsed[0]!.sourceText === "export const x = 1;\n", "parsed records carry their source text through the merge");
  assert(merged.syntaxSkipped.length === 2, `syntax skips should concatenate, got ${merged.syntaxSkipped.length}`);
  assert(merged.edges.length === 2, `edges should concatenate, got ${merged.edges.length}`);
  assert(merged.imports.total.seen === 8, `total.seen should sum to 8, got ${merged.imports.total.seen}`);
  assert(merged.imports.unresolved.length === 1, `unresolved should concatenate, got ${merged.imports.unresolved.length}`);
  assert(merged.calls.total === 4, `calls.total should sum to 4, got ${merged.calls.total}`);
  assert(merged.exportsByFile.get("parsed-a.ts")?.[0] === "x", "a's exports survive the merge");
  assert(merged.exportsByFile.get("parsed-b.ts")?.[0] === "x", "b's exports survive the merge");
  assert(merged.views?.size === 2, `each stage's views survive the merge, got ${merged.views?.size}`);
  assert(merged.views?.get("a")?.project === "a", "a's view is merged under its own project");
  assert(merged.views?.get("b")?.project === "b", "b's view is merged under its own project");
});

throws(
  "merge: two stages claiming one file's artifacts fail loudly",
  () => {
    mergeStageOutputs([outputOf("a", 1, [], []), outputOf("a", 1, [], [])]);
  },
  "two stages produced artifacts",
);

throws(
  "merge: two view-capable stages claiming one project fail loudly",
  () => {
    mergeStageOutputs([outputOf("a", 1, [], [], "."), outputOf("b", 1, [], [], ".")]);
  },
  "two stages produced artifacts for .",
);

// ---- 6. Fixture parity: the walker's candidate sets are unchanged ----

// Configuration reports are facts, independent of a stage's resolver handle.
function reportsOutput(name: string, configs: ConfigReport[]) {
  return Object.assign(outputOf(name, 0, [], []), { configs });
}

function reportsOf(output: LanguageStageOutput): ConfigReport[] {
  assert("configs" in output && Array.isArray(output.configs), "stage output must carry config report data");
  return output.configs;
}

check("configs: stage order cannot change report order or diagnostic contents", () => {
  const a = reportsOutput("a", [{ path: "z/tsconfig.json", errors: ["second", "first"] }]);
  const b = reportsOutput("b", [{ path: "a/jsconfig.json", errors: [] }]);
  const expected = [b.configs[0], a.configs[0]];
  deepEqual(reportsOf(mergeStageOutputs([a, b])), expected);
  deepEqual(reportsOf(mergeStageOutputs([b, a])), expected);
});

check("configs: identical reports collapse within and across stages", () => {
  const report = { path: "tsconfig.json", errors: ["diagnostic", "diagnostic"] };
  const a = reportsOutput("a", [report, structuredClone(report)]);
  const b = reportsOutput("b", [structuredClone(report)]);
  deepEqual(reportsOf(mergeStageOutputs([a, b])), [report]);
  deepEqual(reportsOf(mergeStageOutputs([b, a])), [report]);
});

check("configs: a single stage is normalized without changing its other facts", () => {
  const a = reportsOutput("a", [
    { path: "z.json", errors: [] }, { path: "a.json", errors: ["error"] }, { path: "z.json", errors: [] },
  ]);
  const merged = mergeStageOutputs([a]);
  deepEqual(reportsOf(merged), [a.configs[1], a.configs[0]]);
  deepEqual(merged.parsed, a.parsed);
  deepEqual(merged.imports, a.imports);
});

check("configs: contradictory reports fail for either stage order and within one stage", () => {
  for (const [left, right] of [
    [[], ["error"]], [["first", "second"], ["second", "first"]], [["a"], ["b"]],
  ]) {
    const a = reportsOutput("a", [{ path: "tsconfig.json", errors: left }]);
    const b = reportsOutput("b", [{ path: "tsconfig.json", errors: right }]);
    for (const outputs of [[a, b], [b, a], [reportsOutput("one", [...a.configs, ...b.configs])]]) {
      let message = "";
      try { mergeStageOutputs(outputs); } catch (error) { message = String(error); }
      assert(message.includes("conflicting config reports for tsconfig.json"), `missing contradiction diagnostic: ${message}`);
    }
  }
});

check("configs: merging does not mutate or alias input diagnostic arrays", () => {
  const a = reportsOutput("a", [{ path: "b.json", errors: ["b"] }, { path: "a.json", errors: [] }]);
  const before = structuredClone(a.configs);
  const merged = mergeStageOutputs([a]);
  deepEqual(a.configs, before);
  reportsOf(merged)[0].errors.push("changed");
  deepEqual(a.configs, before);
});

check("configs: report-free stages contribute nothing", () => {
  const a = reportsOutput("a", []);
  const b = reportsOutput("b", []);
  deepEqual(reportsOf(mergeStageOutputs([a, b])), []);
});

check("configs: shared dispatch and assembly do not import or expose the JS/TS resolver", () => {
  for (const relative of ["../lib/parser/dispatch.ts", "../lib/parser/index.ts"]) {
    const source = seamSource(relative);
    assert(!/from ["']\.\/resolve\.ts["']/.test(source), `${relative} imports the JS/TS resolver`);
    assert(!/\bresolver\s*:|\.resolver\b/.test(source), `${relative} exposes a resolver handle`);
  }
});

check("configs: JS/TS stage emits final reports after resolving imports and views", () => {
  const root = path.join(FIXTURES, "path-aliases", "repo");
  const walk = walkRepository(root);
  const output = jsTsStage.parse({
    root, candidates: walk.candidates, walkSkipped: walk.skipped,
    excludedDirectories: walk.excludedDirectories, workspacePackages: walk.workspacePackages,
    projects: [...walk.adapters.keys()], projectOf: walk.projectOf,
  });
  assert(!("resolver" in output), "JS/TS resolver must remain private");
  const expected = deserializeParseResult(readFileSync(path.join(FIXTURES, "path-aliases", "expected.json"), "utf8")).configs;
  assert(expected.length > 0, "fixture must exercise config discovery");
  deepEqual(reportsOf(output), expected);
});

check("fixtures: every fixture's admitted candidates match the historical JS/TS set", () => {
  // The admission set the walker had before the registry drove it. Parity
  // with this list over every fixture is the "existing behavior unchanged"
  // pin at the predicate level; byte-identical ParseResults remain
  // test-fixtures.ts's job.
  const historical = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
  for (const name of readdirSync(FIXTURES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
    const walk = walkRepository(path.join(FIXTURES, name, "repo"));
    for (const candidate of walk.candidates) {
      const ext = path.extname(candidate.path);
      assert(
        historical.includes(ext),
        `${name}: ${candidate.path} (${ext}) was admitted but the historical set would not admit it`,
      );
      assert(
        supportedSourceExtensions().includes(ext),
        `${name}: ${candidate.path} is admitted by the registry-derived set but missed by it`,
      );
    }
  }
});

// ---- 7. The neutral seam (P8.3): no parser handle crosses it ----

function seamSource(relative: string): string {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

check("seam: the dispatch carries no parser-specific types and no syntax access", () => {
  const source = seamSource("../lib/parser/dispatch.ts");
  assert(!source.includes("ts-morph"), "dispatch.ts must not mention the parser library");
  assert(!source.includes("SourceFile"), "dispatch.ts must not name the JS/TS parse handle");
  assert(!source.includes("sourceFile"), "dispatch.ts must not carry a parse handle field");
  assert(!source.includes("getFullText"), "dispatch.ts must not read a syntax tree");
  assert(!source.includes("adapters/view.ts"), "dispatch.ts must not import the parse-backed view builder");
  assert(source.includes("sourceText"), "dispatch.ts carries the neutral source-text record");
  assert(source.includes("FrameworkView"), "dispatch.ts carries the neutral view type");
});

check("seam: the generic assembly imports no parser library and reads no syntax handle", () => {
  const source = seamSource("../lib/parser/index.ts");
  assert(!/from ["']ts-morph["']/.test(source), "index.ts must not import ts-morph");
  assert(!source.includes("SourceFile"), "index.ts must not name the JS/TS parse handle");
  assert(!source.includes("sourceFile"), "index.ts must not receive a parse handle");
  assert(!source.includes("getFullText"), "index.ts must read source text, not a syntax tree");
  assert(!source.includes("adapters/view.ts"), "index.ts must not build views; the stage builds them");
  assert(source.includes("views.get("), "index.ts consumes the stage's per-project views");
  assert(source.includes("sourceText"), "index.ts consumes the neutral source-text record");
});

check("seam: the JS/TS stage privately owns the parse handle and the view builder", () => {
  const source = seamSource("../lib/parser/js-ts.ts");
  assert(/from ["']ts-morph["']/.test(source), "the JS/TS stage is where ts-morph is imported");
  assert(source.includes("SourceFile"), "the stage names the parse handle it owns");
  assert(source.includes("createSourceFile"), "the stage builds the parse handles");
  assert(source.includes("buildFrameworkView"), "the stage builds the framework views itself");
});

check("seam: the emitted source text equals what the parse handle reports", () => {
  // The stage emits `candidate.content` instead of a handle's getFullText().
  // Both are the bytes the walk read — pinned here for every fixture
  // candidate, independently of the stage, so the substitution is proven
  // byte-safe rather than assumed.
  const project = new Project();
  let count = 0;
  for (const name of readdirSync(FIXTURES, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
    const walk = walkRepository(path.join(FIXTURES, name, "repo"));
    for (const candidate of walk.candidates) {
      const handle = project.createSourceFile(candidate.absolutePath, candidate.content, { overwrite: true });
      assert(
        handle.getFullText() === candidate.content,
        `${name}/${candidate.path}: getFullText() differs from the candidate content the stage emits`,
      );
      count++;
    }
  }
  assert(count > 0, "expected fixture candidates to pin the equivalence against");
});

check("views: the stage answers for every project, each parsed file in exactly one", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "p83-views-"));
  try {
    mkdirSync(path.join(dir, "packages/api"), { recursive: true });
    mkdirSync(path.join(dir, "packages/web"), { recursive: true });
    mkdirSync(path.join(dir, "packages/quiet"), { recursive: true });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "root", private: true }));
    writeFileSync(path.join(dir, "index.ts"), "export const root = 1;\n");
    writeFileSync(
      path.join(dir, "packages/api/package.json"),
      JSON.stringify({ name: "api", dependencies: { express: "^4.0.0" } }),
    );
    writeFileSync(
      path.join(dir, "packages/api/server.ts"),
      `import express from "express";\nconst app = express();\napp.get("/users", (_req, res) => res.json({ ok: true }));\napp.listen(3000);\n`,
    );
    writeFileSync(
      path.join(dir, "packages/web/package.json"),
      JSON.stringify({ name: "web", dependencies: { react: "^18.0.0" } }),
    );
    writeFileSync(path.join(dir, "packages/web/comp.tsx"), `export default function Card() {\n  return null;\n}\n`);
    // A framework-backed project the walker starts even though no code file
    // sits in it: its view must still exist, carrying only skips.
    writeFileSync(
      path.join(dir, "packages/quiet/package.json"),
      JSON.stringify({ name: "quiet", dependencies: { express: "^4.0.0" } }),
    );

    const walk = walkRepository(dir);
    const input: LanguageStageInput = {
      root: dir,
      candidates: walk.candidates,
      walkSkipped: walk.skipped,
      excludedDirectories: walk.excludedDirectories,
      workspacePackages: walk.workspacePackages,
      projects: [...walk.adapters.keys()],
      projectOf: walk.projectOf,
    };
    const output = jsTsStage.parse(input);
    const views = output.views;
    assert(views !== undefined, "the JS/TS stage is view-capable and must emit views");
    deepEqual([...views.keys()], [...walk.adapters.keys()], "the stage answers for every project, in walk order");
    for (const project of input.projects) {
      const view = views.get(project)!;
      assert(view.project === project, `${project}: the view names its own project`);
      // withinProject isn't idempotent (it strips the project prefix
      // unconditionally), so the check is that projection happened: a
      // non-root view's paths carry no project prefix.
      if (project !== ".") {
        for (const file of view.files) {
          assert(
            !file.path.startsWith(`${project}/`),
            `${project}: ${file.path} must be projected into the project's own paths`,
          );
        }
      }
    }
    // Every admitted candidate appears in exactly one project's view — as its
    // project-projected path — and nothing else appears.
    const expected = walk.candidates
      .map((c) => `${walk.projectOf.get(c.path)}::${withinProject(walk.projectOf.get(c.path)!, c.path)}`)
      .sort();
    const actual = input.projects.flatMap((project) => views.get(project)!.files.map((f) => `${project}::${f.path}`)).sort();
    deepEqual(actual, expected, "the union of the views' files is exactly the admitted candidate set");
    // The file-less framework project still has a view, with empty files —
    // this is what keeps a route reader's unparsed-file logic intact.
    const quietView = views.get("packages/quiet")!;
    deepEqual(quietView.files, []);
    deepEqual(quietView.skipped, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 8. The zero-stage run: empty repositories keep their behavior ----

check("zero-stage: the synthesized views equal what the view builder would produce", () => {
  const walkSkipped: SkippedFile[] = [
    { path: "src/big.ts", reason: "too-large", detail: "1048599 bytes, limit 1048576" },
    { path: "pkg/decl.d.ts", reason: "declaration-file", detail: "types only, no runtime imports" },
    { path: "pkg/linked.ts", reason: "symlink", detail: "symbolic link not followed" },
  ];
  const projectOf = new Map([
    ["src/big.ts", "."],
    ["pkg/decl.d.ts", "pkg"],
    ["pkg/linked.ts", "pkg"],
  ]);
  const shared: LanguageStageShared = {
    root: tmpdir(),
    walkSkipped,
    excludedDirectories: [],
    workspacePackages: new Set<string>(),
    projects: [".", "pkg"],
    projectOf,
  };
  const empty = emptyStageOutput(shared);
  assert(empty.parsed.length === 0, "a zero-stage run parses nothing");
  assert(empty.syntaxSkipped.length === 0, "a zero-stage run has no syntax skips");
  deepEqual(empty.configs, [], "a zero-stage run has no discovered configuration reports");
  assert(!("resolver" in empty), "the zero-stage output carries no resolver");
  // A second resolver over the same empty facts, for the equivalence pin.
  const resolver = createResolver({
    root: shared.root,
    nodes: new Set(),
    skipped: new Map(walkSkipped.map((file) => [file.path, file])),
    excludedDirectories: [],
    workspacePackages: new Set<string>(),
  });
  for (const project of shared.projects) {
    const view = empty.views?.get(project);
    assert(view !== undefined, `${project}: the zero-stage run answers with a view`);
    deepEqual(
      view,
      buildFrameworkView({
        project,
        files: [],
        skipped: walkSkipped.filter((file) => projectOf.get(file.path) === project),
        resolveSpecifier: resolver.resolve,
      }),
      `${project}: the zero-stage view matches the view builder over the same empty facts`,
    );
  }
});

check("zero-stage: a repository whose only code file can't parse still withholds honestly", () => {
  // Express (and NestJS, and Next.js for an unread config) withhold all
  // routes whenever a project has unparsed files — even when nothing parsed.
  // This only stays true because the zero-stage run still hands the adapters
  // a view per project, with the walk's skips carried along.
  const dir = mkdtempSync(path.join(tmpdir(), "p83-withhold-"));
  try {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "big", dependencies: { express: "^4.0.0" } }));
    writeFileSync(path.join(dir, "big.ts"), `export const big = 1;\n// ${"a".repeat(1024 * 1024)}\n`);

    const result = parseRepository(dir);
    assert(result.coverage.files.found === 1, `found should count the code file, got ${result.coverage.files.found}`);
    assert(result.coverage.files.parsed === 0, `nothing should parse, got ${result.coverage.files.parsed}`);
    assert(result.coverage.files.skipped === 1, `the file should be skipped, got ${result.coverage.files.skipped}`);
    assert(result.coverage.files.skippedFiles[0]?.reason === "too-large", "the skip reason is the size gate");
    deepEqual(result.routes, [], "no routes can be read from an unparsed file");
    deepEqual(
      result.coverage.routes.withheld,
      [{ project: ".", reason: "1 file wasn't parsed, and one could mount a router under another prefix" }],
      "the withhold that unparsed files trigger must survive the zero-stage run",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("zero-stage: a plain empty repository parses clean", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "p83-empty-"));
  try {
    const result = parseRepository(dir);
    assert(result.coverage.files.found === 0, `found should be 0, got ${result.coverage.files.found}`);
    assert(result.coverage.files.parsed === 0, `parsed should be 0, got ${result.coverage.files.parsed}`);
    assert(result.coverage.files.skipped === 0, `skipped should be 0, got ${result.coverage.files.skipped}`);
    deepEqual(result.files, []);
    deepEqual(result.routes, []);
    deepEqual(result.coverage.routes.withheld, []);
    deepEqual(result.coverage.routes.omitted, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 9. Contract round-trip (Fix 1): serialize → deserialize → serialize is byte-stable ----

check("contract: the repository's own parse round-trips byte-identically", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "p8-contract-"));
  try {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "roundtrip", main: "./app.js" }));
    writeFileSync(
      path.join(dir, "app.js"),
      `/** Greets someone. */\nexport function greet(name) {\n  return ` + "`hello ${name}`" + `;\n}\n`,
    );
    const result = parseRepository(dir);
    assert(result.symbols.length > 0, "expected the temp repository to produce symbols");
    const once = serializeParseResult(result);
    const back = deserializeParseResult(once);
    const twice = serializeParseResult(back);
    assert(twice === once, "serialize → deserialize → serialize changed the output");
    // The optional declaration details the parser writes survive the way back.
    const original = result.symbols.find((s) => s.name === "greet");
    const greet = back.symbols.find((s) => s.name === "greet");
    assert(original !== undefined && greet !== undefined, "the greet symbol survives the round-trip");
    assert(typeof original?.endLine === "number" && greet?.endLine === original.endLine,
      `endLine should survive the round-trip, got ${greet?.endLine} vs ${original?.endLine}`);
    assert(greet?.exportKind === "named", `exportKind should survive, got ${greet?.exportKind}`);
    assert(typeof greet?.signature === "string" && greet.signature.includes("greet"), "signature should survive");
    assert(typeof greet?.parameters === "object", "parameters should survive");
    assert(typeof greet?.documentation === "string" && greet.documentation.includes("Greets"), "documentation should survive");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check("contract: symbols round-trip with optional fields absent and fully populated", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "p8-contract-"));
  try {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "optionals" }));
    writeFileSync(path.join(dir, "index.js"), `export function f(a) { return a; }\n`);
    const result = parseRepository(dir);
    const file = result.files[0]!.path;
    const kind = result.symbols[0]!.kind;
    // One symbol with every optional field absent, one with every optional
    // field populated — including `isPublicApi`, which the parser never emits
    // but the declared type and the IR contract both carry. Key order mirrors
    // the parser's emission (the parser attaches `file` last), because key
    // order is part of the byte-stable serialized contract.
    const mutated: ParseResult = {
      ...result,
      symbols: [
        { name: "bare", kind: "const" as const, line: 1, exported: false, file },
        {
          name: "full",
          kind,
          line: 2,
          endLine: 5,
          exported: true,
          exportKind: "default" as const,
          documentation: "documented",
          parameters: [{ name: "id", type: "string" }],
          returnType: "void",
          signature: "f(id: string): void",
          isPublicApi: true,
          file,
        },
      ],
    };
    const once = serializeParseResult(mutated);
    const back = deserializeParseResult(once);
    assert(serializeParseResult(back) === once, "round-trip is not byte-stable over the optional-field shapes");
    assert(back.symbols[0] && !("endLine" in back.symbols[0]) && !("exportKind" in back.symbols[0]) && !("signature" in back.symbols[0]),
      "absent optional fields must stay absent, not become null or fabricated");
    assert(back.symbols[1]?.endLine === 5 && back.symbols[1]?.exportKind === "default", "populated endLine/exportKind lost");
    deepEqual(back.symbols[1]?.parameters, [{ name: "id", type: "string" }], "populated parameters lost");
    assert(
      back.symbols[1]?.returnType === "void" &&
      back.symbols[1]?.signature === "f(id: string): void" &&
      back.symbols[1]?.documentation === "documented" &&
      back.symbols[1]?.isPublicApi === true,
      "populated returnType/signature/documentation/isPublicApi lost",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

throws(
  "contract: a symbol with a bogus exportKind is still rejected",
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), "p8-contract-bad-"));
    try {
      writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "bad" }));
      writeFileSync(path.join(dir, "index.js"), `export const a = 1;\n`);
      const result = parseRepository(dir);
      const file = result.files[0]!.path;
      const kind = result.symbols[0]!.kind;
      const bad: ParseResult = {
        ...result,
        symbols: [{ file, name: "x", kind, line: 1, exported: true, exportKind: "bogus" as never }],
      };
      deserializeParseResult(serializeParseResult(bad));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  "exportKind",
);

// ---- 10. Declarable drift (Fix 2): registry-owned unsupported extensions stay declarable ----

check("declarable: entry points at existing unsupported-language files say not-indexed, not not-found", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "p8-declarable-"));
  try {
    writeFileSync(path.join(dir, "index.ts"), "export const main = 1;\n");
    mkdirSync(path.join(dir, "lib"), { recursive: true });
    // The four extensions the old hand list had already dropped while the
    // registry owns them: .pyi (Python), .cxx/.hh/.hxx (C++ family).
    for (const extension of [".pyi", ".cxx", ".hh", ".hxx"]) {
      const relative = `lib/mod${extension}`;
      writeFileSync(path.join(dir, relative), "x;\n");
      writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "declarable", main: `./${relative}` }));
      const result = parseRepository(dir);
      // Four-state distinction intact: the unsupported file is recognized,
      // never admitted, never found, never parsed, never skipped.
      assert(result.coverage.files.found === 1, `${extension}: only the supported file is found, got ${result.coverage.files.found}`);
      assert(result.coverage.files.parsed === 1, `${extension}: only the supported file is parsed, got ${result.coverage.files.parsed}`);
      assert(result.coverage.files.skipped === 0, `${extension}: nothing should be skipped, got ${result.coverage.files.skipped}`);
      const entry = result.entryPoints.find((e) => e.path === relative);
      assert(entry !== undefined, `${extension}: the declared entry must stay listed`);
      assert(entry.resolved === false, `${extension}: the entry is not indexed, so unresolved`);
      assert(
        entry.unresolvedReason === "not-indexed",
        `${extension}: the file exists, so the reason must be not-indexed, got ${entry.unresolvedReason}`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Summary ----

for (const line of ok) console.log(`ok    ${line}`);
for (const line of failed) console.log(`FAIL  ${line}`);
console.log(`\nLanguage admission tests: ${ok.length} passed, ${failed.length} failed`);
if (failed.length > 0) process.exitCode = 1;
