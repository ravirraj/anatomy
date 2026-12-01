import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { prepareNativeDevelopment } from "./dev-startup.mjs";

try {
  const require = createRequire(import.meta.url);
  // Use the environment loader belonging to the installed Next version so
  // precedence matches next dev, without adding a second dotenv dependency.
  const nextRequire = createRequire(require.resolve("next/package.json"));
  nextRequire("@next/env").loadEnvConfig(process.cwd(), true);
  await prepareNativeDevelopment(process.env);
  const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", ...process.argv.slice(2)], { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("error", () => { console.error("Failed to start Next.js."); process.exitCode = 1; });
  child.on("exit", (code, signal) => { process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143); });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
