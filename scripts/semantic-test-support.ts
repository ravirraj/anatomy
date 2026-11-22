import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createSourceIndex } from "../lib/semantic/coordinates.ts";
import { containerId, contextId, declarationId, occurrenceId, semanticId, signatureId, sourceId } from "../lib/semantic/identity.ts";
import { SemanticContractError } from "../lib/semantic/contract.ts";
import { CAPABILITIES, type AnalysisContext, type AnalysisEnvelopeV1, type CallOccurrence, type Declaration, type SemanticFactsV1, type SourceFile, type TypeUse } from "../lib/semantic/types.ts";

export const sha = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
export const id = semanticId;
export type Mutable<T> = T extends string | number | boolean | null ? T : T extends readonly (infer U)[] ? Mutable<U>[] : { -readonly [K in keyof T]: K extends "details" | "options" ? T[K] : Mutable<T[K]> };
export function fixture() {
  const a = Buffer.from("type A struct{}\nfunc F(x int){}\nF(1)\nF(2)\n");
  const b = Buffer.from("type B interface{}\n");
  const file = (path: string, raw: Uint8Array): SourceFile => ({ id: sourceId("repo:test", path, sha(raw)), path, sha256: sha(raw), bytes: raw.length, generated: false });
  const sources = [file("a.go", a), file("b.go", b)];
  const indices = sources.map((s, i) => createSourceIndex(s, [a, b][i]));
  const sourceBytes = new Map(sources.map((s, i) => [s.id, [a, b][i]]));
  const config: Omit<AnalysisContext, "id"> = {
    repositoryKey: "repo:test", revision: "commit:test", language: "go", analyzer: { name: "contract-test", version: "1", factRulesVersion: "1" },
    toolchain: null, languageVersion: null, target: { os: null, architecture: null },
    inputManifestHash: sha("inputs"), dependencyResolutionHash: sha("deps"), workspaceSelectionHash: sha("workspace"), environmentFingerprint: sha("env"),
    tests: "excluded", generatedPolicy: "include-existing", options: {},
  };
  const context = { id: contextId(config), ...config };
  const c = { context: context.id, kind: "package" as const, nativeKey: "test/users", parent: null, origin: { kind: "repository" as const, roots: ["."] } };
  const container = { id: containerId(c), ...c, name: "users", declaration: null };
  const makeDeclaration = (name: string, kind: Declaration["kind"], start: number, end: number, owner: Declaration["owner"] = null, source = 0): Declaration => {
    const s = indices[source].span(start, end);
    const d = { context: context.id, container: container.id, owner, kind, origin: { kind: "repository" as const, sites: [{ extent: s, name: s, role: "definition" as const }] } };
    return { id: declarationId(d), ...d, name, exported: true, visibility: "public", type: null, signatures: [], documentation: "" };
  };
  const record = makeDeclaration("A", "record", 5, 6);
  const fn = makeDeclaration("F", "function", 20, 21);
  const param = makeDeclaration("x", "parameter", 22, 23, fn.id);
  const sig = { id: signatureId(fn.id, indices[0].span(15, 29)), span: indices[0].span(15, 29), typeParameters: [], parameters: [param.id], receiver: null, returns: [] };
  fn.signatures = [sig];
  const calls = [a.indexOf("F(1)"), a.indexOf("F(2)")].map(start => {
    const span = indices[0].span(start, start + 4);
    const header = { context: context.id, span, kind: "call" as const };
    return { id: occurrenceId(header), ...header, enclosingDeclaration: fn.id,
      evidence: { kind: "binding" as const, rule: "test.binding@1", spans: [span], premises: [] },
      calleeSpan: indices[0].span(start, start + 1), calleeReference: null, form: "function" as const, dispatch: "direct" as const,
      staticTarget: { status: "resolved" as const, target: fn.id }, selectedSignature: sig.id,
      runtimeTargets: { status: "unknown" as const, reason: "not analyzed" }, typeArguments: [] } satisfies CallOccurrence;
  });
  const facts: SemanticFactsV1 = {
    semanticVersion: 1, sources, contexts: [context], containers: [container],
    memberships: sources.map(s => ({ context: context.id, source: s.id, container: container.id, role: "source" })),
    declarations: [record, fn, param], occurrences: calls, relations: [], diagnostics: [],
    assessments: [{ context: context.id, container: container.id,
      files: sources.map(s => ({ source: s.id, selection: "included", syntax: "parsed", reason: null })), semantics: "complete",
      capabilities: Object.fromEntries(CAPABILITIES.map(k => [k, { status: "complete", emitted: k === "declarations" ? 3 : k === "calls" ? 2 : 0, omitted: 0, reasons: [] }])) as unknown as SemanticFactsV1["assessments"][number]["capabilities"], diagnostics: [] }],
  };
  return { facts: facts as Mutable<SemanticFactsV1>, context, container, record, fn, param, calls, sources, sourceBytes, indices, makeDeclaration };
}
export const typeUse = (text = "T"): Mutable<TypeUse> => ({ text, origin: "written", span: null, key: null, names: [] });
export function envelope(facts?: SemanticFactsV1): AnalysisEnvelopeV1 {
  return { format: "anatomy-analysis", formatVersion: 1, base: { schemaVersion: 7, root: ".", projects: [{ path: ".", adapter: "none" }], files: [], edges: [], routes: [], symbols: [], manifests: [], dependencies: [], configReferences: [], envDeclarations: [], entryPoints: [], configs: [],
    coverage: { files: { found: 0, parsed: 0, skipped: 0, skippedFiles: [], excludedDirectories: [] }, imports: { total: counts(), byKind: { import: counts(), "re-export": counts(), "dynamic-import": counts(), require: counts(), call: counts() }, external: { package: 0, builtin: 0, "outside-root": 0 }, excluded: {}, unresolvedByReason: {}, unresolved: [] }, calls: { total: 0, resolved: 0, unresolved: 0, unresolvedCalls: [] }, routes: { omitted: [], withheld: [] } } },
    semantics: facts ? { status: "present", facts } : { status: "absent", reason: "not-requested" } };
}
function counts() { return { seen: 0, internal: 0, external: 0, excluded: 0, unresolved: 0 }; }
export function harness(name: string) {
  let passed = 0;
  return { test(label: string, run: () => void) { run(); passed++; console.log(`PASS ${label}`); },
    rejects(run: () => unknown, pattern?: RegExp) { assert.throws(run, e => e instanceof SemanticContractError && (!pattern || pattern.test(e.message))); },
    done() { console.log(`${name}: ${passed} passed, 0 failed`); } };
}
