import type { QuestionPublication } from "../../analysis/question-publication.ts";
import type { Db } from "../retrieval.ts";
import { createRetrievalSource, type ScopedAnalysisReader } from "../retrieval-source.ts";
import type { DiscoveryInput } from "./discovery.ts";
import { buildConceptIndex } from "./discovery.ts";
import type { ConceptIndex } from "./types.ts";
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
  readerArg?: ScopedAnalysisReader,
): Promise<ConceptIndex | null> {
  const reader = readerArg ?? createRetrievalSource(db, analysisId, { publication }, {});
  const filesData = await reader.listAllIndexedFiles();

  const files: DiscoveryInput["files"] = filesData.map((f) => ({
    id: f.id,
    path: f.path,
    role: f.role,
  }));
  const fileIds = filesData.map((f) => f.id);
  if (files.length === 0) return null;

  const build = async () => {
    // Independent, caller-authorized reads. Each table retains its own pagination.
    const [symbolsData, routesData, edgesData] = await Promise.all([
      reader.listSymbols(),
      reader.listRoutes(),
      reader.listAllEdges(),
    ]);

    const symbols: DiscoveryInput["symbols"] = symbolsData.map((s) => ({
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
