import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { parseRepository } from "../lib/parser/index.ts";
import { serializeParseResult } from "../lib/parser/contract.ts";
import { toIr, project } from "../lib/ir/convert.ts";
import { validateIr } from "../lib/ir/contract.ts";
import { createAnalysisEnvelope, createLegacyEnvelope, createV7OnlyEnvelope, serializeAnalysisEnvelope } from "../lib/semantic/envelope.ts";
import { AnalysisReadError, CompatibilityProjectionError, getIrV1, getParseResultProjection, getSemanticSection, readAnalysis, readAnalysisJson, type ReadAnalysisResult, type ReadAnalysisSuccess } from "../lib/semantic/compatibility.ts";
import { canonicalJson } from "../lib/semantic/safety.ts";
import { envelope, fixture, harness, typeUse } from "./semantic-test-support.ts";
import { FIXTURES } from "./test-fixtures-shared.ts";

const t = harness("Analysis compatibility");
const base = () => envelope().base;
const ok = (r: ReadAnalysisResult): ReadAnalysisSuccess => { if ("error" in r) throw r.error; return r; };
const state = (value: unknown, expected: ReadAnalysisResult["state"]) => assert.equal(readAnalysis(value).state, expected);
t.test("historical bare v7 stays exactly v7 and legacy-unrecorded", () => {
  const b = base(), r = ok(readAnalysis(b)); assert.equal(r.kind, "parse-result-v7"); assert.equal(r.state, "legacy-unrecorded");
  assert.deepEqual(getParseResultProjection(r), b); assert.deepEqual(getSemanticSection(r), { status: "absent", reason: "legacy-unrecorded" });
});
t.test("new v7-only construction stays explicitly not-requested", () => state(createV7OnlyEnvelope(base()), "not-requested"));
t.test("legacy envelope preserves its explicit reason", () => state(createLegacyEnvelope(base()), "legacy-unrecorded"));
t.test("valid semantic envelope is present even when no facts were emitted", () => {
  const f = fixture().facts; for (const k of ["sources", "contexts", "containers", "memberships", "declarations", "occurrences", "relations", "assessments", "diagnostics"] as const) f[k] = [];
  const r = ok(readAnalysis(createAnalysisEnvelope(base(), { status: "present", facts: f }))); assert.equal(r.state, "semantic-present");
  assert.equal(getSemanticSection(r).status, "present");
});
t.test("semantic envelope preserves all rich facts without changing base", () => {
  const e = createAnalysisEnvelope(base(), { status: "present", facts: fixture().facts }); const r = ok(readAnalysis(e));
  assert.deepEqual(getParseResultProjection(r), e.base); assert.deepEqual(getSemanticSection(r), e.semantics);
});
t.test("IR v1 remains IR, never synthesized SemanticFacts", () => {
  const ir = toIr(base()), r = ok(readAnalysis(ir)); assert.equal(r.kind, "ir-v1"); assert.equal(r.state, "legacy-unrecorded");
  assert.deepEqual(getIrV1(r), ir); assert.deepEqual(getSemanticSection(r), { status: "absent", reason: "legacy-unrecorded" });
});
t.test("IR-only scope, coverage and extensions survive reading", () => {
  const ir = toIr(parseRepository(path.join(FIXTURES, "class-methods/repo")));
  ir.symbols[0].extensions = { ts: { semanticVersion: 99, detail: null, empty: "", values: [] } };
  const before = canonicalJson(ir), r = ok(readAnalysis(ir)); assert.equal(canonicalJson(getIrV1(r)), before);
  assert.deepEqual(getParseResultProjection(r), project(validateIr(ir))); assert.equal(canonicalJson(ir), before);
  assert.deepEqual(getIrV1(r).symbols[0].extensions, ir.symbols[0].extensions);
});
t.test("ParseResult projection from IR is explicit and detached", () => {
  const r = ok(readAnalysis(toIr(base()))), projected = getParseResultProjection(r); projected.projects[0].adapter = "changed";
  assert.equal(getIrV1(r).projects[0].adapter, "none");
});
t.test("non-IR inputs cannot silently acquire an IR projection", () => {
  assert.throws(() => getIrV1(readAnalysis(createV7OnlyEnvelope(base()))), CompatibilityProjectionError);
  assert.throws(() => getIrV1(readAnalysis(base())), CompatibilityProjectionError);
});
for (const [name, value] of [
  ["unknown envelope format", { format: "another-format", formatVersion: 1 }],
  ["unknown envelope version", { ...createV7OnlyEnvelope(base()), formatVersion: 2 }],
  ["unknown bare parser version", { ...base(), schemaVersion: 8 }],
  ["unknown nested parser version", { ...createV7OnlyEnvelope(base()), base: { ...base(), schemaVersion: 8 } }],
  ["unknown IR version", { ...toIr(base()), irVersion: 2 }],
  ["unknown IR producer parser version", { ...toIr(base()), source: { producer: "test", derivedFrom: { parserSchema: 8 } } }],
  ["unknown semantic version", { ...createV7OnlyEnvelope(base()), semantics: { status: "present", facts: { semanticVersion: 2 } } }],
] as const) t.test(name, () => state(value, "unsupported-version"));
for (const [name, value] of [
  ["missing discriminator", {}], ["null input", null], ["array input", []], ["primitive input", "{}"],
  ["invalid envelope version type", { ...createV7OnlyEnvelope(base()), formatVersion: "1" }],
  ["invalid semantic version type", { ...createV7OnlyEnvelope(base()), semantics: { status: "present", facts: { semanticVersion: "1" } } }],
  ["malformed base", { ...createV7OnlyEnvelope(base()), base: {} }],
  ["missing semantic section", { format: "anatomy-analysis", formatVersion: 1, base: base() }],
  ["conflicting discriminators", { ...base(), irVersion: 1 }],
  ["unknown envelope field", { ...createV7OnlyEnvelope(base()), surprise: 1 }],
  ["unknown legacy field", { ...base(), semantics: { status: "absent", reason: "not-requested" } }],
  ["unknown IR field", { ...toIr(base()), surprise: 1 }],
  ["absent with hidden semantic payload", { ...createV7OnlyEnvelope(base()), semantics: { status: "absent", reason: "not-requested", facts: { semanticVersion: 2 } } }],
] as const) t.test(name, () => state(value, "invalid-data"));
t.test("unknown IR nested fields are rejected rather than discarded", () => {
  const ir = toIr(base()); state({ ...ir, source: { ...ir.source, surprise: true } }, "invalid-data");
});
t.test("invalid semantic data cannot fall back to legacy success", () => {
  const f = fixture(); f.facts.declarations[0].owner = f.record.id;
  state({ ...createV7OnlyEnvelope(base()), semantics: { status: "present", facts: f.facts } }, "invalid-data");
});
t.test("raw JSON supports all three valid formats", () => {
  assert.equal(readAnalysisJson(JSON.stringify(base())).state, "legacy-unrecorded");
  assert.equal(readAnalysisJson(serializeAnalysisEnvelope(createV7OnlyEnvelope(base()))).state, "not-requested");
  assert.equal(ok(readAnalysisJson(JSON.stringify(toIr(base())))).kind, "ir-v1");
});
t.test("duplicate keys and malformed JSON cannot bypass compatibility checks", () => {
  assert.equal(readAnalysisJson('{"schemaVersion":7,"schemaVersion":7}').state, "invalid-data");
  assert.equal(readAnalysisJson('{"schemaVersion":7,"schema\\u0056ersion":7}').state, "invalid-data");
  assert.equal(readAnalysisJson('{"broken":').state, "invalid-data");
});
t.test("accessors and proxies are rejected without executing them", () => {
  let invoked = false; state({ get schemaVersion() { invoked = true; return 7; } }, "invalid-data"); assert.equal(invoked, false);
  state(new Proxy({}, {}), "invalid-data");
});
t.test("reader failures are typed; accessors rethrow rather than producing empty data", () => {
  const r = readAnalysis({}); if (!("error" in r)) throw Error("fixture"); assert(r.error instanceof AnalysisReadError);
  assert.equal(r.error.code, r.state); assert.throws(() => getParseResultProjection(r), AnalysisReadError); assert.throws(() => getSemanticSection(r), AnalysisReadError);
});
t.test("readers and accessors cannot mutate caller-owned values", () => {
  const e = createV7OnlyEnvelope(base()), r = ok(readAnalysis(e)); const p = getParseResultProjection(r); p.projects[0].adapter = "changed";
  assert.equal(e.base.projects[0].adapter, "none"); assert.equal(getParseResultProjection(r).projects[0].adapter, "none");
});
t.test("raw sources and safety budgets are enforced through readers", () => {
  const f = fixture(), e = createAnalysisEnvelope(base(), { status: "present", facts: f.facts });
  assert.equal(readAnalysis(e, { sources: f.sourceBytes }).state, "semantic-present");
  assert.equal(readAnalysis(e, { limits: { maxNodes: 3 } }).state, "invalid-data");
  assert.equal(readAnalysisJson(JSON.stringify(e), { limits: { maxBytes: 10 } }).state, "invalid-data");
});
t.test("IR metadata null and absence are retained without semantic reinterpretation", () => {
  const ir = toIr(parseRepository(path.join(FIXTURES, "commonjs/repo")));
  ir.symbols[0].extensions = { ts: { nullable: null } };
  const read = getIrV1(readAnalysisJson(JSON.stringify(ir))); assert.deepEqual(read, ir);
  assert.equal(Object.hasOwn(read.symbols[0].extensions!.ts, "absent"), false);
});
t.test("semantic optional null/absent fields survive compatibility JSON round trip", () => {
  const f = fixture(); f.facts.declarations[0].type = typeUse(); delete f.facts.declarations[0].type!.key;
  const e = createAnalysisEnvelope(base(), { status: "present", facts: f.facts });
  const r = ok(readAnalysisJson(serializeAnalysisEnvelope(e))), s = getSemanticSection(r); if (s.status !== "present") throw Error("fixture");
  assert.equal(Object.hasOwn(s.facts.declarations.find(d => d.id === f.record.id)!.type!, "key"), false);
});
t.test("same bare v7 payload remains historical until caller explicitly wraps it", () => {
  const b = base(); assert.equal(readAnalysis(b).state, "legacy-unrecorded"); assert.equal(readAnalysis(createV7OnlyEnvelope(b)).state, "not-requested");
});
t.test("all fourteen fixture ParseResults and IRs read losslessly", () => {
  const names = readdirSync(FIXTURES, { withFileTypes: true }).filter(e => e.isDirectory()); assert.equal(names.length, 14);
  for (const n of names) {
    const b = parseRepository(path.join(FIXTURES, n.name, "repo"));
    assert.equal(serializeParseResult(getParseResultProjection(readAnalysis(b))), serializeParseResult(b));
    const ir = toIr(b); assert.deepEqual(getIrV1(readAnalysis(ir)), ir); assert.deepEqual(getParseResultProjection(readAnalysis(ir)), b);
  }
});
t.done();
