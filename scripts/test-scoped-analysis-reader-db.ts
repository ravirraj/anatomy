import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseScopedAnalysisReader, createRetrievalSnapshot } from '../lib/ai/retrieval-source.ts';
import type { QuestionPublication } from '../lib/analysis/question-publication.ts';
import { putContents } from '../lib/content/store.ts';
import { createAdminSupabase } from '../lib/supabase/admin.ts';
import type { Database } from '../lib/supabase/database.types.ts';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function assertDisposableLocalTarget() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  assert(url, 'NEXT_PUBLIC_SUPABASE_URL is required');
  const parsed = new URL(url);
  assert(parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost', `Refusing non-local database host: ${parsed.hostname}`);
}

function makeMemberClient(orgId: string): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const jwtSecret = process.env.SUPABASE_TEST_JWT_SECRET || 'super-secret-jwt-token-with-at-least-32-characters-long';
  const now = Math.floor(Date.now() / 1000);
  const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    aud: 'authenticated',
    exp: now + 300,
    iat: now,
    role: 'authenticated',
    sub: `member-${orgId}`,
    o: { id: orgId },
    org_id: orgId,
  })}`;
  const sig = createHmac('sha256', jwtSecret).update(unsigned).digest('base64url');
  return createClient<Database>(url, anonKey, { accessToken: async () => `${unsigned}.${sig}` });
}

async function run() {
  assertDisposableLocalTarget();
  const admin = createAdminSupabase();
  const prefix = `scoped_reader_db_${Date.now()}`;
  const orgA = `${prefix}_a`;
  const orgB = `${prefix}_b`;
  const projA = randomUUID();
  const projLegacy = randomUUID();
  const projB = randomUUID();
  const managedAnalysis = randomUUID();
  const legacyAnalysis = randomUUID();
  const pubCurrent = randomUUID();
  const pubStale = randomUUID();
  const revision = 'a'.repeat(40);
  const freezeToken = 'b'.repeat(64);

  try {
    await admin.from('organizations').insert([{ id: orgA }, { id: orgB }]).throwOnError();
    await admin.from('projects').insert([
      { id: projA, organization_id: orgA, repo_owner: 'test-owner', repo_name: 'scoped-repo' },
      { id: projLegacy, organization_id: orgA, repo_owner: 'test-owner', repo_name: 'legacy-repo' },
      { id: projB, organization_id: orgB, repo_owner: 'other-owner', repo_name: 'other-repo' },
    ]).throwOnError();

    const nowIso = new Date().toISOString();
    await admin.from('analyses').insert([
      {
        id: managedAnalysis, organization_id: orgA, project_id: projA, status: 'complete',
        commit_sha: revision, coverage: {}, detected_projects: [], schema_version: 7, stage: 'store',
        started_at: nowIso, finished_at: nowIso,
      },
      {
        id: legacyAnalysis, organization_id: orgA, project_id: projLegacy, status: 'complete',
        commit_sha: revision, coverage: {}, detected_projects: [], schema_version: 7, stage: 'store',
        started_at: nowIso, finished_at: nowIso,
      },
    ]).throwOnError();

    const codeBody = 'export function alpha() {\n  return 42;\n}\n';
    const codeHash = sha256(codeBody);
    const pkgBody = '{"name":"scoped-repo"}\n';
    const pkgHash = sha256(pkgBody);
    const legacyBody = 'export const legacyValue = 7;\n';
    const legacyHash = sha256(legacyBody);

    await putContents(admin, orgA, Buffer.from(codeBody, 'utf8'));
    await putContents(admin, orgA, Buffer.from(pkgBody, 'utf8'));
    await putContents(admin, orgA, Buffer.from(legacyBody, 'utf8'));

    const fileCode = randomUUID();
    const filePkg = randomUUID();
    const fileExcluded = randomUUID();
    const fileStale = randomUUID();
    const fileLegacy = randomUUID();

    // Seed legacy rows through PostgREST
    await admin.from('files').insert([
      {
        id: fileLegacy, organization_id: orgA, analysis_id: legacyAnalysis, publication_id: null,
        path: 'src/legacy.ts', hash: legacyHash, lines: 1, bytes: Buffer.byteLength(legacyBody),
        fan_in: 0, fan_out: 0, content_status: 'stored', module: 'src',
      },
    ]).throwOnError();
    await admin.from('symbols').insert([
      { organization_id: orgA, analysis_id: legacyAnalysis, publication_id: null, file_id: fileLegacy, name: 'legacyValue', kind: 'const', line: 1, exported: true },
    ]).throwOnError();

    // Seed managed publication + rows directly in the disposable DB
    const dbUrl = process.env.LOCAL_DB_URL;
    assert(dbUrl, 'LOCAL_DB_URL is required for disposable publication seeding');
    const pgClient = new pg.Client({ connectionString: dbUrl });
    await pgClient.connect();
    try {
      await pgClient.query('begin');
      await pgClient.query("set local session_replication_role = 'replica'");
      await pgClient.query(
        `insert into public.analysis_publications(
          organization_id, analysis_id, publication_id, attempt, state, semantics_status, absent_reason,
          envelope_version, parser_version, semantic_version, revision_j, validation_policy_id_j, validation_policy_version_j,
          frozen_at, sealed_at, manifest_digest, base_digest, envelope_digest
        ) values
          ($1, $2, $3, 1, 'superseded', 'absent', 'not-requested', 1, 7, null, $4, '"test"', '"1"', null, null, null, null, null),
          ($1, $2, $5, 2, 'sealed', 'absent', 'not-requested', 1, 7, null, $4, '"test"', '"1"', now(), now(), $6, $7, $8)`,
        [orgA, managedAnalysis, pubStale, JSON.stringify(revision), pubCurrent, freezeToken, '1'.repeat(64), '2'.repeat(64)],
      );
      await pgClient.query('update public.analyses set active_publication_id = $1 where id = $2', [pubCurrent, managedAnalysis]);
      await pgClient.query(
        `insert into public.files(id, organization_id, analysis_id, publication_id, publication_key, input_ordinal, path, hash, lines, bytes, fan_in, fan_out, content_status, module, exports) values
          ($1, $6, $7, $8, $8, 0, 'src/alpha.ts', $9, 3, $11, 0, 0, 'stored', 'src', '{}'),
          ($2, $6, $7, $8, $8, 1, 'package.json', $10, 1, $12, 0, 0, 'stored', 'root', '{}'),
          ($3, $6, $7, $8, $8, 2, 'src/excluded.ts', $9, 3, $11, 0, 0, 'excluded', 'src', '{}'),
          ($4, $6, $7, $5, $5, 0, 'src/stale.ts', $9, 3, $11, 0, 0, 'stored', 'src', '{}')`,
        [fileCode, filePkg, fileExcluded, fileStale, pubStale, orgA, managedAnalysis, pubCurrent, codeHash, pkgHash, Buffer.byteLength(codeBody), Buffer.byteLength(pkgBody)],
      );
      await pgClient.query(
        `insert into public.symbols(organization_id, analysis_id, publication_id, publication_key, input_ordinal, file_id, name, kind, line, exported)
         select $1, $2, $3, $3, g, $4, 'sym_' || lpad(g::text, 4, '0'), 'function', 1, true
         from generate_series(0, 1049) as g`,
        [orgA, managedAnalysis, pubCurrent, fileCode],
      );
      await pgClient.query(
        `insert into public.symbols(organization_id, analysis_id, publication_id, publication_key, input_ordinal, file_id, name, kind, line, exported)
         values ($1, $2, $3, $3, 0, $4, 'staleSym', 'function', 1, true)`,
        [orgA, managedAnalysis, pubStale, fileStale],
      );
      await pgClient.query(
        `insert into public.routes(organization_id, analysis_id, publication_id, publication_key, input_ordinal, file_id, method, path, line) values
          ($1, $2, $3, $3, 0, $4, 'GET', '/alpha', 1),
          ($1, $2, $5, $5, 0, $6, 'GET', '/stale', 1)`,
        [orgA, managedAnalysis, pubCurrent, fileCode, pubStale, fileStale],
      );
      await pgClient.query(
        `insert into public.edges(organization_id, analysis_id, publication_id, publication_key, input_ordinal, source_file_id, target_file_id, kind, specifier, type_only, line) values
          ($1, $2, $3, $3, 0, $4, $5, 'import', '../package.json', false, 1),
          ($1, $2, $6, $6, 0, $7, $5, 'import', '../package.json', false, 1)`,
        [orgA, managedAnalysis, pubCurrent, fileCode, filePkg, pubStale, fileStale],
      );
      await pgClient.query('commit');
    } finally {
      await pgClient.end();
    }

    const memberA = makeMemberClient(orgA);
    const memberB = makeMemberClient(orgB);

    const managedPin: QuestionPublication = {
      organizationId: orgA,
      analysisId: managedAnalysis,
      publicationId: pubCurrent,
      attempt: 2,
      freezeToken,
      revision,
      startedAt: null,
      finishedAt: null,
    };

    const readerA = createSupabaseScopedAnalysisReader({
      db: memberA,
      analysisId: managedAnalysis,
      backfillDeps: { publication: managedPin },
      observer: {},
    });

    // 1. Managed scoping + CI-4 gate
    const eligible = await readerA.listEligibleFiles();
    assert.deepEqual([...eligible.keys()], [fileCode, filePkg].sort());
    assert.equal(eligible.has(fileExcluded), false);
    assert.equal(eligible.has(fileStale), false);

    // 2. Multi-page pagination (>1000 rows) + deterministic ordering + publication isolation
    const symbols = await readerA.listSymbols();
    assert.equal(symbols.length, 1050, 'must paginate past 1000 PostgREST row cap');
    assert.equal(symbols.some(s => s.name === 'staleSym'), false);

    const routes = await readerA.listRoutes();
    assert.equal(routes.length, 1);
    assert.equal(routes[0].path, '/alpha');

    const edges = await readerA.listEdgesForFiles([fileCode]);
    assert.equal(edges.length, 1);
    assert.equal(edges[0].target_file_id, filePkg);

    const project = await readerA.readProjectTokens();
    assert.deepEqual(project, { repoName: 'scoped-repo', repoOwner: 'test-owner' });

    // 3. Physical content integrity
    assert.equal(await readerA.readWindow({ fileId: fileCode, contentHash: codeHash, path: 'src/alpha.ts' }, 1, 2), 'export function alpha() {\n  return 42;');
    assert.equal(await readerA.readContent({ fileId: fileCode, contentHash: codeHash, path: 'src/alpha.ts' }), codeBody);
    assert.equal(await readerA.readContent({ fileId: fileCode, contentHash: '0'.repeat(64), path: 'src/alpha.ts' }), null);
    assert.equal(await readerA.readContent({ fileId: fileExcluded, contentHash: codeHash, path: 'src/excluded.ts' }), null);

    // 4. Legacy scoping
    const legacyPin: QuestionPublication = {
      organizationId: orgA,
      analysisId: legacyAnalysis,
      publicationId: null,
      revision,
      startedAt: null,
      finishedAt: null,
    };
    const legacyReader = createSupabaseScopedAnalysisReader({
      db: memberA,
      analysisId: legacyAnalysis,
      backfillDeps: { publication: legacyPin },
      observer: {},
    });
    const legacyFiles = await legacyReader.listEligibleFiles();
    assert.deepEqual([...legacyFiles.keys()], [fileLegacy]);
    assert.equal((await legacyReader.listSymbols())[0]?.name, 'legacyValue');
    assert.equal(await legacyReader.readContent({ fileId: fileLegacy, contentHash: legacyHash, path: 'src/legacy.ts' }), legacyBody);

    // 5. Cross-organization rejection under live RLS
    const foreignReader = createSupabaseScopedAnalysisReader({
      db: memberB,
      analysisId: managedAnalysis,
      backfillDeps: { publication: managedPin },
      observer: {},
    });
    assert.equal((await foreignReader.listEligibleFiles()).size, 0);
    assert.equal(await foreignReader.readContent({ fileId: fileCode, contentHash: codeHash, path: 'src/alpha.ts' }), null);
    await assert.rejects(() => foreignReader.readProjectTokens());

    // 6. Cancellation & failed-promise eviction
    const ac = new AbortController();
    const cancelledReader = createSupabaseScopedAnalysisReader({
      db: memberA,
      analysisId: managedAnalysis,
      backfillDeps: { publication: managedPin },
      observer: { signal: ac.signal },
    });
    ac.abort(new Error('aborted-by-caller'));
    await assert.rejects(() => cancelledReader.listEligibleFiles(), /aborted-by-caller/);

    const snapshot = createRetrievalSnapshot(memberA, managedAnalysis, managedPin);
    await assert.rejects(() => snapshot.read('evict-test', async () => { throw new Error('transient'); }), /transient/);
    const recovered = await snapshot.read('evict-test', async () => 'ok');
    assert.equal(recovered, 'ok');

    console.log('PASS ScopedAnalysisReader live disposable DB integration: 6 checks passed');
  } finally {
    await admin.from('organizations').delete().in('id', [orgA, orgB]);
    const { data: leftover } = await admin.from('organizations').select('id').in('id', [orgA, orgB]);
    assert.equal(leftover?.length ?? 0, 0, 'test organizations must be cleaned up');
  }
}

await run();
