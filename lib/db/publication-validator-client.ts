import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { FrozenScope } from "../semantic/publication-validation.ts";

const execute = promisify(execFile);

/** The subprocess receives a scope and its dedicated credential, never the writer key. */
export async function validateAndSealPublication(scope: FrozenScope): Promise<void> {
  const databaseUrl = process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL?.trim();
  if (!databaseUrl) throw Error("Publication validator database connection is not configured.");
  try {
    const { organizationId, analysisId, publicationId, attempt } = scope;
    await execute(process.execPath, [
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
      timeout: 120_000,
      maxBuffer: 4096,
    });
  } catch {
    throw Error("Independent publication validation or seal failed.");
  }
}
