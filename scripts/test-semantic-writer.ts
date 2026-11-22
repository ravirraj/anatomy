import assert from "node:assert/strict";
import { preparePublication, semanticWriter, StagingWriteError } from "../lib/semantic/writer.ts";
import { planChunks, WRITER_LIMITS } from "../lib/semantic/writer-plan.ts";
import { digest, type WriteRow } from "../lib/semantic/writer-rows.ts";
import { writerFixture } from "./semantic-writer-fixture.ts";
import { envelope } from "./semantic-test-support.ts";
import { decodeJ, decodeM } from "../lib/semantic/storage-codec.ts";
import { parseAnalysisJson } from "../lib/semantic/serialize.ts";

const owner = { organizationId: "org-test", analysisId: "10000000-0000-0000-0000-000000000001", publicationId: "20000000-0000-0000-0000-000000000001" };
let passed = 0;
async function check(name: string, fn: () => unknown) { await fn(); passed++; console.log(`PASS ${name}`); }
const input = writerFixture(), p = preparePublication(input, owner), chunks = [...p.chunks];
const operations = chunks.flatMap(c => JSON.parse(c.payload).operations) as { table: string; row: Record<string, unknown> }[];
await check("chunk serialization/digests are deterministic and input remains unchanged", () => {
  const before = structuredClone(input); assert.deepEqual([...preparePublication(input, owner).chunks], chunks); assert.deepEqual(input, before);
  for (const chunk of chunks) { assert.equal(chunk.digest, digest(chunk.payload)); assert.equal(chunk.bytes, Buffer.byteLength(chunk.payload)); assert(chunk.rows <= WRITER_LIMITS.chunkRows && chunk.bytes <= WRITER_LIMITS.chunkBytes); }
});
await check("physical lowering preserves headers, escaped metadata, numeric markers and optional presence", () => {
  const metadata = operations.find(o => o.table === "analysis_compatibility_metadata")!.row;
  assert(typeof metadata.coverage_json === "string" && typeof metadata.projects_json === "string");
  assert.deepEqual(parseAnalysisJson(metadata.coverage_json, {}), input.base.coverage);
  assert.deepEqual(parseAnalysisJson(metadata.projects_json, {}), input.base.projects);
  const d = operations.find(o => o.table === "semantic_declarations" && o.row.documentation_j === '"\\u0000\\ud800"')!.row;
  assert.equal(decodeJ(d.documentation_j), "\0\ud800"); assert(Object.is((decodeM(d.details_m).test as Record<string, unknown>).negativeZero, -0));
  const symbols = operations.filter(o => o.table === "symbols").sort((a, b) => Number(a.row.input_ordinal) - Number(b.row.input_ordinal));
  assert((symbols[0].row.present_fields as string[]).includes("returnType")); assert.equal(symbols[0].row.return_type, "");
  assert(!(symbols[1].row.present_fields as string[]).includes("returnType")); assert.deepEqual(symbols[1].row.parameters, []);
  const types = operations.filter(o => o.table === "semantic_type_uses"); assert(types.some(o => o.row.key_present === false)); assert(types.some(o => o.row.key_present === true && o.row.key_j === null));
});
await check("transient bodies are rejected rather than persisted", () => {
  const bad = structuredClone(input); bad.base.nonCodeCandidates = []; assert.throws(() => preparePublication(bad, owner), /transient candidates/);
  assert(!chunks.some(c => c.payload.includes("nonCodeCandidates") || c.payload.includes("absolutePath")));
});
await check("missing references, duplicate identities and unknown columns reject before writes", () => {
  assert.throws(() => planChunks([{ table: "semantic_memberships", row: { context_id: "missing", source_id: "missing", container_id: "missing", role: "source", input_ordinal: 0 } }], owner, p.inputDigest), /missing/);
  const row: WriteRow = { table: "semantic_sources", row: { id: "source_x", path: "a", input_ordinal: 0 } };
  assert.throws(() => planChunks([row, row], owner, p.inputDigest), /duplicate/);
  assert.throws(() => planChunks([{ ...row, row: { ...row.row, injected: true } }], owner, p.inputDigest), /unknown column/);
});
await check("large collections produce multiple bounded deterministic chunks", () => {
  const e = envelope(); for (let i = 0; i < 1200; i++) e.base.files.push({ path: `f${i}.ts`, module: ".", lines: 0, bytes: 0, hash: "0".repeat(64), fanIn: 0, fanOut: 0, reachedBy: null, role: null, exports: [] });
  e.base.coverage.files.found = e.base.coverage.files.parsed = 1200;
  const result = [...preparePublication(e, owner).chunks]; assert(result.length >= 3); assert.deepEqual(result.map(c => c.chunkNo), result.map((_, i) => i));
});
await check("recursive dependency groups remain in one transaction", () => {
  const container = operations.find(o => o.table === "semantic_containers" && o.row.declaration_id)!, declaration = operations.find(o => o.table === "semantic_declarations" && o.row.id === container.row.declaration_id)!;
  assert(chunks.some(c => c.payload.includes(container.row.id as string) && c.payload.includes(declaration.row.id as string)));
});
await check("oversized indivisible records reject before publication creation", () => {
  const e = envelope(); e.base.configs.push({ path: "large", errors: ["x".repeat(WRITER_LIMITS.chunkBytes)] }); assert.throws(() => preparePublication(e, owner), /transaction budget/);
});
await check("unsafe integers and invalid envelopes reject before publication creation", () => {
  const e = structuredClone(input); e.base.files[0].lines = Number.MAX_SAFE_INTEGER + 1; assert.throws(() => preparePublication(e, owner), /unsafe|unsupported numeric/);
});
await check("transport creation, receipts and resumable staging failures are checked", async () => {
  const policy = { revision: "rev", validationPolicy: { id: "test", version: "1" } };
  let fail = true;
  const writer = semanticWriter(async (name, args) => {
    if (name === "create_analysis_publication") return { data: { ...owner, attempt: 1, state: "staging" }, error: null };
    if (name === "install_publication_plan") return { data: { manifestDigest: "a".repeat(64) }, error: null };
    if (name === "write_analysis_publication_chunk") {
      if (fail) return { data: null, error: { message: "temporary connection failure" } };
      const payload = args.p_payload as string;
      return { data: { digest: digest(payload), rows: JSON.parse(payload).operations.length, bytes: Buffer.byteLength(payload), duplicate: true }, error: null };
    }
    return { data: null, error: null };
  });
  const publication = await writer.create(owner, input, policy, owner.publicationId);
  await assert.rejects(writer.write(publication, input), e => e instanceof StagingWriteError && e.publication === publication);
  fail = false; assert.equal((await writer.write(publication, input)).state, "staging");
  const changed = structuredClone(input); changed.base.root = "changed"; await assert.rejects(writer.write(publication, changed), /differs/);
  await assert.rejects(writer.fail(publication, "unbounded\ntext"), /bounded failure/);
  await writer.cancel(publication);
});
await check("incorrect creation or chunk response is never treated as success", async () => {
  const writer = semanticWriter(async () => ({ data: {}, error: null }));
  await assert.rejects(writer.create(owner, input, { revision: "r", validationPolicy: { id: "t", version: "1" } }, owner.publicationId), /creation response/);
  await assert.rejects(writer.writeChunk({ ...owner, attempt: 1, state: "staging", inputDigest: p.inputDigest }, chunks[0]), /receipt response/);
});
console.log(`Semantic writer: ${passed} passed, 0 failed`);
