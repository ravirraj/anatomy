import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types.ts";
import { pinExplanationPublication, type ExplanationPublication } from "./explanation-publication.ts";
import { AnalysisLoadError } from "./serving.ts";

type Db = SupabaseClient<Database>;
export type QuestionPublication = ExplanationPublication & {
  revision: string;
  startedAt: string | null;
  finishedAt: string | null;
};

async function readIdentity(db: Db, analysisId: string) {
  const { data, error } = await db.from("analyses")
    .select("organization_id,status,active_publication_id,commit_sha,started_at,finished_at")
    .eq("id", analysisId).maybeSingle();
  if (error) throw new AnalysisLoadError("rpc-failure");
  return data;
}

export async function pinQuestionPublication(db: Db, analysisId: string, expectedPublicationId?: string | null) {
  const row = await readIdentity(db, analysisId);
  if (!row) throw new AnalysisLoadError("analysis-not-found");
  if (expectedPublicationId !== undefined && row.active_publication_id !== expectedPublicationId) {
    throw new AnalysisLoadError("publication-turnover");
  }
  if (row.status !== "complete" || !row.commit_sha) throw new AnalysisLoadError("invalid-serving-pointer");
  const publication = await pinExplanationPublication(db, analysisId, row.organization_id);
  if (publication.publicationId !== row.active_publication_id) throw new AnalysisLoadError("publication-turnover");
  return { ...publication, revision: row.commit_sha, startedAt: row.started_at, finishedAt: row.finished_at };
}

export async function checkQuestionPublication(db: Db, pin: QuestionPublication): Promise<void> {
  const row = await readIdentity(db, pin.analysisId);
  if (!row || row.status !== "complete" || row.organization_id !== pin.organizationId
    || row.active_publication_id !== pin.publicationId || row.commit_sha !== pin.revision
    || row.started_at !== pin.startedAt || row.finished_at !== pin.finishedAt) {
    throw new AnalysisLoadError("publication-turnover");
  }
}

/** The caller's RLS is still authoritative. Explicit ownership stops later reads from drifting. */
export function withinQuestionPublication<T extends {
  eq(column: string, value: string): T;
  is(column: string, value: null): T;
}>(query: T, pin?: { organizationId: string; publicationId: string | null }): T {
  if (!pin) return query;
  const owned = query.eq("organization_id", pin.organizationId);
  return pin.publicationId === null ? owned.is("publication_id", null) : owned.eq("publication_id", pin.publicationId);
}

export async function checkQuestionFiles(
  db: Db, pin: QuestionPublication, files: readonly { fileId: string; contentHash: string }[],
): Promise<void> {
  if (files.length === 0) return;
  const { data, error } = await withinQuestionPublication(db.from("files").select("id,hash,content_status")
    .eq("analysis_id", pin.analysisId), pin).in("id", files.map(file => file.fileId));
  if (error) throw new AnalysisLoadError("rpc-failure");
  const hashes = new Map(data.filter(row => row.content_status === "stored" || row.content_status === "absent")
    .map(row => [row.id, row.hash]));
  if (files.some(file => hashes.get(file.fileId) !== file.contentHash)) throw new AnalysisLoadError("publication-turnover");
}
