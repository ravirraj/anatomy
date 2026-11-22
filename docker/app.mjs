import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { forwardPort } from "./forward-port.mjs";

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
