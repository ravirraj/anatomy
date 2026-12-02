import assert from "node:assert/strict";
import { test } from "node:test";
import { ValidatedServingCache } from "../lib/analysis/serving-cache.ts";

test("hits are detached and preserve signed zero and property presence", async () => {
  const cache = new ValidatedServingCache<{ value: number; absent?: string }>();
  let calls = 0;
  const read = async () => { calls++; return { value: -0 }; };
  const first = await cache.load("sealed", read); first.value = 10;
  const second = await cache.load("sealed", read);
  assert.equal(calls, 1); assert(Object.is(second.value, -0)); assert(!Object.hasOwn(second, "absent"));
});
test("concurrent readers coalesce validation but receive separate DTOs", async () => {
  const cache = new ValidatedServingCache<{ value: number }>(); let calls = 0;
  let release!: () => void; const waiting = new Promise<void>(resolve => { release = resolve; });
  const read = async () => { calls++; await waiting; return { value: 2 }; };
  const first = cache.load("sealed", read), second = cache.load("sealed", read);
  release(); const [a, b] = await Promise.all([first, second]);
  assert.equal(calls, 1); assert.notEqual(a, b);
});
test("failures are never retained and retry validates again", async () => {
  const cache = new ValidatedServingCache<number>();
  await assert.rejects(cache.load("failed", async () => { throw Error("invalid publication"); }));
  assert.equal(await cache.load("failed", async () => 4), 4);
});
test("TTL expiry, byte bounds and LRU eviction trigger fresh validation", async () => {
  let now = 0, calls = 0; const read = async () => { calls++; return "small"; };
  const cache = new ValidatedServingCache<string>({ maxBytes: 100, maxEntries: 1, ttlMs: 10 }, () => now);
  await cache.load("a", read); await cache.load("a", read); assert.equal(calls, 1);
  now = 11; await cache.load("a", read); assert.equal(calls, 2);
  await cache.load("b", read); await cache.load("a", read); assert.equal(calls, 4);
  const large = async () => { calls++; return "x".repeat(200); };
  await cache.load("large", large); await cache.load("large", large); assert.equal(calls, 6);
});
test("distinct publication commitments and tenants never share entries", async () => {
  const cache = new ValidatedServingCache<number>();
  assert.equal(await cache.load("org-a:publication-1", async () => 1), 1);
  assert.equal(await cache.load("org-b:publication-1", async () => 2), 2);
  assert.equal(await cache.load("org-a:publication-2", async () => 3), 3);
});
