import assert from "node:assert/strict";
import { scopedPublicationReader } from "../lib/semantic/publication-reader.ts";
import { validateFrozenPublication, ReadbackBudgetError, type FrozenScope } from "../lib/semantic/publication-validation.ts";
import type { AnalysisEnvelopeV1 } from "../lib/semantic/types.ts";
import { sqlLiteral as quote } from "./semantic-writer-db-support.ts";

/** Invoked by the isolated freeze harness after a real writer and freeze RPC. */
export async function checkPublicationReadbackDb(query: (sql: string) => string, scope: FrozenScope, input: AnalysisEnvelopeV1) {
  const reader = scopedPublicationReader(async (sql, parameters, maxResponseBytes) => {
    // Only the disposable psql harness uses literals. The reusable reader
    // hands an actual transport SQL placeholders and the separate arguments.
    const bound = sql.replace(/\$(\d+)/g, (_, n: string) => quote(String(parameters[Number(n) - 1])));
    const result = query(`set role service_role; select coalesce(jsonb_agg(page),'[]') from (${bound}) page`).split("\n").at(-1)!;
    if (Buffer.byteLength(result) > maxResponseBytes) throw new ReadbackBudgetError();
    return JSON.parse(result);
  });
  let passed = 0;
  async function check(label: string, run: () => unknown) { await run(); passed++; console.log("PASS read-back DB " + label); }
  await check("real persisted rows reconstruct all 43 families and verify both digests", async () => {
    const result = await validateFrozenPublication(reader, scope);
    if (result.status !== "validated") throw Error(result.code);
    assert.equal(Object.keys(result.physicalCounts).length, 43);
    assert(Object.values(result.physicalCounts).every(count => count > 0));
    assert.deepEqual(result.envelope, input);
    assert.equal(JSON.stringify(result.envelope.base), JSON.stringify(input.base));
  });
  await check("exact attempt and organization are required by the SQL reader", async () => {
    assert.equal(await reader.frozen({ ...scope, attempt: scope.attempt + 1 }), null);
    assert.equal(await reader.frozen({ ...scope, organizationId: "org_other" }), null);
    assert.deepEqual((await reader.page({ ...scope, attempt: scope.attempt + 1 }, "file_roles", null, 1)).rows, []);
  });
  const page = (table: string) => reader.page(scope, table, null, 1).then(result => result.rows[0]);
  await check("two actual SQL keyset pages advance by complete primary key", async () => {
    const first = await page("semantic_spans");
    const second = (await reader.page(scope, "semantic_spans", [Number(first.span_no)], 1)).rows[0];
    assert.equal(second.span_no, Number(first.span_no) + 1);
  });
  const publication = quote(scope.publicationId);
  const symbol = await page("symbols");
  await check("equal-count mutation after freeze rejects with envelope digest mismatch", async () => {
    const where = `where publication_id=${publication} and id=${quote(String(symbol.id))}`;
    const documentation = symbol.documentation === null ? "null" : quote(String(symbol.documentation));
    // Change a field with no compatibility text override.
    query(`update public.symbols set exported=not exported ${where}`);
    try {
      assert.deepEqual(await validateFrozenPublication(reader, scope), { status: "rejected", code: "envelope-digest-mismatch", scope });
    } finally {
      query(`update public.symbols set exported=not exported,documentation=${documentation} ${where}`);
    }
  });
  await check("coordinated counts and stored header corruption reject", async () => {
    const original = await page("analysis_compatibility_metadata");
    query(`update public.analysis_compatibility_metadata set coverage_zero_markers_json='{"unexpected":[]}' where publication_id=${publication}`);
    try {
      assert.deepEqual(await validateFrozenPublication(reader, scope), { status: "rejected", code: "physical-plan-mismatch", scope });
    } finally {
      query(`update public.analysis_compatibility_metadata set coverage_zero_markers_json=${quote(String(original.coverage_zero_markers_json))} where publication_id=${publication}`);
    }
  });
  console.log(`Publication read-back database: ${passed} passed, 0 failed`);
}
