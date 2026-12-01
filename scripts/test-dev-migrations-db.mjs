// Opt-in real CLI/DB regression. Creates and removes only its own fresh database;
// never migrates the default or existing Phase 7 database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, isAbsolute } from "node:path";

const container = process.env.ANATOMY_TEST_DATABASE_CONTAINER;
if (container !== "supabase_db_supabase-anatomy-phase7-check") {
  throw new Error("Explicit ANATOMY_TEST_DATABASE_CONTAINER=supabase_db_supabase-anatomy-phase7-check required.");
}
const database = `anatomy_dev_startup_${process.pid}`;
const directory = mkdtempSync(join(tmpdir(), "anatomy-dev-migrations-"));
const relativeDirectory = relative(resolve(tmpdir()), resolve(directory));
if (relativeDirectory.startsWith("..") || isAbsolute(relativeDirectory) || !relativeDirectory.startsWith("anatomy-dev-migrations-")) {
  throw new Error("Disposable fixture must remain inside the intended temporary directory.");
}
const migrations = join(directory, "supabase", "migrations");
mkdirSync(migrations, { recursive: true });
writeFileSync(join(directory, "supabase", "config.toml"), 'project_id = "anatomy-dev-migration-check"\n');
const docker = args => execFileSync("docker", args, { encoding: "utf8", windowsHide: true, timeout: 120_000, stdio: ["pipe", "pipe", "pipe"] }).trim();
const sql = query => docker(["exec", container, "psql", "-X", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-Atc", query]);
const migrate = () => docker(["run", "--rm", "--network", "anatomy-phase7-check-network",
  "--mount", `type=bind,source=${directory},target=/work`, "--entrypoint", "supabase",
  "anatomy-phase7-check-bootstrap", "migration", "up", "--db-url",
  `postgresql://postgres:postgres@${container}:5432/${database}?sslmode=disable`, "--workdir", "/work", "--yes"]);
let created = false;
try {
  docker(["exec", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `create database ${database}`]);
  created = true;
  writeFileSync(join(migrations, "20260101000000_initial.sql"), "create table public.dev_sentinel(id int primary key, value text); insert into public.dev_sentinel values (1, 'preserved');");
  migrate();
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations"), "1");
  console.log("PASS fresh database applies pending migration");
  writeFileSync(join(migrations, "20260102000000_update.sql"), "alter table public.dev_sentinel add column active boolean default true; insert into public.dev_sentinel(id,value) values (2,'new');");
  migrate();
  assert.equal(sql("select value from public.dev_sentinel where id=1 and active"), "preserved");
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations"), "2");
  console.log("PASS next startup applies new migration and preserves old data");
  migrate();
  assert.equal(sql("select count(*) from public.dev_sentinel"), "2");
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations"), "2");
  console.log("PASS repeated startup is a no-op");
  const retryFile = join(migrations, "20260103000000_retry.sql");
  writeFileSync(retryFile, "create table public.dev_rollback(id int); select 1/0;");
  assert.throws(migrate);
  assert.equal(sql("select to_regclass('public.dev_rollback') is null"), "t");
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations"), "2");
  assert.equal(sql("select value from public.dev_sentinel where id=1"), "preserved");
  console.log("PASS failed migration rolls back schema/history and preserves data");
  writeFileSync(retryFile, "create table public.dev_rollback(id int);");
  migrate();
  assert.equal(sql("select count(*) from supabase_migrations.schema_migrations"), "3");
  console.log("PASS corrected migration recovers on next startup");
  console.log("VERDICT: PASS — 5 real migration lifecycle checks");
} finally {
  if (created) docker(["exec", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", `drop database ${database} with (force)`]);
  rmSync(directory, { recursive: true, force: true });
}
