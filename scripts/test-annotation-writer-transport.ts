import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import pg from "pg";
import { closeAnnotationWriter, persistAnnotationRole, probeAnnotationWriter } from "../lib/db/annotation-writer.ts";
import type { ModelRole } from "../lib/roles.ts";

const urlKey = "ANATOMY_ANNOTATION_DATABASE_URL";
const caKey = "ANATOMY_ANNOTATION_DATABASE_CA";
const user = "anatomy_annotation_writer_login";
const secret = "synthetic-credential";
const valid = `postgresql://${user}:${secret}@127.0.0.1/postgres`;
const failure = /Annotation database connection or identity verification failed/;
let count = 0;
function pass(name: string) { count++; console.log(`PASS ${name}`); }

delete process.env[urlKey];
delete process.env[caKey];
await assert.rejects(probeAnnotationWriter, /not configured/);
pass("missing dedicated credentials fail closed");

for (const value of [`${valid}?sslmode=disable`, valid.replace(user, "service_role"), valid.replace(user, "postgres"),
  valid.replace("postgresql:", "https:"), valid.replace(`:${secret}`, ""), `${valid}#fragment`]) {
  process.env[urlKey] = value;
  await assert.rejects(probeAnnotationWriter, /configuration is invalid/);
}
pass("rejects alternate roles and connection options, including TLS overrides");

const child = spawnSync(process.execPath, ["--input-type=module", "-e", "await import('./lib/db/annotation-writer.ts')"], { encoding: "utf8" });
assert.notEqual(child.status, 0);
assert.match(child.stderr, /cannot be imported from a Client Component/);
pass("server-only marker rejects an import outside the server condition");

const originalQuery = pg.Pool.prototype.query;
try {
  let options: pg.PoolConfig | undefined;
  Object.defineProperty(pg.Pool.prototype, "query", {
    configurable: true, writable: true,
    value: function (this: pg.Pool & { options: pg.PoolConfig }, _sql: string, parameters: string[]) {
      options = this.options;
      assert.deepEqual(parameters, [user, "anatomy_annotation_writer"]);
      return Promise.resolve({ rows: [{ identity: user, isolated: true, tls: true }] });
    },
  });
  process.env[urlKey] = valid.replace("127.0.0.1", "db.example.invalid");
  process.env[caKey] = "test-ca";
  assert.deepEqual(await probeAnnotationWriter(), { identity: user, tls: true });
  assert.deepEqual(options?.ssl, { rejectUnauthorized: true, ca: "test-ca" });
  assert.deepEqual([options?.max, options?.connectionTimeoutMillis, options?.statement_timeout, options?.query_timeout], [2, 3000, 3000, 4000]);
  await closeAnnotationWriter();
  pass("nonlocal TLS verifies certificates and pool and timeout options are bounded");

  Object.defineProperty(pg.Pool.prototype, "query", { value: () => Promise.reject(new Error(valid)) });
  await assert.rejects(probeAnnotationWriter, error => error instanceof Error && failure.test(error.message) && !error.message.includes(secret) && !error.cause);
  pass("driver errors return a sanitized failure");
  const target = { organizationId: "org", analysisId: "analysis", publicationId: "publication", fileId: "file" };
  await assert.rejects(persistAnnotationRole(target, "controller" as ModelRole), /Invalid annotation/);
  let rows: { role: string }[] = [{ role: "hook" }];
  Object.defineProperty(pg.Pool.prototype, "query", {
    value: (sql: string, parameters: string[]) => {
      assert.match(sql, /^select public\.persist_analysis_file_model_role\(\$1::text, \$2::uuid, \$3::uuid, \$4::uuid, \$5::text\) as role$/);
      assert.deepEqual(parameters, ["org", "analysis", "publication", "file", "util"]);
      return Promise.resolve({ rows });
    },
  });
  assert.equal(await persistAnnotationRole(target, "util"), "hook");
  pass("fixed parameterized write returns the stored winner");
  for (const invalid of [[], [{ role: "controller" }], [{ role: "hook" }, { role: "util" }]]) {
    rows = invalid;
    await assert.rejects(persistAnnotationRole(target, "util"), /could not be persisted/);
  }
  pass("persistence rejects invalid inputs and malformed database outcomes");
} finally {
  pg.Pool.prototype.query = originalQuery;
  await closeAnnotationWriter();
}

const sockets = new Set<Socket>();
let maximum = 0;
const server = createServer(socket => {
  sockets.add(socket);
  maximum = Math.max(maximum, sockets.size);
  socket.on("close", () => sockets.delete(socket));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert(address && typeof address !== "string");
delete process.env[caKey];
process.env[urlKey] = valid.replace("127.0.0.1", `127.0.0.1:${address.port}`);
try {
  const started = performance.now();
  const attempts = Array.from({ length: 2 }, () => assert.rejects(probeAnnotationWriter, failure));
  await Promise.all(Array.from({ length: 2 }, () => assert.rejects(probeAnnotationWriter, /is busy/)));
  await Promise.all(attempts);
  assert(performance.now() - started < 6_000, "stalled connections must time out");
  assert.equal(maximum, 2);
  pass("real TCP stalls hit the acquire timeout and never exceed two active connections");
} finally {
  await closeAnnotationWriter();
  for (const socket of sockets) socket.destroy();
  server.close();
  await once(server, "close");
}

let sslRequest: Buffer | undefined;
const noTls = createServer(socket => {
  socket.once("data", request => { sslRequest = request; socket.end("N"); });
});
noTls.listen(0, "127.0.0.1");
await once(noTls, "listening");
const noTlsAddress = noTls.address();
assert(noTlsAddress && typeof noTlsAddress !== "string");
process.env[urlKey] = valid.replace("127.0.0.1", `127.0.0.1:${noTlsAddress.port}`);
process.env[caKey] = "test-ca";
try {
  await assert.rejects(probeAnnotationWriter, failure);
  assert.equal(sslRequest?.toString("hex"), "0000000804d2162f");
  pass("TLS negotiation rejects a server that refuses encryption");
} finally {
  await closeAnnotationWriter();
  noTls.close();
  await once(noTls, "close");
}
console.log(`Annotation writer transport: ${count} passed, 0 failed`);
