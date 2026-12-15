import assert from "node:assert/strict";
import { envelope, fixture } from "./semantic-test-support.ts";
import { writerFixture } from "./semantic-writer-fixture.ts";
import { preparePublication, publicationManifest } from "../lib/semantic/writer.ts";
import { compareCursor, cursorFor, normalizePhysicalRow, validateFrozenPublication, READBACK_LIMITS, type FrozenScope, type PublicationReader } from "../lib/semantic/publication-validation.ts";
import { digest, type SqlRow } from "../lib/semantic/writer-rows.ts";
import { WRITER_TABLES } from "../lib/semantic/writer-tables.ts";
import { serializeAnalysisEnvelope } from "../lib/semantic/serialize.ts";
import { contextId } from "../lib/semantic/identity.ts";
import { attestationCoverage, publicationAttestor } from "../lib/semantic/publication-attestation.ts";
import type { Mutable } from "./semantic-test-support.ts";
import { canonicalJson } from "../lib/semantic/safety.ts";

const scope: FrozenScope = { organizationId: "org-test", analysisId: "10000000-0000-0000-0000-000000000001", publicationId: "20000000-0000-0000-0000-000000000001", attempt: 1 };
function physical(input = writerFixture(), encoding: "auto" | "legacy" = "auto") {
  const plan = preparePublication(input, scope, {}, encoding);
  const tables: Record<string, SqlRow[]> = Object.fromEntries(Object.keys(WRITER_TABLES).map(table => [table, []]));
  for (const chunk of plan.chunks) {
    for (const operation of JSON.parse(chunk.payload).operations) tables[operation.table].push(normalizePhysicalRow(operation.table, operation.row, scope));
  }
  for (const [table, rows] of Object.entries(tables)) rows.sort((a, b) => compareCursor(cursorFor(table, a), cursorFor(table, b)));
  const manifest = publicationManifest(plan);
  const preimage = () => JSON.stringify(["anatomy.publication.plan.v1", scope.organizationId, scope.analysisId, scope.publicationId, scope.attempt, plan.inputDigest, manifest]);
  const snapshot = () => ({
    scope, frozenAt: "2026-11-16T00:00:00Z", freezeToken: digest("anatomy.publication.freeze.v1:" + digest(preimage())),
    envelopeDigest: plan.inputDigest, planDigest: digest(preimage()), planPreimage: preimage(), revisionJ: JSON.stringify(fixture().context.revision),
    presence: input.semantics.status === "absent" ? input.semantics : { status: "present" as const },
  });
  const reader: PublicationReader = {
    async frozen() { return snapshot(); },
    async page(scope, table, after, limit) { return { scope, rows: tables[table].filter(r => !after || compareCursor(cursorFor(table, r), after) > 0).slice(0, limit) }; },
  };
  return { reader, tables, manifest, input, plan };
}
let passed = 0;
async function check(label: string, run: () => unknown) { await run(); passed++; console.log("PASS " + label); }
await check("all 43 tables round-trip including exact base layout, optional values, NUL, surrogates and signed zero", async () => {
  const rich = writerFixture();
  rich.base.configs[0].errors.push("日本語 😀 e\u0301");
  const { reader, input } = physical(rich);
  const result = await validateFrozenPublication(reader, scope, { limits: { pageRows: 2 } });
  if (result.status !== "validated") throw Error(result.code);
  assert.equal(Object.keys(result.physicalCounts).length, 43);
  assert(Object.values(result.physicalCounts).every(c => c > 0));
  assert.deepEqual(result.envelope, input);
  assert.equal(JSON.stringify(result.envelope.base), JSON.stringify(input.base));
  assert(result.checksNotPerformed.includes("source-bytes-unavailable"));
});
await check("fragmented metadata round-trips v7 bytes and rejects a modified fragment", async () => {
  const input = writerFixture();
  input.base.coverage.calls = {
    total: 1, resolved: 0, unresolved: 1,
    unresolvedCalls: [{ from: "a.ts", callee: "x".repeat(400_000), line: 1, reason: "unresolved" }],
  };
  const { reader, tables, plan } = physical(input);
  assert(tables.analysis_compatibility_metadata_fragments.length > 1);
  const valid = await validateFrozenPublication(reader, scope);
  assert.equal(valid.status, "validated");
  if (valid.status === "validated") assert.equal(JSON.stringify(valid.envelope.base), JSON.stringify(input.base));
  assert([...plan.chunks].every(chunk => chunk.bytes <= 524_288));
  const projected = attestationCoverage(input.base.coverage) as { details: { coverageDigest: string } };
  assert(Buffer.byteLength(JSON.stringify(projected)) < 256 * 1024);
  assert.equal(projected.details.coverageDigest, digest(canonicalJson(input.base.coverage)));
  tables.analysis_compatibility_metadata_fragments[0].payload = "AAAA";
  assert.equal((await validateFrozenPublication(reader, scope)).status, "rejected");
});
await check("empty semantic and compatibility tables preserve explicit absence", async () => {
  const { reader } = physical(envelope());
  const result = await validateFrozenPublication(reader, scope);
  assert.equal(result.status, "validated");
  if (result.status === "validated") assert.equal(Object.values(result.physicalCounts).filter(n => n === 0).length, 42);
});
await check("existing oversized legacy headers retain original physical commitments", async () => {
  const input = writerFixture();
  input.base.coverage.calls = { total: 1, resolved: 0, unresolved: 1,
    unresolvedCalls: [{ from: "a.ts", callee: "x".repeat(280_000), line: 1, reason: "unresolved" }] };
  const { reader, tables } = physical(input, "legacy");
  assert.equal(tables.analysis_compatibility_metadata_fragments.length, 0);
  assert(Buffer.byteLength(String(tables.analysis_compatibility_metadata[0].coverage_json)) > 256 * 1024);
  const result = await validateFrozenPublication(reader, scope);
  assert.equal(result.status, "validated");
  if (result.status === "validated") assert.equal(JSON.stringify(result.envelope.base), JSON.stringify(input.base));
});
await check("read-back releases physical row graphs before bounded replanning", async () => {
  const input = writerFixture();
  const source = input.base.files[0];
  for (let i = 0; i < 1500; i++) input.base.files.push({ ...source, path: `capacity/file-${i}.ts` });
  input.base.coverage.files.found += 1500;
  input.base.coverage.files.parsed += 1500;
  const { reader } = physical(input);
  let diagnostic = "";
  const result = await validateFrozenPublication(reader, scope, { limits: { reconstructionBytes: 16 * 1024 * 1024 },
    onBudgetExceeded: (limit, usage) => { diagnostic = JSON.stringify({ limit, ...usage }); } });
  assert.equal(result.status, "validated", diagnostic || (result.status === "rejected" ? result.code : ""));
  if (result.status === "validated") assert.equal(JSON.stringify(result.envelope.base), JSON.stringify(input.base));
});
await check("shared framework heap is not attributed to a publication; isolated validation retains the heap cap", async () => {
  const original = process.memoryUsage;
  let calls = 0;
  process.memoryUsage = Object.assign(() => ({ ...original(), heapUsed: calls++ === 0 ? 10 * 1024 * 1024 : READBACK_LIMITS.memoryBytes + 1 }),
    { rss: original.rss });
  try {
    assert.equal((await validateFrozenPublication(physical().reader, scope)).status, "validated");
    calls = 0;
    const isolated = await validateFrozenPublication(physical().reader, scope, { isolatedProcess: true });
    assert.equal(isolated.status, "rejected");
    if (isolated.status === "rejected") assert.equal(isolated.code, "validation-budget");
  } finally {
    process.memoryUsage = original;
  }
});
await check("multiple contexts retain separate physical ownership and input order", async () => {
  const input = writerFixture() as Mutable<ReturnType<typeof writerFixture>>;
  assert.equal(input.semantics.status, "present");
  const context = { ...input.semantics.facts.contexts[0], revision: "second" };
  context.id = contextId(context);
  input.semantics.facts.contexts.unshift(context);
  const { reader } = physical(input);
  const result = await validateFrozenPublication(reader, scope, { limits: { pageRows: 1 } });
  if (result.status !== "validated") throw Error(result.code);
  assert.deepEqual(result.envelope, input);
});
await check("golden writer digest omits newline and preserves semantic array order", () => {
  const { input, plan } = physical();
  assert.equal(plan.inputDigest, "58b2d2d2f6b7d13bb33d2f84871bb98a8dd4e7faca3b3f73cdf800cb5e1e88ea");
  assert.notEqual(plan.inputDigest, digest(serializeAnalysisEnvelope(input)));
});
async function corrupt(label: string, change: (t: Record<string, SqlRow[]>) => void, expected?: string) {
  await check(label, async () => {
    const { reader, tables } = physical();
    change(tables);
    const result = await validateFrozenPublication(reader, scope);
    assert.equal(result.status, "rejected");
    if (expected && result.status === "rejected") assert.equal(result.code, expected);
  });
}
await corrupt("missing row", t => t.files.pop());
await corrupt("unexpected row", t => t.files.push({ ...t.files.at(-1), id: "ffffffff-ffff-ffff-ffff-ffffffffffff" }));
await corrupt("duplicate row", t => t.semantic_spans[1] = t.semantic_spans[0]);
await corrupt("reordered page", t => t.semantic_spans.reverse());
await corrupt("cross-publication contamination", t => { t.files[0].publication_id = "foreign"; });
await corrupt("cross-context type association", t => { t.semantic_type_uses[0].context_id = "foreign"; });
await corrupt("invalid semantic ID", t => { t.semantic_diagnostics[0].id = "opaque"; });
await corrupt("duplicate input ordinal", t => { t.symbols[1].input_ordinal = t.symbols[0].input_ordinal; });
await corrupt("missing subordinate ordinal", t => { t.semantic_signature_returns[0].ordinal = 10; });
await corrupt("equal-count substitution", t => { t.symbols.find(s => s.name === "empty")!.name = "substituted"; }, "envelope-digest-mismatch");
await corrupt("orphan auxiliary with unchanged envelope", t => { t.semantic_incomplete_targets[0].occurrence_id = "orphan"; }, "physical-plan-mismatch");
await corrupt("coordinated equal-count corruption", t => { t.semantic_spans[0].source_id = t.semantic_spans[1].source_id; t.analysis_compatibility_metadata[0].coverage_zero_markers_json = '{"extra":[]}'; }, "physical-plan-mismatch");
await corrupt("duplicate JSON keys", t => { t.analysis_compatibility_metadata[0].coverage_json = '{"files":{},"files":{}}'; });
await corrupt("noncanonical J", t => { t.semantic_contexts[0].revision_j = ' "\\u0061"'; });
await corrupt("layout-only mutation defeats descriptor validation", t => {
  const h = t.analysis_compatibility_metadata[0];
  const l = JSON.parse(String(h.layout_json)); l[""].reverse();
  // The keys were already sorted in the stored canonical JSON.
  h.layout_json = JSON.stringify(l);
}, "physical-plan-mismatch");
await check("replanned descriptors detect a corrupt digest even with a matching stored token", async () => {
  const { reader, manifest } = physical(); manifest.chunks[0][2] = "a".repeat(64);
  const result = await validateFrozenPublication(reader, scope);
  assert.deepEqual(result, { status: "rejected", code: "physical-plan-mismatch", scope });
});
await check("content quarantine normalization permits excluded status", async () => {
  const { reader, tables } = physical(); tables.files[0].content_status = "excluded";
  assert.equal((await validateFrozenPublication(reader, scope)).status, "validated");
});
await check("source integrity requires the pinned revision and matching authorized bytes", async () => {
  const { reader } = physical(), f = fixture();
  assert.equal((await validateFrozenPublication(reader, scope, { sources: { revision: f.context.revision, bytes: f.sourceBytes } })).status, "validated");
  const wrong = new Map(f.sourceBytes); wrong.set(f.facts.sources[0].id, Buffer.from("wrong"));
  assert.equal((await validateFrozenPublication(reader, scope, { sources: { revision: f.context.revision, bytes: wrong } })).status, "rejected");
  assert.equal((await validateFrozenPublication(reader, scope, { sources: { revision: "wrong", bytes: f.sourceBytes } })).status, "rejected");
});
await check("native identity paths reject NUL and lone surrogates before planning", () => {
  for (const bad of ["bad\0.ts", "bad\ud800.ts", "a".repeat(1025)]) {
    const input = writerFixture(); input.base.coverage.files.skippedFiles[0].path = bad;
    assert.throws(() => preparePublication(input, scope), /unsupported publication storage path/);
  }
});
for (const limits of [{ rows: 1 }, { bytes: 1 }, { memoryBytes: 1 }, { indexBytes: 1 }, { reconstructionBytes: 1 }, { depth: 2 }, { nodes: 2 }, { fieldBytes: 1 }]) {
  await check(`budget rejects ${Object.keys(limits)[0]}`, async () => {
    const { reader } = physical();
    assert.deepEqual(await validateFrozenPublication(reader, scope, { limits }), { status: "rejected", code: "validation-budget", scope });
  });
}
await check("reader errors, incomplete pages and candidate turnover fail closed", async () => {
  const { reader } = physical();
  const broken = { ...reader, async page(): ReturnType<PublicationReader["page"]> { throw Error("private transport error"); } };
  assert.deepEqual(await validateFrozenPublication(broken, scope), { status: "rejected", code: "reader-failure", scope });
  const incomplete = { ...reader, async page() { return { scope, rows: [] }; } };
  assert.deepEqual(await validateFrozenPublication(incomplete, scope), { status: "rejected", code: "invalid-physical-rows", scope });
  let calls = 0;
  const moved = { ...reader, async frozen() { return ++calls === 1 ? reader.frozen(scope) : null; } };
  assert.deepEqual(await validateFrozenPublication(moved, scope), { status: "rejected", code: "publication-turnover", scope });
});
await check("queued transport memory shares the existing read-back budget", async () => {
  const { reader } = physical();
  for (const bytes of [READBACK_LIMITS.memoryBytes + 1, -1, NaN]) {
    const result = await validateFrozenPublication({ ...reader, retainedMemoryBytes: () => bytes }, scope);
    assert.equal(result.status, "rejected");
    if (result.status === "rejected") assert.equal(result.code, "validation-budget");
  }
});
console.log(`Publication read-back: ${passed} passed, 0 failed`);

const startAttestation = passed;
const attestationId = "30000000-0000-0000-0000-000000000001";
const instant = "2026-11-16T00:00:00Z";
const receipt = { attestationId, priorPublicationId: null, validationResultDigest: "a".repeat(64), issuedAt: instant };
await check("attestation transports only the validated binding and legacy projection", async () => {
  const { reader, input, plan } = physical();
  const attestor = publicationAttestor(reader, async (name, args) => {
    assert.equal(name, "attest_frozen_publication");
    const proof = args.p_proof as Record<string, unknown>;
    assert.equal(proof.envelopeDigest, plan.inputDigest);
    assert.deepEqual(proof.scope, scope);
    assert.deepEqual(proof.projects, input.base.projects);
    assert.equal(proof.validatorImplementation, "anatomy-physical-readback");
    assert(!Object.hasOwn(proof, "envelope"));
    assert(!JSON.stringify(proof.coverage).includes("skippedFiles"));
    return receipt;
  });
  assert.deepEqual(await attestor.validateAndAttest(scope), { status: "attested", scope, receipt });
});
await check("rejected read-back never calls the attestation transport", async () => {
  const { reader } = physical();
  const attestor = publicationAttestor(reader, async () => assert.fail("unexpected privileged RPC"));
  assert.equal((await attestor.validateAndAttest(scope, { limits: { rows: 1 } })).status, "rejected");
});
await check("seal retries send the same attempt and attestation identity", async () => {
  const { reader } = physical();
  const calls: unknown[] = [];
  const sealed = { publicationId: scope.publicationId, attempt: scope.attempt, sealedAt: instant, attestationId, priorPublicationId: null };
  const attestor = publicationAttestor(reader, async (name, args) => {
    assert.equal(name, "seal_publication"); calls.push(args);
    if (calls.length === 1) throw Error("lost response");
    return sealed;
  });
  await assert.rejects(attestor.seal(scope, receipt), /lost response/);
  assert.deepEqual(await attestor.seal(scope, receipt), sealed);
  assert.deepEqual(calls[0], calls[1]);
});
await check("malformed attestation and mismatched seal responses reject", async () => {
  const { reader } = physical();
  const invalid = publicationAttestor(reader, async () => ({ ...receipt, attestationId: "invalid" }));
  await assert.rejects(invalid.validateAndAttest(scope), /invalid attestation response/);
  await assert.rejects(invalid.seal(scope, receipt), /invalid seal response/);
});
await check("validator memory budgets cover indexBytes and reconstructionBytes coherently", async () => {
  assert.equal(READBACK_LIMITS.indexBytes, 128 * 1024 * 1024);
  assert.equal(READBACK_LIMITS.reconstructionBytes, 384 * 1024 * 1024);
  assert.equal(READBACK_LIMITS.memoryBytes, 512 * 1024 * 1024);
  assert(READBACK_LIMITS.indexBytes + READBACK_LIMITS.reconstructionBytes <= READBACK_LIMITS.memoryBytes);
});
console.log(`Publication attestation unit: ${passed - startAttestation} passed, 0 failed`);
