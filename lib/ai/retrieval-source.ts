import { toPublicationScope, type PublicationScope } from '../analysis/explanation-publication.ts';
import { readComplete } from '../analysis/load.ts';
import { withinQuestionPublication, type QuestionPublication } from '../analysis/question-publication.ts';
import { AnalysisLoadError } from '../analysis/serving.ts';
import type { BackfillDeps } from '../content/read.ts';
import { getFileContent, prefetchFileContents, sliceLines } from '../content/read.ts';
import { PRIMARY_MANIFEST_NAMES } from '../parser/screening.ts';
import { isCodeFile } from '../parser/walk.ts';
import type { QAObserver } from '../qa/progress.ts';
import type { ManifestStatus } from './citations.ts';
import { type Db, type EligibleFile, type EligibleFiles, type RetrievalSource, type TargetWindow } from './retrieval-model.ts';

export type ScopedFileInput = Pick<TargetWindow, 'fileId' | 'contentHash' | 'path'>;

export type ScopedSymbolRow = {
  file_id: string;
  name: string;
  kind: string;
  line: number;
  end_line?: number | null;
  exported: boolean;
};

export type ScopedEnrichedSymbolRow = ScopedSymbolRow & {
  export_kind?: string | null;
  signature?: string | null;
  return_type?: string | null;
  documentation?: string | null;
};

export type ScopedRouteRow = {
  file_id: string;
  method: string;
  path: string;
  line: number;
};

export type ScopedEdgeRow = {
  source_file_id: string;
  target_file_id: string;
  kind: string;
};

export type ScopedEntryPointRow = {
  path: string;
  kind: string;
  source: string;
  manifest_path: string | null;
  detail: string | null;
  resolved: boolean;
};

export type ScopedProjectMetadata = {
  repoName: string | null;
  repoOwner: string | null;
};

export type ScopedIndexedFile = {
  id: string;
  path: string;
  role: string | null;
};

export type ScopedManifestRow = {
  path: string;
  dir: string;
  ecosystem: string;
  name: string | null;
  workspaces: unknown;
  scripts: unknown;
  problems: unknown;
};

export type ScopedDependencyRow = {
  name: string;
  version: string | null;
  kind: string;
  manifest_path: string;
  dir: string;
  imported_by: number | null;
};

export type ScopedConfigReferenceRow = {
  file_path: string | null;
  variable: string;
  line: number | null;
  kind: string;
  detail: string | null;
};

export type ScopedDetailedEntryPointRow = ScopedEntryPointRow & {
  unresolved_reason: string | null;
  via: string | null;
};

export type ScopedAnalysisReader = Omit<RetrievalSource, 'readContent' | 'prefetch'> & {
  readonly scope: PublicationScope;
  readContent: NonNullable<RetrievalSource['readContent']>;
  prefetch: NonNullable<RetrievalSource['prefetch']>;
  listEligibleFiles: () => Promise<EligibleFiles>;
  listAllIndexedFiles: () => Promise<ScopedIndexedFile[]>;
  readProjectTokens: () => Promise<ScopedProjectMetadata | null>;
  listSymbols: () => Promise<ScopedSymbolRow[]>;
  listEnrichedSymbols: () => Promise<ScopedEnrichedSymbolRow[]>;
  listRoutes: () => Promise<ScopedRouteRow[]>;
  listEntryPoints: () => Promise<ScopedEntryPointRow[]>;
  listEdgesForFiles: (fileIds: readonly string[]) => Promise<ScopedEdgeRow[]>;
  listAllEdges: () => Promise<{ source_file_id: string; target_file_id: string }[]>;
  listManifests: () => Promise<ScopedManifestRow[] | null>;
  listDependencies: () => Promise<ScopedDependencyRow[] | null>;
  listConfigReferences: () => Promise<ScopedConfigReferenceRow[] | null>;
  listDetailedEntryPoints: () => Promise<ScopedDetailedEntryPointRow[] | null>;
  listManifestContentStatuses: (paths: readonly string[]) => Promise<Map<string, ManifestStatus>>;
};

export type RawScopedFileRow = {
  id: string;
  path: string;
  hash: string | null;
  lines: number | null;
  content_status: string | null;
  skip_reason?: string | null;
  file_roles?: { role: string | null; source?: string | null }[] | null;
  role?: string | null;
};

export function assertValidScopedPublication(analysisId: string, publication: QuestionPublication | undefined): QuestionPublication {
  if (!publication || !publication.organizationId || !publication.analysisId || publication.analysisId !== analysisId) {
    throw new AnalysisLoadError('invalid-serving-pointer');
  }
  if (publication.publicationId !== null && (!publication.publicationId || typeof publication.publicationId !== 'string')) {
    throw new AnalysisLoadError('invalid-serving-pointer');
  }
  return publication;
}

/** Shared CI-4 eligibility gate and metadata normalization across adapters. */
export function normalizeEligibleFiles(rows: readonly RawScopedFileRow[]): EligibleFiles {
  const ordered = [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const fileMap = new Map<string, EligibleFile>();
  for (const f of ordered) {
    if (f.skip_reason !== undefined && f.skip_reason !== null) continue;
    if (f.content_status === 'excluded' || f.content_status === 'legacy_unclassified') continue;
    const isCode = isCodeFile(f.path);
    const filename = f.path.split('/').pop() ?? f.path;
    if (!isCode && (!PRIMARY_MANIFEST_NAMES.has(filename) || f.content_status !== 'stored')) continue;
    if (f.hash && typeof f.lines === 'number') {
      const role = f.file_roles?.[0]?.role ?? f.role ?? null;
      fileMap.set(f.id, { id: f.id, path: f.path, hash: f.hash, lines: f.lines, role });
    }
  }
  return fileMap;
}

export function normalizeSymbolRow(row: Record<string, unknown>): ScopedSymbolRow {
  return {
    file_id: String(row.file_id),
    name: String(row.name),
    kind: String(row.kind),
    line: Number(row.line),
    ...(typeof row.end_line === 'number' ? { end_line: row.end_line } : {}),
    exported: Boolean(row.exported),
  };
}

export function normalizeEnrichedSymbolRow(row: Record<string, unknown>): ScopedEnrichedSymbolRow {
  return {
    ...normalizeSymbolRow(row),
    ...(row.export_kind != null ? { export_kind: String(row.export_kind) } : {}),
    ...(row.signature != null ? { signature: String(row.signature) } : {}),
    ...(row.return_type != null ? { return_type: String(row.return_type) } : {}),
    ...(row.documentation != null ? { documentation: String(row.documentation) } : {}),
  };
}

export function normalizeRouteRow(row: Record<string, unknown>): ScopedRouteRow {
  return {
    file_id: String(row.file_id),
    method: String(row.method),
    path: String(row.path),
    line: Number(row.line),
  };
}

export function normalizeEdgeRow(row: Record<string, unknown>): ScopedEdgeRow {
  return {
    source_file_id: String(row.source_file_id),
    target_file_id: String(row.target_file_id),
    kind: String(row.kind),
  };
}

export function normalizeEntryPointRow(row: Record<string, unknown>): ScopedEntryPointRow {
  return {
    path: String(row.path),
    kind: String(row.kind),
    source: String(row.source),
    manifest_path: row.manifest_path == null ? null : String(row.manifest_path),
    detail: row.detail == null ? null : String(row.detail),
    resolved: Boolean(row.resolved),
  };
}

export function assertValidRange(start: number, end: number) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1 || start > end) {
    throw new RangeError(`invalid line range ${start}..${end}`);
  }
}

/** Request-local metadata and verified windows; never share across requests. */
export function createRetrievalSnapshot(db: Db, analysisId: string, publication: BackfillDeps['publication']) {
  const entries = new Map<string, Promise<unknown>>();
  return {
    read<T>(key: string, load: () => Promise<T>): Promise<T> {
      const existing = entries.get(key);
      if (existing) return existing as Promise<T>;
      const pending = load();
      entries.set(key, pending);
      // Optional reads use undefined for a failed load, distinct from a
      // successful empty table. Neither failure may poison later passes.
      void pending.then(value => {
        if (value === undefined && entries.get(key) === pending) entries.delete(key);
      }, () => {
        if (entries.get(key) === pending) entries.delete(key);
      });
      return pending;
    },
    matches(candidate: Db, id: string, pin: BackfillDeps['publication']) {
      return candidate === db && id === analysisId && pin === publication;
    },
  };
}

/** Production Supabase-backed ScopedAnalysisReader for a pinned PublicationScope. */
export function createSupabaseScopedAnalysisReader(options: {
  db: Db;
  analysisId: string;
  backfillDeps: BackfillDeps;
  observer: QAObserver;
  snapshot?: ReturnType<typeof createRetrievalSnapshot>;
}): ScopedAnalysisReader {
  const pin = assertValidScopedPublication(options.analysisId, options.backfillDeps.publication);
  const scope = toPublicationScope(pin);
  return buildSupabaseScopedAnalysisReader(options.db, options.analysisId, options.backfillDeps, options.observer, scope, options.snapshot);
}

function buildSupabaseScopedAnalysisReader(
  db: Db,
  analysisId: string,
  backfillDeps: BackfillDeps,
  observer: QAObserver,
  scope: PublicationScope,
  providedSnapshot?: ReturnType<typeof createRetrievalSnapshot>,
  overrideSource?: Pick<RetrievalSource, 'readMetadata' | 'readWindow'>,
): ScopedAnalysisReader {
  const pin = backfillDeps.publication;
  const snapshot = providedSnapshot ?? createRetrievalSnapshot(db, analysisId, pin);
  if (!snapshot.matches(db, analysisId, pin)) {
    throw new Error('Retrieval snapshot scope mismatch');
  }
  const coreSource = buildCoreRetrievalSource(db, analysisId, backfillDeps, observer, snapshot);
  const source = overrideSource
    ? { ...coreSource, readMetadata: overrideSource.readMetadata, readWindow: overrideSource.readWindow }
    : coreSource;

  const readFileRows = async () => {
    observer.signal?.throwIfAborted();
    const fileQuery = () => withinQuestionPublication(db
      .from('files')
      .select('id, path, hash, lines, content_status, file_roles(role, source)', { count: 'exact' })
      .eq('analysis_id', analysisId), pin)
      .is('skip_reason', null);
    const rows = await source.readMetadata('files', () => readComplete(fileQuery(), (from, to) => fileQuery().order('id').range(from, to)));
    observer.signal?.throwIfAborted();
    return (rows ?? []) as RawScopedFileRow[];
  };

  const readPackagingTable = async <T>(
    table: 'manifests' | 'dependencies' | 'config_references' | 'entry_points',
    columns: string,
  ): Promise<T[] | null> => {
    observer.signal?.throwIfAborted();
    const rows = await source.readMetadata(`packaging:${table}`, async () => {
      try {
        const { data, error } = await withinQuestionPublication(db.from(table).select(columns).eq('analysis_id', analysisId), pin);
        if (error) return undefined;
        return (data ?? []) as T[];
      } catch {
        return undefined;
      }
    });
    observer.signal?.throwIfAborted();
    return rows ?? null;
  };

  return {
    ...source,
    scope,
    listEligibleFiles: async () => normalizeEligibleFiles(await readFileRows()),
    listAllIndexedFiles: async () => (await readFileRows()).map(f => ({
      id: f.id,
      path: f.path,
      role: f.file_roles?.[0]?.role ?? f.role ?? null,
    })),
    readProjectTokens: async () => {
      observer.signal?.throwIfAborted();
      const row = await source.readMetadata('analysis-project', async () => {
        const { data, error } = await db
          .from('analyses')
          .select('projects(repo_name, repo_owner)')
          .eq('id', analysisId)
          .single();
        if (error) throw error;
        return data ?? null;
      });
      observer.signal?.throwIfAborted();
      const project = row?.projects as { repo_name?: string | null; repo_owner?: string | null } | null | undefined;
      return project ? { repoName: project.repo_name ?? null, repoOwner: project.repo_owner ?? null } : null;
    },
    listSymbols: async () => {
      observer.signal?.throwIfAborted();
      const rows = await source.readMetadata('symbols', async () => {
        let symbolRows: Record<string, unknown>[] = [];
        try {
          const query = () => withinQuestionPublication(db
            .from('symbols')
            .select('file_id, name, kind, line, end_line, exported', { count: 'exact' })
            .eq('analysis_id', analysisId), pin);
          symbolRows = await readComplete(query(), (from, to) => query().order('id').range(from, to));
        } catch {
          const query = () => withinQuestionPublication(db
            .from('symbols')
            .select('file_id, name, kind, line, exported', { count: 'exact' })
            .eq('analysis_id', analysisId), pin);
          const initial = await query();
          if (initial.error) throw initial.error;
          symbolRows = await readComplete(Promise.resolve(initial), (from, to) => query().order('id').range(from, to));
        }
        return symbolRows;
      });
      observer.signal?.throwIfAborted();
      return (rows ?? []).map(normalizeSymbolRow);
    },
    listEnrichedSymbols: async () => {
      observer.signal?.throwIfAborted();
      const rows = await source.readMetadata('enrichedSymbols', async () => {
        let symData: Record<string, unknown>[] = [];
        try {
          const query = () => withinQuestionPublication(db
            .from('symbols')
            .select('file_id, name, kind, line, end_line, exported, export_kind, signature, return_type, documentation', { count: 'exact' })
            .eq('analysis_id', analysisId), pin);
          const initial = await query();
          if (initial.error) return undefined;
          symData = await readComplete(Promise.resolve(initial), (from, to) => query().order('id').range(from, to));
        } catch {
          const query = () => withinQuestionPublication(db
            .from('symbols')
            .select('file_id, name, kind, line, exported', { count: 'exact' })
            .eq('analysis_id', analysisId), pin);
          const initial = await query();
          if (initial.error) return undefined;
          symData = await readComplete(Promise.resolve(initial), (from, to) => query().order('id').range(from, to));
        }
        return symData;
      });
      observer.signal?.throwIfAborted();
      return (rows ?? []).map(normalizeEnrichedSymbolRow);
    },
    listRoutes: async () => {
      observer.signal?.throwIfAborted();
      const routeQuery = () => withinQuestionPublication(db
        .from('routes')
        .select('file_id, method, path, line', { count: 'exact' })
        .eq('analysis_id', analysisId), pin);
      const rows = await source.readMetadata('routes', async () => {
        const first = await routeQuery();
        if (first.error) throw first.error;
        return readComplete(Promise.resolve(first), (from, to) => routeQuery().order('id').range(from, to));
      });
      observer.signal?.throwIfAborted();
      return (rows ?? []).map(normalizeRouteRow);
    },
    listEntryPoints: async () => {
      observer.signal?.throwIfAborted();
      const rows = await source.readMetadata('entry_points', async () => {
        const { data, error } = await withinQuestionPublication(db
          .from('entry_points')
          .select('path, kind, source, manifest_path, detail, resolved')
          .eq('analysis_id', analysisId), pin);
        if (!error && Array.isArray(data)) return data as Record<string, unknown>[];
        return [] as Record<string, unknown>[];
      });
      observer.signal?.throwIfAborted();
      return (rows ?? []).map(normalizeEntryPointRow);
    },
    listEdgesForFiles: async (fileIds: readonly string[]) => {
      observer.signal?.throwIfAborted();
      const focus = [...new Set(fileIds)].sort();
      if (focus.length === 0) return [];
      const rows = await source.readMetadata(`edges:${focus.join(',')}`, async () => {
        const { data, error } = await withinQuestionPublication(db
          .from('edges')
          .select('source_file_id, target_file_id, kind')
          .eq('analysis_id', analysisId), pin)
          .or(`source_file_id.in.(${focus.join(',')}),target_file_id.in.(${focus.join(',')})`);
        if (error) return [];
        return (data ?? []) as Record<string, unknown>[];
      });
      observer.signal?.throwIfAborted();
      return rows.map(normalizeEdgeRow);
    },
    listAllEdges: async () => {
      observer.signal?.throwIfAborted();
      const edgeQuery = () => withinQuestionPublication(db
        .from('edges')
        .select('source_file_id, target_file_id', { count: 'exact' })
        .eq('analysis_id', analysisId), pin);
      const rows = await source.readMetadata('all-edges', () =>
        readComplete(edgeQuery(), (from, to) => edgeQuery().order('id').range(from, to)));
      observer.signal?.throwIfAborted();
      return (rows ?? []).map(r => ({
        source_file_id: String((r as Record<string, unknown>).source_file_id),
        target_file_id: String((r as Record<string, unknown>).target_file_id),
      }));
    },
    listManifests: () => readPackagingTable<ScopedManifestRow>('manifests', 'path, dir, ecosystem, name, workspaces, scripts, problems'),
    listDependencies: () => readPackagingTable<ScopedDependencyRow>('dependencies', 'name, version, kind, manifest_path, dir, imported_by'),
    listConfigReferences: () => readPackagingTable<ScopedConfigReferenceRow>('config_references', 'file_path, variable, line, kind, detail'),
    listDetailedEntryPoints: () => readPackagingTable<ScopedDetailedEntryPointRow>(
      'entry_points',
      'path, kind, source, manifest_path, detail, resolved, unresolved_reason, via',
    ),
    listManifestContentStatuses: async (paths: readonly string[]) => {
      observer.signal?.throwIfAborted();
      if (paths.length === 0) return new Map<string, ManifestStatus>();
      const sortedPaths = [...new Set(paths)].sort();
      const rows = await source.readMetadata(`manifest-status:${sortedPaths.join(',')}`, async () => {
        const { data } = await withinQuestionPublication(db
          .from('files')
          .select('path, content_status')
          .eq('analysis_id', analysisId), pin)
          .in('path', sortedPaths);
        return (data ?? []) as { path: string; content_status: ManifestStatus }[];
      });
      observer.signal?.throwIfAborted();
      return new Map<string, ManifestStatus>(rows.map(f => [f.path, f.content_status]));
    },
  };
}

function buildCoreRetrievalSource(
  db: Db,
  analysisId: string,
  backfillDeps: BackfillDeps,
  observer: QAObserver,
  snapshot?: ReturnType<typeof createRetrievalSnapshot>,
) {
  const { publication } = backfillDeps;
  if (snapshot && !snapshot.matches(db, analysisId, publication)) {
    throw new Error('Retrieval snapshot scope mismatch');
  }
  const readMetadata = <T>(key: string, load: () => Promise<T>) => snapshot ? snapshot.read(key, load) : load();
  if (publication && publication.analysisId !== analysisId) {
    throw new Error('Retrieval publication does not belong to the analysis');
  }
  const readWindow = async (file: ScopedFileInput, start: number, end: number) => {
    observer.signal?.throwIfAborted();
    assertValidRange(start, end);
    const content = await readMetadata(JSON.stringify(['file-text', file.fileId, file.contentHash]), async () => {
      observer.onActivity?.({ type: 'reading', path: file.path });
      const text = await getFileContent(db, file.fileId, publication ? { ...backfillDeps, expectedHash: file.contentHash } : backfillDeps);
      observer.signal?.throwIfAborted();
      if (text !== null) observer.onActivity?.({ type: 'read', path: file.path });
      return text ?? undefined;
    });
    observer.signal?.throwIfAborted();
    return content === undefined ? null : sliceLines(content, start, end);
  };
  const readContent = async (file: ScopedFileInput) => {
    observer.signal?.throwIfAborted();
    observer.onActivity?.({ type: 'reading', path: file.path });
    // Do not memoize authorization or failure. The content service may reuse
    // verified bytes, but rechecks file/publication eligibility on every call.
    const text = await getFileContent(db, file.fileId, { ...backfillDeps, expectedHash: file.contentHash });
    observer.signal?.throwIfAborted();
    if (text !== null) observer.onActivity?.({ type: 'read', path: file.path });
    return text;
  };
  const prefetched = new Set<string>();
  const prefetch = async (files: readonly ScopedFileInput[]) => {
    observer.signal?.throwIfAborted();
    if (!snapshot) return;
    const missing = files.filter((f) => {
      const k = `${f.fileId}:${f.contentHash}`;
      if (prefetched.has(k)) return false;
      prefetched.add(k);
      return true;
    });
    if (missing.length === 0) return;
    const loaded = await prefetchFileContents(db, missing, backfillDeps).catch(() => new Map<string, string>());
    for (const f of missing) {
      const text = loaded.get(f.fileId);
      if (text !== undefined) {
        void readMetadata(JSON.stringify(['file-text', f.fileId, f.contentHash]), async () => text);
      }
    }
  };
  return { publication, readMetadata, readWindow, readContent, prefetch };
}

export function isScopedAnalysisReader(source: RetrievalSource | ScopedAnalysisReader): source is ScopedAnalysisReader {
  return 'listEligibleFiles' in source && typeof source.listEligibleFiles === 'function';
}

export function ensureScopedAnalysisReader(
  db: Db,
  analysisId: string,
  source: RetrievalSource | ScopedAnalysisReader,
  observer: QAObserver = {},
): ScopedAnalysisReader {
  if (isScopedAnalysisReader(source)) return source;
  const backfillDeps: BackfillDeps = { publication: source.publication };
  const scope: PublicationScope = source.publication
    ? toPublicationScope(assertValidScopedPublication(analysisId, source.publication))
    : { kind: 'legacy-unmanaged', organizationId: '', analysisId, publicationId: null };
  return buildSupabaseScopedAnalysisReader(db, analysisId, backfillDeps, observer, scope, undefined, source);
}

/** The request's scope-checked metadata and physical source access. */
export function createRetrievalSource(
  db: Db,
  analysisId: string,
  backfillDeps: BackfillDeps,
  observer: QAObserver,
  snapshot?: ReturnType<typeof createRetrievalSnapshot>,
): ScopedAnalysisReader {
  if (backfillDeps.publication) {
    return createSupabaseScopedAnalysisReader({ db, analysisId, backfillDeps, observer, snapshot });
  }
  return buildSupabaseScopedAnalysisReader(
    db,
    analysisId,
    backfillDeps,
    observer,
    { kind: 'legacy-unmanaged', organizationId: '', analysisId, publicationId: null },
    snapshot,
  );
}
