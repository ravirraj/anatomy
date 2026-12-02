import type { SupabaseClient } from "@supabase/supabase-js";
import { getFileLines } from "../content/read.ts";
import type { Database } from "../supabase/database.types.ts";
import { checkQuestionFiles, checkQuestionPublication, pinQuestionPublication, withinQuestionPublication } from "./question-publication.ts";
import { AnalysisLoadError } from "./serving.ts";

export type CitationSourceTarget = {
  path: string;
  contentHash: string;
  startLine: number;
  endLine: number;
  revision: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export async function loadCitationSource(
  db: SupabaseClient<Database>, analysisId: string, publicationId: string | null, target: CitationSourceTarget,
) {
  const { path, contentHash, startLine, endLine } = target;
  if (typeof path !== "string" || typeof contentHash !== "string" || !/^[a-f0-9]{64}$/.test(contentHash)
    || !Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine)
    || startLine < 1 || endLine < startLine || endLine - startLine >= 250) throw Error("Invalid source citation.");

  const pin = await pinQuestionPublication(db, analysisId, publicationId);
  if (pin.revision !== target.revision || pin.startedAt !== target.startedAt || pin.finishedAt !== target.finishedAt) {
    throw new AnalysisLoadError("publication-turnover");
  }
  const { data, error } = await withinQuestionPublication(db.from("files").select("id,hash,lines")
    .eq("analysis_id", analysisId), pin).eq("path", path).is("skip_reason", null).maybeSingle();
  if (error) throw new AnalysisLoadError("rpc-failure");
  if (!data || data.hash !== contentHash || data.lines === null || endLine > data.lines) {
    throw new AnalysisLoadError("publication-turnover");
  }
  const firstLine = Math.max(1, startLine - 2);
  const text = await getFileLines(db, data.id, firstLine, Math.min(data.lines, endLine + 2), {
    publication: pin, expectedHash: contentHash,
  });
  await checkQuestionFiles(db, pin, [{ fileId: data.id, contentHash }]);
  await checkQuestionPublication(db, pin);
  if (text === null) throw Error("The cited source is unavailable.");
  return { path, firstLine, startLine, endLine, lines: text.split("\n") };
}
