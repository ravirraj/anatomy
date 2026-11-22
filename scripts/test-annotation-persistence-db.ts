import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { closeAnnotationWriter, persistAnnotationRole, probeAnnotationWriter } from "../lib/db/annotation-writer.ts";
import { MODEL_ROLES } from "../lib/roles.ts";
import type { Publication } from "../lib/semantic/writer.ts";
import { sqlLiteral as quote, type disposableWriterDb } from "./semantic-writer-db-support.ts";

export async function checkAnnotationPersistenceDb(
  db: ReturnType<typeof disposableWriterDb>,
  current: Publication,
  migration: string,
  replacement: () => Promise<{ next: Publication; seal: string }>,
) {
  const { organizationId: org, analysisId: analysis, publicationId: publication } = current;
  const file = (publicationId: string, path: string) => db.query(
    `select id from public.files where publication_id=${quote(publicationId)} and path=${quote(path)}`);
  const target = { organizationId: org, analysisId: analysis, publicationId: publication, fileId: file(publication, "b.ts") };
  assert.match(target.fileId, /^[0-9a-f-]{36}$/);
  const signature = "public.persist_analysis_file_model_role(text,uuid,uuid,uuid,text)";
  const fixedSql = "select public.persist_analysis_file_model_role($1,$2,$3,$4,$5) as role";
  const args = [org, analysis, publication, target.fileId];
  const tuple = (values: string[]) => values.map(quote).join(",");
  const table = "public.analysis_file_model_roles";
  const relation = `organization_id=${quote(org)} and analysis_id=${quote(analysis)}`;
  const member = (orgId = org) => `set role authenticated; set request.jwt.claims=${quote(JSON.stringify({ o: { id: orgId } }))};`;
  const visible = (orgId = org) => db.query(`${member(orgId)} select count(role) from ${table} where ${relation}`).split("\n").at(-1);
  const evidence = () => db.query(`select concat_ws(':', p.envelope_digest,p.manifest_digest,p.expected_manifest_digest,
    (select md5(to_jsonb(a)::text) from public.analysis_publication_attestations a where a.publication_id=p.publication_id),
    (select md5(string_agg(to_jsonb(r)::text,',' order by r.id)) from public.file_roles r
      join public.files f on f.id=r.file_id where f.publication_id=p.publication_id))
    from public.analysis_publications p where p.publication_id=${quote(publication)}`);
  const legacy = db.query(`insert into public.file_roles(organization_id,file_id,role,source)
    select organization_id,id,'util','model' from public.files where path='legacy.ts' and publication_id is null returning id`);
  assert(legacy);
  const rolesBefore = db.query("select md5(string_agg(to_jsonb(r)::text,',' order by r.id)) from public.file_roles r");
  const evidenceBefore = evidence();
  let passed = 0;
  async function check(name: string, body: () => unknown) {
    await body(); passed++;
    console.log("PASS annotation DB " + name);
  }
  await check("populated 4B.5.4D upgrade preserves prior roles and attestation without backfill", () => {
    db.query(`begin;${migration}\ncommit; notify pgrst,'reload schema';`);
    assert.equal(db.query(`select count(*) from ${table}`), "0");
    assert.equal(db.query("select md5(string_agg(to_jsonb(r)::text,',' order by r.id)) from public.file_roles r"), rolesBefore);
    assert.equal(evidence(), evidenceBefore);
  });
  await check("role catalog, composite ownership, sentinel, missing file and exact file cascade", () => {
    const constraints = db.query(`select pg_get_constraintdef(oid) from pg_constraint where conrelid='${table}'::regclass`);
    assert.match(constraints, /FOREIGN KEY \(file_id, organization_id, analysis_id, publication_id\) REFERENCES files\(id, organization_id, analysis_id, publication_key\) ON DELETE CASCADE/);
    assert.deepEqual([...constraints.matchAll(/'([a-z]+)'::text/g)].map(match => match[1]).sort(), [...MODEL_ROLES].sort());
    const insert = (values: string[]) => `insert into ${table} (organization_id,analysis_id,publication_id,file_id,role) values (${tuple(values)});`;
    for (const values of [
      ["other", analysis, publication, target.fileId], [org, randomUUID(), publication, target.fileId],
      [org, analysis, randomUUID(), target.fileId], [org, analysis, publication, randomUUID()],
    ]) assert.throws(() => db.query(insert([...values, "util"])), /foreign key constraint/);
    assert.throws(() => db.query(insert([org, analysis, "00000000-0000-0000-0000-000000000000", target.fileId, "util"])), /check constraint/);
    assert.throws(() => db.query(insert([...args, "controller"])), /check constraint/);
    assert.match(db.query(`begin;${insert([...args, "util"])}
      delete from public.files where id=${quote(target.fileId)}; select count(*) from ${table}; rollback;`), /\n0\n/);
  });

  const password = randomBytes(32).toString("hex");
  const login = "anatomy_annotation_writer_login";
  db.query(`create role ${login} login password ${quote(password)} nosuperuser nocreaterole nocreatedb noreplication nobypassrls;
    grant anatomy_annotation_writer to ${login};`);
  process.env.ANATOMY_ANNOTATION_DATABASE_URL = `postgresql://${login}:${password}@127.0.0.1:58322/postgres`;
  delete process.env.ANATOMY_ANNOTATION_DATABASE_CA;
  const writer = new pg.Client({ connectionString: process.env.ANATOMY_ANNOTATION_DATABASE_URL, application_name: "annotation-race-writer" });
  const sealer = new pg.Client({ connectionString: db.status.DB_URL, application_name: "annotation-race-sealer", statement_timeout: 5000 });
  try {
    await writer.connect();
    await sealer.connect();
    await check("real writer login and restricted function owner with denied direct access", async () => {
      assert.deepEqual(await probeAnnotationWriter(), { identity: login, tls: false });
      assert.equal(db.query(`select p.prosecdef and p.proconfig @> array['search_path=""']
        and r.rolname='anatomy_annotation_executor' and not(r.rolsuper or r.rolcanlogin or r.rolbypassrls)
        from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid='${signature}'::regprocedure`), "t");
      for (const role of ["anon", "authenticated", "service_role", "authenticator", "anatomy_publication_validator"])
        assert.equal(db.query(`select has_function_privilege(${quote(role)},${quote(signature)},'EXECUTE')`), "f");
      for (const role of ["anon", "authenticated", "service_role"])
        assert.throws(() => db.query(`set role ${role}; select public.persist_analysis_file_model_role(${tuple([...args,"util"])});`), /permission denied/);
      const executorMutation = await sealer.query(`select with_check from pg_policies where schemaname='public'
        and tablename='analyses' and policyname='annotation_executor_lock'`);
      assert.equal(executorMutation.rows[0]?.with_check, "false");
      for (const sql of ["set role service_role", "set role anatomy_publication_validator", "set role anatomy_annotation_executor",
        `select * from ${table}`, `delete from ${table}`, `update ${table} set role='util'`,
        `insert into ${table} default values`, "select * from auth.users",
        "select * from public.analysis_publication_attestations", "update public.analysis_publications set state=state"])
        await assert.rejects(writer.query(sql), { code: "42501" });
    });
    await check("concurrent first writes and exact and conflicting retries return the stored winner", async () => {
      const [a, b] = await Promise.all([persistAnnotationRole(target, "util"), persistAnnotationRole(target, "hook")]);
      assert.equal(a, b);
      assert.equal(await persistAnnotationRole(target, a), a);
      assert.equal(await persistAnnotationRole(target, a === "hook" ? "util" : "hook"), a);
      assert.equal(visible(), "1");
      assert.equal(visible("other"), "0");
      assert.equal(evidence(), evidenceBefore);
    });
    await check("authenticated projection only and anonymous reads and direct writes denied", () => {
      assert.throws(() => db.query(`set role anon; select role from ${table}`), /permission denied/);
      for (const sql of [`select created_at from ${table}`, `insert into ${table} default values`,
        `update ${table} set role='util'`, `delete from ${table}`])
        assert.throws(() => db.query(member() + sql), /permission denied/);
    });
    await check("ineligible, missing and non-complete or unsealed targets cannot persist", async () => {
      for (const path of ["a.ts", "bad.ts"]) await assert.rejects(persistAnnotationRole({ ...target, fileId: file(publication, path) }, "util"));
      await assert.rejects(persistAnnotationRole({ ...target, fileId: randomUUID() }, "util"));
      await assert.rejects(persistAnnotationRole({ ...target, organizationId: "other" }, "util"));
      const incomplete = db.query(`select id from public.analyses where organization_id=${quote(org)} and status <> 'complete' limit 1`);
      assert.match(incomplete, /^[0-9a-f-]{36}$/);
      await assert.rejects(persistAnnotationRole({ ...target, analysisId: incomplete }, "util"));
      const sealedAt = db.query(`select sealed_at from public.analysis_publications where publication_id=${quote(publication)}`);
      db.query(`update public.analysis_publications set state='frozen',sealed_at=null where publication_id=${quote(publication)}`);
      try {
        assert.equal(visible(), "0");
        await assert.rejects(persistAnnotationRole(target, "util"));
      } finally {
        db.query(`update public.analysis_publications set state='sealed',sealed_at=${quote(sealedAt)} where publication_id=${quote(publication)}`);
      }
    });

    const { next, seal } = await replacement();
    const nextFile = file(next.publicationId, "b.ts");
    await check("frozen candidate rows and foreign-publication files are inaccessible", async () => {
      await assert.rejects(persistAnnotationRole({ ...target, publicationId: next.publicationId, fileId: nextFile }, "util"));
      await assert.rejects(persistAnnotationRole({ ...target, fileId: nextFile }, "util"));
      const hidden = db.query(`begin; insert into ${table} (organization_id,analysis_id,publication_id,file_id,role)
        values (${tuple([org, analysis, next.publicationId, nextFile, "hook"])}); ${member()}
        select count(role) from ${table} where publication_id=${quote(next.publicationId)}; rollback;`);
      assert.match(hidden, /\n0\n/);
    });
    await check("both lock orders enforce exact publication binding across real sealing", async () => {
      async function waitForLock(applicationName: string) {
        for (let i = 0; i < 25; i++) {
          if (db.query(`select exists(select 1 from pg_stat_activity where application_name=${quote(applicationName)} and wait_event_type='Lock')`) === "t") return;
          await delay(20);
        }
        throw Error("expected publication lock wait");
      }
      db.query(`delete from ${table} where publication_id=${quote(publication)}`);
      assert.equal(visible(), "0");
      await writer.query("begin");
      const written = await writer.query(fixedSql, [...args, "util"]);
      assert.equal(written.rows[0]?.role, "util");
      await sealer.query("begin");
      const cutover = sealer.query(seal);
      void cutover.catch(() => {});
      await waitForLock("annotation-race-sealer");
      await writer.query("commit");
      await cutover;
      assert.equal(visible(), "1");
      const rejected = assert.rejects(persistAnnotationRole(target, "hook"), /could not be persisted/);
      void rejected.catch(() => {});
      await waitForLock("anatomy-annotation-writer");
      await sealer.query("commit");
      await rejected;
      assert.equal(visible(), "0");
      assert.equal(db.query(`select count(*) from ${table} where publication_id=${quote(publication)}`), "1");
      assert.equal(await persistAnnotationRole({ ...target, publicationId: next.publicationId, fileId: nextFile }, "service"), "service");
      assert.equal(visible(), "1");
      assert.equal(evidence(), evidenceBefore);
    });
  } finally {
    await Promise.all([writer.end(), sealer.end(), closeAnnotationWriter()]);
    delete process.env.ANATOMY_ANNOTATION_DATABASE_URL;
    db.query(`drop role ${login};`);
  }
  console.log(`Annotation persistence database: ${passed} passed, 0 failed`);
}
