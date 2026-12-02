import assert from "node:assert/strict";
import { AlreadyRunningError, claimAnalysis, continueRun, type ClaimedRun } from "../lib/pipeline/run.ts";

type Db = Parameters<typeof continueRun>[0];
const claimed: ClaimedRun = {
  analysisId: "analysis", organizationId: "organization", runId: "lease", replacing: true,
  repository: { owner: "owner", name: "repository" },
};
const unavailable = {
  resolveHeadCommit: async (): Promise<string> => { throw Error("duplicate callback touched GitHub"); },
  downloadArchive: async (): Promise<void> => { throw Error("duplicate callback downloaded an archive"); },
};
const calls: unknown[] = [];
const paused = {
  rpc(name: string, args: unknown) {
    calls.push([name, args]);
    return Promise.resolve({ data: false, error: null });
  },
} as unknown as Db;
await continueRun(paused, claimed, unavailable);
assert.deepEqual(calls, [["begin_managed_ingestion", {
  p_analysis: claimed.analysisId, p_org: claimed.organizationId, p_run: claimed.runId,
}]]);
console.log("PASS duplicate or superseded callback performs no ingestion work");

const missing = { rpc: async () => ({ data: null, error: null }) } as unknown as Db;
await assert.rejects(claimAnalysis(missing, claimed.analysisId), AlreadyRunningError);
console.log("PASS unavailable lease rejects as already running");

const malformed = { rpc: async () => ({ data: { runId: "lease" }, error: null }) } as unknown as Db;
await assert.rejects(claimAnalysis(malformed, claimed.analysisId), /Invalid managed ingestion lease response/);
console.log("PASS incomplete claim response cannot begin ingestion");
console.log("Managed ingestion unit: 3 checks passed");
