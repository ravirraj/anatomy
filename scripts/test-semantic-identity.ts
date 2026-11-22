import assert from "node:assert/strict";
import { canonicalJson } from "../lib/semantic/safety.ts";
import { containerId, contextId, declarationId, diagnosticId, ID_DOMAINS, occurrenceId, semanticId, signatureId, sourceId, validateId } from "../lib/semantic/identity.ts";
import { fixture, harness, sha } from "./semantic-test-support.ts";
const t = harness("Semantic identity");
t.test("canonical objects ignore key insertion order", () => assert.equal(semanticId("source", { a: 1, b: [2] }), semanticId("source", { b: [2], a: 1 })));
t.test("all identity domains are separated and runtime-branded", () => {
  const ids = ID_DOMAINS.map(k => semanticId(k, { value: "same" })); assert.equal(new Set(ids).size, 8);
  ID_DOMAINS.forEach((k, i) => assert.equal(validateId(ids[i], k), ids[i]));
  t.rejects(() => validateId(ids[0], "context"));
});
t.test("null, omitted, empty and explicit undefined have distinct treatment", () => {
  assert.equal(new Set([{}, { a: null }, { a: "" }, { a: [] }].map(x => semanticId("source", x))).size, 4);
  t.rejects(() => semanticId("source", { a: undefined }));
});
t.test("Unicode spelling is preserved without normalization", () => {
  assert.notEqual(semanticId("declaration", { native: "é" }), semanticId("declaration", { native: "e\u0301" }));
  assert.equal(semanticId("declaration", { native: "Δ😀" }), semanticId("declaration", { native: "Δ😀" }));
});
t.test("source identity changes with raw hash and rejects host paths", () => {
  assert.notEqual(sourceId("repo:test", "a.go", sha("x")), sourceId("repo:test", "a.go", sha("y")));
  t.rejects(() => sourceId("repo:test", "C:\\private\\a.go", sha("x")));
  t.rejects(() => sourceId("repo:test", "../a.go", sha("x")));
});
t.test("context changes invalidate identity; identical configuration reproduces", () => {
  const { context } = fixture(); const { id: original, ...config } = context;
  assert.equal(original, contextId(config)); assert.notEqual(original, contextId({ ...config, environmentFingerprint: sha("changed") }));
});
t.test("same display name in different packages is not the same declaration", () => {
  const { record, container } = fixture();
  const other = containerId({ ...container, nativeKey: "test/other" });
  assert.notEqual(record.id, declarationId({ ...record, container: other }));
  assert.equal(declarationId(record), declarationId({ ...record, name: "ignored display" } as typeof record));
});
t.test("site ordering is irrelevant but edits and source positions are not", () => {
  const { record, indices } = fixture(); assert.equal(record.origin.kind, "repository");
  if (record.origin.kind !== "repository") return;
  const second = { extent: indices[1].span(5, 6), name: null, role: "declaration" as const };
  assert.equal(declarationId({ ...record, origin: { ...record.origin, sites: [...record.origin.sites, second] } }), declarationId({ ...record, origin: { ...record.origin, sites: [second, ...record.origin.sites] } }));
  assert.notEqual(record.id, declarationId({ ...record, origin: { ...record.origin, sites: [second] } }));
});
t.test("signatures need an anchor; occurrences keep repeated call sites distinct", () => {
  const { fn, calls } = fixture(); t.rejects(() => signatureId(fn.id, null));
  assert.notEqual(calls[0].id, calls[1].id); assert.equal(occurrenceId({ context: calls[0].context, span: calls[0].span, kind: "call" }), calls[0].id);
});
t.test("diagnostic identity and signed zero round-trip deterministically", () => {
  const { context } = fixture(); const d = { context: context.id, phase: "types" as const, severity: "error" as const, code: "E", message: "", span: null };
  assert.equal(diagnosticId(d), diagnosticId({ ...d })); assert(Object.is(JSON.parse(canonicalJson(-0)), -0));
});
t.test("canonical input rejects executable, cyclic, accessor and prototype-bearing values", () => {
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  for (const value of [cyclic, new Date(), new Map(), { f() {} }, new Proxy({}, {})]) t.rejects(() => canonicalJson(value));
  let called = false; t.rejects(() => canonicalJson({ get secret() { called = true; return 1; } })); assert.equal(called, false);
});
t.test("canonical identity helpers ignore unrelated caller and display fields", () => {
  const f = fixture();
  assert.equal(containerId(f.container), f.container.id);
  const { id: ignored, ...config } = f.context;
  assert.equal(contextId({ ...config, temporaryPath: "C:\\checkout" } as typeof config), ignored);
  assert.equal(occurrenceId(f.calls[0]), f.calls[0].id);
  t.rejects(() => occurrenceId({ ...f.calls[0], discriminator: undefined }));
});
t.done();
