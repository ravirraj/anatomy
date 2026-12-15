import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

// Capture CLI status: it includes credentials and must never be logged.
export async function runSupabase(args) {
  try {
    const { stdout } = await exec("supabase", args, {
      windowsHide: true, timeout: args[0] === "status" ? 15_000 : 600_000, maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    throw new Error(error.code === "ENOENT"
      ? "Supabase CLI is missing. Install the CLI and run supabase start, then retry pnpm dev."
      : "Local Supabase check/migration failed. Start the local stack with supabase start; inspect supabase migration list --local and supabase migration up --local. Development server was not started.");
  }
}

function endpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("Configure a valid NEXT_PUBLIC_SUPABASE_URL before starting development."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL must be an HTTP(S) API origin without credentials.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return { local, identity: `${url.protocol}//${local ? "loopback" : url.hostname}:${url.port}` };
}

export async function prepareNativeDevelopment(env, cli = runSupabase, log = console.log, cwd = process.cwd()) {
  if (env.NODE_ENV === "production") throw new Error("Automatic migrations are only available for local development.");
  const configured = endpoint(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!configured.local) {
    log("Hosted Supabase configured: automatic migrations skipped. Manage hosted migrations explicitly.");
    return;
  }
  if (env.ANATOMY_SUPABASE_INTERNAL_URL &&
      endpoint(env.ANATOMY_SUPABASE_INTERNAL_URL).identity !== configured.identity) {
    throw new Error("Backend and browser Supabase endpoints differ. No local migrations were applied.");
  }
  log("Checking local Supabase and pending migrations…");
  let status;
  try { status = JSON.parse(await cli(["status", "--output", "json", "--workdir", cwd])); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error("Supabase status was invalid. Development server was not started.");
    throw error;
  }
  const actual = endpoint(status?.API_URL);
  if (!actual.local || actual.identity !== configured.identity) {
    throw new Error("Configured Supabase API does not match this checkout's local CLI project. Use matching local configuration; no migrations were applied.");
  }
  // The CLI owns migration history/order and transaction behavior. Never reset,
  // repair history, include out-of-order migrations or target a linked project.
  await cli(["migration", "up", "--local", "--yes", "--workdir", cwd]);
  log("Local migrations are up to date. Starting Anatomy…");
}

export async function prepareDockerDevelopment(run, composeArgs = [], options = {}) {
  const {
    rebuild = false,
    refreshDeps = false,
    imagesExist = async () => false,
  } = options;
  const compose = ["compose", "--env-file", ".env.docker.local", ...composeArgs];

  if (rebuild) {
    // Explicit rebuild: stop old app, rebuild images, run bootstrap, and recreate app.
    await run([...compose, "stop", "anatomy"]);
    await run([...compose, "build"]);
    await run([...compose, "run", "--rm", "--no-deps", "bootstrap"]);
    await run([...compose, "up", "--no-deps", "--force-recreate", "--wait", "-d", "anatomy"]);
    return;
  }

  if (!(await imagesExist())) {
    await run([...compose, "build"]);
  }

  // Always run bootstrap without rebuilding so Supabase and migrations stay current.
  await run([...compose, "run", "--rm", "--no-deps", "bootstrap"]);

  if (refreshDeps) {
    await run([
      ...compose, "run", "--rm", "--no-deps",
      "-e", "ANATOMY_REFRESH_DEPS=1",
      "anatomy",
      "--deps-only",
    ]);
    await run([...compose, "up", "--no-deps", "--force-recreate", "--wait", "-d", "anatomy"]);
    return;
  }

  await run([...compose, "up", "--no-deps", "--wait", "-d", "anatomy"]);
}

export function parseEnvEntries(content) {
  const map = new Map();
  for (const line of content.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (/^[A-Z0-9_]+$/.test(key) && value.length > 0) map.set(key, value);
  }
  return map;
}

function upsertEnvEntries(filePath, entries) {
  const existing = existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
  const lines = existing.split(/\r?\n/);
  const keys = new Set(Object.keys(entries));
  const filtered = lines.filter((line) => !keys.has(line.split("=")[0]?.trim()));
  while (filtered.length > 0 && filtered[filtered.length - 1] === "") filtered.pop();
  for (const [k, v] of Object.entries(entries)) filtered.push(`${k}=${v}`);
  writeFileSync(filePath, filtered.join("\n") + "\n", "utf8");
}

function defaultRunLocalSql(container, sql) {
  return new Promise((resolve, reject) => {
    const child = execFile("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { windowsHide: true }, (error) => {
      if (error) reject(new Error("Failed to provision local PostgreSQL backend roles."));
      else resolve();
    });
    child.stdin?.end(sql);
  });
}

export function sqlLiteral(value) {
  const escaped = String(value).replace(/\\/g, "\\\\").replace(/'/g, "''");
  return escaped.includes("\\") ? `E'${escaped}'` : `'${escaped}'`;
}

async function defaultReadDockerValidatorPassword(cwd, composeArgs = []) {
  try {
    const { stdout } = await exec(
      "docker",
      [
        "compose", "--env-file", ".env.docker.local", ...composeArgs,
        "exec", "-T", "anatomy", "node", "-e",
        "const u=new URL(JSON.parse(require('fs').readFileSync('/runtime/app.json','utf8')).ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL);process.stdout.write(decodeURIComponent(u.password));",
      ],
      { cwd, windowsHide: true },
    );
    const pw = stdout.trim();
    return pw.length > 0 ? pw : null;
  } catch {
    return null;
  }
}

/**
 * Ensures local least-privilege PostgreSQL login credentials exist in gitignored
 * `.env.local` and `.env.docker.local` without rotating existing credentials.
 */
export async function ensureLocalBackendCredentials(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const envLocalPath = path.join(cwd, ".env.local");
  const envDockerPath = path.join(cwd, ".env.docker.local");
  const localMap = existsSync(envLocalPath) ? parseEnvEntries(readFileSync(envLocalPath, "utf8")) : new Map();
  const dockerMap = existsSync(envDockerPath) ? parseEnvEntries(readFileSync(envDockerPath, "utf8")) : new Map();

  const dbPort = options.dbPort
    ?? process.env.ANATOMY_DATABASE_PORT
    ?? dockerMap.get("ANATOMY_DATABASE_PORT")
    ?? localMap.get("ANATOMY_DATABASE_PORT")
    ?? "55422";
  const dbContainer = options.dbContainer
    ?? process.env.ANATOMY_SUPABASE_DB_CONTAINER
    ?? dockerMap.get("ANATOMY_SUPABASE_DB_CONTAINER")
    ?? localMap.get("ANATOMY_SUPABASE_DB_CONTAINER")
    ?? "supabase_db_supabase-anatomy-docker";
  const runSql = options.runSql ?? ((sql) => defaultRunLocalSql(dbContainer, sql));
  const readDockerValidatorPassword = options.readDockerValidatorPassword
    ?? (() => defaultReadDockerValidatorPassword(cwd, options.composeArgs ?? []));

  const needValidator = !localMap.has("ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL");
  const needLocalEmbedding = !localMap.has("ANATOMY_EMBEDDING_DATABASE_URL");
  const needDockerEmbedding = !dockerMap.has("ANATOMY_EMBEDDING_DATABASE_URL");

  if (!needValidator && !needLocalEmbedding && !needDockerEmbedding) {
    return { updated: false };
  }

  const sqlParts = [];
  const localUpdates = {};
  const dockerUpdates = {};

  const buildPostgresUrl = (role, password, host) => {
    const url = new URL(`postgres://${host}:${dbPort}/postgres`);
    url.username = role;
    url.password = password;
    return url.toString();
  };

  if (needValidator) {
    const dockerValPw = await readDockerValidatorPassword();
    if (dockerValPw) {
      // Adopt Docker bootstrap's authoritative password without rotating it in Postgres.
      localUpdates.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL = buildPostgresUrl("anatomy_publication_validator_login", dockerValPw, "127.0.0.1");
    } else {
      const valPw = randomBytes(24).toString("hex");
      sqlParts.push(
        `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anatomy_publication_validator_login') THEN CREATE ROLE anatomy_publication_validator_login LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; END IF; END $$;`,
        `GRANT anatomy_publication_validator TO anatomy_publication_validator_login;`,
        `ALTER ROLE anatomy_publication_validator_login WITH PASSWORD ${sqlLiteral(valPw)};`,
      );
      localUpdates.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL = buildPostgresUrl("anatomy_publication_validator_login", valPw, "127.0.0.1");
    }
  }

  if (needLocalEmbedding || needDockerEmbedding) {
    let embPw;
    const existingEmb = localMap.get("ANATOMY_EMBEDDING_DATABASE_URL") || dockerMap.get("ANATOMY_EMBEDDING_DATABASE_URL");
    if (existingEmb !== undefined) {
      let parsed;
      try { parsed = new URL(existingEmb); } catch {
        throw new Error("Existing ANATOMY_EMBEDDING_DATABASE_URL is malformed; fix or remove it rather than silently rotating credentials.");
      }
      if (!parsed.password) {
        throw new Error("Existing ANATOMY_EMBEDDING_DATABASE_URL is missing a password; fix or remove it rather than silently rotating credentials.");
      }
      embPw = decodeURIComponent(parsed.password);
    } else {
      embPw = randomBytes(24).toString("hex");
      sqlParts.push(
        `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anatomy_embedding_worker_login') THEN CREATE ROLE anatomy_embedding_worker_login NOINHERIT LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; END IF; END $$;`,
        `ALTER ROLE anatomy_embedding_worker_login WITH NOINHERIT PASSWORD ${sqlLiteral(embPw)};`,
        `GRANT anatomy_embedding_worker TO anatomy_embedding_worker_login;`,
      );
    }
    if (needLocalEmbedding) {
      localUpdates.ANATOMY_EMBEDDING_DATABASE_URL = buildPostgresUrl("anatomy_embedding_worker_login", embPw, "127.0.0.1");
    }
    if (needDockerEmbedding) {
      dockerUpdates.ANATOMY_EMBEDDING_DATABASE_URL = buildPostgresUrl("anatomy_embedding_worker_login", embPw, "host.docker.internal");
    }
  }

  if (sqlParts.length > 0) {
    await runSql(sqlParts.join("\n"));
  }
  if (Object.keys(localUpdates).length > 0) upsertEnvEntries(envLocalPath, localUpdates);
  if (Object.keys(dockerUpdates).length > 0) upsertEnvEntries(envDockerPath, dockerUpdates);
  return { updated: true };
}
