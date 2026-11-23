import assert from "node:assert/strict";
import { test } from "node:test";
import { fragmentMetadata, restoreMetadata } from "../lib/semantic/metadata-fragments.ts";
import { compactLayout, restoreLayout } from "../lib/semantic/storage-profile.ts";

const header = { coverage_json: JSON.stringify({ details: "source 😀\u0000".repeat(60_000) }), layout_json: "{}" };
const encoded = fragmentMetadata(header);

test("bounded fragments reproduce exact original UTF-8 bytes deterministically", () => {
  assert(encoded.fragments.length > 2);
  assert.deepEqual(fragmentMetadata(header), encoded);
  assert.deepEqual(restoreMetadata(encoded.header, encoded.fragments), header);
  assert(encoded.fragments.every((row) => Buffer.byteLength(JSON.stringify(row)) < 131_072));
});
test("small legacy headers retain their exact representation", () => {
  const small = { coverage_json: "{}", layout_json: "{}" };
  assert.deepEqual(fragmentMetadata(small), { header: small, fragments: [] });
  assert.deepEqual(restoreMetadata(small, []), small);
});
test("layout dictionaries preserve different property orders for the same key set", () => {
  const source = { first: { a: 1, b: 2 }, second: { b: 3, a: 4 } };
  const layout = { "": ["first", "second"], "/first": ["a", "b"], "/second": ["b", "a"] };
  const compact = compactLayout(layout);
  assert.equal(JSON.stringify(restoreLayout(source, compact)), JSON.stringify(source));
  assert.throws(() => restoreLayout(source, { ...compact, overrides: { ...compact.overrides, "/missing": ["a", "b"] } }));
  assert.throws(() => restoreLayout(source, { ...compact, orders: [...compact.orders, ["extra"]] }));
});
for (const [name, change] of [
  ["missing", (rows: typeof encoded.fragments) => rows.slice(1)],
  ["duplicated", (rows: typeof encoded.fragments) => [...rows, rows[0]]],
  ["reordered", (rows: typeof encoded.fragments) => rows.reverse()],
  ["corrupt", (rows: typeof encoded.fragments) => [{ ...rows[0], payload: "AAAA" }, ...rows.slice(1)]],
  ["modified", (rows: typeof encoded.fragments) => [{ ...rows[0], payload: rows[1].payload }, ...rows.slice(1)]],
  ["unexpected", (rows: typeof encoded.fragments) => [...rows, { ...rows[0], field_name: "unknown" }]],
] as const) {
  test(`${name} fragments reject before a reconstructed value is returned`, () => {
    assert.throws(() => restoreMetadata(encoded.header, change(structuredClone(encoded.fragments))));
  });
}
