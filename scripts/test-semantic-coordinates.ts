import assert from "node:assert/strict";
import { createSourceIndex } from "../lib/semantic/coordinates.ts";
import { sourceId } from "../lib/semantic/identity.ts";
import { harness, sha } from "./semantic-test-support.ts";
const t = harness("Semantic coordinates");
function index(raw: Uint8Array) { return createSourceIndex({ id: sourceId("repo:test", "a.go", sha(raw)), path: "a.go", bytes: raw.length, sha256: sha(raw), generated: false }, raw); }
t.test("ASCII and LF use physical byte columns and exclusive ends", () => {
  const s = index(Buffer.from("abc\nx")); assert.deepEqual(s.positionAt(4), { line: 2, column: 0 });
  assert.deepEqual(s.span(0, 3).end, { line: 1, column: 3 }); s.validate(s.span(3, 4)); s.validate(s.span(5, 5));
});
t.test("astral Unicode and CRLF differ from UTF-16 indices", () => {
  const raw = Buffer.from("a😀Δ\r\nx"); const s = index(raw);
  assert.equal(raw.length, 10); assert.deepEqual(s.positionAt(5), { line: 1, column: 5 });
  assert.deepEqual(s.positionAt(9), { line: 2, column: 0 });
  assert.equal(s.span(5, 7).endByte - s.span(5, 7).startByte, 2);
  for (const offset of [2, 3, 4, 6]) t.rejects(() => s.positionAt(offset));
});
t.test("BOM and tabs are preserved", () => {
  const s = index(Buffer.from("\uFEFF\tx\n")); assert.deepEqual(s.positionAt(3), { line: 1, column: 3 });
  assert.deepEqual(s.positionAt(4), { line: 1, column: 4 }); assert.deepEqual(s.positionAt(6), { line: 2, column: 0 });
  t.rejects(() => s.positionAt(1));
});
t.test("invalid UTF-8 including encoded surrogate is rejected", () => {
  for (const raw of [Uint8Array.of(0xc0, 0xaf), Uint8Array.of(0xed, 0xa0, 0x80), Uint8Array.of(0xf0, 0x9f), Uint8Array.of(0xff)]) t.rejects(() => index(raw));
});
t.test("negative unsafe fractional reversed and past-end ranges reject", () => {
  const s = index(Buffer.from("abc")); for (const n of [-1, Number.MAX_SAFE_INTEGER + 1, 1.5, Infinity, 4]) t.rejects(() => s.positionAt(n));
  t.rejects(() => s.span(2, 1));
});
t.test("line and byte-column claims must match raw bytes", () => {
  const s = index(Buffer.from("a😀\nx")); const span = s.span(0, 5);
  t.rejects(() => s.validate({ ...span, end: { line: 1, column: 3 } }));
  t.rejects(() => s.validate({ ...span, end: { line: 0, column: 5 } }));
});
t.test("raw bytes must match source hash and size", () => {
  const s = index(Buffer.from("abc")); t.rejects(() => createSourceIndex(s.source, Buffer.from("abd")));
  t.rejects(() => createSourceIndex({ ...s.source, sha256: "bad" }, Buffer.from("abc")));
});
t.test("index captures bytes and header; caller mutation cannot change positions", () => {
  const raw = Buffer.from("a\nx"); const s = index(raw); raw[1] = 65; assert.deepEqual(s.positionAt(2), { line: 2, column: 0 });
  assert.equal(Object.isFrozen(s.source), true);
});
t.test("empty source has a valid zero-width end-exclusive span", () => { const s = index(new Uint8Array()); s.validate(s.span(0, 0)); assert.deepEqual(s.positionAt(0), { line: 1, column: 0 }); });
t.done();
