# Stage 3B — persistent semantic indexing

2026-12-12. Baseline `feat/hybrid-graph-rag` at **e357004**, committed Stage
3A.3. Stage 3B remains uncommitted. No push, model publication, remote migration,
production Q&A integration, root dependency change or parser change occurred.

## 1. Baseline and scope

Git, migrations, source storage, publication writer/validator/seal, serving
readback, managed ingestion and embedding ownership were inspected. The initial
unrelated `.claude/settings.local.json` is preserved. The complete committed
baseline and evidence are outside Git at:

`C:/Users/thorfinn/.codex/visualizations/2026/12/10/01a2602f-0b93-7ef2-80aa-4be951bce38f/stage3b`.

The baseline main suite passed all 55 commands, including 55 embedding tests.
The previous 8,600-input / 21.51-minute full-source result remains a Stage 3A.3
measurement on its recorded snapshot. It was not replaced by the small-repository
measurements below. The earlier 44-minute extrapolation is not a timing baseline.

## 2. Existing mechanisms reused

Managed ingestion still creates, freezes, physically validates and seals the
authoritative publication. The optional post-seal hook performs one awaited
enqueue RPC, catches failures and does no inference. Disabled scheduling returns
before DB access or provider construction. Legacy Q&A, routing, graph/lexical
retrieval, evidence and answer caches are unchanged.

The enqueue transport has a five-second AbortSignal deadline; a real SDK/stalled
fetch regression verifies that optional scheduling cannot wait indefinitely.

The worker uses `scopedPublicationReader` with a new explicit `current-sealed`
mode and the existing `validateFrozenPublication` reconstruction/commitment and
memory checks. The default frozen-candidate reader is unchanged. It uses the
existing source hash/size verifier, canonical IR/SemanticFacts structural chunker,
single-unit preparation, pure reuse planner, complete provider identity and
bounded length-aware document batches. No second parser or analysis system exists.

| Files | Change |
| --- | --- |
| New migration | Private storage, ownership, SQL lifecycle/search/GC and attestation cascade correction |
| `lib/embeddings/{persistence,indexer}.ts` | Verified sealed input, bounded durable execution and reuse |
| `lib/embeddings/{settings,scheduling,candidates}.ts`, `config.ts` | Metadata-only identity, bounded enqueue, typed status/candidates and worker-only backend construction |
| `lib/pipeline/run.ts` | Optional post-seal enqueue |
| `lib/semantic/publication-reader.ts`, `lib/content/store.ts` | Existing physical validation and source-verifier reuse |
| `lib/supabase/database.types.ts` | Three public RPC signatures matching the migration |
| New worker/test/acceptance/benchmark scripts, `package.json` | Explicit operation and evidence; no dependencies added |
| `.env.example`, project/architecture/setup/spec/report documents | Defaults, deployment requirements, results and next-stage scope |

## 3. Database schema and migration

`20261211092055_semantic_embedding_index.sql` was created with the installed
Supabase CLI's `migration new`, following repository conventions. The private
`semantic_indexing` schema contains:

| Table | Responsibility |
| --- | --- |
| `indexes` | Publication/model/preparation identity and durable job/lease |
| `files` | Per-file expected input manifest, byte coverage and completion |
| `occurrences` | Current publication's units, file hash, spans and provenance |
| `vectors` | Reusable exact-input vectors within one organization/project |
| `remote_authorizations` | Explicit operator permission for external processing |

Index/job identity is unique on organization, analysis, publication, complete
vector space and preparation policy. Composite FKs bind project, analysis,
publication, index, file and vector owners. No raw source is duplicated here.
Indexes, plans and occurrences cascade with authoritative owners; vectors cascade
with their project/organization and are otherwise reference protected.

## 4. pgvector compatibility and ordinary installations

The migration requires **pgvector >= 0.7 in `extensions`**. It installs an available
package there and refuses an incompatible version or another installed schema;
it never silently relocates an extension. Run migrations transactionally. Exact
cosine uses schema-qualified `<=>`; there is no HNSW/IVFFlat index.

Variable-dimension `vector`, an explicit dimensions column and dimension/norm
checks allow different providers without schema replacement. Compatibility is
still the full space identity, not dimensional equality. See the
[pgvector storage/search contract](https://github.com/pgvector/pgvector) and
[Supabase extension guidance](https://supabase.com/docs/guides/database/extensions/pgvector).

Supabase's PostgreSQL distribution bundles pgvector. A generic plain PostgreSQL
installation must install the extension package **even when application indexing
is disabled**, because this is a normal schema migration. This is an explicit
database deployment prerequisite, not another database/service or a model/runtime
requirement. Missing-package acceptance verifies transactional rollback with no
partial schemas. No model or optional native runtime enters ordinary deployments.

## 5. Ownership, RLS and trust boundaries

All five private tables enable RLS. Anonymous, authenticated and service roles
have no direct private-table access. Authenticated callers can use only the
status/candidate functions, which require a nonempty caller `sub`, the existing
organization claim contract, and the existing current sealed-publication check.
Metadata and vectors are treated as sensitive derived repository data.

`anatomy_embedding_worker` is NOLOGIN, NOBYPASSRLS and receives read-only source
and private-table SELECT policies plus specific mutation functions. It receives
no table DML and no API-role membership. It is a **trusted deployment-wide worker**,
with cross-tenant read capability, not a tenant principal. Provision its login
separately and never grant it to the API authenticator/browser role. Every worker
mutation derives authoritative organization/project/publication ownership from the
job and checks it explicitly. A content/input hash never authorizes source access.

Narrow SECURITY DEFINER functions are necessary to permit fenced writes/search
without granting underlying DML/vector SELECT. They have empty search paths,
qualified references and explicit grants; PUBLIC/anonymous grants are revoked.
The service role may enqueue, but cannot claim jobs, authorize remote projects,
inspect private tables or perform browser candidate searches.

## 6. Vector and preparation identity

The existing space hash binds model, revision, artifact, tokenizer, preprocessing,
pooling, normalization and dimensions, including adapter-added configuration.
Enqueue independently verifies that identity/hash relationship in SQL.

Index preparation identity additionally binds chunk policy/target, single-unit
policy/token ceiling and tokenizer/counting policy. Local mode uses the verified
tokenizer and target 384. API mode uses target 64 and an explicit conservative
UTF-8-byte budget; it needs no local model/tokenizer. The byte estimate is not a
claim of provider-tokenizer parity. Adapter byte/context limits remain enforced;
oversized inputs fail explicitly rather than truncate.

The full validated envelope digest binds index coverage. Vector reuse matches
actual prepared input and preparation/space identity, not file hash alone. Changed
semantic coverage can repartition identical files; new occurrences are always
prepared from the current envelope. Equal raw-source-only inputs may still reuse
vectors across renames or changed metadata because that metadata was not embedded.

## 7. Lifecycle

States are `pending`, `running`, `retryable`, `ready`, `failed`, `cancelled` and
`superseded`. Enqueue is idempotent and never resets a terminal job implicitly.
An explicit operator `resume` permits recovery after configuration repair.

Eligible work is limited to the selected exact identity/mode/policy and current
complete/sealed publication. Retired publications are superseded, never served.
Failed preparation/source validation cannot establish that repository source is
unrelated or absent from ordinary Q&A.

## 8. Executor and deployment

There was no suitable general durable embedding worker in the existing request
pipeline. `scripts/semantic-index-worker.mjs` is an explicit **one-job executor**;
it is not automatic background execution or a persistent polling daemon. A process
supervisor/operator invokes `run` again for queued/retryable work. A process crash
leaves durable work recoverable after lease expiry. A serverless request must not
run this command; use a host supporting long-lived processes.

For self-hosted Docker, run the command in an application checkout/container with
root dependencies installed, a network route to the same PostgreSQL database,
the dedicated worker connection supplied by a secret environment, and the optional
runtime/model mounted separately for local mode. For an existing Compose checkout,
an operator can invoke `docker compose run --rm --no-deps --entrypoint node anatomy
scripts/semantic-index-worker.mjs run` with an explicit environment/volume override.
The default Compose service does not automatically provide those credentials,
runtime, model mounts or a scheduler. No ordinary image/service was expanded.

## 9. Claims, leases and recovery

Atomic `FOR UPDATE SKIP LOCKED` claims issue a fresh UUID fence and a 90-second
lease, incrementing attempts. Heartbeats run every 15 seconds and before batches.
Expired claims can be replaced; each write checks the exact live fence. Completion
and batch/plan persistence also reject a lease that expires during the operation.
A real delayed-insert regression proves rollback after entering persistence and
then expiring the lease.

Worker mutations lock project, analysis and job in that order. The analysis SHARE
lock serializes with the existing publication swap; stale workers cannot mark a
new/retired publication ready. Claims perform bounded stale-job maintenance.

## 10. Idempotence and transaction boundaries

Each short SQL function is atomic. Inference/HTTP/source preparation hold no
database transaction. Real `pg_stat_activity` assertions verify idle/no active
transaction when the provider is invoked. A batch atomically persists vectors,
current occurrences and vector reference timestamps. Duplicate identical writes
are safe; conflicting identities/vectors/provenance fail and roll back.

File completion compares committed count/bytes **and the exact planned unit/input/
chunk/span manifest hash**. Completed file plans cannot receive later batches.
Index readiness requires all expected files completed and current source eligibility.
No exactly-once inference claim is made: a crash after inference but before commit
can repeat that bounded batch. Committed vectors are reused after restart.

## 11. Incremental reuse

Lookup windows contain at most 64 inputs and match organization **and project**,
full vector space, preparation policy, input identity and dimensions. Results pass
the existing pure reuse planner. Duplicate inputs within a window share computation.
Only missing inputs go to the provider. Current occurrences always retain their own
publication/file/span identities. Old occurrences cannot serve a new publication.

The provider's strict validation and PostgreSQL finite/nonzero/dimension checks
apply before reuse/persistence. Supplied vectors can be reinserted atomically if GC
collected an unreferenced vector between lookup and commit. Conflicts are rejected.

## 12. Source occurrence provenance

Occurrences retain source hash, current file/path, UTF-8 half-open byte offsets,
line/column span, source ID, declaration/context, producer, coverage and coordinate
policy. Unit/input identities are verified again before persistence. Full source
is read from existing content storage and hash/size verified; missing, excluded,
quarantined, corrupt or invalid-extent inputs do not silently disappear.

These records describe verified source units; a similarity result does not prove
a requested semantic fact. Stage 3C must re-read current source and apply existing
evidence/citation contracts before answering.

## 13. Publication and security turnover

The authoritative `analyses.active_publication_id` remains the only serving pointer.
Loading, batch writes and finalization bind exact organization/project/publication,
sealed state and envelope digest. Search/status require the current publication.
Quarantine/content eligibility is checked again for ready indexes; an index whose
required source becomes ineligible returns unavailable rather than partial ready
candidates. Indexing does not modify publication-owned content status or backfill
source through another fetch pipeline.

## 14. Progress and coverage

`semanticIndexStatus` exposes authorized typed status, identity, publication,
expected files, examined/completed files, planned inputs, durable occurrences,
reuse/new occurrence counts, whitespace skips, discovery completeness, attempts
and safe failure/path. Input totals cover examined file plans; they are not an
optimistic whole-repository estimate before discovery completes. Remaining work
can be derived from planned inputs minus committed occurrences after discovery.
Counters are derived from durable rows. Reuse/new status counts are occurrence
counts; executor `embedded` counts actual distinct submitted inputs per batch.

Job source failures retain explicit safe reason/path and cannot publish readiness.
An analyzed repository may therefore have pending/partial/failed optional indexing
while its existing grounded Q&A remains available.

## 15. Cancellation and failures

SIGINT/SIGTERM propagates an AbortSignal to batching/provider operations and leaves
resumable work. Durable operator cancellation invalidates the fence immediately;
the worker observes it on the next heartbeat (at most about 15 seconds, plus a
bounded failing DB request), aborting active inference and discarding results.
Commit fencing applies even before the cancellation heartbeat arrives.

Transient timeout/rate-limit/provider/storage failures back off 30 seconds and
stop after three claims. Invalid vectors/configuration/source integrity and storage
integrity failures are terminal. Explicit resume resets attempts after operator
repair. SQL connection loss aborts execution and releases its advisory lock.
Logs contain safe event/code/IDs and numeric timings, never source, SQL connection
strings, credentials, provider bodies or vectors. Raw internal causes are not logged
by the CLI.

## 16. Provider ownership and contention

One provider is owned by the one-job executor and closed in `finally`. It is lazy,
uses the existing isolated CPU child and filtered environment/empty inherited Node
arguments. The database-wide advisory lock `(734219,1)` conservatively permits one
executor across modes/models/deployment processes, not one heavy session per job.
Enqueue constructs identity only and does not take that inference resource lock.

Defaults remain two threads/batch two; explicit four threads is still permitted,
document batch size is 1–4, provider timeout is 120 seconds including queue time.
The executor admits one batch at a time and yields between batches. The
`betweenBatches` callback is the Stage 3C admission seam. Active native inference
is not preempted for queries; no second session or production query scheduler was
introduced. INT8 remains blocked and GPU remains experimental.

## 17. Exact candidate search

`searchSemanticCandidates` wraps an authenticated SQL primitive over ready,
authorized, compatible current indexes. It validates finite/nonzero dimensions
and normalization, bounds top-K to 1–100, orders exact cosine distance then stable
unit ID, and returns current identity/provenance references. Missing/incompatible
indexes return `unavailable`; operational failures throw. There is no relevance
threshold, graph fusion, answer cache or Q&A integration.

## 18. Retention, deletion and collection

Explicit bounded `gc` follows the existing content/answer maintenance approach:
dry-run by default, maximum 1,000 rows (CLI uses 100), project ownership validation,
short transaction, reference checks and locks. Historical/terminal or inactive
unfinished indexes older than seven days are eligible; current ready indexes and
active running work are protected. Unreferenced vectors require one day since
last use. The project lock serializes GC with new references; FKs add a second
integrity boundary. An actual GC/reuse race verifies safe reinsertion/reference
preservation. Cleanup must be invoked operationally; no cron deployment is claimed.

**Confirmed baseline defect corrected:** both attestation owner/prior-publication
FKs prevented deletion of sealed publication histories. The ownership FK now
cascades and the historical prior-reference FK is deferred until transaction end,
preserving its integrity after the complete owner cascade. The original 23503
failure was reproduced on the separate 33-migration baseline; populated upgrade
preserves all authoritative row values and deletion then succeeds. No receipts
are rewritten or integrity checks weakened.

## 19. Actual PostgreSQL storage and search

Isolated Docker PostgreSQL 17.10 / pgvector 0.8.2, version-pinned
`pgvector/pgvector:0.8.2-pg17-bookworm`; no shared/production database was touched.
The storage corpus is **8,600 synthetic 768-dimensional vectors**, not real corpus
embeddings or retrieval-quality evidence. Existing table allocation/dead tuples
are included in actual sizes; these are not payload-only estimates.

| Measurement | Observed |
| --- | ---: |
| Numerical payload estimate | 26,419,200 bytes |
| Actual vector table/TOAST allocation after fill | 38,486,016 bytes |
| Actual vector relational indexes | 2,637,824 bytes |
| Actual combined vector relation allocation | 41,123,840 bytes |
| Combined vector allocation before fill | 147,456 bytes |
| Bulk fill, 8,600 vectors | 2,115.89 ms |
| Exact cosine top-ten p50 / p95, 30 runs | 19.76 / 20.99 ms |
| Reuse lookup, 64 vectors p50 / p95, 30 runs | 5.53 / 8.38 ms |
| Two-vector insert round trip p50 / p95, 20 runs | 1.94 / 3.56 ms |
| GC dry-run 100 p50 / p95, ten runs | 7.59 / 9.56 ms |
| GC execute 100, one run | 12.86 ms |
| Remaining project vector cascade, one run | 174.05 ms |

The batch insertion microbenchmark includes idempotent conflict retries after its
first insert; it is not a fresh-insert-only p95. The exact plan uses ordinary
relational filtering plus exact distance/top-N sorting. Saved EXPLAIN ANALYZE/BUFFERS
and physical relation sizes support staying with exact search at this scale.
Publication RPC/source verification/authorized status overhead is measured
separately by the actual worker acceptance, not hidden in these vector timings.

## 20. Actual initial indexing

Windows x64, verified official FP32, two threads/batch two, public p-limit source
at `7d14b3f04aa990f621a853e24e2a4b796baf1ec9`, real managed publications and an
actual restricted-login CLI executor. Each case ran serially without competing
CPU benchmarks. Edited/renamed/added/deleted copies are explicit acceptance variants,
not claims of upstream commits. All indexed source files are the parser's eligible
code projection (initially three), not every non-code file in the checkout.

| Case | New model inputs | Reused input occurrences | Worker process wall time |
| --- | ---: | ---: | ---: |
| Initial | 15 | 0 | 7.342 s |
| Identical reimport | 0 | 15 | 0.981 s |
| Small edit | 1 | 15 | 2.800 s |
| Rename | 0 | 16 | 0.907 s |
| Added file | 3 | 16 | 2.619 s |
| Deleted file | 0 | 16 | 0.928 s |

Initial job: 6,379.41 ms provider time, 216.54 ms validated publication load,
63.67 ms persistence, 49.55 ms progress operations, 5.32 ms reuse lookups,
5.94 ms source reads, 14.89 ms preparation. Claim took 8.11 ms. CLI enqueue
process startup plus RPC took 553.34 ms; this is not the app hook's RPC-only cost.
No full 8,600-input model benchmark was repeated or extrapolated.

## 21. Persisted reuse measurements

Identical reimport made zero provider calls: 279.70 ms publication validation,
45.55 ms occurrence/vector persistence, 54.57 ms progress, 9.65 ms reuse lookup;
claim 9.80 ms. Each case used a new process/publication, so reuse did not depend on
an in-memory model/vector cache. Rename retained current path/span/provenance.
The final variant had 16 current occurrences; prior variants remained separately
publication-bound until cleanup. Saved relation sizes include their metadata.

## 22. Restart/resume acceptance

Real DB tests interrupt after a committed batch, reclaim/explicitly resume with
a new fence and complete without re-embedding persisted inputs. Expired-lease
takeover rejects the old worker. Missing/changed input manifests cannot publish
ready; a separate regression changes a committed unit ID while preserving count
and byte totals to exercise exact-manifest checking. Deployment-wide lock ownership
is recoverable after SQL connection closure. Native model cancellation/recovery
continues to use the established provider contract.

## 23. Database/security evidence

Final clean replay: all 34 migrations. Separate populated baseline upgrade and
missing-extension rollback pass. Fifteen lifecycle/security regressions cover
simultaneous claims, fence expiry during persistence, idempotence/conflicts, caller
identity/nested and legacy org claims, anonymous/private-table/job-operation denial,
cross-tenant search/ownership FKs, incompatible spaces/dimensions/invalid vectors,
current occurrences, permission revocation, publication replacement, corrupt
source, GC/reuse, quarantine and deletion isolation. Additional recovery checks
exercise in-flight cancellation, backoff/attempt limits, exact manifest corruption
and connection-loss resource recovery. Detailed output is saved with the evidence.

This is real PostgreSQL, pgvector, SQL roles and RLS execution with minimal local
Supabase platform stubs. It is **not** acceptance of a deployed PostgREST/Clerk
installation, hosted worker supervision or remote paid-provider inference.

## 24. Disabled compatibility and benchmarks

The baseline and current Q&A performance/routing cases were run sequentially.
All 11 cases retain identical evidence paths, database/provider counts, route,
answer source and cache behavior. Indexed cases still make zero generation calls.
Performance cases: cold 55 queries/one provider call, repeat 12/zero, distinct
37/one, complex 42/one. Timings varied (cold 183.82 → 158.97 ms; repeat 17.26 →
16.09 ms); these single synthetic observations are not a production speed claim.
The unresolved Stage 2B cold-latency caveat remains unresolved. SSR/authenticated
Q&A responsiveness is not newly accepted and unrelated auth/SSR code is unchanged.

## 25. Validation results

| Check | Result |
| --- | --- |
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS, 0 errors / 55 existing warnings |
| `pnpm test` | PASS, all 56 commands; 55 embedding tests plus nine indexing service tests |
| `pnpm test:budget` | PASS, 330 passed / 0 failed |
| `pnpm build` | PASS; three existing parser dynamic-path tracing warnings |
| Build artifact isolation | 13 traces, zero optional model/runtime entries after correction |
| Performance / routing / held-out hardening | 15 / 15 / 8 checks passed; performance/routing benchmarks also run |
| Real migration / SQL lifecycle | 34 clean migrations; 15 lifecycle plus four recovery regressions passed |
| Real FP32 persisted indexing/reuse | Six variants passed as detailed above |

Evidence files include `validation-final.json`, individual final command logs,
`migration-final.log`, `database-tests-final.log`, `recovery-tests-final.log`,
`migration-acceptance.log`, `local-persistence-verified.json`,
`database-benchmark.json`, `qa-comparison.json`, `build-trace-regression-red.log`
and `build-traces-final.log` under the external evidence directory. The latter
trace regression fails on the introduced model-tracing build and passes after
the metadata-only import correction.

New required persistence operations fail against the unmodified baseline because
they do not exist (42883). The sealed-owner deletion failure was also reproduced
against that baseline and corrected by this migration. No ordinary baseline test
failure remains. The initial enqueue import introduced a packaging regression:
12 optional model-file trace entries across two ordinary pages. Shared metadata-only
settings now keep backend construction out of that import graph; identity parity
and a red/green trace regression verify the correction (13 final traces, zero
optional assets). No tracing exclusion was used to conceal a required dependency.
The five-second optional enqueue deadline also has an actual stalled-SDK-transport
regression. No remaining correctness/security blocker was found in local acceptance.

The initial final-check launch was stopped by an automatic
approval service usage-limit error; no action executed. After the user resumed,
the requested checks completed. Docker had stopped overnight; only the two
task-owned containers were restarted before final database checks.

## 26. Limits and remaining deployment work

No live API credentials/provider spending, hosted migration, PostgREST/Clerk
acceptance, automatic supervisor/cron installation, full-corpus persistent FP32
benchmark, ANN recommendation, new parser, optimized model promotion or production
semantic Q&A acceptance is claimed. Local inference requires the verified bundle
to be explicitly imported/reproduced; it is still unpublished. API mode requires
an explicit operator-authorized project and separate provider credentials.

Workers trust the dedicated global source-reading role; do not expose its login
to tenants. Bounded retries may repeat a batch after a crash; cancellation through
durable state is polled. One database-wide model executor is deliberately
conservative and can limit throughput across independent hosts. Source-unavailable
jobs fail explicitly rather than silently fetching through a new pipeline.

## 27. Contributor/operator commands

Apply migrations to an authorized environment with pgvector available. Provision a
dedicated LOGIN, NOINHERIT, NOBYPASSRLS role and grant it membership in
`anatomy_embedding_worker`; membership in API roles is not appropriate. Supply its
secret URL only as `ANATOMY_EMBEDDING_DATABASE_URL`. Never print that URL.

Use the existing explicit model/runtime import instructions for local mode.
Set `EMBEDDING_MODE=local` (or fully configured/authorized `api`). Optional app
enqueue additionally requires `EMBEDDING_INDEXING_ENABLED=true`; default is false.

```sh
pnpm semantic-index enqueue ORGANIZATION_ID ANALYSIS_ID
pnpm semantic-index run
pnpm semantic-index cancel JOB_ID
pnpm semantic-index resume JOB_ID
pnpm semantic-index authorize-remote ORGANIZATION_ID PROJECT_ID allow
pnpm semantic-index authorize-remote ORGANIZATION_ID PROJECT_ID revoke
pnpm semantic-index gc ORGANIZATION_ID PROJECT_ID
pnpm semantic-index gc ORGANIZATION_ID PROJECT_ID --execute
pnpm test:semantic-index
```

Do not run isolated acceptance against a shared database. Test scripts enforce
the two named task-owned Docker containers, labels and loopback endpoint, read no
`.env`, and accept only explicitly named task test databases. `test:semantic-index:db`
runs lifecycle checks; `scripts/test-semantic-index-recovery-db.mjs` adds recovery
checks. The local acceptance script additionally requires explicit
`EMBEDDING_PERSISTENCE_LOCAL=true`, public source and an output path. Database
bootstrap stubs are solely for disposable SQL tests, not a production Supabase
replacement. No cleanup/supervisor is installed automatically.

For a fresh disposable acceptance environment, create only task-owned containers:

```sh
docker run -d --name anatomy-stage3b-db --label anatomy.stage=3b --label anatomy.owner=codex -e POSTGRES_PASSWORD=anatomy-stage3b-isolated-test -p 127.0.0.1::5432 pgvector/pgvector:0.8.2-pg17-bookworm
docker run -d --name anatomy-stage3b-no-vector --label anatomy.stage=3b --label anatomy.owner=codex -e POSTGRES_PASSWORD=anatomy-stage3b-isolated-test --network none postgres:17-alpine
node scripts/embedding-db-test-support.mjs --replay
pnpm test:semantic-index:db
node scripts/test-semantic-index-recovery-db.mjs
node scripts/test-semantic-index-migration.mjs
node scripts/check-embedding-build-traces.mjs
```

Wait for `pg_isready` before replay. The fixed password above is solely for these
disposable loopback/network-none test containers; never reuse it in deployment.
Replay requires an empty database and creates minimal test platform roles/stubs.
Use another explicitly named `anatomy_stage3b_*` database for a fresh replay;
`ANATOMY_STAGE3B_TEST_DATABASE` selects it. The trace check requires a prior build.
The task containers are stopped after acceptance; their disposable data remains
available for inspection. No unrelated containers/volumes are removed.

## 28. Stage 3C seams and verdict

Use `semanticIndexStatus` and `searchSemanticCandidates` at the existing
`TargetWindow` seed boundary. Stage 3C must own query embedding admission between
document batches, semantic/lexical rank fusion, graph expansion and existing
coverage/evidence/citation/final caller/publication checks. Keep grounded lexical
retrieval available for absent, incomplete, incompatible or failed semantic
infrastructure. Deterministic routing and its grammar require no modification.

**Ready for user review/commit as a Stage 3B developer checkpoint.** Real migration,
restricted-role/RLS/concurrency/recovery/GC tests, current-code FP32 persisted reuse,
default-disabled equivalence, full regression/build checks and ordinary artifact
isolation pass. No unresolved local correctness/security blocker remains.

Deployment acceptance, hosted supervision/cleanup, live remote API and production
semantic retrieval remain explicitly separate. The trusted global worker-role and
polling-cancellation limits above are operational constraints, not concealed
acceptance. No commit or push is automatically authorized.
