# Dashboard load stabilization — 2026-12-02

Approved task: diagnose and fix the presentation-blocking Rendering delay.
Preserve all existing graph/Phase 7 changes, managed publication guarantees and
default database. No commit, push, reset, merge or deployment.

Policy: planning `deep`, context `dependency`, verification `impact`, delegation
`none`; reasons: authenticated serving path, database query plans, shared loader.

## Measured diagnosis

- Docker dev dashboard logged 4.9 minutes before returning. The application
  sampled 3.136 GiB while the database used 151.3 MiB.
- Managed loading independently reconstructs the full publication, in logical
  pages capped at 16 rows. The 41,575-row target requires about 2,600 calls.
- `pg_stat_statements`: 32,218 serving-page calls, mean 48.67 ms, cumulative
  1,568,123.44 ms (historical aggregate, not one request).
- Authenticated RLS EXPLAIN: symbol first page reads/checks 5,812 rows and sorts
  them to return 17 (16 plus lookahead); 89.099 ms / 41,449 shared buffer hits.
  Declaration page: 4,588 rows, 80.612 ms / 32,496 hits plus 66 reads.
- Two candidate indexes tested in a transaction then rolled back: symbols
  1.552 ms / index scan, declarations 0.987 ms / index-only scan. RLS filters
  remain present. This is direct executable evidence for the keyset-index fix.
- A ten-second JS CPU profile was mostly idle (9,919 ms) during that sample;
  it does not establish a JavaScript CPU hotspot. Do not infer one from the
  earlier whole-container CPU samples alone.

Decision: add indexes matching the existing tenant/publication equality prefix
and exact C-collated cursor ordering for measured high-volume families. Preserve
the 16-row and all byte/memory/proof limits, every RPC, RLS predicate, validator,
attestation and sealing check. Also add the existing Next.js route loading
convention so the dashboard displays a useful state instead of leaving the home
page with only the dev Rendering badge.

## Planner correction and checks

Indexes alone were not sufficient: even after ANALYZE the file query estimated
five rows versus 1,205. A rolled-back dependency-statistics test changed it to
ordered index access, 1.528 ms. Added dependency statistics for the correlated
tenant/analysis/publication columns alongside the measured cursor indexes.

The existing isolated Docker bootstrap applied two additive migrations:
`20261202041519_serving_keyset_indexes.sql` (16 indexes) and
`20261202042041_serving_scope_statistics.sql` (15 dependency statistics plus
ANALYZE). This database now has 31 migrations; default and accepted small-MVP
databases remain untouched. No policies, grants, physical data or limits changed.

`scripts/test-serving-keyset-db.ts` failed before the indexes, then passed all
17 checks: seven ordered RLS query plans and physical row/ordering fingerprints,
foreign-organization isolation, wrong-publication rejection, unchanged 16-row cap.
Measured post-fix plans: 1.113–1.445 ms. Existing real 1,002-file / 1,001-role
publication lifecycle test passes independent sealing and same-org foreign
candidate isolation in 12,665 ms. Logs:
`%TEMP%/anatomy-serving-keyset-{before,after}.log`,
`%TEMP%/anatomy-serving-index-lifecycle.log`.

## Validated publication reuse

The index-only real browser run successfully opened the corrected connected
answerLoops graph (24 folders, 23 of 155 real projected connections). Server
time: 110 seconds, including 108 seconds application work. This remains slow;
fast individual SQL plans do not imply a fast entire dashboard.

Decision: explicitly opt the dashboard and repository Q&A into a process-local
cache of the immutable payload returned by **successful full physical validation**.
The original strict uncached loader remains the default for other callers/tests.
Cache identity hashes the complete authenticated snapshot, including owner,
publication, attempt, freeze token, digests, preimage, counts, bytes and presence.
Every hit still needs a fresh caller-authorized serving snapshot, fresh mutable
model-role reads, and a final exact snapshot recheck. Q&A file/source/citation
and publication rechecks remain unchanged. Revocation/turnover errors never
return the cached payload. A cache hit serves the exact previously validated
committed DTO, not unchecked newly read physical rows. Cold/expired entries
still perform all physical reconstruction, replanning and digest checks.

Bound: 32 MiB serialized retention, two LRU entries, ten-minute absolute TTL,
at most two retained in-flight promises. Duplicate readers of the same complete
commitment share validation. Failures are not cached. Oversize entries use the
uncached path. Local V8 serialization returns detached DTOs, preserves signed
zero/property presence and prevents caller mutation from poisoning another read.
This cache is not durable and is lost on process restart; cold load remains a
known limit until further measurements establish otherwise.

Before control: the uncached revisit made 100 logical page calls versus the
expected 50 (`%TEMP%/anatomy-serving-cache-before.log`). After: loader 13/13
and cache 5/5 checks pass, including live annotations, authorization denial,
owner mismatch, final turnover, failure/retry, TTL, bounds, identity isolation,
concurrent sharing and mutation detachment.

## Bounded transport batches

`20261202043929_serving_page_batches.sql` adds a security-invoker wrapper over
the original serving RPC. At most 16 logical frames, each still at most 16 rows;
aggregate JSON response at most 512 KiB (smaller than the old 16 MiB wire cap).
Each frame retains its own live eligibility check, freeze identity, row count,
physical bytes and cursor. The original page validator consumes every frame;
it still rejects gaps, duplicates, changed owners, corruption and final turnover.
Queued DTO resident memory is charged to the existing read-back cap, with no
increased limits. Older databases use the old RPC if the wrapper is missing.
An oversized legal page uses the old RPC for that page only, then batching
resumes. An earlier implementation disabled batching for the rest of the request;
the new regression prevents that performance defect.

The isolated database now has **32 migrations**, 16 cursor indexes and 15
dependency-statistics objects. Final read-only counts also verify the untouched
default database still has **19**, and the accepted small-MVP stack **28**.
The existing bootstrap applied only the isolated project's pending migrations.

Real database suite: **22 checks pass**, including exact equality of each batch
frame with the old RPC, caps/permissions, physical fingerprints and tenant/pin
isolation. Log: `%TEMP%/anatomy-serving-batch-db-final.log`. The raw error lines
in this log are expected negative tests for wrong publication and invalid bounds.

## Final code/browser evidence

- Full `pnpm test`, `pnpm test:budget`, `pnpm typecheck`, `pnpm lint`, `pnpm build`:
  all exit 0 after the final graph/runtime changes. Lint: 0 errors / 56 existing
  warnings; build: three existing tracing warnings. Budget suites: 87/51/97/95.
- Final suites include graph **12/12**, serving loader **20/20**, cache **5/5**,
  publication read-back **37/37**, attestation **4/4**. Logs:
  `%TEMP%/anatomy-progressive-final-{test,budget,types,lint,build}.log`.
- Both final Docker images build. The graph-only update was hot-copied from the
  two reviewed source files to retain the running app's warm validated payload;
  the matching complete image was also rebuilt. No Docker setup refactor.
- The actual signed-in answerLoops dashboard loaded, with 1,204 admitted files,
  99 routes and the same pinned serving publication. Corrected full graph:
  24 groups / 155 edges initially. All 24 nodes initially inside the viewport;
  opening `app`, then `lib/actions` retains the same 24 IDs and both open
  panels. Folding one leaves the other open; no unrelated nodes disappear.
- Actual p-limit dashboard and selection pass: one group and all five file rows
  remain after selecting `index.js`; original source/relationship details remain.
- Real Gemini **new answer**: 36,339 ms total (14,452 preparation / 21,880 model),
  five source files / 2,738 characters. It identified `pendingId` at login-form
  line 37 and provider parsing/rejection at auth action lines 49–50. Clicking
  the latter visibly opened and highlighted those implementation lines.
- Console checks: no errors; expected Clerk development-key notices only.
  Screenshots: `%TEMP%/anatomy-serving-source-verified.jpg` and
  `%TEMP%/anatomy-progressive-all-nodes-final.jpg`.

## Timings and remaining limits

Before stabilization: one dashboard request took **4.9 minutes**.
Index-only cold: **110 seconds**. Subsequent cold requests still measured
**89–102 seconds**; these are not acceptable as an instant presentation startup.
Validated repeat loads measured **4.2–4.6 seconds server-side**, about **4.8–5.5
seconds observed browser reload**. Recent additional server renders ranged
**10.0–10.7 seconds**; do not mislabel them controlled cold-cache measurements.
P-limit final server load: **1,259 ms**. Container memory sampled **825.2 MiB**
after one optimized large load, versus the earlier **3.136 GiB** sample; these
are point samples, not a controlled peak-memory comparison.

The underlying cold physical-validation path still needs performance work.
Do not claim full cold-load/presentation readiness. For the current presentation,
open the large dashboard before starting and keep the app running; the local
cache is lost at restart, expires after ten minutes and may be evicted. No claim
of permanent or arbitrary-size caching/support. New publication turnover must
always use its own independently validated payload.

## Files in this stabilization follow-up

- `app/(workspace)/analyses/[id]/loading.tsx`, `page.tsx`, `actions.ts`.
- `lib/analysis/serving-cache.ts`, `serving.ts`, `load.ts`.
- `lib/semantic/publication-validation.ts`, `lib/supabase/database.types.ts`.
- `scripts/test-serving-cache.ts`, `test-serving-keyset-db.ts`,
  `test-serving-analysis-loader.ts`, `test-publication-readback.ts`.
- The three `20261202…` migrations listed above and this report.
- Graph clarification files/evidence are separately listed in
  [GRAPH_UX_VALIDATION.md](GRAPH_UX_VALIDATION.md); project state, roadmap,
  decisions, architecture, feature and TODO documentation maintained.

All previous Phase 7 working files and Git history remain intact. Branch:
`phase6-language-adapters`, HEAD `ee15048f62cab6b150d770b9c1547d67ec2807d8`;
index empty. No commit, push, merge, reset, clean or deployment. No credentials,
local env files, generated build output or disposable DB data were added as
release inputs. Logs/screenshots remain in the system temporary directory.

Automated gates, RLS/validation safety and full-context graph behavior pass.

VERDICT: FAIL -- cold-load latency remains an unresolved presentation blocker.
