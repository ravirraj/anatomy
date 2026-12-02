import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createAdminSupabase } from "../lib/supabase/admin.ts";
import { submitRepository } from "../lib/pipeline/submit.ts";
import { validateAndSealPublication } from "../lib/db/publication-validator-client.ts";
import { preparePublication, supabaseSemanticWriter } from "../lib/semantic/writer.ts";
import { writerFixture } from "./semantic-writer-fixture.ts";

assert(process.env.ANATOMY_SUPABASE_INTERNAL_URL?.includes("supabase-anatomy-phase7-check"),
  "Requires the explicitly disposable Phase 7 stack");
const db = createAdminSupabase(), writer = supabaseSemanticWriter(db);
const organizationId = "org_role_read_" + randomUUID();
const input = writerFixture();
const source = input.base.files[0];
for (let index = 0; index < 1000; index++) input.base.files.push({ ...source,
  path: `medium/controller-${index}.ts`, module: ".", lines: 1, bytes: 0, exports: [] });
input.base.coverage.files.found += 1000;
input.base.coverage.files.parsed += 1000;
assert.equal(input.semantics.status, "present");
const policy = { revision: input.semantics.facts.contexts[0].revision,
  validationPolicy: { id: "anatomy-physical-readback", version: "1" } };

async function frozen(name: string) {
  const { analysisId } = await submitRepository(db, organizationId, `github.com/test/${name}`);
  const publication = await writer.create({ organizationId, analysisId }, input, policy, randomUUID());
  const staged = await writer.write(publication, input);
  await writer.freeze(publication, staged.manifestDigest);
  return publication;
}
// Both frozen attempts are visible to the validator. Their ownership must
// still be isolated by the exact physical reader, with realistic role density.
const unrelated = await frozen("unrelated-role-cursor");
const target = await frozen("target-role-cursor");
const started = performance.now();
try {
  await validateAndSealPublication(target);
  const result = await db.from("analyses").select("active_publication_id").eq("id", target.analysisId).single();
  assert.ifError(result.error);
  assert.equal(result.data.active_publication_id, target.publicationId);
  const other = await db.from("analyses").select("active_publication_id,candidate_publication_id")
    .eq("id", unrelated.analysisId).single();
  assert.ifError(other.error);
  assert.equal(other.data.active_publication_id, null);
  assert.equal(other.data.candidate_publication_id, unrelated.publicationId);
  assert.equal(preparePublication(input, target).physicalCounts.file_roles, 1001);
  console.log(JSON.stringify({ result: "PASS medium role-dense publication seals with same-organization foreign candidate isolation",
    files: input.base.files.length, roles: 1001, validatorMilliseconds: Math.round(performance.now() - started) }));
} finally {
  await writer.fail(unrelated, "ROLE_READ_TEST_FINISHED");
}
