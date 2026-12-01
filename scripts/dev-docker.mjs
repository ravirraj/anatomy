import { spawn } from "node:child_process";
import { prepareDockerDevelopment } from "./dev-startup.mjs";

const run = (args) => new Promise((resolve, reject) => {
  const child = spawn("docker", args, { stdio: "inherit", windowsHide: true });
  child.on("error", () => reject(new Error("Docker is unavailable. Start Docker Desktop and retry pnpm dev:docker.")));
  child.on("exit", (code) => code === 0 ? resolve() : reject(new Error("Docker development startup did not finish successfully. Check the preceding service logs before retrying.")));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const cancel = () => child.kill(signal);
    process.once(signal, cancel);
    child.once("exit", () => process.removeListener(signal, cancel));
  }
});

try {
  await prepareDockerDevelopment(run, process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
