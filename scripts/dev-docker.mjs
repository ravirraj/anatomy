import { existsSync, readFileSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { ensureLocalBackendCredentials, parseEnvEntries, prepareDockerDevelopment } from "./dev-startup.mjs";

const exec = promisify(execFile);

function readHostValidatorPassword() {
  if (!existsSync(".env.local")) return undefined;
  const raw = parseEnvEntries(readFileSync(".env.local", "utf8")).get("ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL");
  if (!raw) return undefined;
  try {
    const pw = decodeURIComponent(new URL(raw).password);
    return pw || undefined;
  } catch {
    return undefined;
  }
}

const hostValidatorPassword = readHostValidatorPassword();
const dockerEnv = hostValidatorPassword
  ? { ...process.env, ANATOMY_PUBLICATION_VALIDATOR_PASSWORD: hostValidatorPassword }
  : process.env;

const run = (args) => new Promise((resolve, reject) => {
  const child = spawn("docker", args, { stdio: "inherit", windowsHide: true, env: dockerEnv });
  child.on("error", () => reject(new Error("Docker is unavailable. Start Docker Desktop and retry pnpm dev:docker.")));
  child.on("exit", (code) => code === 0 ? resolve() : reject(new Error("Docker development startup did not finish successfully. Check the preceding service logs before retrying.")));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const cancel = () => child.kill(signal);
    process.once(signal, cancel);
    child.once("exit", () => process.removeListener(signal, cancel));
  }
});

const rawArgs = process.argv.slice(2);
const rebuild = rawArgs.includes("--rebuild");
const refreshDeps = rawArgs.includes("--refresh-deps");
const composeArgs = rawArgs.filter((arg) => arg !== "--rebuild" && arg !== "--refresh-deps");

const imagesExist = async () => {
  try {
    const { stdout } = await exec(
      "docker",
      ["compose", "--env-file", ".env.docker.local", ...composeArgs, "config", "--images"],
      { windowsHide: true },
    );
    const images = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (images.length === 0) return false;
    await exec("docker", ["image", "inspect", ...images], { windowsHide: true });
    return true;
  } catch {
    return false;
  }
};

try {
  await prepareDockerDevelopment(run, composeArgs, { rebuild, refreshDeps, imagesExist });
  await ensureLocalBackendCredentials({ composeArgs });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
