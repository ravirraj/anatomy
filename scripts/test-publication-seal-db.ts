import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { publicationAttestor, type AttestationReceipt, type ValidatorRpc } from "../lib/semantic/publication-attestation.ts";
import { scopedPublicationReader } from "../lib/semantic/publication-reader.ts";
import { preparePublication, type semanticWriter, type Publication, type PublicationPolicy } from "../lib/semantic/writer.ts";
import type { AnalysisEnvelopeV1 } from "../lib/semantic/types.ts";
import { sqlLiteral as quote, type disposableWriterDb } from "./semantic-writer-db-support.ts";
import { envelope } from "./semantic-test-support.ts";

type Scenario = {
  owner: { organizationId: string; analysisId: string };
  input: AnalysisEnvelopeV1;
  policy: PublicationPolicy;
  writer: ReturnType<typeof semanticWriter>;
  initialAnalysisId: string;
  annotationMigration?: string;
  create(analysisId?: string, requestId?: string): Promise<Publication>;
};

export async function checkPublicationSealDb(db: ReturnType<typeof disposableWriterDb>, scenario: Scenario) {
  const login = "anatomy_validator_test";
  const password = randomBytes(32).toString("hex");
  // Credential exists only inside the disposable cluster and this harness.
  db.query(`create role ${login} login password ${quote(password)} nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
    grant anatomy_publication_validator to ${login};`);
  const inspect = JSON.parse(db.command("docker", ["inspect", db.container]))[0];
  const networks = Object.values(inspect.NetworkSettings.Networks) as { IPAddress: string }[];
  const address = networks.find(n => /^\d+\.\d+\.\d+\.\d+$/.test(n.IPAddress))?.IPAddress;
  assert(address, "disposable PostgreSQL container has no TCP address");
  function validatorQuery(sql: string, credential = password, maxBytes = 18 * 1024 * 1024) {
    return new Promise<string>((resolve, reject) => {
      const child = spawn("docker", ["exec", "-i", "-e", "PGPASSWORD", db.container, "psql", "-h", address!,
        "-U", login, "-d", "postgres", "-X", "-v", "ON_ERROR_STOP=1", "-At"],
      { env: { ...process.env, PGPASSWORD: credential }, stdio: "pipe" });
      let size = 0, exceeded = false;
      const chunks: Buffer[] = [], errors: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= maxBytes) chunks.push(chunk); else { exceeded = true; child.kill(); }
      });
      child.stderr.on("data", (chunk: Buffer) => { if (errors.length < 8) errors.push(chunk); });
      child.on("error", reject);
      child.stdin.on("error", reject);
      child.on("close", code => {
        if (exceeded) reject(Error("validator response exceeds budget"));
        else if (code !== 0) reject(Error(Buffer.concat(errors).toString().slice(0, 800)));
        else resolve(Buffer.concat(chunks).toString("utf8").trim());
      });
      child.stdin.end(sql);
    });
  }
  const sqlArg = (value: unknown) => value === null ? "null" : typeof value === "number" ? String(value)
    : quote(typeof value === "string" ? value : JSON.stringify(value));
  const rpcStatement = (name: string, args: Record<string, unknown>) =>
    `select public.${name}(${Object.entries(args).map(([k, v]) => `${k}=>${sqlArg(v)}`).join(",")});`;
  const rpc: ValidatorRpc = async (name, args) => JSON.parse(await validatorQuery(rpcStatement(name, args)));
  const reader = scopedPublicationReader(async (sql, parameters, maxBytes) => {
    const bound = sql.replace(/\$(\d+)/g, (_, n: string) => sqlArg(parameters[Number(n) - 1]));
    return JSON.parse(await validatorQuery(`select coalesce(jsonb_agg(page),'[]') from (${bound}) page`, password, maxBytes));
  });
  let passed = 0;
  async function check(name: string, body: () => unknown) { await body(); passed++; console.log("PASS seal DB " + name); }
  const { owner, input, writer, create, policy } = scenario;
  const scope = (p: Publication) => ({ organizationId: p.organizationId, analysisId: p.analysisId, publicationId: p.publicationId, attempt: p.attempt });
  const sealArgs = (p: Publication, receipt: AttestationReceipt) => ({
    p_org: p.organizationId, p_analysis: p.analysisId, p_publication: p.publicationId, p_attempt: p.attempt,
    p_attestation: receipt.attestationId, p_prior: receipt.priorPublicationId,
  });
  async function freeze(analysisId = owner.analysisId) {
    const p = await create(analysisId);
    const plan = preparePublication(input, p);
    const commitment = await writer.installPlan(p, plan);
    for (const chunk of plan.chunks) await writer.writeChunk(p, chunk);
    await writer.freeze(p, commitment);
    return p;
  }
  const readServing = () => db.query(`set role authenticated;set request.jwt.claims=${quote(JSON.stringify({ org_id: owner.organizationId }))};
    select string_agg(path,',' order by path) from public.files where analysis_id='${owner.analysisId}'`).split("\n").at(-1);
  const readAnalysis = () => JSON.parse(db.query(`select row_to_json(a) from public.analyses a where id='${owner.analysisId}'`));

  await check("independent login requires its own password and has the validator role", async () => {
    assert.equal(db.query("select count(*) from public.analysis_publication_attestations"), "0");
    await assert.rejects(validatorQuery("select 1", randomBytes(32).toString("hex")), /password authentication failed/);
    assert.equal(await validatorQuery("select session_user||':'||pg_has_role(current_user,'anatomy_publication_validator','USAGE')"), login + ":true");
    assert.equal(db.query("select pg_has_role('service_role','anatomy_publication_validator','MEMBER') or pg_has_role('authenticator','anatomy_publication_validator','MEMBER')"), "f");
    assert.equal(db.query("select relrowsecurity from pg_class where oid='public.analysis_publication_attestations'::regclass"), "t");
    assert.equal(db.query(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
      and p.proname in ('attest_frozen_publication','seal_publication') and p.prosecdef
      and p.proconfig @> array['search_path=""'] and pg_get_userbyid(p.proowner)='postgres'`), "2");
  });
  const p = await freeze();
  let attestationArgs: Record<string, unknown> | undefined;
  const attestor = publicationAttestor(reader, async (name, args) => {
    if (name === "attest_frozen_publication") attestationArgs = args;
    return rpc(name, args);
  });
  await check("failed or unavailable validation makes no attestation", async () => {
    const unavailable = publicationAttestor({ ...reader, async frozen() { throw Error("unavailable"); } }, rpc);
    assert.equal((await unavailable.validateAndAttest(scope(p))).status, "rejected");
    assert.equal((await attestor.validateAndAttest(scope(p), { limits: { rows: 1 } })).status, "rejected");
    const filter = `where publication_id='${p.publicationId}'`;
    const original = db.query(`select coverage_zero_markers_json from public.analysis_compatibility_metadata ${filter}`);
    db.query(`update public.analysis_compatibility_metadata set coverage_zero_markers_json='{"bad":[]}' ${filter}`);
    try { assert.equal((await attestor.validateAndAttest(scope(p))).status, "rejected"); }
    finally { db.query(`update public.analysis_compatibility_metadata set coverage_zero_markers_json=${quote(original)} ${filter}`); }
    assert.equal(attestationArgs, undefined);
    assert.equal(db.query(`select count(*) from public.analysis_publication_attestations ${filter}`), "0");
    assert.equal(readServing(), "legacy.ts");
  });
  let receipt!: AttestationReceipt;
  await check("independent physical read-back issues a bound and replayable attestation", async () => {
    const result = await attestor.validateAndAttest(scope(p));
    if (result.status !== "attested") throw Error(result.code);
    receipt = result.receipt;
    assert.equal(receipt.priorPublicationId, null);
    assert.deepEqual(await rpc("attest_frozen_publication", attestationArgs!), receipt);
    const saved = JSON.parse(db.query(`select row_to_json(a) from public.analysis_publication_attestations a where id='${receipt.attestationId}'`));
    assert.equal(saved.issued_by, login);
    assert.equal(saved.validation_result_digest, receipt.validationResultDigest);
    assert.equal(saved.attempt, p.attempt);
    assert.equal(readServing(), "legacy.ts");
  });
  await check("writer and ordinary clients cannot read, issue or mutate attestations", async () => {
    for (const role of ["service_role", "authenticated", "anon"]) {
      assert.throws(() => db.query(`set role ${role}; ${rpcStatement("attest_frozen_publication", attestationArgs!)}`), /permission denied/);
      assert.throws(() => db.query(`set role ${role}; select * from public.analysis_publication_attestations`), /permission denied/);
    }
    assert.throws(() => db.query("set role service_role; delete from public.analysis_publication_attestations"), /permission denied/);
    assert.throws(() => db.query(`set role service_role; ${rpcStatement("seal_publication",sealArgs(p,receipt))}`), /permission denied/);
    const writerKey = db.status.SERVICE_ROLE_KEY;
    const response = await fetch(`${db.status.API_URL}/rest/v1/rpc/attest_frozen_publication`, {
      method: "POST", headers: { apikey: writerKey, authorization: `Bearer ${writerKey}`, "content-type": "application/json" },
      body: JSON.stringify(attestationArgs),
    });
    assert(!response.ok, "writer's actual Data API credential issued an attestation");
    await assert.rejects(validatorQuery("update public.analysis_publications set state='failed'"), /permission denied/);
    await assert.rejects(validatorQuery("update public.files set skip_detail='rogue'"), /permission denied/);
    await assert.rejects(validatorQuery("delete from public.analysis_publication_attestations"), /permission denied/);
    assert.equal(db.query("select count(*) from pg_policies where policyname='publication_visibility' and permissive='RESTRICTIVE'"), "9");
  });
  await check("conflicting and cross-publication attestations reject without changing serving", async () => {
    const proof = attestationArgs!.p_proof as Record<string, unknown>;
    await assert.rejects(rpc("attest_frozen_publication", { ...attestationArgs, p_proof: { ...proof, mappingVersion: 2 } }), /conflicting attestation/);
    await assert.rejects(rpc("seal_publication", { ...sealArgs(p, receipt), p_attestation: randomUUID() }), /attestation mismatch/);
    await assert.rejects(rpc("seal_publication", { ...sealArgs(p, receipt), p_attempt: p.attempt + 1 }), /fence rejected/);
    await assert.rejects(rpc("seal_publication", { ...sealArgs(p, receipt), p_prior: randomUUID() }), /attestation mismatch/);
    assert.equal(readServing(), "legacy.ts");
  });
  await check("tampered stored digest, frozen token or receipt cannot seal", async () => {
    const f = `where publication_id='${p.publicationId}'`;
    const planDigest = db.query(`select expected_manifest_digest from public.analysis_publications ${f}`);
    const receiptDigest = db.query(`select payload_digest from public.analysis_publication_chunks ${f} and chunk_no=0`);
    for (const [update, undo] of [
      [`update public.analysis_publication_attestations set validation_result_digest=repeat('0',64) ${f}`, `update public.analysis_publication_attestations set validation_result_digest='${receipt.validationResultDigest}' ${f}`],
      [`update public.analysis_publications set expected_manifest_digest=repeat('0',64) ${f}`, `update public.analysis_publications set expected_manifest_digest='${planDigest}' ${f}`],
      [`update public.analysis_publication_chunks set payload_digest=repeat('0',64) ${f} and chunk_no=0`, `update public.analysis_publication_chunks set payload_digest='${receiptDigest}' ${f} and chunk_no=0`],
    ]) {
      const original = readAnalysis(); db.query(update);
      try { await assert.rejects(attestor.seal(scope(p), receipt), /mismatch|commitment/); assert.deepEqual(readAnalysis(), original); }
      finally { db.query(undo); }
    }
  });
  await check("error during the analysis update rolls back the preceding seal update", async () => {
    db.query(`alter table public.analyses add constraint disposable_force_rollback check(active_publication_id is distinct from '${p.publicationId}'::uuid)`);
    const original = readAnalysis();
    try {
      await assert.rejects(attestor.seal(scope(p), receipt), /disposable_force_rollback/);
      assert.deepEqual(readAnalysis(), original);
      assert.equal(db.query(`select state from public.analysis_publications where publication_id='${p.publicationId}'`), "frozen");
    } finally { db.query("alter table public.analyses drop constraint disposable_force_rollback"); }
  });
  let sealed!: Awaited<ReturnType<typeof attestor.seal>>;
  await check("concurrent seal and lost response recover the same result after atomic cutover", async () => {
    const dropping = publicationAttestor(reader, async (name, args) => {
      const data = await rpc(name, args); sealed = data as typeof sealed; throw Error("lost response");
    });
    const outcomes = await Promise.allSettled([dropping.seal(scope(p), receipt), attestor.seal(scope(p), receipt)]);
    assert.equal(outcomes[0].status, "rejected");
    assert.deepEqual(outcomes[1], { status: "fulfilled", value: sealed });
    const a = readAnalysis();
    assert.equal(a.active_publication_id, p.publicationId);
    assert.equal(a.candidate_publication_id, null);
    assert.equal(a.status, "complete");
    assert.equal(a.commit_sha, policy.revision);
    assert.equal(a.schema_version, 7);
    assert.equal(a.coverage.files.skipped, input.base.coverage.files.skipped);
    assert.deepEqual(a.detected_projects, input.base.projects);
    assert.equal(readServing(), "a.ts,b.ts,bad.ts");
  });
  let current = p;
  await check("new publication cuts over while replay of the old seal cannot reactivate it", async () => {
    const replacement = await freeze();
    await assert.rejects(rpc("seal_publication", sealArgs(replacement, receipt)), /attestation mismatch/);
    const result = await attestor.validateAndAttest(scope(replacement));
    if (result.status !== "attested") throw Error(result.code);
    assert.equal(result.receipt.priorPublicationId, p.publicationId);
    assert.equal(readAnalysis().active_publication_id, p.publicationId);
    await attestor.seal(scope(replacement), result.receipt);
    assert.deepEqual(await attestor.seal(scope(p), receipt), sealed);
    assert.equal(readAnalysis().active_publication_id, replacement.publicationId);
    current = replacement;
  });
  const empty = envelope();
  async function initialFrozen() {
    const target = { ...owner, analysisId: scenario.initialAnalysisId };
    const attempt = await writer.create(target, empty, policy, randomUUID());
    const staged = await writer.write(attempt, empty);
    await writer.freeze(attempt, staged.manifestDigest);
    return attempt;
  }
  await check("wrong versions fail before issuance, and a cancelled attested candidate cannot seal", async () => {
    const attempt = await initialFrozen();
    const probe = publicationAttestor(reader, async (name, args) => {
      const proof = args.p_proof as Record<string, unknown>;
      for (const key of ["plannerVersion", "mappingVersion", "validatorVersion"]) {
        await assert.rejects(rpc(name, { ...args, p_proof: { ...proof, [key]: 2 } }), /attestation does not bind/);
      }
      return rpc(name, args);
    });
    const verified = await probe.validateAndAttest(scope(attempt));
    if (verified.status !== "attested") throw Error(verified.code);
    await writer.cancel(attempt);
    await assert.rejects(attestor.seal(scope(attempt), verified.receipt), /fence rejected/);
  });
  await check("turnover at the issuance boundary rejects a stale validation", async () => {
    const attempt = await initialFrozen();
    const racing = publicationAttestor(reader, async (name, args) => {
      await writer.fail(attempt, "VALIDATOR_RACE");
      return rpc(name, args);
    });
    await assert.rejects(racing.validateAndAttest(scope(attempt)), /fence rejected/);
    assert.equal(db.query(`select count(*) from public.analysis_publication_attestations where publication_id='${attempt.publicationId}'`), "0");
  });
  await check("superseded attested candidate cannot displace the serving result", async () => {
    const attempt = await initialFrozen();
    const verified = await attestor.validateAndAttest(scope(attempt));
    if (verified.status !== "attested") throw Error(verified.code);
    await initialFrozen();
    await assert.rejects(attestor.seal(scope(attempt), verified.receipt), /fence rejected/);
    assert.equal(db.query(`select state from public.analysis_publications where publication_id='${attempt.publicationId}'`), "superseded");
  });
  await check("first managed publication completes an analysis with no prior result", async () => {
    const attempt = await initialFrozen();
    const verified = await attestor.validateAndAttest(scope(attempt));
    if (verified.status !== "attested") throw Error(verified.code);
    assert.equal(verified.receipt.priorPublicationId, null);
    await attestor.seal(scope(attempt), verified.receipt);
    assert.equal(db.query(`select status||':'||active_publication_id from public.analyses where id='${attempt.analysisId}'`), "complete:" + attempt.publicationId);
    assert.equal(db.query(`select semantic_digest is null from public.analysis_publications where publication_id='${attempt.publicationId}'`), "t");
  });
  console.log(`Publication seal database: ${passed} passed, 0 failed`);
  if (scenario.annotationMigration) {
    const { checkAnnotationPersistenceDb } = await import("./test-annotation-persistence-db.ts");
    await checkAnnotationPersistenceDb(db, current, scenario.annotationMigration, async () => {
      const next = await freeze();
      const result = await attestor.validateAndAttest(scope(next));
      if (result.status !== "attested") throw Error(result.code);
      return { next, seal: rpcStatement("seal_publication", sealArgs(next, result.receipt)) };
    });
  }
}
