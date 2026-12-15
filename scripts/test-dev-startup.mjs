import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureLocalBackendCredentials, prepareNativeDevelopment, prepareDockerDevelopment, sqlLiteral } from "./dev-startup.mjs";

const env = { NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321" };
const quiet = () => {};

test("Linux Docker wrapper has an LF-only interpreter line", () => {
  const wrapper = readFileSync(new URL("../docker/docker-loopback.mjs", import.meta.url));
  const firstLine = wrapper.subarray(0, wrapper.indexOf(10) + 1).toString("utf8");
  assert.equal(firstLine, "#!/usr/bin/env node\n",
    "A CRLF shebang makes Linux look for node\\r and blocks Supabase startup");
});

test("pnpm dev runs preflight; Docker image uses the bootstrap-gated Next command", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
  assert.equal(pkg.scripts.dev, "node scripts/dev.mjs");
  assert.equal(pkg.scripts["dev:docker"], "node scripts/dev-docker.mjs");
  assert.match(readFileSync(new URL("../Dockerfile", import.meta.url), "utf8"), /CMD \["pnpm", "exec", "next", "dev",/);
});

test("connected matching local project applies pending migrations on every startup", async () => {
  const calls = [];
  const cli = async args => { calls.push(args); return JSON.stringify({ API_URL: "http://127.0.0.1:54321", SECRET_KEY: "must-not-be-logged" }); };
  const messages = [];
  await prepareNativeDevelopment(env, cli, s => messages.push(s), "/checkout");
  await prepareNativeDevelopment(env, cli, s => messages.push(s), "/checkout");
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[1], ["migration", "up", "--local", "--yes", "--workdir", "/checkout"]);
  assert.deepEqual(calls[3], calls[1]);
  assert(!messages.join().includes("must-not-be-logged"));
});

test("wrong local stack, bad status and disconnected DB block startup before migration", async () => {
  for (const output of ['{"API_URL":"http://localhost:55421"}', '{"API_URL":"https://example.supabase.co"}', "not-json"]) {
    let calls = 0;
    await assert.rejects(prepareNativeDevelopment(env, async () => { calls++; return output; }, quiet));
    assert.equal(calls, 1);
  }
  await assert.rejects(prepareNativeDevelopment(env, async () => { throw Error("offline"); }, quiet), /offline/);
});

test("migration failure propagates and never reports ready; retry can recover", async () => {
  const messages = [];
  await assert.rejects(prepareNativeDevelopment(env, async args => {
    if (args[0] === "migration") throw Error("migration rejected");
    return JSON.stringify({ API_URL: env.NEXT_PUBLIC_SUPABASE_URL });
  }, s => messages.push(s)), /migration rejected/);
  assert(!messages.some(s => s.includes("up to date")));
  await prepareNativeDevelopment(env, async () => JSON.stringify({ API_URL: env.NEXT_PUBLIC_SUPABASE_URL }), quiet);
});

test("an internal backend override cannot migrate a different local API", async () => {
  await assert.rejects(prepareNativeDevelopment({ ...env, ANATOMY_SUPABASE_INTERNAL_URL: "http://localhost:55421" },
    () => assert.fail("CLI must not run"), quiet), /endpoints differ/);
});

test("hosted development remains usable without automatic hosted writes", async () => {
  await prepareNativeDevelopment({ NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" }, () => assert.fail("CLI must not run"), quiet);
});

test("production and malformed endpoints never run migrations", async () => {
  for (const value of ["", "bad", "file:///db", "http://user:secret@localhost:54321", "http://localhost:54321/other"]) {
    await assert.rejects(prepareNativeDevelopment({ NEXT_PUBLIC_SUPABASE_URL: value }, () => assert.fail("CLI must not run"), quiet));
  }
  await assert.rejects(prepareNativeDevelopment({ ...env, NODE_ENV: "production" }, () => assert.fail("CLI must not run"), quiet));
});

test("Docker reuses existing images and container on normal startup", async () => {
  const calls = [];
  await prepareDockerDevelopment(async args => { calls.push(args); }, ["-p", "test-stack"], {
    imagesExist: async () => true,
  });
  assert.deepEqual(calls.map(args => args.slice(5)), [
    ["run", "--rm", "--no-deps", "bootstrap"],
    ["up", "--no-deps", "--wait", "-d", "anatomy"],
  ]);
  assert(calls.every(args => !args.includes("down") && !args.includes("reset") && !args.includes("build")));
});

test("Docker builds only when images are missing on normal startup", async () => {
  const calls = [];
  await prepareDockerDevelopment(async args => { calls.push(args); }, ["-p", "test-stack"], {
    imagesExist: async () => false,
  });
  assert.deepEqual(calls.map(args => args.slice(5)), [
    ["build"],
    ["run", "--rm", "--no-deps", "bootstrap"],
    ["up", "--no-deps", "--wait", "-d", "anatomy"],
  ]);
});

test("Docker explicit rebuild stops old app, rebuilds, runs bootstrap and recreates app", async () => {
  const calls = [];
  await prepareDockerDevelopment(async args => { calls.push(args); }, ["-p", "test-stack"], {
    rebuild: true,
    imagesExist: async () => true,
  });
  assert.deepEqual(calls.map(args => args.slice(5)), [
    ["stop", "anatomy"], ["build"], ["run", "--rm", "--no-deps", "bootstrap"],
    ["up", "--no-deps", "--force-recreate", "--wait", "-d", "anatomy"],
  ]);
  assert(calls.every(args => !args.includes("down") && !args.includes("reset")));
});

test("Docker refresh-deps syncs dependencies and recreates app without rebuilding image", async () => {
  const calls = [];
  await prepareDockerDevelopment(async args => { calls.push(args); }, ["-p", "test-stack"], {
    refreshDeps: true,
    imagesExist: async () => true,
  });
  assert.deepEqual(calls.map(args => args.slice(5)), [
    ["run", "--rm", "--no-deps", "bootstrap"],
    ["run", "--rm", "--no-deps", "-e", "ANATOMY_REFRESH_DEPS=1", "anatomy", "--deps-only"],
    ["up", "--no-deps", "--force-recreate", "--wait", "-d", "anatomy"],
  ]);
});

test("Docker bootstrap failure blocks app, successful retry reruns bootstrap", async () => {
  const calls = [];
  await assert.rejects(prepareDockerDevelopment(async args => {
    calls.push(args);
    if (args.includes("run")) throw Error("migration failure");
  }), /migration failure/);
  assert(!calls.some(args => args.includes("up")));
  await prepareDockerDevelopment(async args => { calls.push(args); }, [], { imagesExist: async () => true });
  assert.equal(calls.filter(args => args.includes("run")).length, 2);
  assert.equal(calls.filter(args => args.includes("up")).length, 1);
});

test("ensureLocalBackendCredentials provisions missing credentials once and preserves them on subsequent runs", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "anatomy-creds-"));
  try {
    writeFileSync(path.join(dir, ".env.local"), "NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55421\n", "utf8");
    writeFileSync(path.join(dir, ".env.docker.local"), "AI_MODEL_QUESTION=gemini-2.5-flash-lite\nANATOMY_DATABASE_PORT=56422\n", "utf8");
    const sqlRuns = [];
    const first = await ensureLocalBackendCredentials({
      cwd: dir,
      runSql: async (sql) => { sqlRuns.push(sql); },
    });
    assert.equal(first.updated, true);
    assert.equal(sqlRuns.length, 1);
    assert(sqlRuns[0].includes("NOINHERIT"));
    const localAfterFirst = readFileSync(path.join(dir, ".env.local"), "utf8");
    const dockerAfterFirst = readFileSync(path.join(dir, ".env.docker.local"), "utf8");
    assert(localAfterFirst.includes("ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL=postgres://anatomy_publication_validator_login:"));
    assert(localAfterFirst.includes("@127.0.0.1:56422/postgres"));
    assert(localAfterFirst.includes("ANATOMY_EMBEDDING_DATABASE_URL=postgres://anatomy_embedding_worker_login:"));
    assert(dockerAfterFirst.includes("ANATOMY_EMBEDDING_DATABASE_URL=postgres://anatomy_embedding_worker_login:"));
    assert(dockerAfterFirst.includes("@host.docker.internal:56422/postgres"));

    const second = await ensureLocalBackendCredentials({
      cwd: dir,
      runSql: async (sql) => { sqlRuns.push(sql); },
    });
    assert.equal(second.updated, false);
    assert.equal(sqlRuns.length, 1, "existing credentials must not be rotated");
    assert.equal(readFileSync(path.join(dir, ".env.local"), "utf8"), localAfterFirst);
    assert.equal(readFileSync(path.join(dir, ".env.docker.local"), "utf8"), dockerAfterFirst);

    writeFileSync(path.join(dir, ".env.local"), "ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL=postgres://v:p@127.0.0.1:56422/postgres\nANATOMY_EMBEDDING_DATABASE_URL=not-a-valid-url\n", "utf8");
    writeFileSync(path.join(dir, ".env.docker.local"), "AI_MODEL_QUESTION=gemini-2.5-flash-lite\n", "utf8");
    await assert.rejects(ensureLocalBackendCredentials({ cwd: dir, runSql: async () => {} }), /malformed/i);

    assert.equal(sqlLiteral("plain"), "'plain'");
    assert.equal(sqlLiteral("qu'ote"), "'qu''ote'");
    assert.equal(sqlLiteral("a'b\\c; DROP ROLE postgres;--$1"), "E'a''b\\\\c; DROP ROLE postgres;--$1'");

    // Existing embedding credential in .env.local is copied to .env.docker.local without rotation or SQL execution.
    writeFileSync(path.join(dir, ".env.local"), "ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL=postgres://v:p@127.0.0.1:56422/postgres\nANATOMY_EMBEDDING_DATABASE_URL=postgres://anatomy_embedding_worker_login:keep%27me%5C1@127.0.0.1:56422/postgres\n", "utf8");
    writeFileSync(path.join(dir, ".env.docker.local"), "ANATOMY_DATABASE_PORT=56422\n", "utf8");
    let copySqlCount = 0;
    const copied = await ensureLocalBackendCredentials({ cwd: dir, runSql: async () => { copySqlCount++; } });
    assert.equal(copied.updated, true);
    assert.equal(copySqlCount, 0);
    assert(readFileSync(path.join(dir, ".env.docker.local"), "utf8").includes("keep'me%5C1@host.docker.internal:56422/postgres"));

    // Docker bootstrap validator password is adopted into .env.local without executing ALTER ROLE.
    writeFileSync(path.join(dir, ".env.local"), "NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55421\nANATOMY_EMBEDDING_DATABASE_URL=postgres://anatomy_embedding_worker_login:embpass@127.0.0.1:56422/postgres\n", "utf8");
    writeFileSync(path.join(dir, ".env.docker.local"), "ANATOMY_DATABASE_PORT=56422\nANATOMY_EMBEDDING_DATABASE_URL=postgres://anatomy_embedding_worker_login:embpass@host.docker.internal:56422/postgres\n", "utf8");
    let adoptedSqlCount = 0;
    const adopted = await ensureLocalBackendCredentials({
      cwd: dir,
      readDockerValidatorPassword: async () => "docker-bootstrap-val-pw",
      runSql: async () => { adoptedSqlCount++; },
    });
    assert.equal(adopted.updated, true);
    assert.equal(adoptedSqlCount, 0, "adopting Docker validator password must not run SQL rotation");
    assert(readFileSync(path.join(dir, ".env.local"), "utf8").includes("anatomy_publication_validator_login:docker-bootstrap-val-pw@127.0.0.1:56422/postgres"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
