import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { createAdminSupabase } from "../lib/supabase/admin.ts";
import { submitRepository } from "../lib/pipeline/submit.ts";
import { publicationManifest, preparePublication, supabaseSemanticWriter } from "../lib/semantic/writer.ts";
import { scopedPublicationReader } from "../lib/semantic/publication-reader.ts";
import { validateFrozenPublication } from "../lib/semantic/publication-validation.ts";
import { publicationAttestor } from "../lib/semantic/publication-attestation.ts";
import { writerFixture } from "./semantic-writer-fixture.ts";

assert(process.env.ANATOMY_SUPABASE_INTERNAL_URL?.includes("supabase-anatomy-phase7-check"),
  "This integration test requires the explicitly disposable Phase 7 stack");
const db = createAdminSupabase();
const organizationId = "org_fragments_" + randomUUID();
const { analysisId } = await submitRepository(db, organizationId, "github.com/test/metadata-fragments");
const owner = { organizationId, analysisId };
const input = writerFixture();
input.base.coverage.calls = {
  total: 1, resolved: 0, unresolved: 1,
  unresolvedCalls: [{ from: "a.ts", callee: "x".repeat(400_000), line: 1, reason: "unresolved" }],
};
const writer = supabaseSemanticWriter(db);
const policy = { revision: input.semantics.status === "present" ? input.semantics.facts.contexts[0].revision : "test",
  validationPolicy: { id: "anatomy-physical-readback", version: "1" } };
const publication = await writer.create(owner, input, policy, randomUUID());
const plan = preparePublication(input, publication);
const chunks = [...plan.chunks];
assert(chunks.every(chunk => chunk.bytes <= 524_288 && chunk.rows <= 500));
const manifestDigest = await writer.installPlan(publication, plan);
await writer.writeChunk(publication, chunks[0]);
assert((await writer.writeChunk(publication, chunks[0])).duplicate);
for (const chunk of chunks.slice(1)) await writer.writeChunk(publication, chunk);
await writer.freeze(publication, manifestDigest);
const validator = new pg.Client({ connectionString: process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL });
await validator.connect();
try {
  const reader = scopedPublicationReader(async (sql, args, maxBytes) => {
    const result = await validator.query(`
      with payload as (select coalesce(json_agg(result),'[]'::json)::text as body from (${sql}) result)
      select case when octet_length(body) <= $${args.length + 1}::integer then body end as body from payload
    `, [...args, maxBytes]);
    assert(result.rows[0].body !== null, "bounded validator transport exceeded");
    return JSON.parse(result.rows[0].body);
  });
  const valid = await validateFrozenPublication(reader, publication);
  assert.equal(valid.status, "validated", valid.status === "rejected" ? valid.code : "");
  if (valid.status === "validated") assert.equal(JSON.stringify(valid.envelope.base), JSON.stringify(input.base));
  const attestor = publicationAttestor(reader, async (name, args) => {
    const values = name === "attest_frozen_publication"
      ? [args.p_org, args.p_analysis, args.p_publication, args.p_attempt, args.p_proof]
      : [args.p_org, args.p_analysis, args.p_publication, args.p_attempt, args.p_attestation, args.p_prior];
    const placeholders = values.map((_, index) => "$" + (index + 1));
    return (await validator.query(`select public.${name}(${placeholders.join(",")}) as result`, values)).rows[0].result;
  });
  const attested = await attestor.validateAndAttest(publication);
  assert.equal(attested.status, "attested");
  if (attested.status !== "attested") throw Error("attestation rejected");
  await attestor.seal(publication, attested.receipt);
  await attestor.seal(publication, attested.receipt);
  for (const fault of ["missing", "duplicated", "reordered", "modified", "corrupt"] as const) {
    const candidate = await writer.create(owner, input, policy, randomUUID());
    const original = preparePublication(input, candidate);
    const physicalCounts = { ...original.physicalCounts };
    let changed = false;
    const damagedChunks = [...original.chunks].map(chunk => {
      const body = JSON.parse(chunk.payload) as { inputDigest: string; operations: { table: string; row: Record<string, unknown> }[] };
      const positions = body.operations.flatMap((operation, index) => operation.table === "analysis_compatibility_metadata_fragments" ? [index] : []);
      if (changed || positions.length < 2) return chunk;
      changed = true;
      const first = positions[0], last = positions.at(-1)!;
      if (fault === "missing") {
        body.operations.splice(first, 1);
        physicalCounts.analysis_compatibility_metadata_fragments--;
      } else if (fault === "duplicated") {
        body.operations.push(structuredClone(body.operations[first]));
        physicalCounts.analysis_compatibility_metadata_fragments++;
      } else if (fault === "reordered") {
        [body.operations[first], body.operations[last]] = [body.operations[last], body.operations[first]];
      } else body.operations[first].row.payload = fault === "corrupt" ? "AAAA" : body.operations[last].row.payload;
      const payload = JSON.stringify(body);
      return { ...chunk, payload, rows: body.operations.length, bytes: Buffer.byteLength(payload),
        digest: createHash("sha256").update(payload).digest("hex") };
    });
    assert(changed);
    const digest = await writer.installPlan(candidate, { ...original, physicalCounts,
      chunks: { *[Symbol.iterator]() { yield* damagedChunks; } } });
    if (fault === "duplicated") {
      await assert.rejects(writer.writeChunk(candidate, damagedChunks[0]));
    } else {
      for (const chunk of damagedChunks) await writer.writeChunk(candidate, chunk);
      await writer.freeze(candidate, digest);
      const checked = await validateFrozenPublication(reader, candidate);
      assert.equal(checked.status, "rejected", fault + " fragments must never attest");
    }
    await writer.fail(candidate, "FRAGMENT_" + fault.toUpperCase());
    const pointer = await db.from("analyses").select("active_publication_id").eq("id", analysisId).single();
    assert.ifError(pointer.error);
    assert.equal(pointer.data.active_publication_id, publication.publicationId);
    console.log("PASS real database rejects " + fault + " fragments and preserves the serving publication");
  }
} finally {
  await validator.end();
}
const active = await db.from("analyses").select("active_publication_id").eq("id", analysisId).single();
assert.ifError(active.error);
assert.equal(active.data.active_publication_id, publication.publicationId);
console.log("PASS fragmented metadata physical read-back, byte-identical v7, retries, independent attestation and atomic seal");

const replacement = await writer.create(owner, input, policy, randomUUID());
const replacementPlan = preparePublication(input, replacement);
const replacementChunks = [...replacementPlan.chunks];
const operations = JSON.parse(replacementChunks[0].payload);
const invalidFragment = operations.operations.find((operation: { table: string }) => operation.table === "analysis_compatibility_metadata_fragments");
assert(invalidFragment, "rollback fixture must include a fragment in the header transaction");
invalidFragment.row.fragment_no = -1;
const payload = JSON.stringify(operations);
const corrupt = { ...replacementChunks[0], payload, bytes: Buffer.byteLength(payload),
  digest: createHash("sha256").update(payload).digest("hex") };
const manifest = publicationManifest(replacementPlan);
manifest.chunks[0] = [corrupt.collection, corrupt.chunkNo, corrupt.digest, corrupt.rows, corrupt.bytes];
const installed = await db.rpc("install_publication_plan", {
  p_organization_id: organizationId, p_analysis_id: analysisId, p_publication_id: replacement.publicationId,
  p_attempt: replacement.attempt, p_manifest: manifest,
});
assert.ifError(installed.error);
await assert.rejects(writer.writeChunk(replacement, corrupt));
const receipts = await db.from("analysis_publication_chunks").select("chunk_no")
  .eq("publication_id", replacement.publicationId);
assert.ifError(receipts.error);
assert.equal(receipts.data.length, 0);
const header = await db.from("analysis_compatibility_metadata").select("publication_id")
  .eq("publication_id", replacement.publicationId);
assert.ifError(header.error);
assert.equal(header.data.length, 0);
await writer.fail(replacement, "FRAGMENT_TEST_FAILURE");
const preserved = await db.from("analyses").select("active_publication_id").eq("id", analysisId).single();
assert.ifError(preserved.error);
assert.equal(preserved.data.active_publication_id, publication.publicationId);
console.log("PASS invalid fragment transaction rolled back rows and receipts; failed replacement preserved the serving publication");
