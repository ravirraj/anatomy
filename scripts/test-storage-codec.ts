import assert from "node:assert/strict";
import { encodeJ, decodeJ, encodeM, decodeM, encodeNumericFields, decodeNumericFields, encodeOptional, decodeOptional } from "../lib/semantic/storage-codec.ts";
import { harness } from "./semantic-test-support.ts";

const t = harness("Storage codec");
for (const value of ["ASCII", "Δ", "😀", "\0", "\ud800", "\udfff", "\b\n\r\t\u001f", ""]) {
  t.test(`J preserves ${JSON.stringify(value)}`, () => {
    const stored = encodeJ(value); assert(!stored.includes("\0")); assert(stored.isWellFormed()); assert.equal(decodeJ(stored), value);
  });
}
for (const value of ["", "null", "[]", "42", "true", '"broken', '"x" "y"', ' "x" ', '"\\u0078"']) {
  t.test(`J rejects malformed/noncanonical token ${JSON.stringify(value)}`, () => assert.throws(() => decodeJ(value)));
}
t.test("M retains nested values and signed zero with canonical key order", () => {
  const a = { test: { z: [null, {}, [], "", -0, 1.25, -2], a: "\0\ud800" } };
  assert.deepEqual(decodeM(encodeM(a)), a);
  assert.equal(encodeM(a), encodeM({ test: { a: a.test.a, z: a.test.z } }));
});
for (const value of [null, [], { test: null }, { test: new Date() }, { test: { bad: undefined } }, { test: { bad: NaN } }]) {
  t.test(`M rejects unsupported ${String(value)}`, () => assert.throws(() => encodeM(value)));
}
t.test("M rejects duplicate keys, unbounded nesting and encoded size", () => {
  assert.throws(() => decodeM('{"test":{},"test":{}}'));
  assert.throws(() => encodeM({ test: { a: { b: { c: {} } } } }, { metadataDepth: 3 }));
  assert.throws(() => encodeM({ test: { a: "long" } }, { metadataBytes: 10 }));
  assert.throws(() => decodeM('{"test":{"a":"long"}}', { metadataBytes: 10 }));
});
t.test("numeric fields normalize and restore only approved negative zeros", () => {
  const policy = { x: "integer", y: "finite", z: "integer" } as const;
  const stored = encodeNumericFields({ z: 0, y: -1.25, x: -0 }, policy);
  assert.deepEqual(stored.negative_zero_fields, ["x"]); assert.equal(Object.is(stored.values.x, -0), false);
  assert.deepEqual(decodeNumericFields(stored, policy), { x: -0, y: -1.25, z: 0 });
});
for (const value of [NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, 1.25]) {
  t.test(`integer rejects ${value}`, () => assert.throws(() => encodeNumericFields({ x: value }, { x: "integer" })));
}
t.test("negative integers are valid for an explicitly signed integer column", () => {
  assert.deepEqual(decodeNumericFields(encodeNumericFields({ x: -12 }, { x: "integer" }), { x: "integer" }), { x: -12 });
});
t.test("markers reject unknown, duplicate, nonzero, absent and already signed values", () => {
  for (const stored of [
    { values: { x: 0 }, negative_zero_fields: ["ordinal"] },
    { values: { x: 0 }, negative_zero_fields: ["x", "x"] },
    { values: { x: 1 }, negative_zero_fields: ["x"] },
    { values: {}, negative_zero_fields: ["x"] },
    { values: { x: -0 }, negative_zero_fields: [] },
    { values: { ordinal: 0 }, negative_zero_fields: [] },
  ]) assert.throws(() => decodeNumericFields(stored, { x: "integer" }));
});
for (const value of [null, "", [], {}]) t.test(`optional presence retains ${JSON.stringify(value)}`, () => {
  assert.deepEqual(decodeOptional(encodeOptional({ x: value }, "x", x => x), x => x), { present: true, value });
});
t.test("optional absent does not become present-null", () => {
  assert.deepEqual(decodeOptional(encodeOptional({}, "x", x => x), x => x), { present: false });
  assert.throws(() => decodeOptional({ present: false, value: "" }, x => x));
  assert.throws(() => decodeOptional({ present: true }, x => x));
  assert.throws(() => encodeOptional({ x: undefined }, "x", x => x));
});
t.test("M rejects executable/accessor/proxy/class/sparse/cyclic metadata without execution", () => {
  let invoked = false;
  const accessor = { test: { get value() { invoked = true; return "bad"; } } };
  const cycle: Record<string, unknown> = {}; cycle.self = cycle;
  for (const v of [accessor, new Proxy({}, {}), { test: cycle }, { test: { value: new Array(3) } }, { test: { value: () => 1 } }]) assert.throws(() => encodeM(v));
  assert.equal(invoked, false);
});
t.test("finite columns retain approved fractions but reject infinities and unsafe integers", () => {
  for (const x of [-1.5, 0.25, Number.MIN_VALUE, -0]) assert.deepEqual(decodeNumericFields(encodeNumericFields({ x }, { x: "finite" }), { x: "finite" }), { x });
  for (const x of [NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => encodeNumericFields({ x }, { x: "finite" }));
});
t.test("optional helpers reject unknown flags and undefined instead of hiding them", () => {
  for (const v of [{ present: 1, value: null }, { present: false, value: null, extra: true }, { present: true, value: undefined }]) assert.throws(() => decodeOptional(v, x => x));
});
t.done();
