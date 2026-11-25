import assert from "node:assert/strict";
import { test } from "node:test";
import { writerFixture } from "./semantic-writer-fixture.ts";
import { createAnalysisEnvelope } from "../lib/semantic/envelope.ts";
import { readAnalysisJson } from "../lib/semantic/compatibility.ts";
import { serializeAnalysisEnvelope, deserializeAnalysisEnvelope } from "../lib/semantic/serialize.ts";
import { canonicalEnvelope, canonicalJson, envelopeSafetyUsage, jsonSafetyUsage, limits } from "../lib/semantic/safety.ts";

test("each envelope component retains its node cap without competing for nodes", () => {
  const input = writerFixture();
  const base = jsonSafetyUsage(input.base), semantics = jsonSafetyUsage(input.semantics);
  const maxNodes = Math.max(base.nodes, semantics.nodes);
  const budget = limits({ maxNodes });
  assert.throws(() => canonicalJson(input, budget), /safety budget/);
  const actual = createAnalysisEnvelope(input.base, input.semantics, { limits: budget });
  assert.equal(JSON.stringify(actual.base), JSON.stringify(input.base));
  assert.equal(canonicalEnvelope(actual, budget), canonicalJson(input));
  const serialized = serializeAnalysisEnvelope(actual, { limits: budget });
  assert.deepEqual(deserializeAnalysisEnvelope(serialized, { limits: budget }),
    deserializeAnalysisEnvelope(serialized));
  assert.equal(readAnalysisJson(serialized, { limits: budget }).state, "semantic-present");
  assert(envelopeSafetyUsage(actual, budget).nodes > maxNodes);
});

test("component node caps and the shared byte cap still reject", () => {
  const input = writerFixture();
  const base = jsonSafetyUsage(input.base), semantics = jsonSafetyUsage(input.semantics);
  assert.throws(() => envelopeSafetyUsage(input, limits({ maxNodes: Math.min(base.nodes, semantics.nodes) - 1 })), /safety budget/);
  assert.throws(() => envelopeSafetyUsage(input, limits({ maxBytes: Math.max(base.bytes, semantics.bytes) })), /combined envelope byte safety budget/);
  assert.throws(() => envelopeSafetyUsage({ ...input, unexpected: true }), /invalid envelope fields/);
});

test("envelope safety never evaluates getters and rejects proxy and cyclic data", () => {
  const input = writerFixture();
  let called = false;
  const accessor = { ...input };
  Object.defineProperty(accessor, "base", { enumerable: true, get() { called = true; throw Error("executed"); } });
  assert.throws(() => envelopeSafetyUsage(accessor), /accessors/);
  assert.equal(called, false);
  assert.throws(() => envelopeSafetyUsage(new Proxy(input, {})), /plain analysis envelope/);
  const cyclic: Record<string, unknown> = { ...input };
  cyclic.base = cyclic;
  assert.throws(() => envelopeSafetyUsage(cyclic), /cyclic/);
});
