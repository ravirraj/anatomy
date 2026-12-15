import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile, chown } from "node:fs/promises";
import { promisify } from "node:util";
import { Client } from "pg";
import { forwardPort } from "./forward-port.mjs";

const exec = promisify(execFile);
const { DOCKER_PROJECT, CLERK_PUBLISHABLE_KEY, API_PORT, DATABASE_PORT } = process.env;
const project = `supabase-${DOCKER_PROJECT}`;
const network = `${DOCKER_PROJECT}-network`;
const databaseHost = `supabase_db_${project}`;
const gatewayHost = `supabase_kong_${project}`;
const login = "anatomy_publication_validator_login";

async function cli(...args) {
  try {
    const { stdout } = await exec("supabase", [...args, "--network-id", network], {
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    // CLI status and start output can include API and database credentials.
    const detail = String(error.stderr ?? "").split("\n").slice(-12)
      .join("\n").replace(/(postgres(?:ql)?:\/\/)[^\s]+/gi, "$1[redacted]");
    throw new Error(`Supabase ${args.slice(0, 2).join(" ")} failed.\n${detail}`);
  }
}

async function configureProject() {
  const clerkDomain = Buffer.from(CLERK_PUBLISHABLE_KEY.replace(/^pk_test_/, ""), "base64")
    .toString("utf8").replace(/\$$/, "");
  if (!CLERK_PUBLISHABLE_KEY.startsWith("pk_test_") ||
      !/^[a-z0-9-]+\.clerk\.accounts\.dev$/.test(clerkDomain)) {
    throw new Error("Use a Clerk development publishable key for a clerk.accounts.dev instance.");
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,30}$/.test(DOCKER_PROJECT) ||
      [API_PORT, DATABASE_PORT].some((port) => !/^\d{4,5}$/.test(port) ||
        Number(port) > 65535 || [54320, 54321, 54322, 58321, 58322].includes(Number(port))) ||
      API_PORT === DATABASE_PORT) {
    throw new Error("Use a short Compose project name and distinct ports outside the existing Supabase stacks.");
  }
  const original = await readFile("supabase/config.toml", "utf8");
  const config = original
    .replace(/^project_id = .*$/m, `project_id = "${project}"`)
    .replace(/^port = 54321$/m, `port = ${API_PORT}`)
    .replace(/^port = 54322$/m, `port = ${DATABASE_PORT}`)
    .replace(/^domain = ".*clerk\.accounts\.dev"$/m, `domain = "${clerkDomain}"`);
  await writeFile("supabase/config.toml", config);
}

async function validatorCredential(adminUrl) {
  const file = "/runtime/validator-password";
  const provided = process.env.ANATOMY_PUBLICATION_VALIDATOR_PASSWORD?.trim();
  const initialPassword = provided || randomBytes(32).toString("hex");
  try {
    await writeFile(file, initialPassword, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  let password = (await readFile(file, "utf8")).trim();
  const admin = new Client({ connectionString: adminUrl.href });
  await admin.connect();
  try {
    await admin.query("begin");
    await admin.query("select pg_advisory_xact_lock(734906625)");
    const role = await admin.query("select 1 from pg_roles where rolname = $1", [login]);
    if (role.rowCount === 0) {
      await admin.query(`CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`);
      await admin.query(`GRANT anatomy_publication_validator TO ${login}`);
      const { rows } = await admin.query("select format('ALTER ROLE %I PASSWORD %L', $1::text, $2::text) as sql", [login, password]);
      await admin.query(rows[0].sql);
    }
    await admin.query("commit");
  } finally {
    await admin.end();
  }
  const url = new URL(adminUrl);
  url.username = login;
  url.password = password;
  let validator = new Client({ connectionString: url.href });
  try {
    await validator.connect();
  } catch (error) {
    if (!provided || provided === password) throw error;
    url.password = provided;
    validator = new Client({ connectionString: url.href });
    await validator.connect();
    await writeFile(file, provided, { mode: 0o600 });
    password = provided;
  }
  try {
    const { rows: [role] } = await validator.query(`
      select r.rolcanlogin and r.rolinherit and
        not (r.rolsuper or r.rolbypassrls or r.rolcreatedb or r.rolcreaterole or r.rolreplication) and
        pg_has_role(r.oid, 'anatomy_publication_validator', 'USAGE') and
        not exists (select 1 from pg_roles other where other.rolname not in
          (session_user, 'anatomy_publication_validator') and pg_has_role(r.oid, other.oid, 'MEMBER')) and
        has_function_privilege(r.oid, 'public.seal_publication(text,uuid,uuid,bigint,uuid,uuid)', 'EXECUTE') and
        not has_function_privilege(r.oid, 'public.claim_managed_ingestion(uuid)', 'EXECUTE') as restricted
      from pg_roles r where r.rolname = session_user and current_user = session_user
    `);
    if (!role?.restricted) throw new Error("The local validator does not have the expected restricted identity.");
  } finally {
    await validator.end();
  }
  return url.href;
}

await configureProject();
switch (process.argv[2]) {
  case "stop":
    await cli("stop");
    console.log("Stopped the Docker development Supabase project. Its data volume was retained.");
    break;
  case undefined: {
    const databaseProxy = await forwardPort(DATABASE_PORT, databaseHost, 5432);
    const apiProxy = await forwardPort(API_PORT, gatewayHost, 8000);
    try {
      console.log(`Starting isolated Supabase project ${project}.`);
      await cli("start", "--exclude", "studio,postgres-meta,mailpit,imgproxy,edge-runtime,logflare,vector,supavisor");
      const status = JSON.parse(await cli("status", "--output", "json"));
      const adminUrl = new URL(status.DB_URL);
      adminUrl.hostname = databaseHost;
      adminUrl.port = "5432";
      await cli("migration", "up", "--local", "--yes");
      const runtime = {
        NEXT_PUBLIC_SUPABASE_URL: `http://localhost:${API_PORT}`,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
        ANATOMY_SUPABASE_INTERNAL_URL: `http://${gatewayHost}:8000`,
        SUPABASE_SECRET_KEY: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY,
        ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL: await validatorCredential(adminUrl),
      };
      const response = await fetch(`${runtime.ANATOMY_SUPABASE_INTERNAL_URL}/rest/v1/`, {
        headers: { apikey: runtime.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`Supabase REST readiness returned HTTP ${response.status}.`);
      const temporary = `/runtime/app-${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(runtime), { mode: 0o600 });
      await chown(temporary, 1000, 1000);
      await rename(temporary, "/runtime/app.json");
      console.log("Supabase migrations, REST readiness, and restricted validator authentication verified.");
    } finally {
      databaseProxy.close();
      apiProxy.close();
    }
    break;
  }
  default:
    throw new Error("Expected no argument (start) or stop.");
}
