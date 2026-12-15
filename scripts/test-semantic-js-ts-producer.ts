// The JS/TS SemanticFacts v1 producer tests (Phase 6, Batch 1).
//
// These run the real opt-in path — parseRepositoryEnvelope over real
// temporary repositories — and pin the contract Batch 1 promised:
// deterministic identities, AST-ancestry ownership, the supported
// declaration kinds, exact UTF-8 byte spans verified against the original
// file bytes, resolver-backed internal import relations matching ParseResult,
// honest disclosure of unresolved/external/unsupported facts, rejection of
// invalid spans, empty repositories and files, and — byte-for-byte — an
// unchanged ParseResult v7 under the opt-in.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseRepository, parseRepositoryEnvelope } from "../lib/parser/index.ts";
import { SemanticContractError, validateSemanticFacts } from "../lib/semantic/contract.ts";
import { canonicalJson } from "../lib/semantic/safety.ts";
import type { AnalysisEnvelopeV1, Declaration, DeclarationSite, SemanticFactsV1, SourceId, Span } from "../lib/semantic/types.ts";
import { harness } from "./semantic-test-support.ts";

const t = harness("JS/TS semantic producer");

/** A real temporary repository from a path → content record. */
function repo(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "anatomy-semantic-js-ts-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function envelopeOf(root: string, request: { repositoryKey?: string; revision?: string } = {}): AnalysisEnvelopeV1 {
  const envelope = parseRepositoryEnvelope(root, request);
  assert.equal(envelope.semantics.status, "present", "an opting-in run must carry a semantics section");
  return envelope;
}

function factsSectionOf(envelope: AnalysisEnvelopeV1): SemanticFactsV1 {
  const section = envelope.semantics;
  assert.equal(section.status, "present", "an opting-in run must carry a semantics section");
  if (section.status !== "present") throw new Error("unreachable: semantics section status");
  return section.facts;
}

function factsOf(root: string, request: { repositoryKey?: string; revision?: string } = {}): SemanticFactsV1 {
  return factsSectionOf(envelopeOf(root, request));
}

/** The exact bytes of one snapshot source, read back from the repository the facts came from. */
function bytesOf(root: string, facts: SemanticFactsV1): Map<string, { path: string; raw: Uint8Array }> {
  const byId = new Map<string, { path: string; raw: Uint8Array }>();
  for (const source of facts.sources) {
    byId.set(source.id, { path: source.path, raw: new Uint8Array(readFileSync(join(root, source.path))) });
  }
  return byId;
}

/** Re-verifies every emitted span against the original file bytes, with caller-read bytes. Sources the assessment marks unavailable (their bytes cannot be verified at all) are omitted from the map, exactly as the contract's optional-sources path expects. */
function revalidate(root: string, facts: SemanticFactsV1): void {
  const unavailable = new Set(
    facts.assessments.flatMap((assessment) => assessment.files.filter((file) => file.syntax === "unavailable").map((file) => file.source)),
  );
  const bytes = new Map<SourceId, Uint8Array>();
  for (const source of facts.sources) {
    if (unavailable.has(source.id)) continue;
    bytes.set(source.id, new Uint8Array(readFileSync(join(root, source.path))));
  }
  validateSemanticFacts(facts, { sources: bytes });
}

/** The source text a span names, decoded from the original file bytes. */
function sliceSpan(root: string, facts: SemanticFactsV1, span: Span): string {
  const bytes = bytesOf(root, facts);
  const source = bytes.get(span.source);
  assert(source, `span names unknown source ${span.source}`);
  return Buffer.from(source.raw.subarray(span.startByte, span.endByte)).toString("utf8");
}

function findDeclaration(facts: SemanticFactsV1, name: string, kind?: string): Declaration {
  const matches = facts.declarations.filter((d) => d.name === name && (kind === undefined || d.kind === kind));
  assert.equal(matches.length, 1, `expected exactly one ${kind ?? "*"} declaration named ${name}, got ${matches.length}`);
  return matches[0]!;
}

/** The declaration's first site; every fixture here produces repository-origin declarations. */
function siteOf(declaration: Declaration): DeclarationSite {
  assert.equal(declaration.origin.kind, "repository");
  if (declaration.origin.kind !== "repository") throw new Error("unreachable: origin kind");
  return declaration.origin.sites[0]!;
}
/** Like findDeclaration, but scoped to one source file — for names that legitimately repeat across files. */
function declarationIn(facts: SemanticFactsV1, path: string, name: string, kind?: string): Declaration {
  const containerIds = new Set(
    facts.memberships
      .filter((membership) => facts.sources.find((source) => source.id === membership.source)?.path === path)
      .map((membership) => membership.container),
  );
  const matches = facts.declarations.filter(
    (d) => containerIds.has(d.container) && d.name === name && (kind === undefined || d.kind === kind),
  );
  assert.equal(matches.length, 1, `expected exactly one ${kind ?? "*"} declaration named ${name} in ${path}, got ${matches.length}`);
  return matches[0]!;
}

const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

// ---- 1. A real repository produces non-empty, validated facts ----

t.test("a real multi-file repository produces non-empty validated SemanticFacts", () => {
  const root = repo({
    "src/a.ts": "import { greet } from \"./b\";\nexport const start = greet(\"hi\");\n",
    "src/b.ts": "export function greet(who: string): string { return \"hi \" + who; }\n",
  });
  try {
    const facts = factsOf(root);
    assert(facts.sources.length === 2 && facts.containers.length === 2 && facts.declarations.length >= 2);
    assert(facts.relations.length >= 1 && facts.contexts.length === 1);
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 2. Deterministic identities ----

t.test("identities are deterministic across runs and sensitive to the repository key", () => {
  const root = repo({
    "a.ts": "import { b } from \"./b\";\nexport function a(): number { return b(); }\n",
    "b.ts": "export function b(): number { return 1; }\n",
  });
  try {
    const first = canonicalJson(factsOf(root));
    const second = canonicalJson(factsOf(root));
    assert.equal(first, second, "the same snapshot must produce identical facts");
    const keyed = factsOf(root, { repositoryKey: "github:owner/name", revision: "fixed-revision" });
    assert.notEqual(canonicalJson(keyed), first, "a named repository key must produce different identities");
    assert.equal(keyed.contexts[0]!.repositoryKey, "github:owner/name");
    assert.equal(keyed.contexts[0]!.revision, "fixed-revision");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

t.test("the context records what this run is: analyzer, toolchain, policy and sentinels", () => {
  const root = repo({ "a.ts": "export const x = 1;\n" });
  try {
    const context = factsOf(root).contexts[0]!;
    assert.equal(context.language, "typescript");
    assert.deepEqual(context.analyzer, { name: "anatomy-js-ts", version: "1", factRulesVersion: "1" });
    assert.equal(context.toolchain?.name, "typescript");
    assert.match(context.toolchain?.version ?? "", /^\d/);
    assert.equal(context.languageVersion, context.toolchain?.version);
    assert.deepEqual(context.target, { os: null, architecture: null });
    assert.equal(context.tests, "included");
    assert.equal(context.generatedPolicy, "include-existing");
    assert.deepEqual(context.options, {});
    for (const field of ["dependencyResolutionHash", "environmentFingerprint"] as const) {
      assert.notEqual(context[field], sha("x"), `${field} must be a digest, not a raw value`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 3. Ownership follows AST ancestry ----

t.test("declaration ownership follows AST ancestry", () => {
  const root = repo({
    "a.ts": [
      "export function outer() { function inner() {} return inner; }",
      "export namespace NS { export function member(): void {} }",
      "export class K { method(): void {} }",
      "export enum E { Member }",
      "export function withParam(x: number): void {}",
      "",
    ].join("\n"),
  });
  try {
    const facts = factsOf(root);
    const owned = (child: string, childKind: string, parent: string, parentKind: string) => {
      const parentRow = findDeclaration(facts, parent, parentKind);
      const childRow = findDeclaration(facts, child, childKind);
      assert.equal(childRow.owner, parentRow.id, `${childKind} ${child} must be owned by ${parentKind} ${parent}`);
    };
    owned("inner", "function", "outer", "function");
    owned("member", "function", "NS", "namespace");
    owned("method", "method", "K", "class");
    owned("Member", "enum-member", "E", "enum");
    owned("x", "parameter", "withParam", "function");
    // Ownership is acyclic by construction; the validator would reject cycles.
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 4. Supported declaration kinds ----

t.test("every supported declaration kind is mapped", () => {
  const root = repo({
    "kinds.ts": [
      "export function fn(): void {}",
      "export function generic<T>(): void {}",
      "export function withParam(p: number): void {}",
      "export class Cls {",
      "  method(): void {}",
      "  constructor(public injected: number) {}",
      "  field = 1;",
      "}",
      "export interface Iface { sig(): void; prop: string; }",
      "export type Alias = string;",
      "export enum En { Member }",
      "export const konst = 1;",
      "export let mutable = 2;",
      "declare module \"ambient\" {}",
      "export namespace Ns { export const deep = 1; }",
      "",
    ].join("\n"),
  });
  try {
    const facts = factsOf(root);
    const kinds = new Set(facts.declarations.map((d) => d.kind));
    for (const kind of [
      "function", "class", "method", "constructor", "parameter", "property", "type-parameter",
      "interface", "type-alias", "enum", "enum-member", "constant", "variable", "namespace", "module",
    ]) {
      assert(kinds.has(kind as never), `kind ${kind} must be mapped`);
    }
    const named = (name: string, kind: string) => findDeclaration(facts, name, kind);
    assert.equal(named("fn", "function").exported, true);
    assert.equal(named("T", "type-parameter").kind, "type-parameter");
    assert.equal(named("injected", "parameter").visibility, "public");
    assert.equal(named("field", "property").exported, false);
    assert.equal(named("sig", "method").origin.kind, "repository");
    assert.equal(named("prop", "property").origin.kind, "repository");
    assert.equal(named("Member", "enum-member").exported, false);
    assert.equal(named("konst", "constant").exported, true);
    assert.equal(named("mutable", "variable").kind, "variable");
    assert.equal(named("ambient", "module").kind, "module");
    assert.equal(named("deep", "constant").exported, true);
    const deep = named("deep", "constant");
    assert.notEqual(deep.owner, null, "a namespace member must have an owner");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 5. Exact declaration spans ----

t.test("declaration extents and name spans carve the original bytes exactly", () => {
  const content = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
  const root = repo({ "add.ts": content });
  try {
    const facts = factsOf(root);
    const add = findDeclaration(facts, "add", "function");
    const site = siteOf(add);
    assert.equal(sliceSpan(root, facts, site.extent), content.trimEnd(), "the extent must carve exactly the declaration");
    assert.equal(site.role, "definition", "a function with a body is a definition");
    const name = site.name;
    assert(name, "a named declaration must carry a name span");
    assert.equal(sliceSpan(root, facts, name), "add", "the name span must carve exactly the identifier");
    assert.equal(name.startByte, 16, `"export function " is 16 bytes`);
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 6. Internal imports are resolver-backed relations ----

t.test("internal imports become relations with resolver evidence, matching ParseResult's edges", () => {
  const root = repo({
    "a.ts": "import { greet } from \"./b\";\nexport * from \"./b\";\n",
    "b.ts": "export function greet(): string { return \"hi\"; }\n",
    "c.js": "const b = require(\"./b\");\n(async () => { return await import(\"./b\"); })();\n",
  });
  try {
    const envelope = envelopeOf(root);
    const facts = factsSectionOf(envelope);
    const containerOfPath = new Map(
      facts.containers.map((container) => {
        const source = facts.memberships.find((m) => m.container === container.id);
        const path = facts.sources.find((s) => s.id === source?.source)?.path;
        return [path, container.id] as const;
      }),
    );
    const relations = facts.relations.filter((r) => r.kind === "imports");
    assert.equal(relations.length, 4, "import, re-export, require and dynamic-import must each be related");
    const forms = relations.map((r) => (r.kind === "imports" ? r.details?.anatomy?.importForm : null));
    assert.deepEqual(
      [...forms].sort(),
      ["dynamic-import", "import", "re-export", "require"].sort(),
      "the relation details must record each import form",
    );
    for (const relation of relations) {
      assert.equal(relation.context, facts.contexts[0]!.id);
      assert.equal(relation.evidence.kind, "binding");
      assert.equal(relation.evidence.rule, "anatomy.js-ts-resolver@1");
      assert.equal(relation.evidence.premises.length, 0, "binding evidence is the resolver's classification, not a derived chain");
      assert(relation.evidence.spans.length >= 1, "the site span is the physical basis");
      assert.notEqual(relation.from, relation.to, "an import relation must not loop on itself here");
      assert(containerOfPath.size === 3, "each file has its own module container");
    }
    // The same sites ParseResult counted internal must be the ones related.
    const internalEdges = envelope.base.edges.filter((edge) => edge.kind !== "call");
    assert.equal(relations.length, internalEdges.length, "semantic relations and ParseResult internal edges must agree 1:1");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 7. Unresolved imports and assessments ----

t.test("unresolved and external imports are disclosed through assessments and diagnostics, never linked", () => {
  const root = repo({
    "a.ts": "import missing from \"./nowhere\";\nimport express from \"express\";\nconst where = require(computed);\n",
  });
  try {
    const facts = factsOf(root);
    assert.equal(facts.relations.length, 0, "unresolved and external sites must not be fabricated into relations");
    const warnings = facts.diagnostics.filter((d) => d.code === "js-ts.import-unresolved");
    assert.equal(warnings.length, 2, "the file-not-found and non-literal sites must be diagnosed");
    for (const warning of warnings) {
      assert.equal(warning.severity, "warning");
      assert.equal(warning.phase, "extraction");
      assert(warning.span, "an unresolved import site must carry its span");
      assert(sliceSpan(root, facts, warning.span!).length >= 1, "the span must carve the original bytes");
    }
    const assessment = facts.assessments[0]!;
    const imports = assessment.capabilities.imports;
    assert.equal(imports.emitted, 0);
    assert.equal(imports.omitted, 3, "external, unresolved and the computed require are all omitted");
    assert.equal(imports.status, "partial");
    assert(imports.reasons.length >= 2, "both omission classes must be named");
    const unavailable = (capability: string) => {
      const state = assessment.capabilities[capability as keyof typeof assessment.capabilities];
      assert.equal(state.status, "unavailable", `${capability} must be unavailable in this slice`);
      assert.equal(state.emitted, 0);
      assert(state.reasons.length > 0, `${capability} must say why`);
    };
    unavailable("references");
    unavailable("calls");
    unavailable("type-relations");
    assert.equal(assessment.semantics, "partial", "the unit can never claim completeness while capabilities are unavailable");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 8. Multiple declarations on one line ----

t.test("several declarations on one line stay distinct occurrences", () => {
  const root = repo({
    "line.ts": "const a = 1, b = 2;\nconst { x, y: z } = { x: 1, y: 2 };\nconst [p, , q] = [1, 2, 3];\n",
  });
  try {
    const facts = factsOf(root);
    const constants = facts.declarations.filter((d) => d.kind === "constant");
    assert.deepEqual(
      constants.map((d) => d.name).sort(),
      ["a", "b", "p", "q", "x", "z"],
      "each destructuring binding is its own declaration; holes bind nothing",
    );
    const ids = new Set(constants.map((d) => d.id));
    assert.equal(ids.size, constants.length, "distinct occurrences must have distinct identities");
    const a = findDeclaration(facts, "a", "constant");
    const b = findDeclaration(facts, "b", "constant");
    assert.notDeepEqual(siteOf(a).extent, siteOf(b).extent, "a and b must not share a span");
    assert.equal(sliceSpan(root, facts, siteOf(a).name!), "a");
    assert.equal(sliceSpan(root, facts, siteOf(b).name!), "b");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 9. Repeated occurrences ----

t.test("repeated declarations keep distinct identities", () => {
  const root = repo({
    "dup.ts": "function f(): void {}\nfunction f(): void {}\nexport function g(): void {}\n",
    "other.ts": "export function g(): void {}\n",
  });
  try {
    const facts = factsOf(root);
    const fns = facts.declarations.filter((d) => d.kind === "function" && d.name === "f");
    assert.equal(fns.length, 2, "both source occurrences must be preserved");
    assert.equal(new Set(fns.map((d) => d.id)).size, 2, "repeated occurrences must have distinct identities");
    assert.notDeepEqual(siteOf(fns[0]!).extent, siteOf(fns[1]!).extent);
    const gs = facts.declarations.filter((d) => d.kind === "function" && d.name === "g");
    assert.equal(gs.length, 2, "same name in two containers must be two declarations");
    assert.equal(new Set(gs.map((d) => d.container)).size, 2, "each lives in its own file-module container");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 10. UTF-8 coordinates ----

t.test("UTF-8 coordinates are verified against the original bytes (BOM, CRLF, tabs, non-ASCII, surrogates)", () => {
  const root = repo({
    // BOM: the first declaration's extent starts after the 3-byte BOM.
    "bom.ts": "\uFEFFconst x = 1;\n",
    // CRLF: the second declaration sits on line 2, column 6.
    "crlf.ts": "const a = 1;\r\nconst b = 2;\r\n",
    // Tabs are one byte and one column each.
    "tabs.ts": "const a\t=\t1;\n\tconst b = 2;\n",
    // Non-ASCII identifiers: each Greek letter is two UTF-8 bytes.
    "unicode.ts": "const δελτα = 1;\n",
    // An astral character shifts everything after it by four bytes, not two.
    "surrogate.ts": "const s = \"𝒜\";\nconst after = 2;\n",
  });
  try {
    const facts = factsOf(root);
    const bom = findDeclaration(facts, "x", "constant");
    assert.equal(siteOf(bom).extent.startByte, 9, "3 BOM bytes + `const ` = 9");
    assert.equal(sliceSpan(root, facts, siteOf(bom).extent), "x = 1");

    const crlfB = declarationIn(facts, "crlf.ts", "b", "constant");
    assert.equal(siteOf(crlfB).extent.startByte, 20, "14 bytes of line 1 + `const ` = 20");
    assert.deepEqual(siteOf(crlfB).extent.start, { line: 2, column: 6 });

    const tabB = declarationIn(facts, "tabs.ts", "b", "constant");
    assert.equal(siteOf(tabB).extent.startByte, 20, "13 bytes of line 1 + one tab + `const ` = 20");
    assert.deepEqual(siteOf(tabB).extent.start, { line: 2, column: 7 }, "a tab is one column, not an indent");

    const greek = findDeclaration(facts, "δελτα", "constant");
    const name = siteOf(greek).name!;
    assert.equal(name.endByte - name.startByte, 10, "five two-byte letters");
    assert.equal(sliceSpan(root, facts, name), "δελτα");

    const after = findDeclaration(facts, "after", "constant");
    assert.equal(siteOf(after).extent.startByte, 24, "18 bytes of line 1 (with a 4-byte astral char) + `const ` = 24");
    assert.equal(sliceSpan(root, facts, siteOf(after).extent), "after = 2");

    // The decisive check: every emitted span re-validated against the raw
    // file bytes read back independently.
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 11. Invalid spans are rejected ----

t.test("invalid and unrepresentable spans are rejected, not adjusted", () => {
  const root = repo({ "a.ts": "export const x = 1;\n" });
  try {
    const facts = factsOf(root);
    const bytes = bytesOf(root, facts);
    const sources = new Map<SourceId, Uint8Array>([...bytes].map(([id, { raw }]) => [id as SourceId, raw]));
    const beyond = structuredClone(facts) as SemanticFactsV1;
    siteOf(beyond.declarations[0]!).extent.endByte = 10_000_000;
    t.rejects(() => validateSemanticFacts(beyond, { sources }), /outside source/);
    const reversed = structuredClone(facts) as SemanticFactsV1;
    siteOf(reversed.declarations[0]!).extent.startByte = siteOf(reversed.declarations[0]!).extent.endByte;
    siteOf(reversed.declarations[0]!).extent.endByte = siteOf(reversed.declarations[0]!).extent.startByte - 1;
    t.rejects(() => validateSemanticFacts(reversed, { sources }), /outside source or reversed/);
    const mispositioned = structuredClone(facts) as SemanticFactsV1;
    siteOf(mispositioned.declarations[0]!).extent.start = { line: 99, column: 0 };
    t.rejects(() => validateSemanticFacts(mispositioned, { sources }), /disagree|inconsistent/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 12. Empty repositories and files ----

t.test("an empty repository produces the contract's all-empty snapshot and a valid envelope", () => {
  const root = mkdtempSync(join(tmpdir(), "anatomy-semantic-js-ts-empty-"));
  try {
    const envelope = envelopeOf(root);
    const facts = factsSectionOf(envelope);
    for (const section of ["sources", "contexts", "containers", "memberships", "declarations", "occurrences", "relations", "assessments", "diagnostics"] as const) {
      assert.equal(facts[section].length, 0, `${section} must be empty`);
    }
    validateSemanticFacts(facts);
    assert.equal(canonicalJson(envelope.base), canonicalJson(parseRepository(root)), "the ParseResult must be unchanged");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

t.test("an empty file parses to a container with no declarations", () => {
  const root = repo({ "empty.ts": "" });
  try {
    const facts = factsOf(root);
    assert.equal(facts.sources.length, 1);
    assert.equal(facts.containers.length, 1);
    assert.equal(facts.memberships.length, 1);
    assert.equal(facts.declarations.length, 0);
    assert.equal(facts.assessments[0]!.capabilities.declarations.status, "complete");
    assert.equal(facts.assessments[0]!.capabilities.declarations.emitted, 0);
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 13. Refused and unverifiable files are disclosed ----

t.test("syntax-refused and byte-unverifiable files are disclosed, never dropped or approximated", () => {
  const root = repo({
    "good.ts": "export const ok = 1;\n",
    "broken.ts": "function ( {;\n",
  });
  // Invalid UTF-8 inside a comment: the file parses, but its bytes can never
  // be re-derived from the walked content.
  writeFileSync(join(root, "invalid.ts"), Buffer.from([0x2f, 0x2f, 0x20, 0xff, 0x0a, 0x63, 0x6f, 0x6e, 0x73, 0x74, 0x20, 0x78, 0x20, 0x3d, 0x20, 0x31, 0x3b, 0x0a]));
  try {
    const facts = factsOf(root);
    assert.equal(facts.sources.length, 3, "all admitted candidates are sources");
    assert.equal(facts.containers.length, 1, "only the verifiable parsed file gets a module container");
    const assessment = facts.assessments[0]!;
    const bySyntax = new Map(assessment.files.map((file) => [file.source, file]));
    assert.equal(bySyntax.size, 3);
    const states = new Map(facts.sources.map((source) => [source.path, bySyntax.get(source.id)!.syntax]));
    assert.equal(states.get("good.ts"), "parsed");
    assert.equal(states.get("broken.ts"), "syntax-error");
    assert.equal(states.get("invalid.ts"), "unavailable");
    for (const path of ["broken.ts", "invalid.ts"]) {
      const row = assessment.files.find((file) => facts.sources.find((s) => s.path === path)?.id === file.source)!;
      assert(row.reason && row.reason.length > 0, `${path} must say why`);
    }
    const codes = facts.diagnostics.map((d) => d.code).sort();
    assert.deepEqual(codes, ["js-ts.syntax-error", "js-ts.unverifiable-bytes"]);
    for (const diagnostic of facts.diagnostics) assert.equal(diagnostic.severity, "error");
    const names = facts.declarations.map((d) => d.name);
    assert.deepEqual(names, ["ok"], "no declaration may come from an unverifiable file");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 14. Unsupported capabilities are reported honestly ----

t.test("unsupported declaration shapes are counted and the capability says partial", () => {
  const root = repo({
    "shapes.ts": [
      "export class W {",
      "  get doubled(): number { return 2; }",
      "  set doubled(value: number) {}",
      "}",
      "export const handler = { route() { return 1; } };",
      "const named = function functionName() {};",
      "setTimeout(function callbackName() {}, 0);",
      "",
    ].join("\n"),
  });
  try {
    const facts = factsOf(root);
    const declarations = facts.assessments[0]!.capabilities.declarations;
    assert.equal(declarations.status, "partial");
    assert(declarations.emitted >= 5, "W, accessors, handler, route, named bindings emit");
    assert(declarations.omitted !== null && declarations.omitted >= 1, "unassigned named function expression is counted");
    const joined = declarations.reasons.join("\n");
    assert(joined.includes("function and class expressions"), "the expression policy must be named");
    const handler = findDeclaration(facts, "handler", "constant");
    assert.equal(handler.exported, true, "an exported binding is captured even when its initializer is not");
    const route = findDeclaration(facts, "route", "method");
    assert.equal(route.owner, handler.id);
    const accessors = facts.declarations.filter((d) => d.name === "doubled" && d.kind === "method");
    assert.equal(accessors.length, 2, "getter and setter both emit with distinct identities");
    assert.notEqual(accessors[0]!.id, accessors[1]!.id);
    assert.deepEqual(
      accessors.map((a) => (a.details as { accessor?: { role?: string } } | undefined)?.accessor?.role).sort(),
      ["getter", "setter"],
    );
    const named = findDeclaration(facts, "named", "constant");
    assert.equal(named.exported, false);
    assert.equal(facts.declarations.filter((d) => d.name === "callbackName").length, 0, "unassigned expression itself is not emitted");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

t.test("property-assigned, prototype, defineProperty/Properties, CommonJS, and verified helper declarations", () => {
  const root = repo({
    "express-like.js": [
      "const res = {};",
      "res.cookie = function (name, value) {",
      "  function inner() { return name; }",
      "  return inner();",
      "};",
      "res['clearCookie'] = (name) => name;",
      "function App() {}",
      "App.prototype.use = function (fn) { return fn; };",
      "Object.defineProperty(App.prototype, 'router', {",
      "  get: function () { return 1; },",
      "  set: function (v) { this._r = v; },",
      "});",
      "Object.defineProperties(res, {",
      "  headersSent: { get() { return true; } },",
      "});",
      "function attachGetter(obj, name, getter) {",
      "  Object.defineProperty(obj, name, { configurable: true, get: getter });",
      "}",
      "attachGetter(res, 'ip', function ip() { return '127.0.0.1'; });",
      "const dynKey = 'x';",
      "res[dynKey] = () => 1;",
      "Object.defineProperty(res, dynKey, { get: () => 2 });",
      "module.exports = function createApp() { return new App(); };",
      "exports.helper = () => 42;",
      "",
    ].join("\n"),
  });
  try {
    const facts = factsOf(root);
    const res = findDeclaration(facts, "res", "constant");
    const app = findDeclaration(facts, "App", "function");
    const cookie = findDeclaration(facts, "cookie", "method");
    assert.equal(cookie.owner, res.id);
    const inner = findDeclaration(facts, "inner", "function");
    assert.equal(inner.owner, cookie.id);
    const clearCookie = findDeclaration(facts, "clearCookie", "method");
    assert.equal(clearCookie.owner, res.id);
    const protoUse = findDeclaration(facts, "prototype.use", "method");
    assert.equal(protoUse.owner, app.id);
    const routerAccessors = facts.declarations.filter((d) => d.name === "prototype.router" && d.kind === "method");
    assert.equal(routerAccessors.length, 2);
    assert.notEqual(routerAccessors[0]!.id, routerAccessors[1]!.id);
    const headersSent = findDeclaration(facts, "headersSent", "method");
    assert.equal(headersSent.owner, res.id);
    assert.equal((headersSent.details as { accessor?: { role?: string } } | undefined)?.accessor?.role, "getter");
    const ipGetter = findDeclaration(facts, "ip", "method");
    assert.equal(ipGetter.owner, res.id);
    assert.equal((ipGetter.details as { accessor?: { role?: string } } | undefined)?.accessor?.role, "getter");
    const cjsMain = findDeclaration(facts, "module.exports", "function");
    assert.equal(cjsMain.exported, true);
    const cjsHelper = findDeclaration(facts, "exports.helper", "function");
    assert.equal(cjsHelper.exported, true);
    assert.equal(facts.declarations.filter((d) => d.name === "dynKey" && d.kind === "method").length, 0, "dynamic keys must not invent declarations");
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

t.test("shadowed property-definer helper does not invent declarations", () => {
  const root = repo({
    "shadow.js": [
      "function attachGetter(obj, name, getter) {",
      "  Object.defineProperty(obj, name, { get: getter });",
      "}",
      "function outer() {",
      "  function attachGetter() { return 0; }",
      "  attachGetter({}, 'shadowedProp', () => 1);",
      "}",
      "",
    ].join("\n"),
  });
  try {
    const facts = factsOf(root);
    assert.equal(facts.declarations.filter((d) => d.name === "shadowedProp").length, 0);
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 15. ParseResult v7 is unchanged under the opt-in ----

t.test("the opt-in leaves the ParseResult byte-identical to the non-semantic run", () => {
  const root = repo({
    "a.ts": "import { b } from \"./b\";\nexport const x = b();\n",
    "b.ts": "export function b(): number { return 1; }\n",
    "package.json": JSON.stringify({ name: "fixture", version: "1.0.0" }),
  });
  try {
    const envelope = envelopeOf(root);
    assert.equal(canonicalJson(envelope.base), canonicalJson(parseRepository(root)), "canonical equality is the strongest comparison the store's contract allows");
    assert.equal(envelope.format, "anatomy-analysis");
    assert.equal(envelope.formatVersion, 1);
    assert.equal(envelope.semantics.status, "present");
    // A run without a request still answers "absent" honestly — that path is
    // the production persistence path, unchanged.
    const plain = parseRepository(root);
    assert.equal(plain.schemaVersion, envelope.base.schemaVersion);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 16. The producer's own snapshot is a validated SemanticFacts v1 ----

t.test("the snapshot validates against the contract with the raw bytes attached", () => {
  const root = repo({
    "a.ts": "import { b } from \"./b\";\nexport const x = 1;\n",
    "b.ts": "export function b(): number { return 1; }\n",
  });
  try {
    const facts = factsOf(root);
    assert.throws(() => validateSemanticFacts({ ...facts, semanticVersion: 2 }), SemanticContractError);
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

t.test("no-substitution template literal member names match unquoted extract.ts names", () => {
  const root = repo({
    "a.ts": "export class C {}\nObject.defineProperty(C.prototype, `bar`, { value() { return 1; } });\n",
  });
  try {
    const envelope = envelopeOf(root);
    const facts = factsSectionOf(envelope);
    const barDecl = facts.declarations.find((d) => d.name === "prototype.bar");
    assert(barDecl, `expected unquoted declaration name 'prototype.bar', got ${JSON.stringify(facts.declarations.map((d) => d.name))}`);
    assert(envelope.base.symbols.some((s) => s.name === "C.prototype.bar"));
    revalidate(root, facts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

t.done();
