import { execFile } from "node:child_process";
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
