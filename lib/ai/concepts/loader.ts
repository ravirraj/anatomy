import { withinQuestionPublication, type QuestionPublication } from "../../analysis/question-publication.ts";
import type { Db } from "../retrieval.ts";
import type { DiscoveryInput } from "./discovery.ts";
import { buildConceptIndex } from "./discovery.ts";
import type { ConceptIndex } from "./types.ts";
import { readComplete } from "../../analysis/load.ts";
import { ValidatedServingCache } from "../../analysis/serving-cache.ts";
import { digestQaInput, RETRIEVAL_VERSION } from "../../analysis/qa-cache.ts";

const concepts = new ValidatedServingCache<ConceptIndex | null>({ maxEntries: 8, maxBytes: 8 * 1024 * 1024, ttlMs: 60_000 });

/**
 * Builds a ConceptIndex from a stored analysis. Returns null when the
 * analysis has no indexed files (so callers can fall back to the lexical
 * planner / hardcoded coverage).
 *
 * Loads only the already-indexed rows (files + roles, symbols, routes, edges)
 * and never re-reads source content. Organization isolation is preserved
 * because every query is filtered by analysis_id (and edges by the analysis's
 * file set).
 */
export async function buildConceptIndexForAnalysis(
  db: Db,
  analysisId: string,
  publication?: QuestionPublication,
  validatedScope?: string,
): Promise<ConceptIndex | null> {
  const fileQuery = () => withinQuestionPublication(db
    .from("files")
    .select("id, path, file_roles(role, source)", { count: "exact" })
    .eq("analysis_id", analysisId), publication)
    .is("skip_reason", null);
  const filesData = await readComplete(fileQuery(), (from, to) => fileQuery().order("id").range(from, to));

  const files: DiscoveryInput["files"] = [];
  const fileIds: string[] = [];
  for (const f of filesData ?? []) {
    const role = f.file_roles?.[0]?.role ?? null;
    files.push({ id: f.id, path: f.path, role });
    fileIds.push(f.id);
  }
  if (files.length === 0) return null;

  const build = async () => {
    const symbolQuery = () => withinQuestionPublication(db
      .from("symbols")
      .select("file_id, name, kind, exported", { count: "exact" })
      .eq("analysis_id", analysisId), publication);

    const routeQuery = () => withinQuestionPublication(db
      .from("routes")
      .select("file_id, method, path", { count: "exact" })
      .eq("analysis_id", analysisId), publication);

    const edgeQuery = () => withinQuestionPublication(db
      .from("edges")
      .select("source_file_id, target_file_id", { count: "exact" })
      .eq("analysis_id", analysisId), publication);

    // Independent, caller-authorized reads. Each table retains its own pagination.
    const [symbolsData, routesData, edgesData] = await Promise.all([
      readComplete(symbolQuery(), (from, to) => symbolQuery().order("id").range(from, to)),
      readComplete(routeQuery(), (from, to) => routeQuery().order("id").range(from, to)),
      readComplete(edgeQuery(), (from, to) => edgeQuery().order("id").range(from, to)),
    ]);

    const symbols: DiscoveryInput["symbols"] = (symbolsData ?? []).map((s) => ({
      fileId: s.file_id,
      name: s.name,
      kind: s.kind,
      exported: s.exported ?? false,
    }));

    const routes: DiscoveryInput["routes"] = routesData.map((r) => ({
      fileId: r.file_id,
      pattern: r.path,
      method: r.method,
    }));

    const ids = new Set(fileIds);
    const edges: DiscoveryInput["edges"] = edgesData
      .filter(e => ids.has(e.source_file_id) || ids.has(e.target_file_id))
      .map(e => ({ sourceFileId: e.source_file_id, targetFileId: e.target_file_id }));

    return buildConceptIndex({ analysisId, files, symbols, routes, edges });
  };
  // Legacy inputs can change without a sealed revision. Never share those.
  if (!publication?.publicationId || !validatedScope) return build();
  return concepts.load(digestQaInput([RETRIEVAL_VERSION, publication, validatedScope, filesData]), build);
}
