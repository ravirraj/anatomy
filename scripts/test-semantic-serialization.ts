import assert from "node:assert/strict";
import { deserializeAnalysisEnvelope, deserializeSemanticFacts, serializeAnalysisEnvelope, serializeSemanticFacts } from "../lib/semantic/serialize.ts";
import { validateSemanticFacts } from "../lib/semantic/contract.ts";
import { envelope, fixture, harness, id, typeUse } from "./semantic-test-support.ts";
const t = harness("Semantic serialization");
t.test("semantic facts round-trip without information loss", () => {
  const f = fixture(); const text = serializeSemanticFacts(f.facts, { sources: f.sourceBytes });
  assert.equal(serializeSemanticFacts(deserializeSemanticFacts(text), { sources: f.sourceBytes }), text);
  assert.equal(deserializeSemanticFacts(text).occurrences.length, 2);
});
t.test("insertion order and unordered top-level collections are deterministic", () => {
  const f = fixture(); const first = serializeSemanticFacts(f.facts);
  f.facts.sources.reverse(); f.facts.declarations.reverse(); f.facts.occurrences.reverse(); f.facts.memberships.reverse();
  const reversed = Object.fromEntries(Object.entries(f.facts).reverse());
  assert.equal(serializeSemanticFacts(reversed), first);
});
t.test("parameter order and signature order are not silently sorted", () => {
  const f = fixture(); const d = f.facts.declarations[1];
  const extra = structuredClone(f.facts.declarations[2]); extra.id = f.record.id; // replace A with a second parameter, keeping IDs unique
  extra.name = "y"; f.facts.declarations[0] = extra;
  d.signatures[0].parameters = [extra.id, f.param.id];
  d.signatures.push({ ...d.signatures[0], id: id("signature", "second-overload") });
  const result = deserializeSemanticFacts(serializeSemanticFacts(f.facts));
  assert.deepEqual(result.declarations.find(x => x.id === d.id)!.signatures[0].parameters, [extra.id, f.param.id]);
  assert.deepEqual(result.declarations.find(x => x.id === d.id)!.signatures.map(s => s.id), d.signatures.map(s => s.id));
  d.signatures[0].parameters.reverse(); assert.notEqual(serializeSemanticFacts(f.facts), serializeSemanticFacts(result));
});
t.test("serializing does not mutate caller arrays or metadata", () => {
  const f = fixture(); const original = structuredClone(f.facts); serializeSemanticFacts(f.facts); assert.deepEqual(f.facts, original);
});
t.test("envelopes round-trip and preserve absent/empty semantic distinction", () => {
  const absent = serializeAnalysisEnvelope(envelope()); assert.equal(serializeAnalysisEnvelope(deserializeAnalysisEnvelope(absent)), absent);
  const f = fixture().facts; for (const key of ["sources", "contexts", "containers", "memberships", "declarations", "occurrences", "relations", "assessments", "diagnostics"] as const) f[key] = [];
  const present = serializeAnalysisEnvelope(envelope(f)); assert.notEqual(absent, present);
});
t.test("optional type key absence is not normalized to null", () => {
  const f = fixture(); f.facts.declarations[0].type = typeUse(); delete f.facts.declarations[0].type!.key;
  const a = serializeSemanticFacts(f.facts); assert.equal(Object.hasOwn(deserializeSemanticFacts(a).declarations.find(d => d.id === f.record.id)!.type!, "key"), false);
  f.facts.declarations[0].type!.key = null; assert.notEqual(serializeSemanticFacts(f.facts), a);
});
t.test("unsupported semantic and envelope versions reject explicitly", () => {
  t.rejects(() => deserializeSemanticFacts('{"semanticVersion":2}'));
  t.rejects(() => deserializeAnalysisEnvelope(JSON.stringify({ ...envelope(), formatVersion: 2 })));
});
t.test("unknown fields reject rather than being dropped", () => {
  t.rejects(() => serializeSemanticFacts({ ...fixture().facts, nativeHandle: {} }));
  t.rejects(() => serializeAnalysisEnvelope({ ...envelope(), extra: true }));
});
t.test("duplicate JSON keys including escaped keys cannot overwrite facts", () => {
  t.rejects(() => deserializeSemanticFacts('{"semanticVersion":1,"semanticVersion":2}'), /duplicate/);
  t.rejects(() => deserializeSemanticFacts('{"semanticVersion":1,"semantic\\u0056ersion":1}'), /duplicate/);
});
t.test("prototype-bearing objects and sparse arrays cannot enter transport", () => {
  t.rejects(() => serializeSemanticFacts(Object.assign(Object.create({ hidden: true }), fixture().facts)));
  const sparse = fixture().facts; sparse.sources = Array(2); t.rejects(() => serializeSemanticFacts(sparse));
});
t.test("escaped metadata keys and signed-zero values round-trip safely", () => {
  const f = fixture(); f.facts.declarations[0].details = JSON.parse('{"test":{"__proto__":{"x":1},"n":-0,"text":"}\\\"{"}}');
  const text = serializeSemanticFacts(f.facts); const again = serializeSemanticFacts(deserializeSemanticFacts(text)); assert.equal(again, text);
  assert.equal(Object.hasOwn({}, "x"), false);
});
t.test("source ordering preserves separate occurrences and diagnostic transport is stable", () => {
  const f = fixture(); f.facts.occurrences.reverse();
  f.facts.diagnostics = [...f.calls].reverse().map((c, i) => ({ id: id("diagnostic", `W${i}`), context: f.context.id, phase: "types", severity: "warning", code: "W", message: "warning", span: c.span }));
  const result = deserializeSemanticFacts(serializeSemanticFacts(f.facts));
  assert(result.occurrences[0].span.startByte < result.occurrences[1].span.startByte);
  assert.equal(new Set(result.occurrences.map(o => o.id)).size, 2);
  assert(result.diagnostics[0].span!.startByte < result.diagnostics[1].span!.startByte);
});
t.test("invalid JSON and excessive encoded depth are bounded errors", () => {
  t.rejects(() => deserializeSemanticFacts("{oops"));
  t.rejects(() => deserializeSemanticFacts('{"\\uZZZZ":0}'));
  t.rejects(() => deserializeSemanticFacts("[".repeat(70) + "0" + "]".repeat(70)));
  t.rejects(() => deserializeSemanticFacts("{}", { limits: { maxBytes: 1 } }));
  t.rejects(() => deserializeSemanticFacts("[0,0,0,0,0]", { limits: { maxNodes: 3 } }));
  t.rejects(() => deserializeSemanticFacts('{"semanticVersion":9007199254740993}'));
});
t.test("decoded DTOs remain validator-clean", () => { const f = fixture(); assert.deepEqual(validateSemanticFacts(deserializeSemanticFacts(serializeSemanticFacts(f.facts))), deserializeSemanticFacts(serializeSemanticFacts(f.facts))); });
t.done();
