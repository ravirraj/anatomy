// Phase 6 Batch 2: disposable end-to-end managed publication of REAL JS/TS
// SemanticFacts v1. Opt-in only: --workdir must name a task-owned disposable
// local project (see scripts/semantic-writer-db-support.ts).
//
// Lifecycle under test (existing architecture only):
//   repository fixture -> parseRepositoryEnvelope -> durable projection ->
//   managed writer (create/installPlan/writeChunk/freeze) -> independent
//   validator read-back + attestation -> atomic seal -> serving-loader
//   reconstruction -> §8 failure/recovery matrix -> report.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { parseRepositoryEnvelope } from "../lib/parser/index.ts";
import { projectDurableEnvelope } from "../lib/semantic/storage-profile.ts";
import { preparePublication, publicationManifest, semanticWriter, type Publication, type PublicationRpc, type PublicationPolicy } from "../lib/semantic/writer.ts";
import { publicationAttestor, type AttestationReceipt } from "../lib/semantic/publication-attestation.ts";
import { scopedPublicationReader } from "../lib/semantic/publication-reader.ts";
import { cursorFor, pk, validateFrozenPublication } from "../lib/semantic/publication-validation.ts";
import { reconstructPhysicalEnvelope } from "../lib/semantic/publication-readback.ts";
import { loadStoredAnalysis } from "../lib/analysis/load.ts";
import type { Database } from "../lib/supabase/database.types.ts";
import type { AnalysisEnvelopeV1, SemanticFactsV1 } from "../lib/semantic/types.ts";
import { digest, type SqlRow } from "../lib/semantic/writer-rows.ts";
import { WRITER_TABLES } from "../lib/semantic/writer-tables.ts";
import { canonicalJson } from "../lib/semantic/safety.ts";
import { disposableWriterDb, sqlLiteral as quote } from "./semantic-writer-db-support.ts";
import { envelope as absentEnvelope } from "./semantic-test-support.ts";

const workdir = process.argv[process.argv.indexOf("--workdir") + 1];
assert(process.argv.includes("--workdir"));
const db = disposableWriterDb(workdir);
const repoRoot = path.resolve(import.meta.dirname, "..");

// ---------------------------------------------------------------- reporting
const report: Record<string, unknown> = { startedAt: new Date().toISOString() };
let passed = 0;
async function check(label: string, run: () => unknown) { await run(); passed++; console.log(`PASS e2e ${label}`); }
const note = (key: string, value: unknown) => { report[key] = value; };
const sha256 = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");

// --------------------------------------------------- 1. real fixture (§3/§4)
// Pinned bytes, written fresh before every run so the repository is exactly
// the reviewed one. No SemanticFacts are fabricated anywhere: every fact comes
// from parseRepositoryEnvelope over these exact bytes.
const FIXTURE_FILES: Record<string, string> = {
  "package.json": '{\n  "name": "batch453-fixture",\n  "version": "1.0.0",\n  "private": true\n}\n',
  "src/lib.ts": 'export interface Point {\n  x: number;\n  y: number;\n}\n\nexport function add(a: number, b: number): number {\n  return a + b;\n}\n\nexport const ORIGIN: Point = { x: 0, y: 0 };\n',
  "src/app.ts": 'import { add, Point } from "./lib";\n\nexport function delta(a: Point, b: Point): number {\n  return add(a.x - b.x, a.y - b.y);\n}\n',
};
const FIXTURE_SHA: Record<string, string> = Object.fromEntries(Object.entries(FIXTURE_FILES).map(([p, body]) =>
  [p, sha256(Buffer.from(body, "utf8"))]));
const fixtureRoot = path.join(tmpdir(), "opencode", "batch453-e2e-fixture");
rmSync(fixtureRoot, { recursive: true, force: true });
for (const [file, body] of Object.entries(FIXTURE_FILES)) {
  mkdirSync(path.dirname(path.join(fixtureRoot, file)), { recursive: true });
  writeFileSync(path.join(fixtureRoot, file), body);
}
for (const [file, expected] of Object.entries(FIXTURE_SHA)) {
  assert.equal(sha256(readFileSync(path.join(fixtureRoot, file))), expected, `fixture byte drift: ${file}`);
}
note("fixture", {
  root: fixtureRoot,
  files: Object.fromEntries(Object.entries(FIXTURE_SHA).map(([f, sha]) => [f, { sha256: sha, bytes: Buffer.byteLength(FIXTURE_FILES[f], "utf8") }])),
});

// Manually reviewed expected fact set: reviewed against the real producer
// output for exactly these bytes and against the Phase 6 Batch 1 rules.
const APP_SOURCE = "source_2de06e04b556e236f7198dff4596e88ad403fe27126dea1b774bcce0bec315f6";
const LIB_SOURCE = "source_06251e958d862e3f6ada5c18e7a1b4d5e8c85fc7d719256281e5556d7a9a58ff";
const CONTEXT = "context_d740545a5f56e0ce8691ea0b9ec892678d045bd1f162fbc22c6fe53c98beb759";
const APP_CONTAINER = "container_91f38d6a219701e9793826fcc1bdd9b750b7ac6749e839b37266e6e9ce41201e";
const LIB_CONTAINER = "container_e11f9bb755276d10c59e2d1df2b5066365a75224f5cc0441be3c8797057e1862";
const DELTA_ID = "declaration_74b74a8cc56cae2ff481e93cdfb15453450ba42b0fabe0183f1238ed2247b11d";
const ADD_ID = "declaration_51e001d96ab4ee30c92740dbbec13c674a1a47288fccb1c062ae367faa0d4858";
const POINT_ID = "declaration_b274391ea2cd05145abedc2903e4b158b7482ebce1603f1a8a1db8807365b8b5";
const RELATION_ID = "relation_9ff94b9f807d3ac489e5c162eb8b5e23b44b7d876fa037b6f90af5a3ca485c73";
const EXPECTED = {
  revision: "26d0bc61b2f4b7dd8633a5e11e22a235e7c96454939fa0db9006ac0c4018dc9d",
  dependencyResolutionHash: "feba2ff0bb39206265176cb9ceb07cc6a821cabdbe637629c9b8c8cf404aa2d6",
  environmentFingerprint: "14bf5d07673adf7efc5c1e4efcd5dd0c8727c66aa07b5cbfbe082fde5f31578a",
  declarations: [
    ["delta", "function", true, APP_CONTAINER, null, [37, 126, 53, 58, "definition"]],
    ["a", "parameter", false, APP_CONTAINER, "delta", [59, 67, 59, 60, "declaration"]],
    ["b", "parameter", false, APP_CONTAINER, "delta", [69, 77, 69, 70, "declaration"]],
    ["Point", "interface", true, LIB_CONTAINER, null, [0, 52, 17, 22, "declaration"]],
    ["x", "property", false, LIB_CONTAINER, "Point", [27, 37, 27, 28, "declaration"]],
    ["y", "property", false, LIB_CONTAINER, "Point", [40, 50, 40, 41, "declaration"]],
    ["add", "function", true, LIB_CONTAINER, null, [54, 123, 70, 73, "definition"]],
    ["a", "parameter", false, LIB_CONTAINER, "add", [74, 83, 74, 75, "declaration"]],
    ["b", "parameter", false, LIB_CONTAINER, "add", [85, 94, 85, 86, "declaration"]],
    ["ORIGIN", "constant", true, LIB_CONTAINER, null, [138, 168, 138, 144, "definition"]],
  ] as unknown as [string, string, boolean, string, string | null, [number, number, number, number, string]][],
  capabilities: {
    declarations: { status: "complete", emitted: 10, omitted: 0, reasons: [] },
    references: { status: "unavailable", emitted: 0, omitted: null, reasons: ["reference occurrences need occurrence-level binding evidence, which this producer version does not establish"] },
    calls: { status: "unavailable", emitted: 0, omitted: null, reasons: ["call occurrences need binding or type-checked evidence, which this producer version does not establish"] },
    imports: { status: "complete", emitted: 1, omitted: 0, reasons: [] },
    "type-relations": { status: "unavailable", emitted: 0, omitted: null, reasons: ["extends/implements/overrides need type-checked evidence, which this producer version does not establish"] },
  },
};

const parsedEnvelope = parseRepositoryEnvelope(fixtureRoot, { repositoryKey: "batch453-fixture" });
await check("real fixture parses through the actual Batch 1 producer (§3)", () => {
  assert.equal(parsedEnvelope.format, "anatomy-analysis");
  const facts = (parsedEnvelope.semantics as { status: "present"; facts: SemanticFactsV1 }).facts;
  // Sources: exact pinned bytes and identities.
  assert.deepEqual(facts.sources, [
    { id: APP_SOURCE, path: "src/app.ts", sha256: FIXTURE_SHA["src/app.ts"], bytes: 127, generated: false },
    { id: LIB_SOURCE, path: "src/lib.ts", sha256: FIXTURE_SHA["src/lib.ts"], bytes: 170, generated: false },
  ]);
  // One analysis context with the pinned identity.
  const [context] = facts.contexts;
  assert.equal(context.id, CONTEXT);
  assert.equal(context.repositoryKey, "batch453-fixture");
  assert.equal(context.revision, EXPECTED.revision);
  assert.equal(context.language, "typescript");
  assert.deepEqual(context.analyzer, { name: "anatomy-js-ts", version: "1", factRulesVersion: "1" });
  assert.deepEqual(context.toolchain, { name: "typescript", version: "6.0.2" });
  assert.equal(context.dependencyResolutionHash, EXPECTED.dependencyResolutionHash);
  assert.equal(context.environmentFingerprint, EXPECTED.environmentFingerprint);
  // Distinct module containers with distinct ownership.
  assert.deepEqual(facts.containers.map(c => [c.id, c.kind, c.name, c.nativeKey, c.parent, c.declaration]), [
    [APP_CONTAINER, "module", "src/app.ts", "src/app.ts", null, null],
    [LIB_CONTAINER, "module", "src/lib.ts", "src/lib.ts", null, null],
  ]);
  assert.deepEqual(facts.memberships.map(m => [m.source, m.container, m.role]), [
    [LIB_SOURCE, LIB_CONTAINER, "source"], [APP_SOURCE, APP_CONTAINER, "source"],
  ]);
  // Exactly one resolver-backed internal import relation, app -> lib.
  assert.equal(facts.relations.length, 1);
  const relation = facts.relations[0];
  assert.equal(relation.id, RELATION_ID);
  assert.equal(relation.kind, "imports");
  if (relation.kind !== "imports") throw Error("relation kind");
  assert.equal(relation.from, APP_CONTAINER);
  assert.equal(relation.to, LIB_CONTAINER);
  assert.deepEqual(relation.evidence, { kind: "binding", rule: "anatomy.js-ts-resolver@1",
    spans: [{ source: APP_SOURCE, startByte: 0, endByte: 35, start: { line: 1, column: 0 }, end: { line: 1, column: 35 } }], premises: [] });
  assert.deepEqual(relation.details, { anatomy: { importForm: "import" } });
  // Ten reviewed declarations with exact ownership and site extents.
  assert.equal(facts.declarations.length, 10);
  assert.deepEqual(facts.declarations.map(d => {
    const site = d.origin.kind === "repository" ? d.origin.sites[0] : null;
    const ownerName = d.owner === null ? null : facts.declarations.find(x => x.id === d.owner)?.name ?? null;
    return [d.name, d.kind, d.exported, d.container, ownerName,
      [site!.extent.startByte, site!.extent.endByte, site!.name!.startByte, site!.name!.endByte, site!.role]];
  }), EXPECTED.declarations);
  const byName = (name: string) => facts.declarations.filter(d => d.name === name);
  assert.deepEqual(byName("delta").map(d => d.id), [DELTA_ID]);
  assert.deepEqual(byName("add").map(d => d.id), [ADD_ID]);
  assert.deepEqual(byName("Point").map(d => d.id), [POINT_ID]);
  // No occurrences and no diagnostics in this reviewed fixture.
  assert.equal(facts.occurrences.length, 0);
  assert.equal(facts.diagnostics.length, 0);
  // One repository-level assessment with the reviewed capability states.
  assert.equal(facts.assessments.length, 1);
  const assessment = facts.assessments[0];
  assert.equal(assessment.container, null);
  assert.equal(assessment.semantics, "partial");
  assert.deepEqual(assessment.capabilities, EXPECTED.capabilities);
  assert.deepEqual(assessment.files.map(f => [f.source, f.selection, f.syntax, f.reason]), [
    [APP_SOURCE, "included", "parsed", null], [LIB_SOURCE, "included", "parsed", null]]);
  // The compatibility projection is preserved with reviewed contents.
  assert.equal(parsedEnvelope.base.schemaVersion, 7);
  assert.deepEqual(parsedEnvelope.base.edges.map(e => [e.source, e.target, e.kind, e.specifier, e.line]), [
    ["src/app.ts", "src/lib.ts", "call", "add", 4], ["src/app.ts", "src/lib.ts", "import", "./lib", 1]]);
  assert.equal(parsedEnvelope.base.symbols.length, 4);
  assert.equal(parsedEnvelope.base.manifests.length, 1);
  assert.equal(parsedEnvelope.base.coverage.imports.total.internal, 1);
  assert.equal(parsedEnvelope.base.coverage.calls.total, 1);
  return facts;
});
const originalFacts = (parsedEnvelope.semantics as { status: "present"; facts: SemanticFactsV1 }).facts;
note("producerCounts", Object.fromEntries(Object.entries(originalFacts).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length])));

await check("durable projection accounts for the transient candidate (§4)", () => {
  const { exclusions, envelope: projected } = projectDurableEnvelope(parsedEnvelope);
  assert.deepEqual(exclusions, [{ field: "base.nonCodeCandidates", candidates: 1, reason: "transient-content-and-absolute-paths" }]);
  assert(!Object.hasOwn(projected.base, "nonCodeCandidates"), "transient candidates must not enter the durable envelope");
  const expectedBase = { ...(parsedEnvelope.base as Record<string, unknown>) };
  delete expectedBase.nonCodeCandidates;
  assert.equal(canonicalJson(projected.base), canonicalJson(expectedBase), "durable projection must change nothing else");
  note("durableProjection", { exclusions });
});
const projected = projectDurableEnvelope(parsedEnvelope);
const durable: AnalysisEnvelopeV1 = projected.envelope;
const inputDigest = digest(canonicalJson(durable));
note("envelopeDigest", inputDigest);

// ------------------------------------------------- 2. disposable database
const migrations = readdirSync(path.join(repoRoot, "supabase", "migrations")).filter(f => f.endsWith(".sql")).sort();
const migrationSql = (name: string) => readFileSync(path.join(repoRoot, "supabase", "migrations", name), "utf8");
await check("fresh disposable database applies all migrations", () => {
  assert.equal(db.query("select to_regclass('public.analyses') is null"), "t", "database must be fresh");
  db.query(`begin;\n${migrations.map(migrationSql).join("\n")}\ncommit; notify pgrst,'reload schema';`);
  assert.equal(db.query("select count(*) from public.analyses"), "0");
});
note("migrations", migrations.length);

const ORG = "org_batch453_e2e";
const A = randomUUID(), B = randomUUID(), C = randomUUID(), D = randomUUID();
db.query(`
insert into public.organizations(id) values('${ORG}');
insert into public.projects(id,organization_id,repo_owner,repo_name)
 values ${[A, B, C, D].map(id => `('${id}','${ORG}','batch453','${id}')`).join(",")};
insert into public.analyses(id,organization_id,project_id)
 values ${[A, B, C, D].map(id => `('${id}','${ORG}','${id}')`).join(",")};
insert into public.files(organization_id,analysis_id,path,skip_reason,skip_detail,content_status)
 values('${ORG}','${B}','legacy.ts','syntax-error','fixture','absent');
`);
const policy: PublicationPolicy = { revision: "batch453-e2e-revision-1", validationPolicy: { id: "batch453-e2e-policy", version: "1" } };
const owner = (analysisId: string) => ({ organizationId: ORG, analysisId });

// Writer transport: the disposable service identity, exactly like the
// existing writer suites (service_role executes the writer RPCs only).
function rpcSql(name: string, args: Record<string, unknown>) {
  return `select public.${name}(${Object.entries(args).map(([key, value]) =>
    `${key}=>${value === null ? "null" : typeof value === "number" ? String(value) : quote(typeof value === "string" ? value : JSON.stringify(value))}`).join(",")});`;
}
async function call(name: PublicationRpc, args: Record<string, unknown>) {
  try {
    const result = (await db.concurrent(`set role service_role;${rpcSql(name, args)}`)).split("\n").find(line => line.startsWith("{"));
    return { data: result ? JSON.parse(result) : null, error: null };
  } catch (error) {
    return { data: null, error: { message: String(error) } };
  }
}
const writer = semanticWriter(call);
const state = (p: Publication) => db.query(`select state from public.analysis_publications where publication_id='${p.publicationId}'`);
const candidate = (analysisId: string) => db.query(`select candidate_publication_id from public.analyses where id='${analysisId}'`);
const analysis = (analysisId: string) => JSON.parse(db.query(`select row_to_json(a) from public.analyses a where id='${analysisId}'`));
const servingFiles = (analysisId: string) => db.query(`set role authenticated;set request.jwt.claims=${quote(JSON.stringify({ org_id: ORG }))};
  select string_agg(path,',' order by path) from public.files where analysis_id='${analysisId}'`).split("\n").at(-1);
async function stage(target: string, input: AnalysisEnvelopeV1, options: PublicationPolicy, requestId: string) {
  const p = await writer.create(owner(target), input, options, requestId);
  const plan = preparePublication(input, p, options.validation);
  const commitment = await writer.installPlan(p, plan);
  for (const chunk of plan.chunks) await writer.writeChunk(p, chunk);
  await writer.freeze(p, commitment);
  return { publication: p, plan, commitment };
}

// ------------------------------------------------- 3. independent validator
// A dedicated SQL login inside the disposable cluster only, holding the
// publication-validator role. The writer's service identity must not be able
// to attest or seal, and this login must not be able to write publication data.
const validatorLogin = "anatomy_validator_test";
const validatorPassword = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
db.query(`create role ${validatorLogin} login password ${quote(validatorPassword)} nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  grant anatomy_publication_validator to ${validatorLogin};`);
const inspect = JSON.parse(db.command("docker", ["inspect", db.container]))[0];
const address = Object.values(inspect.NetworkSettings.Networks as Record<string, { IPAddress: string }>)
  .find(n => /^\d+\.\d+\.\d+\.\d+$/.test(n.IPAddress))!.IPAddress;
function validatorQuery(sqlText: string, credential = validatorPassword, maxBytes = 18 * 1024 * 1024) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn("docker", ["exec", "-i", "-e", "PGPASSWORD", db.container, "psql", "-h", address,
      "-U", validatorLogin, "-d", "postgres", "-X", "-v", "ON_ERROR_STOP=1", "-At"],
      { env: { ...process.env, PGPASSWORD: credential }, stdio: "pipe" });
    let size = 0, exceeded = false; const chunks: Buffer[] = [], errors: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => { size += chunk.length; if (size <= maxBytes) chunks.push(chunk); else { exceeded = true; child.kill(); } });
    child.stderr.on("data", (chunk: Buffer) => { if (errors.length < 8) errors.push(chunk); });
    child.on("error", reject);
    child.on("close", code => {
      if (exceeded) reject(Error("validator response exceeds budget"));
      else if (code !== 0) reject(Error(Buffer.concat(errors).toString().slice(0, 800)));
      else resolve(Buffer.concat(chunks).toString("utf8").trim());
    });
    child.stdin.end(sqlText);
  });
}
const sqlArg = (value: unknown) => value === null ? "null" : typeof value === "number" ? String(value)
  : quote(typeof value === "string" ? value : JSON.stringify(value));
const validatorRpc = async (name: string, args: Record<string, unknown>) => JSON.parse(await validatorQuery(rpcSql(name, args))) as unknown;
const scope = (p: Publication) => ({ organizationId: p.organizationId, analysisId: p.analysisId, publicationId: p.publicationId, attempt: p.attempt });
const reader = scopedPublicationReader(async (sqlText, parameters, maxBytes) =>
  JSON.parse(await validatorQuery(`select coalesce(jsonb_agg(page),'[]') from (${
    sqlText.replace(/\$(\d+)/g, (_, n: string) => sqlArg(parameters[Number(n) - 1]))}) page`, validatorPassword, maxBytes)));
let attestationArgs: Record<string, unknown> | undefined;
const attestor = publicationAttestor(reader, async (name, args) => {
  if (name === "attest_frozen_publication") attestationArgs = structuredClone(args);
  return validatorRpc(name, args);
});
async function attest(target: { publicationId: string; analysisId: string; organizationId: string; attempt: number }) {
  const result = await attestor.validateAndAttest(scope(target as Publication));
  if (result.status !== "attested") throw Error(result.code);
  return result.receipt;
}
const sealArgs = (p: Publication, receipt: AttestationReceipt) => ({
  p_org: p.organizationId, p_analysis: p.analysisId, p_publication: p.publicationId, p_attempt: p.attempt,
  p_attestation: receipt.attestationId, p_prior: receipt.priorPublicationId,
});

// ================================================== §5: managed publication
const requestId = randomUUID();
let publication!: Publication, prepared!: ReturnType<typeof preparePublication>, commitment!: string;
await check("stable request identity creates one managed candidate (§5)", async () => {
  publication = await writer.create(owner(A), durable, policy, requestId);
  assert.equal(publication.state, "staging");
  assert.equal(publication.attempt, 1);
  assert.equal(publication.inputDigest, inputDigest);
  assert.equal(candidate(A), publication.publicationId);
  note("publication", { requestId, publicationId: publication.publicationId, attempt: publication.attempt });
});
await check("expected chunk plan registers all 43 physical families (§5)", () => {
  prepared = preparePublication(durable, publication, policy.validation);
  const manifest = publicationManifest(prepared);
  assert.deepEqual(Object.keys(manifest.counts).sort(), Object.keys(WRITER_TABLES).sort());
  note("plan", { chunkCount: manifest.chunks.length, counts: manifest.counts,
    populated: Object.entries(manifest.counts).filter(([, n]) => n > 0).map(([table, n]) => `${table}=${n}`) });
});
let freezeToken!: string, frozenAt!: string, planDigest!: string;
await check("ordered chunk writes with idempotent retry, conflicting retry rejects (§5/§8)", async () => {
  commitment = await writer.installPlan(publication, prepared);
  for (const chunk of prepared.chunks) {
    assert.equal((await writer.writeChunk(publication, chunk)).duplicate, false);
    // §8: identical retry is safe.
    assert.equal((await writer.writeChunk(publication, chunk)).duplicate, true);
  }
  // §8: conflicting retry and out-of-plan chunk reject. planChunks() returns
  // chunks as a re-iterable iterable, not an array: materialize before indexing.
  const chunks = [...prepared.chunks];
  await assert.rejects(writer.writeChunk(publication, { ...chunks[0], digest: "c".repeat(64) }), /conflicts/);
  await assert.rejects(writer.writeChunk(publication, { ...chunks[0], chunkNo: 999 }), /unexpected chunk/);
  const receipts = JSON.parse(db.query(`select coalesce(jsonb_agg(r),'[]') from (select chunk_no,payload_digest,row_count,byte_count
    from public.analysis_publication_chunks where publication_id='${publication.publicationId}' order by chunk_no) r`));
  assert.equal(receipts.length, chunks.length);
  for (const [i, chunkReceipt] of receipts.entries()) {
    assert.equal(chunkReceipt.chunk_no, i);
    assert.equal(chunkReceipt.payload_digest, chunks[i].digest);
    assert.equal(chunkReceipt.row_count, chunks[i].rows);
    assert.equal(chunkReceipt.byte_count, chunks[i].bytes);
  }
  note("receipts", { chunks: receipts.length, rows: chunks.reduce((sum, c) => sum + c.rows, 0) });
});
await check("freeze commits the plan and envelope digests with a preimage (§5)", async () => {
  const frozen = await writer.freeze(publication, commitment);
  freezeToken = frozen.freezeToken; frozenAt = frozen.frozenAt;
  assert.equal(state(publication), "frozen");
  const row = JSON.parse(db.query(`select row_to_json(a) from public.analysis_publications a where publication_id='${publication.publicationId}'`));
  // The install commitment IS the frozen plan digest (expected_manifest_digest,
  // the digest of the commitment preimage); the freeze token is manifest_digest,
  // derived from the plan digest.
  assert.equal(row.expected_manifest_digest, commitment);
  assert.equal(row.envelope_digest, inputDigest);
  assert.equal(row.manifest_digest, freezeToken);
  planDigest = row.expected_manifest_digest;
  // Exact PostgreSQL JSONB commitment preimage for the frozen plan.
  const preimageHex = db.query(`select encode(convert_to(jsonb_build_array('anatomy.publication.plan.v1',
    organization_id,analysis_id,publication_id,attempt,envelope_digest,expected_manifest)::text,'UTF8'),'hex')
    from public.analysis_publications where publication_id='${publication.publicationId}'`);
  const preimage = Buffer.from(preimageHex, "hex").toString("utf8");
  assert.equal(digest(preimage), planDigest, "plan digest must be the digest of the frozen preimage");
  assert.equal(digest(`anatomy.publication.freeze.v1:${planDigest}`), freezeToken, "freeze token must derive from the plan digest");
  note("freeze", { installCommitmentPlanDigest: commitment, planDigest, freezeToken, frozenAt });
});
await check("post-freeze writes and conflicting freezes are fenced (§8)", async () => {
  await assert.rejects(writer.writeChunk(publication, [...prepared.chunks][0]), /publication fence rejected/);
  await assert.rejects(writer.freeze(publication, "f".repeat(64)), /freeze manifest conflicts/);
});

// ==================================== §6: independent validation and sealing
await check("validator identity is isolated from the writer on both sides (§6)", async () => {
  assert.equal(await validatorQuery("select session_user||':'||pg_has_role(current_user,'anatomy_publication_validator','USAGE')"), `${validatorLogin}:true`);
  assert.equal(db.query("select pg_has_role('service_role','anatomy_publication_validator','MEMBER') or pg_has_role('authenticator','anatomy_publication_validator','MEMBER')"), "f");
  await assert.rejects(validatorQuery("select 1", "wrong-password"), /password authentication failed/);
  // §8: validator credentials cannot write publication data.
  await assert.rejects(validatorQuery("update public.files set skip_detail='rogue'"), /permission denied/);
  await assert.rejects(validatorQuery("update public.analysis_publications set state='sealed'"), /permission denied/);
  await assert.rejects(validatorQuery("delete from public.analysis_publication_attestations"), /permission denied/);
});
await check("writer credentials cannot attest or seal (§8)", async () => {
  // Well-formed 5-arg shape so the failure is the privilege denial itself.
  const args = attestationArgs ?? { p_org: ORG, p_analysis: A, p_publication: publication.publicationId,
    p_attempt: publication.attempt, p_proof: { status: "validated" } };
  await assert.throws(() => db.query(`set role service_role; ${rpcSql("attest_frozen_publication", args)}`), /permission denied/);
  await assert.throws(() => db.query(`set role service_role; ${rpcSql("seal_publication", { p_org: ORG, p_analysis: A, p_publication: publication.publicationId, p_attempt: 1, p_attestation: randomUUID(), p_prior: null })}`), /permission denied/);
  await assert.throws(() => db.query("set role service_role; delete from public.analysis_publication_attestations"), /permission denied/);
  await assert.throws(() => db.query("set role service_role; update public.analysis_publications set expected_manifest_digest=repeat('0',64)"), /permission denied/);
  // The writer's real Data API credential must not attest either.
  const writerKey = db.status.SERVICE_ROLE_KEY;
  const response = await fetch(`${db.status.API_URL}/rest/v1/rpc/attest_frozen_publication`, {
    method: "POST", headers: { apikey: writerKey, authorization: `Bearer ${writerKey}`, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  assert(!response.ok, "the writer's Data API credential must not attest");
});
await check("independent physical validation reconstructs the real envelope (§6)", async () => {
  const result = await validateFrozenPublication(reader, scope(publication));
  if (result.status !== "validated") throw Error(result.code);
  assert.equal(Object.keys(result.physicalCounts).length, 43);
  assert.equal(canonicalJson(result.envelope), canonicalJson(durable), "validator reconstruction must equal the durable envelope");
  assert.equal(result.planDigest, planDigest, "validator plan digest must equal the frozen commitment");
  assert.equal(result.freezeToken, freezeToken);
  note("independentValidation", { physicalCounts: result.physicalCounts });
});
let receipt!: AttestationReceipt;
await check("independent attestation is issued, stored and replayable (§6)", async () => {
  const result = await attestor.validateAndAttest(scope(publication));
  if (result.status !== "attested") throw Error(result.code);
  receipt = result.receipt;
  assert.equal(receipt.priorPublicationId, null, "the first publication has no prior");
  assert(attestationArgs, "attestation arguments were captured");
  // Replay of the identical proof returns the stored attestation.
  assert.deepEqual(await validatorRpc("attest_frozen_publication", attestationArgs), receipt);
  const saved = JSON.parse(db.query(`select row_to_json(a) from public.analysis_publication_attestations a where id='${receipt.attestationId}'`));
  assert.equal(saved.issued_by, validatorLogin);
  assert.equal(saved.validation_result_digest, receipt.validationResultDigest);
  assert.equal(saved.attempt, publication.attempt);
  note("attestation", { attestationId: receipt.attestationId, validationResultDigest: receipt.validationResultDigest, issuedBy: validatorLogin });
});
await check("atomic seal switches the serving pointer (§6/§8)", async () => {
  await attestor.seal(scope(publication), receipt);
  const a = analysis(A);
  assert.equal(a.active_publication_id, publication.publicationId);
  assert.equal(a.candidate_publication_id, null);
  assert.equal(a.status, "complete");
  assert.equal(a.commit_sha, policy.revision);
  assert.equal(a.schema_version, 7);
  assert.equal(state(publication), "sealed");
  assert.equal(servingFiles(A), "src/app.ts,src/lib.ts");
  note("seal", { publicationId: publication.publicationId });
});
await check("sealed candidate is no longer validation-eligible (§7)", async () => {
  assert.equal(await reader.frozen(scope(publication)), null);
  assert.equal(candidate(A), "");
});

// ======================================= §7: serving-loader reconstruction
await check("canonical serving loader reconstructs the ParseResult projection (§7)", async () => {
  const jwtPayload = Buffer.from(JSON.stringify({ role: "authenticated", o: { id: ORG }, exp: Math.floor(Date.now() / 1000) + 120 })).toString("base64url");
  const unsigned = `eyJhbGciOiJIUzI1NiJ9.${jwtPayload}`;
  const token = `${unsigned}.${createHmac("sha256", db.status.JWT_SECRET).update(unsigned).digest("base64url")}`;
  const client = createClient<Database>(db.status.API_URL, db.status.ANON_KEY, { accessToken: async () => token });
  const loaded = await loadStoredAnalysis(client, { id: A, expectedPublicationId: publication.publicationId, label: "batch453-e2e", projects: [], coverage: {} });
  assert.equal(canonicalJson(loaded.result), canonicalJson(durable.base), "compatibility projection must survive the round-trip");
  assert.deepEqual(loaded.result.files.map(f => [f.path, f.exports]), [["src/app.ts", ["delta"]], ["src/lib.ts", ["Point", "add", "ORIGIN"]]]);
  assert.deepEqual(loaded.result.edges.map(e => [e.source, e.target, e.kind]), [["src/app.ts", "src/lib.ts", "call"], ["src/app.ts", "src/lib.ts", "import"]]);
  assert.deepEqual(loaded.modelRoles, {});
  note("servingLoader", { publicationId: publication.publicationId, files: loaded.result.files.length });
});
await check("all 43 families page through the sealed serving RPCs and reconstruct (§7)", async () => {
  const caller = new pg.Client({ connectionString: db.status.DB_URL });
  await caller.connect();
  try {
    await caller.query("set role authenticated");
    await caller.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role: "authenticated", o: { id: ORG } })]);
    const pinned = (await caller.query("select public.read_serving_publication($1,$2) as data", [ORG, A])).rows[0].data;
    // Exact publication, attempt and freeze identity (§7).
    assert.equal(pinned.publicationId, publication.publicationId);
    assert.equal(pinned.attempt, publication.attempt);
    assert.equal(pinned.freezeToken, freezeToken);
    assert.equal(pinned.semanticsStatus, "present");
    assert.equal(pinned.plannerVersion, 1);
    assert.equal(pinned.mappingVersion, 1);
    const expectedPreimage = db.query(`select encode(convert_to(jsonb_build_array('anatomy.publication.plan.v1',
      organization_id,analysis_id,publication_id,attempt,envelope_digest,expected_manifest)::text,'UTF8'),'hex')
      from public.analysis_publications where publication_id='${publication.publicationId}'`);
    assert.equal(Buffer.from(pinned.planPreimage, "utf8").toString("hex"), expectedPreimage, "frozen commitment must survive sealing");
    const catalog = (await caller.query("select family, columns, keys from anatomy_serving_read.catalog()")).rows;
    assert.equal(catalog.length, 43);
    const tables: Record<string, SqlRow[]> = {};
    let count = 0, multipage = 0;
    for (const { family, columns, keys } of catalog) {
      assert.deepEqual(columns, WRITER_TABLES[family].columns);
      assert.deepEqual(keys, pk(family));
      const rows: SqlRow[] = [];
      let after: unknown = null;
      do {
        const data = (await caller.query("select public.read_serving_publication_page($1,$2,$3,$4,$5,$6,$7,$8) as data",
          [ORG, A, pinned.publicationId, pinned.attempt, pinned.freezeToken, family, after === null ? null : JSON.stringify(after), 16])).rows[0].data;
        assert.equal(data.publicationId, pinned.publicationId);
        rows.push(...data.rows);
        if (data.nextCursor) { assert.deepEqual(data.nextCursor, cursorFor(family, data.rows[data.rows.length - 1])); multipage++; }
        after = data.nextCursor;
      } while (after !== null);
      tables[family] = rows;
      count += rows.length;
    }
    assert.equal(count, pinned.rowCount);
    assert(multipage > 0, "at least one family must paginate");
    // The existing reconstruction path only: physical rows -> envelope.
    const reconstructed = reconstructPhysicalEnvelope(tables, { status: "present" });
    assert.equal(canonicalJson(reconstructed.base), canonicalJson(durable.base), "compatibility base must reconstruct exactly");
    const semantics = reconstructed.semantics as unknown as { status: string; facts: SemanticFactsV1 };
    assert.equal(semantics.status, "present");
    assert.equal(canonicalJson(semantics.facts), canonicalJson(originalFacts), "SemanticFacts must reconstruct exactly");
    assert.equal(digest(canonicalJson(reconstructed)), inputDigest, "reconstructed envelope digest must equal the frozen digest");
    // Source identities, ownership and the resolver-backed import survive.
    assert.deepEqual(semantics.facts.sources.map(s => s.id), [APP_SOURCE, LIB_SOURCE]);
    assert.equal(semantics.facts.relations.length, 1);
    assert.equal(semantics.facts.relations[0].id, RELATION_ID);
    note("servingReconstruction", { rowCount: count });
  } finally { await caller.end(); }
});

// ============================================== §8: failure/recovery matrix
// Writer failures ------------------------------------------------------------
await check("failure before candidate creation leaves nothing behind (§8)", async () => {
  const missing = randomUUID();
  await assert.rejects(writer.create(owner(missing), durable, policy, randomUUID()), /create_analysis_publication/);
  assert.equal(db.query(`select count(*) from public.analyses where id='${missing}'`), "0");
});
await check("failure after candidate creation preserves the serving result (§8)", async () => {
  // Completed legacy analysis with no publication history: the legacy file is
  // the serving result and is visible under the publication RLS policy.
  db.query(`update public.analyses set status='complete',stage='store',started_at=now(),finished_at=now(),
    coverage='{}',detected_projects='[]',commit_sha='previous',schema_version=7 where id='${B}'`);
  assert.equal(servingFiles(B), "legacy.ts");
  const legacyBefore = db.query(`select string_agg(path,',' order by path) from public.files where analysis_id='${B}'`);
  const p = await writer.create(owner(B), durable, policy, randomUUID());
  assert.equal(candidate(B), p.publicationId);
  await writer.fail(p, "BATCH453_FAILED");
  assert.equal(state(p), "failed");
  assert.equal(db.query(`select failure_code from public.analysis_publications where publication_id='${p.publicationId}'`), "BATCH453_FAILED");
  assert.equal(candidate(B), "");
  const a = analysis(B);
  // Completed legacy metadata is deliberately preserved on failure; only the
  // candidate pointer is cleared, so the legacy serving result stands.
  assert.equal(a.status, "complete");
  assert.equal(a.error, null);
  assert.equal(a.active_publication_id, null);
  // The legacy serving rows are untouched and no publication data replaced them.
  assert.equal(db.query(`select string_agg(path,',' order by path) from public.files where analysis_id='${B}'`), legacyBefore);
});
await check("incomplete chunk sequence cannot freeze; recovery completes it (§8)", async () => {
  const p = await writer.create(owner(D), durable, policy, randomUUID());
  const plan = preparePublication(durable, p, policy.validation);
  const planCommitment = await writer.installPlan(p, plan);
  const plannedChunks = [...plan.chunks];
  for (const chunk of plannedChunks.slice(0, -1)) await writer.writeChunk(p, chunk);
  await assert.rejects(writer.freeze(p, planCommitment), /missing or conflicting receipts/);
  assert.equal(state(p), "staging");
  for (const chunk of plannedChunks.slice(-1)) await writer.writeChunk(p, chunk);
  await writer.freeze(p, planCommitment);
  assert.equal(state(p), "frozen");
});
await check("freeze without a manifest is rejected (§8)", async () => {
  const p = await writer.create(owner(D), durable, policy, randomUUID());
  await assert.rejects(writer.freeze(p, "a".repeat(64)), /manifest required/);
  await writer.cancel(p);
});

// Publication safety ---------------------------------------------------------
let frozenD!: Publication, recoveryRequestId!: string;
await check("repeated creation with the same request identity recovers the same attempt (§8)", async () => {
  recoveryRequestId = randomUUID();
  let committed: Publication | undefined;
  const dropping = semanticWriter(async (name, args) => {
    const result = await call(name, args);
    if (result.error) throw Error(result.error.message);
    committed = result.data as Publication;
    throw Error("lost response");
  });
  await assert.rejects(dropping.create(owner(D), durable, policy, recoveryRequestId), /lost response/);
  const recovered = await writer.create(owner(D), durable, policy, recoveryRequestId);
  assert.equal(recovered.publicationId, committed!.publicationId);
  assert.deepEqual(await writer.create(owner(D), durable, policy, recoveryRequestId), recovered);
  // Stage and freeze the recovered attempt for the validation-matrix checks.
  const written = await writer.write(recovered, durable, policy.validation);
  await writer.freeze(recovered, written.manifestDigest);
  frozenD = recovered;
  assert.equal(state(recovered), "frozen");
  note("recovery", { requestId: recoveryRequestId, publicationId: recovered.publicationId, attempt: recovered.attempt });
});
await check("different input under the same request identity is rejected (§8)", async () => {
  await assert.rejects(writer.create(owner(D), absentEnvelope(), policy, recoveryRequestId), /conflicting creation retry/);
});
await check("writer credentials cannot attest, seal or mutate commitments (§8)", async () => {
  const args = attestationArgs ?? { p_org: ORG, p_analysis: A, p_publication: publication.publicationId,
    p_attempt: publication.attempt, p_proof: { status: "validated" } };
  await assert.throws(() => db.query(`set role service_role; ${rpcSql("attest_frozen_publication", args)}`), /permission denied/);
  await assert.throws(() => db.query(`set role service_role; ${rpcSql("seal_publication", { p_org: ORG, p_analysis: A, p_publication: publication.publicationId, p_attempt: 1, p_attestation: randomUUID(), p_prior: null })}`), /permission denied/);
  await assert.throws(() => db.query("set role service_role; delete from public.analysis_publication_attestations"), /permission denied/);
  await assert.throws(() => db.query("set role service_role; update public.analysis_publications set expected_manifest_digest=repeat('0',64)"), /permission denied/);
});

// A real sealed prior publication for C, built through the same lifecycle.
await check("prior publication on C seals through the full lifecycle", async () => {
  const priorPolicy = { ...policy, revision: "batch453-e2e-prior" };
  const { publication: prior } = await stage(C, durable, priorPolicy, randomUUID());
  const priorReceipt = await attest(scope(prior));
  await attestor.seal(scope(prior), priorReceipt);
  assert.equal(analysis(C).active_publication_id, prior.publicationId);
  assert.equal(analysis(C).status, "complete");
  assert.equal(analysis(C).commit_sha, priorPolicy.revision);
  assert.equal(servingFiles(C), "src/app.ts,src/lib.ts");
  note("priorPublication", { publicationId: prior.publicationId, attempt: prior.attempt, revision: priorPolicy.revision });
});
const priorId = () => (report.priorPublication as { publicationId: string }).publicationId;
await check("failed replacement preserves the prior serving result (§8)", async () => {
  const p = await writer.create(owner(C), durable, policy, randomUUID());
  const plan = preparePublication(durable, p, policy.validation);
  const planCommitment = await writer.installPlan(p, plan);
  for (const chunk of plan.chunks) await writer.writeChunk(p, chunk);
  await writer.freeze(p, planCommitment);
  await writer.fail(p, "BATCH453_REPLACEMENT_FAILED");
  assert.equal(state(p), "failed");
  const a = analysis(C);
  assert.equal(a.active_publication_id, priorId(), "prior serving result must stay active");
  assert.equal(a.status, "complete");
  assert.equal(a.candidate_publication_id, null);
  assert.equal(servingFiles(C), "src/app.ts,src/lib.ts");
});
await check("cancelled candidate does not replace the serving result (§8)", async () => {
  const p = await writer.create(owner(C), durable, policy, randomUUID());
  const plan = preparePublication(durable, p, policy.validation);
  const planCommitment = await writer.installPlan(p, plan);
  for (const chunk of plan.chunks) await writer.writeChunk(p, chunk);
  await writer.freeze(p, planCommitment);
  await writer.cancel(p);
  await writer.cancel(p);
  assert.equal(state(p), "cancelled");
  const a = analysis(C);
  assert.equal(a.active_publication_id, priorId());
  assert.equal(servingFiles(C), "src/app.ts,src/lib.ts");
});
await check("superseded attested candidate cannot be sealed (§8)", async () => {
  const stale = await writer.create(owner(C), durable, policy, randomUUID());
  const stalePlan = preparePublication(durable, stale, policy.validation);
  const staleCommitment = await writer.installPlan(stale, stalePlan);
  for (const chunk of stalePlan.chunks) await writer.writeChunk(stale, chunk);
  await writer.freeze(stale, staleCommitment);
  const staleReceipt = await attest(scope(stale));
  assert.equal(staleReceipt.priorPublicationId, priorId());
  // A newer candidate supersedes the stale one.
  const current = await writer.create(owner(C), durable, policy, randomUUID());
  assert.equal(state(stale), "superseded");
  await assert.rejects(writer.writeChunk(stale, [...stalePlan.chunks][0]), /publication fence rejected/);
  await assert.rejects(attestor.seal(scope(stale), staleReceipt), /fence rejected/);
  const a = analysis(C);
  assert.equal(a.active_publication_id, priorId(), "superseded candidate cannot displace the serving result");
  assert.equal(servingFiles(C), "src/app.ts,src/lib.ts");
  // The current candidate still seals successfully and cuts over.
  const plan = preparePublication(durable, current, policy.validation);
  const planCommitment = await writer.installPlan(current, plan);
  for (const chunk of plan.chunks) await writer.writeChunk(current, chunk);
  await writer.freeze(current, planCommitment);
  const currentReceipt = await attest(scope(current));
  await attestor.seal(scope(current), currentReceipt);
  assert.equal(analysis(C).active_publication_id, current.publicationId);
  assert.equal(analysis(C).status, "complete");
  note("finalReplacement", { publicationId: current.publicationId, attempt: current.attempt });
});

// Validation and sealing -----------------------------------------------------
await check("physical row mutation is detected by the independent validator (§8)", async () => {
  const p = frozenD, filter = `where publication_id='${p.publicationId}'`;
  // Equal-count semantic mutation.
  const name = db.query(`select name_j from public.semantic_declarations ${filter} and input_ordinal=0`);
  db.query(`update public.semantic_declarations set name_j='"TAMPERED"' ${filter} and input_ordinal=0`);
  try { assert.deepEqual(await validateFrozenPublication(reader, scope(p)), { status: "rejected", code: "envelope-digest-mismatch", scope: scope(p) }); }
  finally { db.query(`update public.semantic_declarations set name_j=${quote(name)} ${filter} and input_ordinal=0`); }
  // Row-count mutation.
  const unitKey = db.query(`select unit_key from public.semantic_assessments ${filter} limit 1`);
  const contextId = db.query(`select context_id from public.semantic_assessments ${filter} limit 1`);
  db.query(`insert into public.semantic_capability_reasons(organization_id,analysis_id,publication_id,context_id,unit_key,capability,ordinal,reason_j)
    values('${ORG}','${p.analysisId}','${p.publicationId}','${contextId}','${unitKey}','declarations',99,'"rogue"')`);
  try { assert.equal((await validateFrozenPublication(reader, scope(p))).status, "rejected"); }
  finally { db.query(`delete from public.semantic_capability_reasons ${filter} and capability='declarations' and ordinal=99`); }
  // Stored header corruption.
  const header = db.query(`select coverage_zero_markers_json from public.analysis_compatibility_metadata ${filter}`);
  db.query(`update public.analysis_compatibility_metadata set coverage_zero_markers_json='{"unexpected":[]}' ${filter}`);
  try { assert.deepEqual(await validateFrozenPublication(reader, scope(p)), { status: "rejected", code: "physical-plan-mismatch", scope: scope(p) }); }
  finally { db.query(`update public.analysis_compatibility_metadata set coverage_zero_markers_json=${quote(header)} ${filter}`); }
  assert.equal((await validateFrozenPublication(reader, scope(p))).status, "validated", "validator must pass again after restoration");
});
await check("commitment mismatch and invalid attestations cannot seal (§8)", async () => {
  const p = frozenD, filter = `where publication_id='${p.publicationId}'`;
  const frozenPlanDigest = db.query(`select expected_manifest_digest from public.analysis_publications ${filter}`);
  const receipt = await attest(scope(p));
  db.query(`update public.analysis_publications set expected_manifest_digest=repeat('0',64) ${filter}`);
  try {
    assert.deepEqual(await validateFrozenPublication(reader, scope(p)), { status: "rejected", code: "invalid-commitment", scope: scope(p) });
    assert.equal((await attestor.validateAndAttest(scope(p))).status, "rejected", "attestation must not be issued against a tampered commitment");
    // The earlier receipt no longer binds the tampered frozen evidence.
    // seal_publication compares the attestation columns against the current row
    // ("seal attestation mismatch") before the deeper proof-binding check
    // ("attestation does not bind current frozen evidence"); both reject.
    await assert.rejects(attestor.seal(scope(p), receipt), /does not bind|seal attestation mismatch/);
  } finally { db.query(`update public.analysis_publications set expected_manifest_digest='${frozenPlanDigest}' ${filter}`); }
  // Invalid attestation identity, attempt and prior.
  await assert.rejects(validatorRpc("seal_publication", { ...sealArgs(p, receipt), p_attestation: randomUUID() }), /attestation mismatch/);
  await assert.rejects(validatorRpc("seal_publication", { ...sealArgs(p, receipt), p_attempt: p.attempt + 1 }), /fence rejected/);
  await assert.rejects(validatorRpc("seal_publication", { ...sealArgs(p, receipt), p_prior: randomUUID() }), /attestation mismatch/);
  // Proof version rebinding conflicts with the stored attestation.
  assert(attestationArgs, "attestation proof arguments are available");
  for (const key of ["plannerVersion", "mappingVersion", "validatorVersion"]) {
    await assert.rejects(validatorRpc("attest_frozen_publication", { ...attestationArgs, p_proof: { ...(attestationArgs.p_proof as Record<string, unknown>), [key]: 2 } }), /conflicting attestation/);
  }
});
await check("error during the analysis update rolls back the preceding seal update (§8)", async () => {
  const p = frozenD, forceReceipt = await attest(scope(p));
  db.query(`alter table public.analyses add constraint disposable_force_rollback check(active_publication_id is distinct from '${p.publicationId}'::uuid)`);
  const original = analysis(D);
  try {
    await assert.rejects(attestor.seal(scope(p), forceReceipt), /disposable_force_rollback/);
    assert.deepEqual(analysis(D), original);
    assert.equal(state(p), "frozen");
  } finally { db.query("alter table public.analyses drop constraint disposable_force_rollback"); }
  // Then the real seal succeeds and switches the pointer atomically.
  await attestor.seal(scope(p), forceReceipt);
  assert.equal(analysis(D).active_publication_id, p.publicationId);
  assert.equal(analysis(D).status, "complete");
  assert.equal(analysis(D).candidate_publication_id, null);
  note("sealD", { publicationId: p.publicationId, attempt: p.attempt });
});

// ------------------------------------------------------------- final report
report.finishedAt = new Date().toISOString();
report.checks = passed;
writeFileSync(path.join(workdir, "e2e-report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`Publication e2e (real producer): ${passed} passed, 0 failed`);
