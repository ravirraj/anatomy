import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { parseRepository } from "../lib/parser/index.ts";
import { serializeParseResult } from "../lib/parser/contract.ts";
import { createAnalysisEnvelope, createLegacyEnvelope, createV7OnlyEnvelope, deserializeAnalysisEnvelope, serializeAnalysisEnvelope, validateAnalysisEnvelope } from "../lib/semantic/envelope.ts";
import { envelope, fixture, harness, typeUse } from "./semantic-test-support.ts";
import { FIXTURES } from "./test-fixtures-shared.ts";

const t = harness("Analysis envelope");
const base = () => envelope().base;
t.test("explicit v7-only construction means not requested", () => {
  const e = createV7OnlyEnvelope(base()); assert.deepEqual(e.semantics, { status: "absent", reason: "not-requested" });
  assert.equal(e.format, "anatomy-analysis"); assert.equal(e.formatVersion, 1); assert.equal(e.base.schemaVersion, 7);
});
t.test("historical construction means legacy unrecorded", () => assert.deepEqual(createLegacyEnvelope(base()).semantics, { status: "absent", reason: "legacy-unrecorded" }));
t.test("semantic-aware construction validates real attached source bytes", () => {
  const f = fixture(); const e = createAnalysisEnvelope(base(), { status: "present", facts: f.facts }, { sources: f.sourceBytes });
  assert.equal(e.semantics.status, "present"); if (e.semantics.status === "present") assert.equal(e.semantics.facts.occurrences.length, 2);
});
t.test("explicitly requested empty facts remain present, not absent", () => {
  const f = fixture().facts;
  for (const k of ["sources", "contexts", "containers", "memberships", "declarations", "occurrences", "relations", "assessments", "diagnostics"] as const) f[k] = [];
  const e = createAnalysisEnvelope(base(), { status: "present", facts: f }); assert.equal(e.semantics.status, "present");
});
t.test("partial assessments survive construction and serialization", () => {
  const f = fixture(); f.facts.assessments[0].semantics = "partial";
  f.facts.assessments[0].capabilities.calls = { status: "partial", emitted: 2, omitted: null, reasons: ["dependency-unavailable"] };
  const e = deserializeAnalysisEnvelope(serializeAnalysisEnvelope(createAnalysisEnvelope(base(), { status: "present", facts: f.facts })));
  assert.equal(e.semantics.status, "present"); if (e.semantics.status === "present") assert.equal(e.semantics.facts.assessments[0].semantics, "partial");
});
t.test("invalid base cannot be hidden behind absent semantics", () => { assert.throws(() => createV7OnlyEnvelope({})); assert.throws(() => createLegacyEnvelope({ ...base(), schemaVersion: 8 })); });
t.test("invalid semantic section cannot be replaced with an empty result", () => {
  assert.throws(() => createAnalysisEnvelope(base(), { status: "absent", reason: "not-requested", facts: {} }));
  assert.throws(() => createAnalysisEnvelope(base(), null));
});
t.test("unsupported semantic and envelope versions fail explicitly", () => {
  assert.throws(() => createAnalysisEnvelope(base(), { status: "present", facts: { semanticVersion: 2 } }));
  assert.throws(() => validateAnalysisEnvelope({ ...createV7OnlyEnvelope(base()), formatVersion: 2 }));
});
t.test("v7-only envelope round-trips deterministically", () => {
  const text = serializeAnalysisEnvelope(createV7OnlyEnvelope(base())); assert.equal(serializeAnalysisEnvelope(deserializeAnalysisEnvelope(text)), text);
});
t.test("semantic-aware envelope round-trips deterministically", () => {
  const e = createAnalysisEnvelope(base(), { status: "present", facts: fixture().facts });
  const text = serializeAnalysisEnvelope(e); assert.equal(serializeAnalysisEnvelope(deserializeAnalysisEnvelope(text)), text);
});
t.test("null versus absent semantic fields stay distinct", () => {
  const f = fixture(); f.facts.declarations[0].type = typeUse(); delete f.facts.declarations[0].type!.key;
  const a = serializeAnalysisEnvelope(createAnalysisEnvelope(base(), { status: "present", facts: f.facts }));
  f.facts.declarations[0].type!.key = null;
  const b = serializeAnalysisEnvelope(createAnalysisEnvelope(base(), { status: "present", facts: f.facts })); assert.notEqual(a, b);
  const read = deserializeAnalysisEnvelope(a); if (read.semantics.status !== "present") throw Error("fixture");
  assert.equal(Object.hasOwn(read.semantics.facts.declarations.find(d => d.id === f.record.id)!.type!, "key"), false);
});
t.test("constructors detach caller data without changing property order", () => {
  const b = base(); const before = serializeParseResult(b), e = createV7OnlyEnvelope(b);
  assert.equal(serializeParseResult(e.base), before); e.base.projects[0].adapter = "changed"; assert.equal(b.projects[0].adapter, "none");
});
t.test("semantic constructor preserves caller DTOs while returning detached values", () => {
  const f = fixture(); const before = structuredClone(f.facts), e = createAnalysisEnvelope(base(), { status: "present", facts: f.facts });
  assert.deepEqual(f.facts, before); if (e.semantics.status !== "present") throw Error("fixture");
  e.semantics.facts.declarations[0].name = "changed"; assert.notEqual(f.facts.declarations[0].name, "changed");
});
t.test("unknown fields rejected by envelope and legacy base guards", () => {
  assert.throws(() => createV7OnlyEnvelope({ ...base(), unknown: true }));
  assert.throws(() => validateAnalysisEnvelope({ ...createV7OnlyEnvelope(base()), unknown: true }));
});
t.test("all fourteen actual parser results retain exact legacy serialization", () => {
  const names = readdirSync(FIXTURES, { withFileTypes: true }).filter(e => e.isDirectory()); assert.equal(names.length, 14);
  for (const n of names) {
    const result = parseRepository(path.join(FIXTURES, n.name, "repo"));
    assert.equal(serializeParseResult(createV7OnlyEnvelope(result).base), serializeParseResult(result));
    assert.equal(serializeParseResult(createLegacyEnvelope(result).base), serializeParseResult(result));
  }
});
t.test("construction never infers provenance from v7 payload contents", () => {
  const b = base(); b.root = "new-analysis";
  assert.equal(createV7OnlyEnvelope(b).semantics.status, "absent");
  assert.deepEqual(createLegacyEnvelope(b).semantics, { status: "absent", reason: "legacy-unrecorded" });
});
t.test("semantic validation options remain enforced through construction", () => {
  const f = fixture(); f.facts.declarations[0].type = { ...typeUse(), key: "unreviewed" };
  assert.throws(() => createAnalysisEnvelope(base(), { status: "present", facts: f.facts }));
});
t.done();
