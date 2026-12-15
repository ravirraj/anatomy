import { createHash } from 'node:crypto';
import { toPublicationScope } from '../../lib/analysis/explanation-publication.ts';
import type { QuestionPublication } from '../../lib/analysis/question-publication.ts';
import { AnalysisLoadError } from '../../lib/analysis/serving.ts';
import { sliceLines } from '../../lib/content/read.ts';
import type { ManifestStatus } from '../../lib/ai/citations.ts';
import type { QAObserver } from '../../lib/qa/progress.ts';
import type { Db } from '../../lib/ai/retrieval-model.ts';
import {
  assertValidRange,
  assertValidScopedPublication,
  createRetrievalSnapshot,
  normalizeEdgeRow,
  normalizeEligibleFiles,
  normalizeEnrichedSymbolRow,
  normalizeEntryPointRow,
  normalizeRouteRow,
  normalizeSymbolRow,
  type RawScopedFileRow,
  type ScopedAnalysisReader,
  type ScopedConfigReferenceRow,
  type ScopedDependencyRow,
  type ScopedDetailedEntryPointRow,
  type ScopedEdgeRow,
  type ScopedEnrichedSymbolRow,
  type ScopedEntryPointRow,
  type ScopedFileInput,
  type ScopedManifestRow,
  type ScopedProjectMetadata,
  type ScopedRouteRow,
} from '../../lib/ai/retrieval-source.ts';

export type InMemoryScopedFile = RawScopedFileRow & {
  organizationId: string;
  analysisId: string;
  publicationId: string | null;
  content?: string | null;
  quarantined?: boolean;
};

export type InMemoryScopedRow<T> = T & {
  id?: string;
  organizationId: string;
  analysisId: string;
  publicationId: string | null;
};

export type InMemoryScopedReaderOptions = {
  analysisId: string;
  publication: QuestionPublication;
  expectedOrganizationId?: string;
  expectedPublicationId?: string | null;
  project?: ScopedProjectMetadata | null;
  files: readonly InMemoryScopedFile[];
  symbols?: readonly InMemoryScopedRow<ScopedEnrichedSymbolRow>[];
  routes?: readonly InMemoryScopedRow<ScopedRouteRow>[];
  edges?: readonly InMemoryScopedRow<ScopedEdgeRow>[];
  entryPoints?: readonly InMemoryScopedRow<ScopedEntryPointRow>[];
  manifests?: readonly InMemoryScopedRow<ScopedManifestRow>[] | null;
  dependencies?: readonly InMemoryScopedRow<ScopedDependencyRow>[] | null;
  configReferences?: readonly InMemoryScopedRow<ScopedConfigReferenceRow>[] | null;
  detailedEntryPoints?: readonly InMemoryScopedRow<ScopedDetailedEntryPointRow>[] | null;
  observer?: QAObserver;
  hooks?: {
    onQuery?: (op: string) => void;
    failOp?: (op: string) => Error | undefined;
    checkAuthorization?: () => Promise<void> | void;
  };
};

/** Deterministic in-memory ScopedAnalysisReader for unit and contract tests. */
export function createInMemoryScopedAnalysisReader(options: InMemoryScopedReaderOptions): ScopedAnalysisReader {
  const pin = assertValidScopedPublication(options.analysisId, options.publication);
  const scope = toPublicationScope(pin);
  if (options.expectedOrganizationId !== undefined && scope.organizationId !== options.expectedOrganizationId) {
    throw new AnalysisLoadError('publication-turnover');
  }
  if (options.expectedPublicationId !== undefined && scope.publicationId !== options.expectedPublicationId) {
    throw new AnalysisLoadError('publication-turnover');
  }
  const observer: QAObserver = options.observer ?? {};
  const snapshot = createRetrievalSnapshot({} as Db, options.analysisId, pin);
  const readMetadata = <T>(key: string, load: () => Promise<T>) => snapshot.read(key, load);

  const matchesScope = (row: { organizationId: string; analysisId: string; publicationId: string | null }) =>
    row.organizationId === scope.organizationId
    && row.analysisId === scope.analysisId
    && row.publicationId === scope.publicationId;

  const guardOp = async (op: string) => {
    observer.signal?.throwIfAborted();
    options.hooks?.onQuery?.(op);
    await options.hooks?.checkAuthorization?.();
    const err = options.hooks?.failOp?.(op);
    if (err) throw err;
    observer.signal?.throwIfAborted();
  };

  const resolveVerifiedContent = async (file: ScopedFileInput, op: string): Promise<string | null> => {
    await guardOp(op);
    const row = options.files.find(f => f.id === file.fileId && matchesScope(f));
    if (!row || row.skip_reason != null || row.quarantined) return null;
    if (row.content_status === 'excluded' || row.content_status === 'legacy_unclassified') return null;
    if (!row.hash || row.hash !== file.contentHash) return null;
    if (typeof row.content !== 'string') return null;
    const actualHash = createHash('sha256').update(row.content, 'utf8').digest('hex');
    if (actualHash !== file.contentHash) return null;
    return row.content;
  };

  const readWindow = async (file: ScopedFileInput, start: number, end: number): Promise<string | null> => {
    observer.signal?.throwIfAborted();
    assertValidRange(start, end);
    const content = await readMetadata(JSON.stringify(['file-text', file.fileId, file.contentHash]), async () => {
      observer.onActivity?.({ type: 'reading', path: file.path });
      const text = await resolveVerifiedContent(file, 'file_contents');
      observer.signal?.throwIfAborted();
      if (text !== null) observer.onActivity?.({ type: 'read', path: file.path });
      return text ?? undefined;
    });
    observer.signal?.throwIfAborted();
    return content === undefined ? null : sliceLines(content, start, end);
  };

  const readContent = async (file: ScopedFileInput): Promise<string | null> => {
    observer.signal?.throwIfAborted();
    observer.onActivity?.({ type: 'reading', path: file.path });
    const text = await resolveVerifiedContent(file, 'file_contents_direct');
    observer.signal?.throwIfAborted();
    if (text !== null) observer.onActivity?.({ type: 'read', path: file.path });
    return text;
  };

  const prefetched = new Set<string>();
  const prefetch = async (files: readonly ScopedFileInput[]) => {
    observer.signal?.throwIfAborted();
    const missing = files.filter(f => {
      const k = `${f.fileId}:${f.contentHash}`;
      if (prefetched.has(k)) return false;
      prefetched.add(k);
      return true;
    });
    if (missing.length === 0) return;
    await guardOp('prefetch').catch(() => undefined);
    for (const f of missing) {
      const text = await resolveVerifiedContent(f, 'prefetch_item').catch(() => null);
      if (text !== null) {
        void readMetadata(JSON.stringify(['file-text', f.fileId, f.contentHash]), async () => text);
      }
    }
  };

  const sortDeterministic = <T,>(rows: readonly InMemoryScopedRow<T>[]) =>
    [...rows].filter(matchesScope).sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));

  return {
    scope,
    publication: pin,
    readMetadata,
    readWindow,
    readContent,
    prefetch,
    listEligibleFiles: () => readMetadata('files', async () => {
      await guardOp('files');
      return normalizeEligibleFiles(options.files.filter(matchesScope));
    }),
    listAllIndexedFiles: () => readMetadata('all-files', async () => {
      await guardOp('files');
      return [...options.files]
        .filter(f => matchesScope(f) && (f.skip_reason === undefined || f.skip_reason === null))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(f => ({ id: f.id, path: f.path, role: f.file_roles?.[0]?.role ?? f.role ?? null }));
    }),
    readProjectTokens: () => readMetadata('analysis-project', async () => {
      await guardOp('analysis-project');
      return options.project ?? null;
    }),
    listSymbols: () => readMetadata('symbols', async () => {
      await guardOp('symbols');
      return sortDeterministic(options.symbols ?? []).map(row => normalizeSymbolRow(row as unknown as Record<string, unknown>));
    }),
    listEnrichedSymbols: () => readMetadata('enrichedSymbols', async () => {
      await guardOp('enrichedSymbols');
      return sortDeterministic(options.symbols ?? []).map(row => normalizeEnrichedSymbolRow(row as unknown as Record<string, unknown>));
    }),
    listRoutes: () => readMetadata('routes', async () => {
      await guardOp('routes');
      return sortDeterministic(options.routes ?? []).map(row => normalizeRouteRow(row as unknown as Record<string, unknown>));
    }),
    listEntryPoints: () => readMetadata('entry_points', async () => {
      await guardOp('entry_points');
      return sortDeterministic(options.entryPoints ?? []).map(row => normalizeEntryPointRow(row as unknown as Record<string, unknown>));
    }),
    listEdgesForFiles: async (fileIds: readonly string[]) => {
      const focus = [...new Set(fileIds)].sort();
      if (focus.length === 0) return [];
      const focusSet = new Set(focus);
      return readMetadata(`edges:${focus.join(',')}`, async () => {
        await guardOp('edges');
        return sortDeterministic(options.edges ?? [])
          .filter(e => focusSet.has(e.source_file_id) || focusSet.has(e.target_file_id))
          .map(row => normalizeEdgeRow(row as unknown as Record<string, unknown>));
      });
    },
    listAllEdges: () => readMetadata('all-edges', async () => {
      await guardOp('edges');
      return sortDeterministic(options.edges ?? []).map(row => ({
        source_file_id: row.source_file_id,
        target_file_id: row.target_file_id,
      }));
    }),
    listManifests: () => readMetadata('packaging:manifests', async () => {
      await guardOp('manifests');
      if (options.manifests === null) return null;
      return sortDeterministic(options.manifests ?? []);
    }),
    listDependencies: () => readMetadata('packaging:dependencies', async () => {
      await guardOp('dependencies');
      if (options.dependencies === null) return null;
      return sortDeterministic(options.dependencies ?? []);
    }),
    listConfigReferences: () => readMetadata('packaging:config_references', async () => {
      await guardOp('config_references');
      if (options.configReferences === null) return null;
      return sortDeterministic(options.configReferences ?? []);
    }),
    listDetailedEntryPoints: () => readMetadata('packaging:entry_points', async () => {
      await guardOp('entry_points');
      if (options.detailedEntryPoints === null) return null;
      return sortDeterministic(options.detailedEntryPoints ?? []);
    }),
    listManifestContentStatuses: async (paths: readonly string[]) => {
      if (paths.length === 0) return new Map<string, ManifestStatus>();
      const sortedPaths = [...new Set(paths)].sort();
      return readMetadata(`manifest-status:${sortedPaths.join(',')}`, async () => {
        await guardOp('files');
        const pathSet = new Set(sortedPaths);
        const map = new Map<string, ManifestStatus>();
        for (const f of options.files) {
          if (matchesScope(f) && pathSet.has(f.path) && f.content_status) {
            map.set(f.path, f.content_status as ManifestStatus);
          }
        }
        return map;
      });
    },
  };
}
