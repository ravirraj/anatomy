import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { forwardPort } from "./forward-port.mjs";

function depsHash(pkgPath = "/app/package.json", lockPath = "/app/pnpm-lock.yaml") {
  return createHash("sha256")
    .update(readFileSync(pkgPath))
    .update(readFileSync(lockPath))
    .digest("hex");
}

function runSyncLike(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited with ${code}`)),
    );
  });
}

async function ensureDependencies() {
  const hashFile = "/app/node_modules/.anatomy-deps-hash";
  const expected = depsHash();
  const current = existsSync(hashFile) ? readFileSync(hashFile, "utf8").trim() : "";
  const modulesReady = existsSync("/app/node_modules/.modules.yaml");
  if (process.env.ANATOMY_REFRESH_DEPS === "1" || !modulesReady || current !== expected) {
    console.log("Installing/syncing Linux node_modules via pnpm...");
    await runSyncLike("pnpm", [
      "install",
      "--frozen-lockfile",
      "--store-dir",
      process.env.PNPM_STORE_DIR || "/pnpm-store",
    ]);
    writeFileSync(hashFile, expected);
  }
  if (process.env.EMBEDDING_MODE === "local") {
    const rtDir = process.env.EMBEDDING_RUNTIME_DIR || "/app/tools/embeddings/runtime";
    const rtHashFile = `${rtDir}/node_modules/.anatomy-runtime-deps-hash`;
    const rtExpected = depsHash(`${rtDir}/package.json`, `${rtDir}/pnpm-lock.yaml`);
    const rtCurrent = existsSync(rtHashFile) ? readFileSync(rtHashFile, "utf8").trim() : "";
    const rtReady = existsSync(`${rtDir}/node_modules/@huggingface/tokenizers`)
      && existsSync(`${rtDir}/node_modules/onnxruntime-node`);
    if (process.env.ANATOMY_REFRESH_DEPS === "1" || !rtReady || rtCurrent !== rtExpected) {
      console.log("Installing/syncing Linux embedding runtime...");
      await runSyncLike("pnpm", [
        "--dir",
        rtDir,
        "install",
        "--ignore-workspace",
        "--frozen-lockfile",
        "--ignore-scripts",
        "--store-dir",
        process.env.PNPM_STORE_DIR || "/pnpm-store",
      ]);
      writeFileSync(rtHashFile, rtExpected);
    }
  }
}

await ensureDependencies();
if (process.argv[2] === "--deps-only") {
  process.exit(0);
}

const runtime = JSON.parse(readFileSync("/runtime/app.json", "utf8"));
const [command, ...args] = process.argv.slice(2);
const validator = new URL(runtime.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL);
// Keep the validator's existing loopback-only local connection path. The
// relay is private to this container and reaches the Compose database only.
const relay = await forwardPort(0, validator.hostname, Number(validator.port));
validator.hostname = "127.0.0.1";
validator.port = String(relay.address().port);
runtime.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL = validator.href;
const child = spawn(command, args, { env: { ...process.env, ...runtime }, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("error", (error) => {
  console.error(error.message);
  relay.close();
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  relay.close();
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
});
