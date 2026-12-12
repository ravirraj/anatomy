import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { garbageCollectExpiredAnswers } from "../content/gc.ts";
import { validateAndSealPublication } from "../db/publication-validator-client.ts";
import { parseSelectionEnvelope, selectFiles } from "../parser/index.ts";
import { projectDurableEnvelope } from "../semantic/storage-profile.ts";
import { semanticWriter, type PublicationRpc } from "../semantic/writer.ts";
import type { Database, Enums } from "../supabase/database.types.ts";
import { downloadArchive, resolveHeadCommit, type Repository } from "./github.ts";
import { storeFileContents } from "./store.ts";
import { scheduleSemanticIndex } from "../embeddings/scheduling.ts";

type Db = SupabaseClient<Database>;
type Stage = Enums<"analysis_stage">;

export class AlreadyRunningError extends Error {
  override name = "AlreadyRunningError";
}

export class SupersededError extends Error {
  override name = "SupersededError";
}

export type ClaimedRun = {
  analysisId: string;
  organizationId: string;
  repository: Repository;
  runId: string;
  replacing: boolean;
};

export async function runAnalysis(db: Db, analysisId: string): Promise<void> {
  await continueRun(db, await claimAnalysis(db, analysisId));
}

type ArchiveSource = {
  resolveHeadCommit: typeof resolveHeadCommit;
  downloadArchive: (...args: Parameters<typeof downloadArchive>) => Promise<unknown>;
};

export async function continueRun(
  db: Db, claimed: ClaimedRun, source: ArchiveSource = { resolveHeadCommit, downloadArchive },
): Promise<void> {
  const { analysisId, organizationId, repository, runId } = claimed;
  const fence = { p_analysis: analysisId, p_org: organizationId, p_run: runId };
  const begun = await db.rpc("begin_managed_ingestion", fence);
  if (begun.error) throw Error(begun.error.message);
  // A duplicate callback or a callback superseded before execution owns no work.
  if (!begun.data) return;

  let workdir: string | null = null;
  let publicationId: string | undefined;
  try {
    workdir = await mkdtemp(path.join(tmpdir(), "anatomy-"));
    await enter(db, claimed, "fetch", "Resolving repository revision");
    const sha = await source.resolveHeadCommit(repository);
    await source.downloadArchive(repository, sha, workdir);

    await enter(db, claimed, "select", "Walking the repository for TypeScript and JavaScript files");
    const selection = selectFiles(workdir);
    await enter(db, claimed, "parse", "Parsing JavaScript and TypeScript");
    const parsed = parseSelectionEnvelope(selection, {
      repositoryKey: "https://github.com/" + repository.owner.toLowerCase() + "/" + repository.name.toLowerCase(),
      revision: sha,
    });
    const { envelope } = projectDurableEnvelope(parsed);

    await enter(db, claimed, "store", "Staging and validating publication");
    const contents = new Map(selection.walk.candidates.map(c => [c.path, c.content]));
    // Content remains immutable and hash-addressed. Publication rows retain
    // the content state prescribed by the compatibility writer.
    await storeFileContents(db, { id: analysisId, organizationId }, envelope.base, contents);

    const writer = semanticWriter((rpc, args) => rpc === "create_analysis_publication"
      ? db.rpc("create_managed_ingestion_publication", args as Database["public"]["Functions"]["create_managed_ingestion_publication"]["Args"])
      : db.rpc(rpc, args as Database["public"]["Functions"][Exclude<PublicationRpc, "create_analysis_publication">]["Args"]));
    const candidate = await writer.create({ analysisId, organizationId }, envelope, {
      revision: sha, validationPolicy: { id: "anatomy-physical-readback", version: "1" },
    }, runId);
    publicationId = candidate.publicationId;

    const staged = await writer.write(candidate, envelope);
    await writer.freeze(candidate, staged.manifestDigest);
    await validateAndSealPublication(candidate);
  } catch (error) {
    // A lost subprocess result may follow a committed seal. An active pointer
    // to this exact publication proves that the transaction committed.
    const active = publicationId === undefined ? null : await db.from("analyses")
      .select("active_publication_id").eq("id", analysisId).eq("organization_id", organizationId).maybeSingle();
    if (publicationId === undefined || active?.data?.active_publication_id !== publicationId) {
      const ended = await db.rpc("end_managed_ingestion", { ...fence, p_cancel: false });
      if (ended.error) throw Error("Recording managed ingestion failure failed.", { cause: error });
      throw error;
    }
  } finally {
    if (workdir) {
      await rm(workdir, { recursive: true, force: true }).catch(() => {
        console.warn("Could not remove an analysis checkout", analysisId);
      });
    }
  }

  await pruneRetiredAnswers(db, analysisId, organizationId);
  await scheduleSemanticIndex(db, organizationId, analysisId);
}

// Answer-cache retention is maintenance, never part of answer correctness:
// the analysis is already complete and durable when this runs, so a pruning
// failure must not change the run's outcome. Invocation is single and
// bounded - one database RPC with the built-in deletion budget, scoped to
// this analysis's organization, with the safe defaults. Failures are
// structured and secret-free, and never rethrown.
export async function pruneRetiredAnswers(
  db: Db,
  analysisId: string,
  organizationId: string,
): Promise<void> {
  try {
    const stats = await garbageCollectExpiredAnswers(db, { organizationId, execute: true });
    if (stats.errors.length > 0) {
      throw new Error(stats.errors.join("; "));
    }
    const { expiredRowsDeleted, capEvictedRowsDeleted, bodyBytesDeleted } = stats;
    if (expiredRowsDeleted + capEvictedRowsDeleted > 0) {
      console.warn(
        `${analysisId}: answer-cache pruning removed ${expiredRowsDeleted} expired and ${capEvictedRowsDeleted} over-cap rows (${bodyBytesDeleted} body bytes)`,
      );
    }
  } catch (error) {
    // Swallowed here so a maintenance failure can never reach continueRun's
    // catch and mark a completed run failed. Context identifies the run; no
    // client, connection, or credential detail is ever included.
    console.error(
      JSON.stringify({
        event: "answer_cache_prune_failed",
        analysisId,
        organizationId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export async function claimAnalysis(db: Db, analysisId: string): Promise<ClaimedRun> {
  const { data, error } = await db.rpc("claim_managed_ingestion", { p_analysis: analysisId });
  if (error) throw Error("Claiming managed ingestion failed: " + error.message);
  if (data === null) throw new AlreadyRunningError("Analysis is already running, or doesn't exist");
  if (typeof data !== "object" || Array.isArray(data) || typeof data.runId !== "string"
    || typeof data.organizationId !== "string" || typeof data.owner !== "string"
    || typeof data.name !== "string" || typeof data.replacing !== "boolean") {
    throw Error("Invalid managed ingestion lease response");
  }
  return {
    analysisId, organizationId: data.organizationId, runId: data.runId, replacing: data.replacing,
    repository: { owner: data.owner, name: data.name },
  };
}

async function enter(db: Db, claim: ClaimedRun, stage: Stage, stageMessage: string): Promise<void> {
  const analyses = db.from("analyses");
  const stageQuery = claim.replacing ? analyses.select("id") : analyses.update({ stage, stage_message: stageMessage }).select("id");
  const { data, error } = await stageQuery
    .eq("id", claim.analysisId).eq("organization_id", claim.organizationId)
    .eq("managed_run_id", claim.runId).eq("managed_run_executing", true);
  if (error) throw Error("Updating managed ingestion failed: " + error.message);
  if (data.length === 0) throw new SupersededError("Analysis no longer owns its managed run");
}
