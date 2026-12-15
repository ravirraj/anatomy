import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { QuestionPublication } from '../lib/analysis/question-publication.ts';
import { AnalysisLoadError } from '../lib/analysis/serving.ts';
import {
  createRetrievalSnapshot,
  createSupabaseScopedAnalysisReader,
} from '../lib/ai/retrieval-source.ts';
import { createInMemoryScopedAnalysisReader } from './fixtures/in-memory-scoped-analysis-reader.ts';
import type { Db } from '../lib/ai/retrieval-model.ts';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

const orgA = 'org-a';
const orgB = 'org-b';
const analysisA = '11111111-1111-4111-8111-111111111111';
const analysisB = '22222222-2222-4222-8222-222222222222';
const pubA = '33333333-3333-4333-8333-333333333333';
const pubB = '44444444-4444-4444-8444-444444444444';

const managedPin: QuestionPublication = {
  organizationId: orgA,
  analysisId: analysisA,
  publicationId: pubA,
  attempt: 1,
  freezeToken: 'a'.repeat(64),
  revision: 'r'.repeat(40),
  startedAt: '2026-01-01T00:00:00Z',
  finishedAt: '2026-01-01T00:01:00Z',
};

const legacyPin: QuestionPublication = {
  organizationId: orgA,
  analysisId: analysisA,
  publicationId: null,
  revision: 'r'.repeat(40),
  startedAt: '2026-01-01T00:00:00Z',
  finishedAt: '2026-01-01T00:01:00Z',
};

const srcApp = 'line1\nline2\nline3\nline4';
const srcAppHash = sha256(srcApp);
const pkgJson = '{"name":"demo"}';
const pkgHash = sha256(pkgJson);
const srcQuarantined = 'secret\nline2';
const srcQuarantinedHash = sha256(srcQuarantined);

test('ScopedAnalysisReader fails closed on missing or mismatched scope', () => {
  assert.throws(
    () => createSupabaseScopedAnalysisReader({
      db: {} as Db,
      analysisId: analysisA,
      backfillDeps: {},
      observer: {},
    }),
    (err: unknown) => err instanceof AnalysisLoadError && err.code === 'invalid-serving-pointer',
  );

  assert.throws(
    () => createSupabaseScopedAnalysisReader({
      db: {} as Db,
      analysisId: analysisB,
      backfillDeps: { publication: managedPin },
      observer: {},
    }),
    (err: unknown) => err instanceof AnalysisLoadError && err.code === 'invalid-serving-pointer',
  );

  assert.throws(
    () => createInMemoryScopedAnalysisReader({
      analysisId: analysisA,
      publication: { ...managedPin, publicationId: '' } as QuestionPublication,
      files: [],
    }),
    (err: unknown) => err instanceof AnalysisLoadError && err.code === 'invalid-serving-pointer',
  );

  assert.throws(
    () => createInMemoryScopedAnalysisReader({
      analysisId: analysisA,
      publication: managedPin,
      expectedOrganizationId: orgB,
      files: [],
    }),
    (err: unknown) => err instanceof AnalysisLoadError && err.code === 'publication-turnover',
  );

  assert.throws(
    () => createInMemoryScopedAnalysisReader({
      analysisId: analysisA,
      publication: managedPin,
      expectedPublicationId: pubB,
      files: [],
    }),
    (err: unknown) => err instanceof AnalysisLoadError && err.code === 'publication-turnover',
  );
});

test('ScopedAnalysisReader isolates org, analysis, and managed vs legacy publication rows', async () => {
  const files = [
    { id: 'f-b', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/b.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: srcApp, role: 'service' },
    { id: 'f-a', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'package.json', hash: pkgHash, lines: 1, content_status: 'stored', content: pkgJson },
    { id: 'f-foreign-org', organizationId: orgB, analysisId: analysisA, publicationId: pubA, path: 'src/foreign.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: srcApp },
    { id: 'f-foreign-analysis', organizationId: orgA, analysisId: analysisB, publicationId: pubA, path: 'src/other-analysis.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: srcApp },
    { id: 'f-old-pub', organizationId: orgA, analysisId: analysisA, publicationId: pubB, path: 'src/old-pub.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: srcApp },
    { id: 'f-legacy', organizationId: orgA, analysisId: analysisA, publicationId: null, path: 'src/legacy.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: srcApp },
  ];

  const managed = createInMemoryScopedAnalysisReader({
    analysisId: analysisA,
    publication: managedPin,
    files,
    symbols: [
      { id: 's-2', organizationId: orgA, analysisId: analysisA, publicationId: pubA, file_id: 'f-b', name: 'beta', kind: 'function', line: 2, end_line: 4, exported: true },
      { id: 's-1', organizationId: orgA, analysisId: analysisA, publicationId: pubA, file_id: 'f-b', name: 'alpha', kind: 'function', line: 1, exported: true },
      { id: 's-old', organizationId: orgA, analysisId: analysisA, publicationId: pubB, file_id: 'f-old-pub', name: 'stale', kind: 'function', line: 1, exported: true },
    ],
    edges: [
      { id: 'e-1', organizationId: orgA, analysisId: analysisA, publicationId: pubA, source_file_id: 'f-b', target_file_id: 'f-a', kind: 'import' },
      { id: 'e-legacy', organizationId: orgA, analysisId: analysisA, publicationId: null, source_file_id: 'f-legacy', target_file_id: 'f-a', kind: 'import' },
    ],
  });

  assert.equal(managed.scope.kind, 'managed');
  const eligible = await managed.listEligibleFiles();
  assert.deepEqual([...eligible.keys()], ['f-a', 'f-b']);
  assert.equal(eligible.get('f-b')?.role, 'service');

  const syms = await managed.listSymbols();
  assert.deepEqual(syms.map(s => s.name), ['alpha', 'beta']);

  const edges = await managed.listEdgesForFiles(['f-b']);
  assert.equal(edges.length, 1);
  assert.equal(edges[0].target_file_id, 'f-a');

  const legacy = createInMemoryScopedAnalysisReader({
    analysisId: analysisA,
    publication: legacyPin,
    files,
    edges: [
      { id: 'e-1', organizationId: orgA, analysisId: analysisA, publicationId: pubA, source_file_id: 'f-b', target_file_id: 'f-a', kind: 'import' },
      { id: 'e-legacy', organizationId: orgA, analysisId: analysisA, publicationId: null, source_file_id: 'f-legacy', target_file_id: 'f-a', kind: 'import' },
    ],
  });
  assert.equal(legacy.scope.kind, 'legacy-unmanaged');
  assert.equal(legacy.scope.publicationId, null);
  assert.deepEqual([...(await legacy.listEligibleFiles()).keys()], ['f-legacy']);
  assert.equal((await legacy.listEdgesForFiles(['f-legacy'])).length, 1);
});

test('ScopedAnalysisReader enforces CI-4 filtering, quarantine, hash integrity, and line ranges', async () => {
  const reader = createInMemoryScopedAnalysisReader({
    analysisId: analysisA,
    publication: managedPin,
    files: [
      { id: 'f-ok', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/ok.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: srcApp },
      { id: 'f-excluded', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/excluded.ts', hash: srcAppHash, lines: 4, content_status: 'excluded', content: srcApp },
      { id: 'f-legacy-unclassified', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/unclassified.ts', hash: srcAppHash, lines: 4, content_status: 'legacy_unclassified', content: srcApp },
      { id: 'f-skipped', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/skipped.ts', hash: srcAppHash, lines: 4, content_status: 'stored', skip_reason: 'too-large', content: srcApp },
      { id: 'f-readme', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'README.md', hash: pkgHash, lines: 1, content_status: 'stored', content: pkgJson },
      { id: 'f-manifest-absent', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'package.json', hash: pkgHash, lines: 1, content_status: 'absent', content: pkgJson },
      { id: 'f-quarantined', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/quarantined.ts', hash: srcQuarantinedHash, lines: 2, content_status: 'stored', quarantined: true, content: srcQuarantined },
      { id: 'f-corrupt', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/corrupt.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: 'tampered' },
    ],
  });

  const eligible = await reader.listEligibleFiles();
  assert.deepEqual([...eligible.keys()], ['f-corrupt', 'f-ok', 'f-quarantined']);

  assert.equal(await reader.readWindow({ fileId: 'f-ok', contentHash: srcAppHash, path: 'src/ok.ts' }, 2, 3), 'line2\nline3');
  await assert.rejects(
    () => reader.readWindow({ fileId: 'f-ok', contentHash: srcAppHash, path: 'src/ok.ts' }, 3, 2),
    RangeError,
  );
  assert.equal(await reader.readWindow({ fileId: 'f-quarantined', contentHash: srcQuarantinedHash, path: 'src/quarantined.ts' }, 1, 2), null);
  assert.equal(await reader.readContent({ fileId: 'f-excluded', contentHash: srcAppHash, path: 'src/excluded.ts' }), null);
  assert.equal(await reader.readContent({ fileId: 'f-corrupt', contentHash: srcAppHash, path: 'src/corrupt.ts' }), null);
  assert.equal(await reader.readWindow({ fileId: 'f-ok', contentHash: '0'.repeat(64), path: 'src/ok.ts' }, 1, 2), null);
});

test('ScopedAnalysisReader memoizes per request, evicts failures, and respects cancellation & auth', async () => {
  const queries: string[] = [];
  let failFiles = true;
  let authorized = true;
  const controller = new AbortController();

  const reader = createInMemoryScopedAnalysisReader({
    analysisId: analysisA,
    publication: managedPin,
    observer: { signal: controller.signal },
    files: [
      { id: 'f-ok', organizationId: orgA, analysisId: analysisA, publicationId: pubA, path: 'src/ok.ts', hash: srcAppHash, lines: 4, content_status: 'stored', content: srcApp },
    ],
    hooks: {
      onQuery: op => queries.push(op),
      failOp: op => op === 'files' && failFiles ? new AnalysisLoadError('rpc-failure') : undefined,
      checkAuthorization: () => { if (!authorized) throw new AnalysisLoadError('unauthorized'); },
    },
  });

  // Failed promise must be evicted so retry succeeds
  await assert.rejects(
    () => reader.listEligibleFiles(),
    (err: unknown) => err instanceof AnalysisLoadError && err.code === 'rpc-failure',
  );
  failFiles = false;
  const first = await reader.listEligibleFiles();
  const second = await reader.listEligibleFiles();
  assert.equal(first.size, 1);
  assert.equal(second.size, 1);
  assert.equal(queries.filter(q => q === 'files').length, 2, '1 failed + 1 cached success');

  // readContent must never memoize authorization
  assert.equal(await reader.readContent({ fileId: 'f-ok', contentHash: srcAppHash, path: 'src/ok.ts' }), srcApp);
  authorized = false;
  await assert.rejects(
    () => reader.readContent({ fileId: 'f-ok', contentHash: srcAppHash, path: 'src/ok.ts' }),
    (err: unknown) => err instanceof AnalysisLoadError && err.code === 'unauthorized',
  );

  // Cancellation aborts immediately
  authorized = true;
  controller.abort(new Error('cancelled'));
  await assert.rejects(() => reader.listSymbols(), /cancelled/);
});

test('createSupabaseScopedAnalysisReader filters by publication and normalizes rows', async () => {
  const seenTables: string[] = [];
  const seenFilters: Array<{ table: string; col: string; val: unknown }> = [];
  const mockDb = {
    from(table: string) {
      seenTables.push(table);
      const chain = {
        select() { return chain; },
        eq(col: string, val: unknown) { seenFilters.push({ table, col, val }); return chain; },
        is(col: string, val: unknown) { seenFilters.push({ table, col, val }); return chain; },
        or() { return chain; },
        order() { return chain; },
        range() { return chain; },
        async single() {
          if (table === 'analyses') return { data: { projects: { repo_name: 'carto-graph', repo_owner: 'org' } }, error: null };
          return { data: null, error: null };
        },
        then(resolve: (value: unknown) => void) {
          if (table === 'files') {
            return resolve({
              data: [
                { id: 'f-2', path: 'src/b.ts', hash: srcAppHash, lines: 4, content_status: 'stored', file_roles: [{ role: 'util', source: 'convention' }] },
                { id: 'f-1', path: 'src/a.ts', hash: srcAppHash, lines: 4, content_status: 'excluded', file_roles: [] },
              ],
              error: null,
              count: 2,
            });
          }
          if (table === 'symbols') {
            return resolve({ data: [{ file_id: 'f-2', name: 'fn', kind: 'function', line: 1, end_line: 3, exported: true }], error: null, count: 1 });
          }
          return resolve({ data: [], error: null, count: 0 });
        },
      };
      return chain;
    },
  } as unknown as Db;

  const snapshot = createRetrievalSnapshot(mockDb, analysisA, managedPin);
  const reader = createSupabaseScopedAnalysisReader({
    db: mockDb,
    analysisId: analysisA,
    backfillDeps: { publication: managedPin },
    observer: {},
    snapshot,
  });

  const files = await reader.listEligibleFiles();
  assert.deepEqual([...files.keys()], ['f-2']);
  assert.equal(files.get('f-2')?.role, 'util');

  // Second call uses request-scoped snapshot
  await reader.listEligibleFiles();
  assert.equal(seenTables.filter(t => t === 'files').length, 1);
  assert(seenFilters.some(f => f.table === 'files' && f.col === 'publication_id' && f.val === pubA));

  const project = await reader.readProjectTokens();
  assert.deepEqual(project, { repoName: 'carto-graph', repoOwner: 'org' });

  const syms = await reader.listSymbols();
  assert.equal(syms.length, 1);
  assert.equal(syms[0].end_line, 3);
});
