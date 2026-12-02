import assert from "node:assert/strict";
import { validateAnalysisEnvelope, validateSemanticFacts, validateSemanticSection } from "../lib/semantic/contract.ts";
import { validateParseResult } from "../lib/parser/contract.ts";
import { CAPABILITIES, type Declaration, type SemanticFactsV1 } from "../lib/semantic/types.ts";
import { envelope, fixture, harness, id, typeUse, type Mutable } from "./semantic-test-support.ts";
const t = harness("Semantic contract");
const bad = (name: string, mutate: (f: Mutable<SemanticFactsV1>) => void, pattern?: RegExp) => t.test(name, () => { const { facts } = fixture(); mutate(facts); t.rejects(() => validateSemanticFacts(facts), pattern); });
t.test("minimal absent and present empty envelopes validate distinctly", () => {
  assert.equal(validateAnalysisEnvelope(envelope()).semantics.status, "absent");
  const empty: SemanticFactsV1 = { semanticVersion: 1, sources: [], contexts: [], containers: [], memberships: [], declarations: [], occurrences: [], relations: [], assessments: [], diagnostics: [] };
  assert.equal(validateAnalysisEnvelope(envelope(empty)).semantics.status, "present");
  assert.equal(validateSemanticSection({ status: "absent", reason: "legacy-unrecorded" }).status, "absent");
});
t.test("real raw bytes and all declaration/reference/call links validate", () => {
  const f = fixture(); const result = validateSemanticFacts(f.facts, { sources: f.sourceBytes }); assert.equal(result.occurrences.length, 2); assert.notEqual(result, f.facts);
});
t.test("neutral kinds and Unicode work across all eight registered languages", () => {
  for (const language of ["go", "typescript", "javascript", "python", "rust", "java", "c", "cpp"] as const) {
    const { facts } = fixture(); facts.contexts[0].language = language; facts.declarations[0].name = "Δ😀";
    assert.equal(validateSemanticFacts(facts).declarations[0].kind, "record");
  }
});
t.test("multiple sites and cross-file owners do not depend on display names", () => {
  const f = fixture(); const d = f.facts.declarations[1];
  d.owner = f.record.id; d.kind = "method"; d.name = "F";
  if (d.origin.kind !== "repository") throw Error("fixture");
  d.origin.sites.push({ extent: f.indices[1].span(5, 6), name: null, role: "declaration" });
  assert.equal(validateSemanticFacts(f.facts, { sources: f.sourceBytes }).declarations[1].owner, f.record.id);
});
t.test("mutually referring types are legal, unlike ownership cycles", () => {
  const f = fixture();
  f.facts.declarations[0].type = { ...typeUse(), names: [{ spelling: "F", resolution: { status: "resolved", target: f.fn.id } }] };
  f.facts.declarations[1].type = { ...typeUse(), names: [{ spelling: "A", resolution: { status: "resolved", target: f.record.id } }] };
  validateSemanticFacts(f.facts);
});
t.test("ambiguous references and dynamic calls preserve honest resolution states", () => {
  const f = fixture(); const span = f.calls[0].span;
  f.facts.occurrences.push({ id: id("occurrence", "ambiguous"), context: f.context.id, kind: "reference", role: "read", spelling: "F", span,
    enclosingDeclaration: null, evidence: f.calls[0].evidence, resolution: { status: "ambiguous", candidates: [f.record.id, f.fn.id], candidatesComplete: false } });
  const call = f.facts.occurrences[0]; if (call.kind !== "call") throw Error("fixture");
  call.dispatch = "dynamic"; call.staticTarget = { status: "dynamic", reason: "runtime attribute" }; call.selectedSignature = null;
  assert.equal(validateSemanticFacts(f.facts).occurrences.length, 3);
});
t.test("external and synthetic declarations have no automatic repository sites", () => {
  const f = fixture();
  const external = id("container", "external"); f.facts.containers.push({ id: external, context: f.context.id, kind: "package", name: "dep", nativeKey: "dep@1", parent: null, declaration: null, origin: { kind: "external", coordinate: "dep", version: "1", fingerprint: f.sources[0].sha256 } });
  const ext: Declaration = { ...f.record, id: id("declaration", "external"), container: external, name: "External", origin: { kind: "external", nativeKey: "dep.Type" }, type: null, signatures: [] };
  f.facts.declarations.push(structuredClone(ext) as Mutable<Declaration>);
  f.facts.declarations.push({ ...f.facts.declarations[0], id: id("declaration", "synthetic"), origin: { kind: "synthetic", rule: "test.implicit@1", basedOn: [f.record.id] } });
  const call = f.facts.occurrences[0]; if (call.kind !== "call") throw Error("fixture"); call.staticTarget = { status: "resolved", target: ext.id }; call.selectedSignature = null;
  validateSemanticFacts(f.facts);
});
t.test("missing dependencies are partial semantic loading failures, not syntax errors", () => {
  const { facts, context } = fixture(); const d = id("diagnostic", "missing dependency");
  facts.diagnostics.push({ id: d, context: context.id, phase: "loading", severity: "error", code: "dependency-unavailable", message: "Dependency unavailable", span: null });
  facts.assessments[0].semantics = "partial"; facts.assessments[0].diagnostics = [d];
  facts.assessments[0].capabilities.calls = { status: "partial", emitted: 2, omitted: null, reasons: ["dependency-unavailable"] };
  assert.equal(validateSemanticFacts(facts).assessments[0].files[0].syntax, "parsed");
});
t.test("complete-with-errors is distinct from complete extraction", () => {
  const { facts, context } = fixture(); const d = id("diagnostic", "type error");
  facts.diagnostics.push({ id: d, context: context.id, phase: "types", severity: "error", code: "E", message: "Type error", span: null });
  facts.assessments[0].semantics = "complete-with-errors"; facts.assessments[0].diagnostics = [d]; validateSemanticFacts(facts);
});
bad("unknown context", f => { f.declarations[0].context = id("context", "missing"); });
bad("dangling ownership", f => { f.declarations[0].owner = id("declaration", "missing"); });
bad("owner cycles", f => { f.declarations[0].owner = f.declarations[1].id; f.declarations[1].owner = f.declarations[0].id; }, /cycle/);
bad("container cycles", f => { f.containers[0].parent = f.containers[0].id; }, /cycle/);
bad("cross-context targets", f => { const c = { ...f.contexts[0], id: id("context", "second") }; f.contexts.push(c); f.declarations[0].context = c.id; });
bad("conflicting duplicate identity", f => { f.declarations.push({ ...f.declarations[0], name: "conflict" }); }, /duplicate/);
bad("dangling source membership", f => { f.memberships[0].source = id("source", "missing"); });
bad("invalid span source", f => { f.occurrences[0].span.source = id("source", "missing"); });
bad("unsafe physical offset", f => { f.occurrences[0].span.startByte = Number.MAX_SAFE_INTEGER + 1; });
bad("reversed physical range", f => { f.occurrences[0].span.startByte = f.occurrences[0].span.endByte + 1; });
bad("bad source path", f => { f.sources[0].path = "../private.go"; });
bad("bad source hash", f => { f.sources[0].sha256 = "not-a-hash"; });
bad("wrong signature owner", f => { const c = f.occurrences[0]; if (c.kind === "call") c.staticTarget = { status: "resolved", target: f.declarations[0].id }; }, /signature/);
bad("wrong parameter owner", f => { f.declarations[2].owner = null; }, /owner/);
bad("external declarations cannot claim source signatures", f => { f.declarations[1].origin = { kind: "external", nativeKey: "test.F" }; });
bad("missing error diagnostic for complete-with-errors", f => { f.assessments[0].semantics = "complete-with-errors"; });
bad("complete capability cannot hide omissions", f => { f.assessments[0].capabilities.calls.omitted = 1; });
bad("partial capability needs a reason", f => { f.assessments[0].semantics = "partial"; f.assessments[0].capabilities.calls.status = "partial"; });
bad("not-requested capabilities cannot claim emitted results", f => { f.assessments[0].capabilities.calls.status = "not-requested"; });
bad("excluded files cannot masquerade as syntax failures", f => { f.assessments[0].files[0].selection = "excluded-build"; });
bad("non-null type keys require explicit reviewed producer policy", f => { f.declarations[0].type = { ...typeUse(), key: "type:unreviewed" }; }, /reviewed/);
t.test("type key policy is explicit, not inferred from spelling or self-attested metadata", () => {
  const { facts } = fixture(); facts.declarations[0].type = { ...typeUse(), key: "test-reviewed:key" };
  validateSemanticFacts(facts, { reviewedTypeIdentity: (c, key) => c.analyzer.name === "contract-test" && key === "test-reviewed:key" });
});
bad("implements requires a precise subject identity", f => { f.declarations[1].kind = "interface"; f.relations.push({ id: id("relation", "implements"), context: f.contexts[0].id, kind: "implements", from: f.declarations[0].id, to: f.declarations[1].id, subjectType: typeUse(), mode: "runtime-contract", evidence: { kind: "type-check", rule: "test@1", spans: [], premises: [] } }); });
t.test("reviewed qualified implements and honest runtime unknown remain separate", () => {
  const f = fixture(); f.facts.declarations[0].kind = "interface";
  const record = f.makeDeclaration("R", "record", 5, 6, null, 1); f.facts.declarations.push(structuredClone(record) as Mutable<Declaration>);
  f.facts.relations.push({ id: id("relation", "impl"), context: f.context.id, kind: "implements", from: record.id, to: f.record.id,
    subjectType: { ...typeUse("*R"), key: "test:pointer-R", names: [{ spelling: "R", resolution: { status: "resolved", target: record.id } }] },
    mode: "runtime-contract", evidence: { kind: "type-check", rule: "test@1", spans: [], premises: [record.id, f.record.id] } });
  const options = { reviewedTypeIdentity: () => true }; validateSemanticFacts(f.facts, options);
  const call = f.facts.occurrences[0]; if (call.kind !== "call") throw Error("fixture");
  call.runtimeTargets = { status: "set", targets: [record.id], exhaustive: true, evidence: { kind: "derived", rule: "test@1", spans: [], premises: [f.facts.relations[0].id] } };
  t.rejects(() => validateSemanticFacts(f.facts, options), /satisfaction/);
});
t.test("known target-search truncation cannot claim exhaustiveness", () => {
  const f = fixture(); const call = f.facts.occurrences[0]; if (call.kind !== "call") throw Error("fixture");
  call.runtimeTargets = { status: "set", targets: [f.fn.id], exhaustive: true, evidence: f.calls[0].evidence };
  t.rejects(() => validateSemanticFacts(f.facts, { incompleteTargetSets: new Set([call.id]) }), /exhaustive/);
});
bad("unknown semantic version", f => { (f as unknown as Record<string, unknown>).semanticVersion = 2; });
t.test("unknown fields reject at every contract level, including v7 base", () => {
  const f = fixture(); t.rejects(() => validateSemanticFacts({ ...f.facts, extra: true }));
  t.rejects(() => validateAnalysisEnvelope({ ...envelope(), base: { ...envelope().base, extra: true } }));
  t.rejects(() => validateSemanticSection({ status: "absent", reason: "not-requested", facts: f.facts }));
});
t.test("metadata rejects non-JSON values, accessors, cycles, non-finite numbers and depth attacks", () => {
  for (const value of [new Date(), { n: NaN }, { n: Infinity }, { f() {} }, new Proxy({}, {})]) {
    const f = fixture(); t.rejects(() => validateSemanticFacts({ ...f.facts, contexts: [{ ...f.context, options: { go: value } }] }));
  }
  const f = fixture(); let deep: unknown = {}; for (let i = 0; i < 70; i++) deep = { child: deep };
  t.rejects(() => validateSemanticFacts({ ...f.facts, surprise: deep }));
  let read = false; t.rejects(() => validateSemanticFacts({ get semanticVersion() { read = true; return 1; } })); assert.equal(read, false);
});
t.test("context options are deny-by-default and cannot carry raw environment credentials", () => {
  const { facts } = fixture(); facts.contexts[0].options = { go: { cgo: false } };
  t.rejects(() => validateSemanticFacts(facts), /allowlisted/);
  validateSemanticFacts(facts, { analysisOptions: { go: { cgo: { kind: "boolean" } } } });
  facts.contexts[0].options = { go: { token: "secret" } };
  t.rejects(() => validateSemanticFacts(facts, { analysisOptions: { go: { token: { kind: "enum", values: ["secret"] } } } }));
});
t.test("raw sources validate coordinates and hashes only when supplied", () => {
  const f = fixture(); f.facts.declarations = []; f.facts.occurrences = [f.facts.occurrences[0]];
  const call = f.facts.occurrences[0]; if (call.kind !== "call") throw Error("fixture");
  call.enclosingDeclaration = null; call.staticTarget = { status: "unavailable", reason: "not-requested" }; call.selectedSignature = null;
  call.span.start.line = 2; call.span.end.line = 2; call.calleeSpan.start.line = 2; call.calleeSpan.end.line = 2;
  f.facts.assessments[0].capabilities.declarations.emitted = 0; f.facts.assessments[0].capabilities.calls.emitted = 1;
  validateSemanticFacts(f.facts); t.rejects(() => validateSemanticFacts(f.facts, { sources: f.sourceBytes }));
});
t.test("structural limits are configurable safety budgets, never analysis truncation", () => {
  const f = fixture(); t.rejects(() => validateSemanticFacts(f.facts, { limits: { maxNodes: 5 } }));
  t.rejects(() => validateSemanticFacts(f.facts, { limits: { metadataBytes: 1 } }));
  assert.equal(CAPABILITIES.length, 5);
});
bad("dangling evidence premise", f => { f.occurrences[0].evidence.premises = [id("relation", "missing")]; });
bad("cross-context diagnostic assessment", f => { const c = id("context", "other"); f.contexts.push({ ...f.contexts[0], id: c }); const d = id("diagnostic", "other"); f.diagnostics.push({ id: d, context: c, phase: "types", severity: "warning", code: "W", message: "", span: null }); f.assessments[0].diagnostics = [d]; });
bad("bad relation endpoint kinds", f => { f.relations.push({ id: id("relation", "overrides"), context: f.contexts[0].id, kind: "overrides", from: f.declarations[0].id, to: f.declarations[1].id, evidence: { kind: "binding", rule: "test@1", spans: [], premises: [] } }); });
bad("duplicate signature identities", f => { f.declarations[1].signatures.push(f.declarations[1].signatures[0]); });
bad("name range outside declaration site", f => { const d = f.declarations[0]; if (d.origin.kind === "repository") d.origin.sites[0].name = f.occurrences[0].span; });
bad("conflicting coordinate claims without raw bytes", f => { const o = f.occurrences[0]; o.evidence.spans = [{ ...o.span, start: { line: 7, column: 0 }, end: { line: 7, column: 4 } }]; });
bad("unknown nested type field", f => { f.declarations[0].type = { ...typeUse(), extra: true } as ReturnType<typeof typeUse>; });
bad("complete analysis cannot hide error diagnostics", f => { const d = id("diagnostic", "error"); f.diagnostics.push({ id: d, context: f.contexts[0].id, phase: "types", severity: "error", code: "E", message: "error", span: null }); f.assessments[0].diagnostics = [d]; });
t.test("syntax declarations can remain available when semantic engine is unavailable", () => {
  const { facts } = fixture(); facts.occurrences = []; facts.assessments[0].semantics = "unavailable";
  facts.assessments[0].capabilities.calls = { status: "unavailable", emitted: 0, omitted: null, reasons: ["dependency-unavailable"] };
  validateSemanticFacts(facts);
});
t.test("all core relation variants retain typed endpoints", () => {
  const f = fixture(); const alias = f.makeDeclaration("Alias", "type-alias", 5, 6, null, 1);
  f.facts.declarations.push(structuredClone(alias) as Mutable<Declaration>);
  f.facts.relations.push({ id: id("relation", "alias"), context: f.context.id, kind: "type-alias-of", from: alias.id, to: f.record.id, evidence: { kind: "binding", rule: "test@1", spans: [], premises: [] } });
  f.facts.relations.push({ id: id("relation", "embed"), context: f.context.id, kind: "embeds", from: f.record.id, to: alias.id, evidence: { kind: "binding", rule: "test@1", spans: [], premises: [] } });
  f.facts.relations.push({ id: id("relation", "extends"), context: f.context.id, kind: "extends", from: f.record.id, to: alias.id, evidence: { kind: "binding", rule: "test@1", spans: [], premises: [] } });
  f.facts.relations.push({ id: id("relation", "imports"), context: f.context.id, kind: "imports", from: f.container.id, to: f.container.id, span: f.calls[0].span, evidence: f.calls[0].evidence });
  const method = f.makeDeclaration("M", "method", 5, 6, f.record.id, 1); f.facts.declarations.push(structuredClone(method) as Mutable<Declaration>);
  f.facts.declarations[1].kind = "method"; f.facts.declarations[1].owner = f.record.id;
  f.facts.relations.push({ id: id("relation", "override"), context: f.context.id, kind: "overrides", from: f.fn.id, to: method.id, evidence: f.calls[0].evidence });
  assert.equal(validateSemanticFacts(f.facts).relations.length, 5);
});
t.test("negative control: legacy dropping is rejected by the new envelope boundary", () => {
  const base = { ...envelope().base, unexpected: "would be lost" };
  assert.equal(Object.hasOwn(validateParseResult(base), "unexpected"), false);
  t.rejects(() => validateAnalysisEnvelope({ ...envelope(), base }), /silently dropped/);
});
t.test("opaque legacy non-code candidates cannot carry unknown fields in an envelope", () => {
  const candidate = { path: "go.mod", absolutePath: "C:/temporary/go.mod", module: ".", content: "", bytes: 0, lines: 0, hash: "0".repeat(64), project: ".", category: "primary_manifest" };
  validateAnalysisEnvelope({ ...envelope(), base: { ...envelope().base, nonCodeCandidates: [candidate] } });
  t.rejects(() => validateAnalysisEnvelope({ ...envelope(), base: { ...envelope().base, nonCodeCandidates: [{ ...candidate, executable: true }] } }));
});
t.done();
