import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { FrozenScope } from "../semantic/publication-validation.ts";
import { READBACK_LIMITS } from "../semantic/publication-validation.ts";

const execute = promisify(execFile);

// Schedule collection below the existing validation cap rather than letting
// the host-sized V8 heap retain dead read-back allocations until that cap fails.
// Young generation can occupy three semi-spaces; leave headroom for it and
// other heap spaces. The validator's independent absolute guard stays enabled.
const heapMiB = Math.floor(READBACK_LIMITS.memoryBytes / 1024 / 1024);
export const PUBLICATION_VALIDATOR_TIMEOUT_MS = 300_000;

export const PUBLICATION_VALIDATOR_NODE_OPTIONS = Object.freeze([
  `--max-old-space-size=${Math.floor(heapMiB * 3 / 4)}`,
  `--max-semi-space-size=${Math.floor(heapMiB / 32)}`,
]);

/** The subprocess receives a scope and its dedicated credential, never the writer key. */
export async function validateAndSealPublication(scope: FrozenScope): Promise<void> {
  const databaseUrl = process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL?.trim();
  if (!databaseUrl) throw Error("Publication validator database connection is not configured.");
  try {
    const { organizationId, analysisId, publicationId, attempt } = scope;
    await execute(process.execPath, [
      ...PUBLICATION_VALIDATOR_NODE_OPTIONS,
      path.join(process.cwd(), "lib", "db", "publication-validator.ts"),
      JSON.stringify({ organizationId, analysisId, publicationId, attempt }),
    ], {
      env: {
        NODE_ENV: process.env.NODE_ENV,
        SystemRoot: process.env.SystemRoot,
        ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL: databaseUrl,
        ANATOMY_PUBLICATION_VALIDATOR_DATABASE_CA: process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_CA,
      },
      windowsHide: true,
      timeout: PUBLICATION_VALIDATOR_TIMEOUT_MS,
      maxBuffer: 4096,
    });
  } catch (error) {
    const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr) : "";
    const resources = /publication-resources:(\{"peakHeapBytes":\d+,"estimatedMemoryBytes":\d+\})/.exec(stderr);
    if (resources) console.error("publication-resources:" + resources[1]);
    const match = /publication-validation:(validation-budget|invalid-commitment|invalid-physical-rows|invalid-envelope|envelope-digest-mismatch|physical-plan-mismatch|publication-turnover|reader-failure|not-frozen)\b(?::(bytes|indexBytes|reconstructionBytes|memoryBytes))?/.exec(stderr);
    const code = match ? [match[1], match[2]].filter(Boolean).join(":") : undefined;
    throw Error("Independent publication validation or seal failed.", { cause: code ?? "validator-process-failure" });
  }
}
