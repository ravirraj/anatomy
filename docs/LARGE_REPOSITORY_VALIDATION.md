# Large repository validation

Phase 7 target verification passes on `phase6-language-adapters`.
The accepted Windows Docker small-repository release is `ee15048`.
This work has not been committed or published.

## Final acceptance — 2026-11-29

**LARGE-REPOSITORY MVP VERIFIED for the pinned answerLoops target on Windows
Docker Desktop.** This is a measured 1,204-file / 6,910,402-source-byte envelope,
not arbitrary large-repository, 5,000-file or monorepo support. Semantic coverage
remains explicitly partial. No critical functional blocker remains in the tested
workflow; preparation/refresh latency and total process memory remain substantial.

### Fully verified real workflows

Normal Google/Clerk sign-in, actual repository submission and ingestion, independent
physical validation, attestation/sealing, complete dashboard loading, multiple real
Gemini questions, implementation-line citation navigation, rerun and atomic serving
replacement pass. The dashboard retains its old published view while work runs and
now automatically switches to the new publication without a manual reload. A real
failed replacement preserved the old publication and exposed a clear failure notice;
subsequent reruns recovered successfully. P-limit also passes resubmission, real
rerun/automatic completion, a fresh Gemini answer and its source citation after the
last UI correction.

Final answerLoops analysis: `4a8fe6a2-26b4-4763-bb54-27a2eef426f8`.
Revision: `4d9558622eb6d3909c6f449e966641239b5fea8d`.
Serving publication: `905b3078-6d01-42bd-9781-f365200e042e` (attempt 6), independently
attested with prior publication `d45a10d4-6bee-4bb4-8eef-7805791dc6a2`.

| Final real measurement | Value |
|---|---:|
| Full dashboard | 1,204 files, 99 routes, 2,731 distinct resolved imports |
| Publication rows / transaction chunks | 41,575 / 84 |
| Largest chunk / unchanged cap | 524,266 / 524,288 bytes |
| Total chunk payload bytes | 15,279,316 |
| Stored attestation proof | 4,546 bytes |
| Final validator read-back | 93,698 ms |
| Observed independent validator heap | 145,819,944 bytes |
| Estimated retained read-back memory | 230,414,134 bytes |
| Recorded click to seal | approximately 162,815 ms |
| Automatic dashboard completion observed | by 317,751 ms, without reload |
| Fresh post-turnover Gemini Q&A | 143,905 ms total |
| Q&A preparation / model step | 140,685 / 3,205 ms |
| Latest p-limit fresh Q&A | 6,030 ms total (1,347 preparation / 4,678 model step) |
| Sampled combined app/children peak | 3.349 GiB (20 samples during attempt 5) |
| Standalone producer peak RSS | 1,777,748 KiB (bounded backend probe) |

The post-turnover question used the same question as an older publication and returned
**new answer**, confirming that its cache entry was not reused across publications.
Server logs bind both the question and source reads to the new serving UUID and
revision. Actual citation clicks highlighted `components/auth/login-form.tsx:81-82`
(the disabled-button condition) and `lib/actions/auth.ts:50` (invalid-provider rejection).
The separate redirect question highlighted `lib/auth/next-path.ts:10-11` and
`lib/actions/auth.ts:24-26`. The p-limit answer cited and opened `index.js:21`.
Final screenshot: `C:/Users/thorfinn/AppData/Local/Temp/anatomy-phase7-final-verified.jpg`.
The final browser log had no errors; its only warning was Clerk's standard development
key notice. The isolated app, database, gateway, auth, storage and realtime services
are healthy. Supabase REST is running and serving successful authenticated requests.

### Changes and safety verification

- The same managed writer, physical reader, independent validator, attestor and atomic
  sealer handle bounded metadata frames and lossless reconstruction. No parallel publisher.
- Compact display coverage is bound to the complete validated durable coverage digest;
  physical row, plan and envelope commitments remain checked. Legacy manifests and headers
  remain readable. Per-run durable v7 byte identity is verified by codec/read-back tests;
  reruns may differ in v7's original temporary-root field. Real sealed reruns have identical
  semantic digests; inspected configs, coverage, project and layout metadata match.
- Read-back releases row graphs after committing their normalized hashes, then compares
  every replanned row. The dedicated validator retains its absolute 256 MiB guard and
  120-second deadline. Its stricter 192 MiB old-space / 8 MiB semi-space settings avoid
  host-sized GC policy causing transient resource rejection. No safety cap was raised here.
- File-role lookup preserves the same RLS and ownership fences. Long requests use existing
  token renewal. The existing bounded analysis pager fixes capped retrieval/allowlist reads;
  source windows prioritize requested implementation cores. No second retrieval pipeline.
- Existing rerun state starts the same refresh flight on the click, retains duplicate
  protection and completes on authoritative serving-publication turnover. Late action
  responses cannot overwrite a newer submission. No second analysis/polling state system.

### Automated verification

Full code gates and 27 focused tests passed after the last source change.
DB and extra compatibility checks passed after the last changes relevant to
those paths. All commands below passed with exit 0:

```text
pnpm test
pnpm test:budget                     87 / 51 / 97 / 95 checks, zero failures
pnpm typecheck
pnpm lint                            0 errors / 56 existing warnings
pnpm build                           successful; 3 existing tracing warnings
node --test scripts/test-envelope-budget.ts scripts/test-metadata-fragments.ts scripts/test-semantic-capacity.ts scripts/test-refresh-flight.ts scripts/test-large-retrieval-regressions.ts scripts/test-validator-runtime.ts scripts/test-rerun-progress.ts
                                     27 passed / 0 failed
node scripts/test-semantic-contract.ts                 52 passed / 0 failed
node scripts/test-semantic-serialization.ts            14 passed / 0 failed
node scripts/test-semantic-identity.ts                 12 passed / 0 failed
node scripts/test-semantic-coordinates.ts               9 passed / 0 failed
node scripts/test-metadata-fragments-db.ts              7 real lifecycle/fault groups passed
node scripts/test-publication-role-read-db.ts          independent 1,002-file / 1,001-role fixture passed
node scripts/check-links.mjs                         288 links / 40 files, all resolve
git diff --check                                     passed
```

DB runs target only the explicitly disposable Phase 7 stack. Tests cover missing,
duplicated, reordered, modified/corrupt fragments, strict byte reconstruction, retry,
transaction rollback, failed replacement, independent attestation and atomic promotion.
Regression controls failed before their fixes: missing real implementation window,
negated inline calls misidentified as paths, host-sized validator heap policy, and
publication turnover before a delayed acknowledgement timestamp. Full gate output is
`anatomy-phase7-delayed-rerun-final-gates.log`; DB/runtime results are in
`anatomy-phase7-bounded-validator-checks.log` in the host temporary directory.
Real browser checks above are separate from these automated tests.

### Remaining limits and untested scope

Semantic selection processes **301 of 1,204 file units**; **279 files** actually have
retained declaration sites. It retains **4,588 of 17,533 declarations**, omitting 903
units and 12,945 declarations. All 1,204 source inventory records remain; that is not
complete fact coverage. P-limit retains all five sources and 82 declarations.

The base alone uses **485,673 of 500,000 safety nodes**. Shared envelope bytes remain
24 MiB; independent component node caps are documented in D17. Publication plan bounds
remain 100,000 rows / 64 MiB, transaction bounds 500 rows / 512 KiB, and independent
read-back bounds remain unchanged. Do not infer support beyond this tested envelope.
Cold dashboard/source preparation takes roughly 2–3 minutes, cache hits still perform
publication preparation, and visible rerun completion took about 5.3 minutes. The graph
layout itself measured only 186 ms. Linux/macOS host setups and the separate 5,000-file
benchmark remain unverified. Independent read-back still declares source-byte/native
identity checks not performed where raw producer bytes are unavailable; this existing
attestation limitation was not changed. Actual citation reads recheck source bytes/hashes.

All changes remain uncommitted. The index is empty. Default Supabase data and the accepted
Docker MVP database were not migrated, reset or deleted; migration
`20261126135918_metadata_fragments.sql` is applied only to disposable stacks. No push,
merge, rebase, history rewrite, deployment or additional roadmap phase was started.

## Historical implementation and debugging checkpoints (superseded)

The entries below record the evidence and failures that led to the final result above.
Statements that acceptance was pending describe their historical checkpoints.



**Automatic-refresh blocker under final verification:** corrected browser attempt
5 sealed as `d45a10d4-6bee-4bb4-8eef-7805791dc6a2`, independently attested with
the correct prior publication. Read-back took **77,419 ms**, observed heap
**147,861,536 bytes**, estimated retained memory **230,414,134 bytes**;
proof **4,546 bytes**. Lease claim to seal took **130,542.568 ms**. The database
analysis `started_at` is the publication creation time, so its **95,010.329 ms**
window excludes the initial fetch/parse/admission work and must not be called
end-to-end ingestion. Likewise, the earlier p-limit **4,109 ms** figure measures
its publication window, not the full click-to-dashboard workflow.

Despite successful sealing, the browser stayed on “Starting re-run…” while the
action acknowledgement remained pending. This prevents final acceptance.
The existing rerun state now starts the same refresh flight immediately from
the click; authoritative publication turnover can complete it before a late
acknowledgement. A submission token prevents stale responses from overwriting
a newer request. No second polling/analysis system was added. Regression for
publication turnover before the acknowledgement timestamp failed against the
previous implementation; delayed-acknowledgement and refresh checks pass after
the correction. Full gates and a fresh real browser rerun are running.

The successful backend/browser-attempt-5 container sampler recorded **20 samples**
with a sampled combined app/children peak of **3.349 GiB**. This is separate from
the independent validator heap measurement above.

**Latest acceptance finding:** browser rerun attempt 4
(`3d09bced-1eaf-4840-a159-e1544420f18a`) failed the independent 256 MiB heap
guard at **402,651,320 observed heap bytes**, despite **230,414,134 estimated
retained bytes**. The prior sealed publication stayed active. The browser
automatically reported that no new result was published, retained the dashboard
and citations, and re-enabled Re-run. This is a verified real failed-replacement
scenario, and it prevents claiming stable large-repository acceptance yet.

The dedicated runtime's default V8 heap limit measured **2,348,810,240 bytes**.
An executable assertion that it fit the unchanged **268,435,456-byte** validation
cap failed before the runtime correction. The child now starts with 192 MiB
old space and 8 MiB semi-space to collect dead allocations earlier, with the
independent heap guard and deadline unchanged. A real child-process allocation
and retention regression passes. Pinned backend ingestion and database
lifecycle checks are testing the correction before another browser rerun.
No serving eligibility, attestation, RLS or publication fence was relaxed.

The stricter runtime now passes **real pinned backend attempt 11**:
`d0335b91-6d23-43ca-98bb-12563487ea07`, independently attested and sealed,
atomically replacing the previous eligible backend publication. Managed duration
**176,350 ms**, peak producer RSS **1,777,748 KiB**, validator read-back
**92,720 ms**, observed heap **147,407,088 bytes**, estimated retained memory
**229,915,214 bytes**. Staging creation to freeze took **20,140 ms**; freeze to
seal took **93,553 ms** (includes validation, attestation and seal). The unchanged
120-second validator deadline still applies. Runtime regression, typecheck,
seven fragment lifecycle/corruption groups and the 1,002-file role fixture pass;
the latter independently sealed in **12,937 ms**. Full code gates pass after
this final source correction: `pnpm test`, `pnpm test:budget`, typecheck,
lint (0 errors/56 existing warnings), production build and **19 focused tests**.
Log: `anatomy-phase7-bounded-validator-final-gates.log`. Browser rerun recovery
remains open. The failed-rerun container sampler recorded 36 measurements with
a sampled peak of **3.16 GiB** (combined app/children, not validator heap).

Before that rerun, the corrected redirect answer displayed successfully through
the existing cache path. Citations visibly highlighted `lib/auth/next-path.ts`
lines 10–11 and `lib/actions/auth.ts` lines 24–26. The actual cached serve took
**169,736 ms preparation / 39 ms answer step / 169,783 ms total**; no model call
was made on this cache hit. The original new model answer remains confirmed by
the earlier 150,690 ms request. This is still a major latency limitation.
Screenshot: `C:/Users/thorfinn/AppData/Local/Temp/anatomy-phase7-redirect-citation.jpg`.

Docker Desktop was stopped when this session resumed. Starting the existing
installation restored the preserved isolated Supabase containers; only the
existing Phase 7 app container was started manually. All services are healthy.
The database still has 29 migrations, and the dedicated validator login is
neither superuser nor RLS-bypassing. Its sealed serving publication and
independent attestation are intact. All 46 changed source/migration files in
the app image hash-identically to the working tree. No code or schema was
changed during this recovery. Google/Clerk sign-in restored through the normal
browser flow. A cold large-dashboard request returned HTTP 200 in 2.3 minutes.

The previously pending corrected redirect question **did succeed** before
the interruption: saved logs report 136,795 ms preparation, 13,889 ms model,
150,690 ms total, two files. Its stored Gemini response correctly contrasts
`safeNextPath` with `getCallbackUrl`, including backslash/terms-page filtering,
promo-code precedence and dashboard fallbacks. The earlier failed answer
mistook negated inline calls for paths; the added regression failed before
the targeted fix and passes afterward. Explicit line references still undergo
normal verification. Final code gates after this last source fix all passed
in `anatomy-phase7-negated-call-final-gates.log` (18 focused tests, 0 failures;
lint 0 errors/56 existing warnings). The browser is now requesting the corrected
cached answer for citation checks. The large browser rerun remains required.

Direct database coverage checks on the preserved sealed publication distinguish
inventory from extraction: **1,204 semantic source records**, **301 selected
file units**, **279 distinct source files with declaration sites**, and
**4,588 declarations**. The remaining selected units contain no declaration
sites; the complete source catalog is not evidence of complete fact extraction.
Omitted file units/declarations remain 903/12,945 relative to the full producer.
The sealed p-limit regression has **5/5 source files and 82 declarations**.

### Retrieval continuation

The real signed-in answerLoops dashboard rendered 1,204 files, 99 routes and
2,731 resolved import relationships. A live Gemini multi-file answer failed
citation verification, exposing incomplete metadata reads: PostgREST returned
1,000 of 1,204 files, excluding the requested login form. Retrieval, concept
discovery and citation allowlists now reuse `readComplete` / the existing
`readAll` pager with exact counts and publication-scoped, ordered pages.
Pages retain the existing 100,000-row and 64 MiB writer-derived bounds.
Concept edges use the same ownership scope and endpoint membership rule
without constructing a URL containing thousands of UUIDs.

The pinned real-source regression then demonstrated a separate window-selection
failure: unrelated high-scoring windows displaced the requested implementation,
and padded symbol windows could end before the core span. The pre-fix executable
assertion failed with `must retrieve the actual client submission guard`.
After the focused correction, retrieval took **2,503 ms**, retaining
`components/auth/login-form.tsx:21-92` and `lib/actions/auth.ts:47-53`, including
the pending-id submit guard, disabled-button condition and invalid-provider
rejection. Evidence limits remain 4,287 characters / 1,429 tokens. This diagnostic
uses the actual sealed source through an administrative read; it is **not**
authenticated browser or live-model acceptance.

Latest Docker gates pass: full `pnpm test`, `pnpm test:budget` (87 / 51 / 97 /
95 checks), typecheck, lint (0 errors / 56 existing warnings), production build
and **18 focused tests**. Seven real fragment lifecycle/corruption groups pass
again; the 1,002-file / 1,001-role fixture independently seals in **14,348 ms**.
Logs are in the host temporary directory as
`anatomy-phase7-retrieval-final-gates.log`,
`anatomy-phase7-retrieval-db-final.log` and `anatomy-phase7-window-fix.log`.
Browser Q&A, citation navigation and final rerun regression remain open.
Cold dashboard rendering is slow: a server request took **2.5 minutes**;
observed app memory after rendering was **1.899 GiB**. This is a remaining
performance limitation, not arbitrary-size support.

### Real browser results during continuation

The signed-in Windows Docker browser received a **new Gemini 3.5 Flash answer**
on the actual answerLoops publication. It correctly explained the login form's
pending-id state, submit handler, disabled-button condition and recovery path,
and the server action's invalid-provider rejection. Clickable citations opened
and visibly highlighted `components/auth/login-form.tsx:81` and
`lib/actions/auth.ts:50` in the publication-pinned source viewer. Server logs
recorded the expected content hashes on those source reads. Actual Q&A timings:
**131,524 ms retrieval/preparation, 2,955 ms model, 134,484 ms total**;
3 retrieved files / 2,995 characters. The browser source read took 1,169 ms.
Screenshot evidence is saved outside the release tree at
`C:/Users/thorfinn/AppData/Local/Temp/anatomy-phase7-source-citation.jpg`.

The p-limit browser regression also received a **new live Gemini answer**:
the exact condition `activeCount < concurrency && queue.size > 0` at
`index.js:21`, and dequeue at line 23. Clicking line 21 opened the correct
implementation. Timings: **1,227 ms retrieval, 9,449 ms model, 10,681 ms total**.
Re-run immediately disabled submission, preserved the previous dashboard and
automatically showed the completion banner and new publication. The database
confirmed attempt 3, `c52fd596-0177-4ea7-ae88-da475622f0ff`, sealed with one
independent attestation, replacing `7550ddb7-ea50-442f-a436-91f19f6569eb`.
Ingestion took **4,109 ms**. The latest large-browser console warning/error
capture was empty. A second large multi-file question and large rerun remain
in progress; this checkpoint does not yet declare complete acceptance.

The real-data graph diagnostic measured 1,204 files / 4,351 edges folded into
24 objects / 155 projected edges: **28 ms preparation / 186 ms layout**.
This rules out a multi-minute synchronous graph layout in the measured default
view. The diagnostic passed strict typecheck after validating nullable database
fields and role/edge-kind unions; lint and production build pass afterward.

The historical progress entries below record earlier attempts; the continuation
above is the latest retrieval checkpoint.

Batch 7A's pinned backend ingestion passes independent validation, attestation,
sealing and replacement. Batch 7B retains 301/1,204 source files (25%) and
4,588/17,533 declarations from the full producer (26.17%); 903 files and
12,945 declarations are omitted from this semantic selection. The full v7
projection remains unchanged. This is partial semantic coverage, not full
SemanticFacts support for every file.

| Measurement | Verified value |
|---|---:|
| Pinned revision | `4d9558622eb6d3909c6f449e966641239b5fea8d` |
| Base nodes / estimated safety bytes | 485,673 / 14,404,464 |
| Full rejected facts nodes / estimated safety bytes | 796,821 / 25,580,530 |
| Selected facts nodes / estimated safety bytes | 192,867 / 6,270,079 |
| Selected facts compact JSON bytes | 4,901,923 |
| Combined envelope nodes / estimated safety bytes | 678,545 / 20,674,665 |
| Large layout dictionary JSON field bytes | 2,325 |
| Publication rows / chunks | 41,575 / 84 |
| Maximum chunk / existing cap, bytes | 524,266 / 524,288 |
| Persisted chunk payload bytes | 15,279,316 |
| Managed ingestion duration | 143,807 ms |
| Independent read-back duration | 85,614 ms |
| Independent observed peak heap bytes | 157,715,560 |
| Estimated retained memory bytes | 229,915,214 |
| Producer peak RSS | 1,971,072 KiB |
| Attestation proof bytes | 4,516 |

The sealed backend publication is `b4d956ad-5cbf-4a9a-9b03-c7de614c5bc2`
(attempt 10). Attempt 9 failed its memory guard and preserved attempt 8;
attempt 10 atomically replaced it. Exclusive read-back DTO ownership removes
an unnecessary detached copy; validation still runs before lowering. Physical
row commitments and all publication fences remain checked. Transaction,
proof and read-back memory caps have not increased. D17 explicitly changes
the structural accounting to independent 500,000-node component caps under
the same shared 24 MiB byte cap; the aggregate node bound is 1,000,003.

Final code gates reached a successful `pnpm test`, `pnpm test:budget`,
`pnpm typecheck`, `pnpm lint`, `pnpm build` and `pnpm check-links` on the Docker
image. Lint has 0 errors / 56 warnings; build has three existing tracing
warnings; 285 relative documentation links resolved. Focused checks pass
35 read-back cases, four attestation cases, nine fragment codec cases,
three component-budget cases, the semantic-capacity fixture and seven real
database lifecycle/corruption groups. Additional changes after these gates
must be checked again.

Batch 7C is still open. The signed-in supported in-app browser completed
p-limit submission, dashboard loading, immediate disabled rerun feedback,
preserved old dashboard and automatic serving replacement. Its real Gemini
question failed with HTTP 503 UNAVAILABLE (provider high demand), matching a
separate real request through the configured client. Live answers and source
citations therefore remain unverified in this pass.

After the interrupted session, the isolated app container was found stopped
(exit 255, not OOM-killed) and was restarted. Databases were healthy and were
not reset. Browser answerLoops submission reached staging, but its independent
validator exceeded the existing 120-second process timeout. An active slow
query was reading file_roles. This is a newly discovered application-side
scalability blocker; query-plan investigation with the existing restricted
validator login found 499,988 discarded join pairs per page. The existing
query took 5,806 ms; a plain join exceeded the existing 8-second statement
timeout. A file-scoped lateral lookup took 161 ms. The independent reader now
uses that parameterized file-id lookup, with both original RLS policies and
exact publication ownership retained. No role grants or timeout increases
were made. A real 1,002-file / 1,001-role fixture independently seals in
6,859 ms and leaves an unrelated same-organization frozen candidate intact.
The actual browser recovery is running with this fix. The serving seam has
not yet been verified on the large browser publication.
Browser analysis: `4a8fe6a2-26b4-4763-bb54-27a2eef426f8`.

The role-query browser recovery independently sealed attempt 3 as
`1a16b53d-8b9a-4ddc-9ae9-a88dcc2c0f25`. Read-back took 70,925 ms, observed
peak heap was 157,688,968 bytes, estimated memory 230,414,134 bytes and proof
size 4,521 bytes. A real Gemini connectivity request subsequently returned
`OK` in 22,976 ms; this does not establish repository Q&A or citation grounding.

The first serving reads then exposed two additional constraints. Paginated
reads can outlive the original Clerk JWT, and five-second refresh intervals
started overlapping expensive renders. The dashboard now uses the existing
request token-renewal provider, and the shared progress refresh hook waits for
its React transition to commit before starting another refresh. Focused tests
cover delayed completion notifications and synchronous refresh failure.
The existing 11-case publication-pinned Q&A suite also passes, including
delayed token renewal and publication turnover.

A single serving read still falsely rejected: its per-publication reservation
was only 41,088,526–49,394,046 bytes, but the shared Next.js heap had grown to
472,001,880–524,614,552 bytes. The dedicated independent validator now explicitly
enforces the absolute 256 MiB process heap guard; shared serving reads enforce
the same retained-graph, index and reconstruction budgets without attributing
framework GC heap to one publication. A new read-back regression confirms that
isolated validation still rejects excessive heap. Read-back now passes 36
checks plus four attestation checks. The real role-dense database fixture
passes again in 13,332 ms with the isolated heap guard enabled. The final
large-dashboard browser read and full quality gates are running with this fix.

Historical checkpoints below explain the failed approaches and are superseded
by this section. Large-repository acceptance has not been reached.

Resumed-work policy: deep dependency review and impact verification;
no delegation. The authorized scope is measured publication and semantic
capacity, with real acceptance still required. No default or accepted
serving database migration is authorized by this work.

## Reproducible baseline

The pinned target is `ravirraj/answerLoops` at
`4d9558622eb6d3909c6f449e966641239b5fea8d`.
The repository has 1,205 discovered files, 1,204 admitted files and
6,910,402 admitted source bytes. ParseResult v7 contains 5,812 symbols
and 4,351 edges, with approximately 11.57 MB of compact JSON.

The full semantic producer reproduces the 500,000-node safety failure.
The base-only publication plan has 19,053 rows. Its compatibility header
contains 9,795,959 JSON-encoded bytes of coverage and 7,628,995
JSON-encoded bytes of object-key layout. The transaction cap is 524,288
bytes. Brotli quality 5 compresses the whole header to 628,325 bytes,
which still exceeds the cap.

The attestation's existing coverage projection occupies 8,754,714 bytes
before other proof fields. The database proof cap is 2,097,152 bytes.
Physical readback also charges sixteen times the physical bytes and
4,096 bytes per row against its existing memory budgets. These are
independent admission constraints.

Run the read-only public-repository probe in a built application image:

```sh
node scripts/measure-repository-capacity.ts github.com/ravirraj/answerLoops 4d9558622eb6d3909c6f449e966641239b5fea8d --baseline
node scripts/measure-repository-capacity.ts github.com/ravirraj/answerLoops 4d9558622eb6d3909c6f449e966641239b5fea8d
```

The probe downloads into a temporary directory and removes it afterward.
It writes no database records and prints no service credentials.

## Initial implementation

Semantic size exhaustion has a distinct typed error. The envelope entry
point first attempts full output. On size exhaustion it halves a
deterministic, evenly spaced selection of sorted source paths and retries
semantic extraction using the existing parsed handles. All base files,
symbols, edges and other v7 fields are retained. Selected files retain
their complete declaration ownership trees. Internal import relations
require both selected endpoints. Omitted semantic files are disclosed as
`excluded-policy` with `not-requested` semantic syntax and a reason.
The omitted declaration count is unknown, represented as null.
Every accepted result still passes source hash, span and integrity validation.

The pinned target currently needs selection down to one file to fit the
combined envelope safety budget. The resumed probe completed semantic
parsing in 25.5 seconds, retaining 24 declarations, with 1,203 disclosed
semantic source exclusions. This capacity envelope needs further evaluation.
Publication still fails its indivisible header transaction check.

The same probe measured 1,956,136 KiB peak RSS and 4.4 seconds for the
rejected publication plan. On 2026-11-26, the resumed Docker image passed
the capacity regression, full `pnpm test`, `pnpm test:budget`,
`pnpm typecheck`, `pnpm lint` and `pnpm build`. Lint had zero errors
and 56 warnings. Documentation checks passed 284 links. These checks
cover the initial semantic and planner changes, with database lifecycle
and real application acceptance still pending.

The planner now counts canonical operation bytes once and uses a queue
index, avoiding repeated serialization of a growing transaction and
repeated array shifts. Chunk serialization and transaction caps are retained.

## Pending acceptance

### Batch 7A implementation and evidence

The new migration `20261126135918_metadata_fragments.sql` adds
publication-owned metadata fragments and extends the existing chunk writer,
manifest installer, freeze counts and serving catalog. Existing 43-family
sealed manifests retain their commitments. New headers use bounded Brotli
frames with explicit byte counts, ordinals and a SHA-256 commitment.
Decompression has a per-frame output cap and a combined reconstruction cap.
The complete original durable v7 data is reconstructed before validation.

The fragment codec passes nine focused tests. Physical read-back passes
35 checks, including a fragmented, byte-identical v7 round trip and
modified-frame rejection. Real PostgreSQL lifecycle tests on the new
disposable `anatomy-phase7-check` stack pass chunk retries, independent
validation, attestation, seal retry, transactional rollback of both rows
and receipts, and serving-pointer preservation after replacement failure.
The stack uses localhost ports 3001, 55531 and 55532. The migration was
also syntax-checked in the disposable restore-rehearsal database.
Neither serving database nor the default cartograph database was migrated.

Oversized attestation coverage now uses an explicit display summary with
a digest of the full coverage. The original coverage remains in the
lossless publication and in the complete validated base digest. The
independent validator still binds the original envelope, plan, receipts
and freeze token. Small proof projections retain their existing form.

The pinned answerLoops plan now has 21,808 rows and 45 chunks. The largest
chunk is 523,506 bytes against the 524,288-byte cap. Real managed ingestion
wrote all chunks and froze the candidate, but independent validation
rejected it with `validation-budget`. Two attempts took 96.2 and 87.7
seconds and correctly ended without serving promotion. Persisted chunk
payloads total 7,805,040 bytes. Physical row JSON, excluding file_roles,
totals 11,074,320 bytes.

Index admission now charges the indexes actually constructed, including
keys, buckets and row references, against the same index and memory caps.
Decoded metadata has an additional explicit memory reservation.
The target still reaches the reconstruction admission guard. Further
work must reduce simultaneous read-back allocations while retaining the
existing caps. Batch 7A acceptance is still open.

Remaining work includes read-back memory reduction, broader database
corruption and rollback tests, managed ingestion through independent
sealing on the large target, dashboard loading, real Gemini Q&A,
source citation verification, rerun and failure recovery are still required.
The accepted p-limit workflow must be repeated after the publication changes.
Large-repository acceptance has not been reached.

### Resumed memory investigation

The full semantic producer emits 796,821 safety nodes and 25,580,530
estimated safety bytes before standard admission rejects it. The base alone
occupies 485,673 nodes and 14,404,464 estimated safety bytes; its absent
envelope adds six nodes and 137 estimated bytes. These measurements explain
why the shared 500,000-node envelope budget leaves almost no useful semantic
capacity. Selected facts previously occupied 14,212 nodes and 552,212 JSON
bytes: one selected file and 24 declarations, with 1,203 omitted files.
This is explicitly partial semantic coverage.

Metadata framing alone did not resolve read-back memory. A compact layout
dictionary now records common object property orders once, retaining path
overrides for objects with the same keys in a different order. Legacy layout
headers and chunk commitments remain readable and replan with legacy encoding.
The real target still rejected at 114.9 seconds. Numeric diagnostics then
observed 50,903,584 heap bytes against a 222,549,564-byte reservation.
Reusing the planner's validated envelope reduced duplicate validation, but
the next attempt still rejected after 97.0 seconds with 124,508,464 heap bytes
and 236,736,452 estimated bytes. Neither failure promoted the candidate.

Read-back now commits each normalized physical row to its canonical SHA-256
digest, releases the collected row graphs, then compares every replanned row
to that commitment. No row, owner, codec, receipt, plan or envelope check is
omitted. Reservation follows the retained graphs and includes planner indexes;
all existing caps remain unchanged. A 1,500-file regression passes a reduced
16 MiB reconstruction budget. Real database tests additionally exercise all
five requested fragment faults, preserving the prior serving publication.
The target retry after this retention change is pending.

## Uncommitted Phase 7 file inventory

Verified against Git on 2026-11-29; the index is empty. These 57 candidate files
exclude the preserved unrelated local settings and package-store entries.
Credential-pattern and generated-artifact-path scans returned zero matches.
This is a scan result, not a guarantee against every possible secret format.

- `app/(workspace)/analyses/[id]/page.tsx`
- `components/progress/analysis-progress.tsx`
- `components/progress/rerun-progress.tsx`
- `components/progress/use-progress.ts`
- `docs/architecture.md`
- `docs/DECISIONS.md`
- `docs/features.md`
- `docs/LARGE_REPOSITORY_VALIDATION.md`
- `docs/PROJECT_STATE.md`
- `docs/ROADMAP.md`
- `lib/ai/citations.ts`
- `lib/ai/concepts/loader.ts`
- `lib/ai/retrieval-loop.ts`
- `lib/ai/retrieval.ts`
- `lib/analysis/context.ts`
- `lib/analysis/load.ts`
- `lib/analysis/serving.ts`
- `lib/db/publication-validator-client.ts`
- `lib/db/publication-validator.ts`
- `lib/parser/dispatch.ts`
- `lib/parser/index.ts`
- `lib/parser/js-ts.ts`
- `lib/parser/semantic-js-ts.ts`
- `lib/pipeline/refresh-flight.ts`
- `lib/pipeline/rerun-progress.ts`
- `lib/semantic/compatibility.ts`
- `lib/semantic/contract.ts`
- `lib/semantic/metadata-fragments.ts`
- `lib/semantic/publication-attestation.ts`
- `lib/semantic/publication-readback.ts`
- `lib/semantic/publication-reader.ts`
- `lib/semantic/publication-validation.ts`
- `lib/semantic/safety.ts`
- `lib/semantic/serialize.ts`
- `lib/semantic/storage-profile.ts`
- `lib/semantic/writer-plan.ts`
- `lib/semantic/writer-rows.ts`
- `lib/semantic/writer-tables.ts`
- `lib/semantic/writer.ts`
- `lib/supabase/database.types.ts`
- `scripts/measure-dashboard-layout.ts`
- `scripts/measure-managed-capacity.ts`
- `scripts/measure-publication-role-read.ts`
- `scripts/measure-repository-capacity.ts`
- `scripts/measure-repository-retrieval.ts`
- `scripts/test-envelope-budget.ts`
- `scripts/test-large-retrieval-regressions.ts`
- `scripts/test-metadata-fragments-db.ts`
- `scripts/test-metadata-fragments.ts`
- `scripts/test-publication-readback.ts`
- `scripts/test-publication-role-read-db.ts`
- `scripts/test-refresh-flight.ts`
- `scripts/test-rerun-progress.ts`
- `scripts/test-semantic-capacity.ts`
- `scripts/test-validator-runtime.ts`
- `supabase/migrations/20261126135918_metadata_fragments.sql`
- `TODO.md`
