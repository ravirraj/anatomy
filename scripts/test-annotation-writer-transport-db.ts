import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { closeAnnotationWriter, probeAnnotationWriter } from "../lib/db/annotation-writer.ts";
import { disposableWriterDb, sqlLiteral } from "./semantic-writer-db-support.ts";

assert.equal(process.argv[2], "--workdir");
const db = disposableWriterDb(process.argv[3]);
const login = "anatomy_annotation_writer_login";
const authority = "anatomy_annotation_writer";
const urlKey = "ANATOMY_ANNOTATION_DATABASE_URL";
const password = randomBytes(32).toString("hex");
const connection = (secret: string) => `postgresql://${login}:${secret}@127.0.0.1:58322/postgres`;
const client = new pg.Client({ host: "127.0.0.1", port: 58322, user: login, password, database: "postgres", ssl: false, connectionTimeoutMillis: 3000 });
let passed = 0;
function pass(name: string) { passed++; console.log(`PASS ${name}`); }

// The disposable admin connection receives the generated secret through stdin.
db.query(`create role ${authority} nologin nosuperuser nocreaterole nocreatedb nobypassrls noreplication;
  create role ${login} login inherit nosuperuser nocreaterole nocreatedb nobypassrls noreplication password ${sqlLiteral(password)};
  grant ${authority} to ${login};`);
delete process.env.ANATOMY_ANNOTATION_DATABASE_CA;
try {
  process.env[urlKey] = connection(password);
  assert.deepEqual(await probeAnnotationWriter(), { identity: login, tls: false });
  pass("Node driver authenticates the dedicated login over the isolated loopback endpoint");

  await client.connect();
  const { rows: [identity] } = await client.query(
    "select session_user as login, current_user as effective, pg_has_role($1, 'MEMBER') as writer, pg_has_role($2, 'MEMBER') as service, pg_has_role($3, 'MEMBER') as validator",
    [authority, "service_role", "anatomy_publication_validator"]);
  assert.deepEqual(identity, { login, effective: login, writer: true, service: false, validator: false });
  pass("session and current identity agree with the restricted login");

  const denied = (sql: string) => assert.rejects(client.query(sql), { code: "42501" });
  for (const statement of ["set role service_role", "set role anatomy_publication_validator",
    "update public.analysis_publications set state=state where false",
    "delete from public.analysis_publication_attestations where false",
    "select 1 from public.analysis_publication_attestations where false",
    "select 1 from public.files where false", "delete from public.semantic_sources where false",
    "select 1 from auth.users where false"]) await denied(statement);
  pass("role assumption, publication and attestation mutations, and protected reads are denied");

  db.query(`grant select (id) on public.files to ${authority}`);
  try {
    await assert.rejects(probeAnnotationWriter, /identity verification failed/);
    pass("probe rejects accidental inherited public-table column access");
  } finally {
    db.query(`revoke select (id) on public.files from ${authority}`);
  }

  await closeAnnotationWriter();
  const invalid = randomBytes(16).toString("hex");
  process.env[urlKey] = connection(invalid);
  await assert.rejects(probeAnnotationWriter, error => error instanceof Error
    && error.message === "Annotation database connection or identity verification failed." && !error.cause);
  pass("wrong database password fails with a bounded error");

  await closeAnnotationWriter();
  delete process.env[urlKey];
  await assert.rejects(probeAnnotationWriter, /not configured/);
  pass("closed pool cannot reuse an earlier credential when configuration disappears");
} finally {
  await closeAnnotationWriter();
  await client.end().catch(() => {});
  delete process.env[urlKey];
  db.query(`drop role ${login}; drop role ${authority};`);
}
console.log(`Annotation writer disposable database: ${passed} passed, 0 failed`);
