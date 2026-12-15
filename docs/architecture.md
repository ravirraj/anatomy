# Architecture

## ScopedAnalysisReader retrieval boundary (2026-12-15)

`retrieveWithCoverageLoop` (`lib/ai/retrieval-loop.ts`) constructs one request-scoped `ScopedAnalysisReader` via `createRetrievalSource` (`lib/ai/retrieval-source.ts`) and shares it across `buildConceptIndexForAnalysis` (`lib/ai/concepts/loader.ts`), Pass 0 and iterative `retrieveGroundedContext` (`lib/ai/retrieval.ts`), `discoverCandidates` (`lib/ai/retrieval-discovery.ts`), `expandCandidates` (`lib/ai/retrieval-expansion.ts`), `selectEvidence` (`lib/ai/retrieval-evidence.ts`), `loadPackagingEvidence` (`lib/ai/packaging.ts`), and `symbolsStale` reloads. All Supabase query-building, `withinQuestionPublication` scoping, `readComplete` pagination, CI-4 eligibility normalization, and request-local `snapshot` memoization live inside `lib/ai/retrieval-source.ts`, with zero `Db` or compatibility-bridge parameters in downstream retrieval consumers.

## Hybrid CodeRankEmbed integration & adaptive expansion (2026-12-14)

Docker mounts a dedicated Linux `embedding_runtime_node_modules` volume and bind-mounts `.cache/anatomy-embeddings` with `EMBEDDING_QUERY_TOPOLOGY=single-host-shared-lock`. `createSemanticRequest` logs `{ status, candidates, queryEmbeddingMs, semanticSearchMs, totalMs }` and uses `20s`/`25s` timeouts in `local` mode (`4s`/`5s` in `api` mode). In `selectEvidence`, when `1..totalLines` exceeds the budget after evicting support windows, adaptive expansion grows the served implementation window outward to the largest fitting contiguous subregion (`RETRIEVAL_VERSION = "verified-executable-evidence-4"`).

## Q&A quality and performance recovery (2026-12-13)

`discoverCandidates` resolves `resolveQuestionOwnerRegion` for `parameter`, `variable`, `constant`, `property`, `field`, `function`, and `method` declarations, retaining complete executable blocks (<= 160 lines, <= 4800 chars) or query-scored subregions for larger declarations, while running symbol and route discovery concurrently and caching `analyses`, `entry_points`, and `edges` in `readMetadata`. `expandCandidates` skips support/benchmark neighbors unless explicitly requested. `selectEvidence` skips redundant packaging loads on iterative passes and adaptively expands fragmented/matched implementation files (<= 220 lines) to complete source when they fit the rendered budget. `groundedQuestionInput` filters test/support-only hits out of `coverage.verified` (`PROMPT_VERSION = 6`, `RETRIEVAL_VERSION = "verified-executable-evidence-3"`).

## Verified retrieval evidence recovery (2026-12-13)

The existing R1 discovery path resolves admitted parameter matches through
retrieval-owner.ts using explicit indexed executable ownership and physical byte/
line/hash validation. It retains bounded implementation cores, preserving match
provenance and existing publication authority. Allocation permits those stronger
cores ahead of weaker breadth preferences. Existing enriched symbols are loaded
before admission; all live appendices and numbered headers/source/package costs
share the original caps. Overflow evicts by retained priority. Optional appendix
omission travels with the served window so iterative symbol reload cannot restore
unreserved metadata. The existing early-cache retrieval version changes with this
packing policy; generation-cache payload identity remains intact. No parser, IR, schema, embedding or R2-selector changes.
Coverage is still lexical; its found-to-verified synthesis mapping remains a
separate limitation. [Replay and validation](RETRIEVAL_EVIDENCE_RECOVERY.md).

Stage R3 (2026-12-13): model capacity/output resolves through the existing budget
module. `resolveQuestionEvidenceBudget` supplies one optional package-target envelope
to lexical/hybrid selection and focused coverage. Prompt reservations exclude
packaging; selection/merge own its single package charge. Whole source/API blocks
remain bound by character/token/file/window caps. Task presentation checks actual
numbered strings, retains unnumbered input if needed and asserts the final prompt
before dispatch. Early and generation cache identities include effective profile/
output/package caps; semantic bypass and deterministic factual routing remain.
No R1 ranking/graph or R2 registration change.
[Budget ownership and examples](STAGER3_MODEL_BUDGET_IMPLEMENTATION.md).

Stage R2 (2026-12-13): production retrieval remains the R1 flow below. An offline,
unregistered selector uses typed independent occurrences, hash-bound enclosing
declaration packets, grouped presentation cost and monotonic focused additions.
External test hooks reuse the existing entry/discovery/admission/coverage/formatting
pipeline; no second application engine or API toggle. Experimental results are
mixed, so no legacy production selection controls are removed.

The source-access seam additionally offers original verified content for physical
byte-span validation. Each call delegates to existing content authority with the
expected hash/publication; it does not cache authorization/failure. The experiment
keeps a bounded request-only physical source map and rechecks used files per pass.
Default window reads, final caller/publication/citation checks and all provider/
index/parser contracts remain. TypeScript experiment files are excluded from
ordinary deployment traces and pinned by their own measured/final inventories.
[Data flow, source contract and non-adoption](STAGER2_RETRIEVAL_SIMPLIFICATION.md).

Stage R1 (2026-12-13): the existing `retrieveGroundedContext` entry point now
orchestrates internal discovery, indexed/derived expansion and bounded evidence
selection. Query vocabulary is independent of the engine and shared directly with
planner, packaging and concept consumers. Model/result contracts and rendering,
scoped metadata/source access and existing window comparisons have explicit seams.
Selection owns its allocation/compaction/rescue maps; only its selected ledger and
windows reach enrichment/final assembly. No second retrieval engine or allocator.

Coverage keeps request snapshot/provenance/pass state, calling extracted coverage
policy, focused collection and pure atomic merge. Q&A keeps caller/publication,
generation/verification and error/metric boundaries, with request/cache policy,
early-cache verification, factual source lookup and input projection in `qa-request`.
The early cache is one singleton re-exported at the existing service entry point.
Diagnostic event types are precise and server opt-in; their payloads are unchanged.
Public entry points, ranking/cores, source/citation/auth/cache and budget behavior
are preserved. New evaluation freezes include stages; narrow build exclusions keep
known shared offline harnesses out of ordinary traces.
[Dependency diagram, exact equivalence and limits](STAGER1_ARCHITECTURE_REFACTOR.md).

Stage 3D (2026-12-12): production architecture unchanged. Opt-in offline workers
exercise the existing Q&A service, prompt packing, actual configured generation
and citation verifier with explicit mock auth/DB and cached verified semantic
candidates. Each paired worker has isolated caches; exact outgoing model messages,
source windows and metrics are saved locally without headers/credentials. Frozen
hashes, request caps, anonymized judging and a material-claim veto are evaluation
tools, not new endpoints, answerability gates or product defaults. Authenticated
app/real-pgvector quality acceptance is still pending.
[Measured scope and results](STAGE3D_EVALUATION.md).

Stage 3C.2 (2026-12-12): no production data-flow or evidence representation change.
Occurrence and scheduling alternatives are rejected; committed Stage 3C.1 remains.
Offline evaluation now measures unique/redundant UTF-8 source coverage, relevant
semantic labeled-fragment survival and per-table DB deltas. Optional unfamiliar
question preparation pins labels to existing corpus bytes and embeds only missing
queries. Preparation and scoring enforce frozen source hashes; labels/helpers stay
outside serving and ordinary build artifacts. [Results](STAGE3C2_IMPLEMENTATION.md).

Stage 3C.1 (2026-12-12): the same retrieval path now carries explicit RRF fusion
rank through downstream sorting/rescue and a physically verified semantic core
through overlapping/adjacent merging. Core-first serving retains existing padding,
bounded graph/derived hints and coverage affiliation/replacement. It retains one
best-ranked semantic core per merged window; independent occurrence conservation
remains unresolved. Coverage truncation preserves blank-line coordinates. Packaging,
source headers and enriched API appendices share the final evidence cost envelope;
last-window overflow is rejected. Metadata-only survival traces are observer opt-in,
with no raw query/source text or UI transport. Quality labels and offline helpers
are outside serving inputs/build traces. Default-disabled activation, deterministic
routing, auth/source/citation validation, provider ownership and cache policy remain.
[Partial quality results and post-freeze invariant fix](STAGE3C1_IMPLEMENTATION.md).

Stage 3C (2026-12-12): after deterministic routing misses, the existing question
service optionally creates one request-scoped semantic discovery. Authenticated
ready-index status, query provider and authorized exact search overlap lexical
seed discovery. Current source/hash/UTF-8 span validation admits TargetWindows;
RRF feeds existing bounded graph/coverage/serving and citation/final authorization
checks. Occurrence references remain diagnostic provenance, separate from citations.

Metadata imports remain backend-free. An explicitly deployed native factory supplies
one retained bounded process query owner. Local app/worker providers share exclusive
filesystem ownership until native exit; unsupported topology/contention falls back.
Current project remote permission is exposed through the existing status RPC.
Enabled general answer caches are bypassed; factual caches and disabled behavior
remain. Actual small-corpus acceptance is separate from broader mocked-transport
quality, whose Anatomy span target remains unmet. [Report](STAGE3C_IMPLEMENTATION.md).

Stage 3B (2026-12-12): the existing managed publication seal optionally performs
one durable enqueue. `semantic_indexing.indexes` is both the publication/model/
preparation identity and job. An explicit restricted-login executor reads the
current sealed publication through existing physical reconstruction/validation,
verifies existing source bytes, prepares canonical IR/SemanticFacts chunks and
single units, reuses project-scoped vectors and embeds bounded missing batches.
Fenced SQL functions atomically persist vectors/current occurrences and complete
exact per-file manifests. A database-wide advisory lock owns one model executor;
inference never holds a database transaction. The application imports metadata-only
embedding settings; backend/model construction remains executor-owned.

Private RLS tables contain derived data and no duplicate raw source. Existing
organization/project/analysis/publication/file owners remain authoritative.
Authenticated internal status/exact candidate functions require current publication
and source eligibility; they are not called by Q&A. Explicit bounded GC follows
existing reference-safe retention patterns. Stage 3C can admit these references
at the existing TargetWindow seed seam and coordinate work between batches, while
preserving source/citation/final authorization contracts. [Implementation](STAGE3B_IMPLEMENTATION.md).

Stage 3A.3 (2026-12-11, offline): authoritative source chunking is unchanged.
Standalone preparation retains exact source occurrences separately from reusable
input identities; bounded length scheduling carries original result indices.
Supplied-vector reuse is a pure offline operation, with no storage/cache. Numeric
child diagnostics profile verification/tokenization/execution/IPC residuals.
The native process no longer inherits parent Node env-file/preload arguments.
Generic multi-repository evaluation reuses existing lexical/graph retrieval and
verified source coordinates; no live ingestion/retrieval connection is added.
See [resource ownership and Stage 3B boundaries](EMBEDDINGS_OWNERSHIP.md).
The [Stage 3A.3 report](STAGE3A3_IMPLEMENTATION.md) records actual full-source CPU
cost, unchanged FP32 rankings, rejected INT8, experimental GPU and the existing
coverage-dependent partition changes relevant to future incremental jobs.

Stage 3A.2 (2026-12-11): the standalone embedding contract now has an optional
official FP32 local backend. It verifies a pinned artifact bundle, then lazily
hosts CPU ONNX/tokenization in one owned child process with bounded queue/batch/
threads and deadline/cancellation termination. Failure evicts initialization;
later calls can recover after the old process exits. The child receives no API/
answer credentials. Exact query/document preprocessing, raw CLS output and
model-specific identity are preserved. Optional packages have a separate lock;
the main install/start/build is model-free. No ingestion/Q&A/vector-store/fusion
connection is added. [Implementation/evidence](STAGE3A2_IMPLEMENTATION.md),
[contributor/platform/distribution limits](EMBEDDINGS_LOCAL.md).

Stage 3A (2026-12-10): `lib/embeddings` is a standalone, unconnected foundation.
The chunker consumes validated analysis/IR/semantic sites and exact bytes through
the existing source-index contract. An optional typed provider bounds requests,
queues, deadlines and vectors; explicit API mode is separately authorized.
Default disabled mode has no external effects. Candidate artifact setup verifies
staged files before atomic activation, but local inference is blocked pending
CodeRankEmbed export/pooling parity. There is no live ingestion/retrieval/vector
store/fusion change. [Architecture/results](STAGE3A_IMPLEMENTATION.md),
[configuration/deployment limits](EMBEDDINGS_FOUNDATIONS.md).

Stage 2B Q&A (2026-12-10): the unchanged planner grammar remains an optional
optimization. General retrieval always follows an unknown or unsupported lookup.
Stable lookup misses may reuse early model entries; transient source/read failures
cannot suppress later deterministic recovery. Indexed, cached and model paths
assert the original caller before final return/admission/rechecks. The fact
renderer verifies source anchors using native canonical symbol/scope metadata
from the existing compatibility converter; it does not add syntax parsing.
New `evidenceOutcome` telemetry separates retrieval evidence from recognition
and infrastructure/provider failures. See [review](QA_STAGE2B_HARDENING.md) and
[future Hybrid Graph RAG seams](HYBRID_GRAPH_RAG_EXTENSION_POINTS.md); the latter
documents integration inside the existing retrieval engine without implementing it.

Q&A Stage 2 (2026-12-10): after authorized managed serving validation, the
shared service uses the existing planner's lightweight structured grammar.
The new factual renderer consumes a structural view of the existing IR and
validated compatibility facts, with no syntax/language-specific selection.
It reads eligible source through the normal RLS/hash-verifying content service
and uses the shared citation verifier and final publication/file fences. Unique
complete facts can return without coverage retrieval or provider generation;
other questions use the existing pipeline and budgets. The bounded early cache
distinguishes indexed/model source and algorithm revision, with unchanged live
eligibility checks. NDJSON still returns a verified complete result; optional
answer-source/structured-stop metadata avoids fake coverage or streaming.
See [Stage 2 data flow, tests and limits](QA_STAGE2_ROUTING.md).

Stage 1B Q&A (2026-12-10): the shared question service first authenticates,
pins and loads the validated managed publication with fresh model annotations.
It hashes those inputs with caller, configuration and exact question for a
bounded local early-answer cache. Hits re-read authenticated serving state and
annotations, evidence eligibility/hash ownership and citations, then recheck
the current publication/session. Misses use the existing retrieval/evidence
cache. Legacy analyses bypass new cross-request reuse. Concept construction
uses fresh files/roles plus validated scope before bounded coalesced reuse.
The request snapshot additionally retains successful hash-bound source slices
and enriched symbols; final publication/evidence fences remain. Numeric stage
and query metrics stay internal. Limits and data flow are recorded in the
[Stage 1B report](QA_STAGE1B_PERFORMANCE.md).

Stage 1 Q&A preparation (2026-12-10): concept discovery reads symbols, routes
and edges concurrently through the same authorized, publication-pinned pager.
Each coverage loop creates its own metadata snapshot for files, seed symbols
and routes; it is bound to that DB client, analysis and exact publication pin.
Rejected or failed optional loads are evicted; valid empty results are retained.
Source windows still use the hash-verifying content service. Q&A provider
generation has a 45-second deadline across the stream and no automatic retries;
other AI tasks retain their policies. Caller cancellation is combined with the
deadline. This is not an end-to-end database/preparation timeout. Timing logs
contain analysis identity, durations, counts and state only. See the
[review](STAGE1_QA_REVIEW.md) for verification and limits.

Live Q&A transport (2026-12-08): `lib/analysis/answer-question.ts` owns the
shared question pipeline used by the server action and
`app/api/analyses/[id]/question/route.ts`. The route authenticates user/org,
checks Origin against Host (Next may use a Docker bind address in request.url),
and sends bounded NDJSON events with disconnect cancellation. Normal authenticated
Supabase clients, publication pins and all final evidence checks remain in place.
Optional retrieval observers report real window reads and indexed expansions;
model output deltas stay provisional until the existing citation/publication
checks pass. No intermediate answer persistence. The client rejects incomplete
streams and clears drafts on error/abort. A pure graph projection validates
exact directed file edges before marking existing visible edges. Folded nodes
count only matching files; progress never changes selection, folding or viewport.


Development startup (2026-12-02): `scripts/dev.mjs` loads the installed Next
environment and gates native Next startup on `scripts/dev-startup.mjs` local
Supabase identity/migration checks. `scripts/dev-docker.mjs` gates Docker app
startup on the existing bootstrap after stopping the old app and rebuilding.
Production startup, application DB credentials and publication flow are unchanged.
See [DEV_STARTUP_MIGRATIONS.md](DEV_STARTUP_MIGRATIONS.md).

How Anatomy is put together, and why. Everything here describes code that
exists in this repository; proposals live in [TODO.md](../TODO.md) and
[docs/ai-system.md](ai-system.md), not here — with the single deliberate
exception of §11.5, which records the long-term multi-language direction in
future tense and is clearly marked as not implemented.

---

## 1. The shape of the system

Phase 7 capacity work extends the existing managed publication seam. Large
compatibility coverage is stored in bounded publication-owned fragments;
property-key order uses a lossless dictionary for large layouts. The reader
reconstructs exact v7 data before independent validation. Normalized physical
row digests allow the reader to release row graphs before replanning, while
still comparing every row and the full plan/envelope commitments. No parallel
publisher or retrieval pipeline is introduced. See decisions D16–D17 in
[DECISIONS.md](DECISIONS.md) for framing, resource accounting and the envelope
component-budget change verified on the pinned Phase 7 target.

Large-analysis retrieval, concept metadata and citation allowlists share the
existing bounded analysis pager. Exact counts detect capped API responses;
ordered pages retain the request's publication and organization identity.
Explicit file/symbol requests prioritize the full implementation core within
the existing evidence budget instead of merging an unrelated file header.

Dashboard reruns use the existing serving snapshot, request fence and one refresh
flight. Following starts at the click; a new eligible publication completes the
request even if its action acknowledgement is delayed. Older responses cannot
replace a newer submission. The old published view stays visible during replacement.

Anatomy is a Next.js application with four moving parts that are deliberately
kept apart:

| Part | Where it runs | Depends on |
|---|---|---|
| **The parser** | A plain Node process | Nothing. Not Next.js, not React, not the database. |
| **The graph engine** | The browser, and the server | Nothing but the parser's output types. |
| **The pipeline** | A server-side background task | The parser, the database, `codeload.github.com`. |
| **The AI layer** | The server | One model provider, one cache table, one tracing integration. |

The seams are the design. The parser can be run from a terminal with
`pnpm parse`. The graph engine can be reasoned about as arithmetic over two
lists. The pipeline can be driven from a script with `pnpm analyze`. Nothing in
the core knows the web framework exists.

```mermaid
flowchart LR
  subgraph core["Core — no framework, no database"]
    PARSER["lib/parser<br/>path in, data out"]
    GRAPH["lib/graph<br/>pure functions over<br/>files + edges"]
  end

  subgraph server["Server"]
    PIPE["lib/pipeline"]
    AIL["lib/ai"]
    ANAL["lib/analysis"]
  end

  subgraph store["Supabase"]
    TABLES["9 tables, RLS on all of them"]
  end

  subgraph client["Browser"]
    VIEW["components/"]
  end

  PIPE --> PARSER
  PARSER --> GRAPH
  GRAPH --> ANAL
  ANAL --> AIL
  PIPE --> TABLES
  TABLES --> VIEW
```

---

## 2. Repository ingestion and analysis lifecycle

### 2.1 Submitting

`app/(workspace)/actions.ts` exposes `submitAnalysis`, a server action. It
reads the organization from the session token — never from the form — and
calls `submitRepository` (`lib/pipeline/submit.ts`).

`submitRepository` performs three upserts and **never contacts GitHub**:

1. `organizations` — the org row, so everything else has a real foreign key.
2. `projects` — unique on `(organization_id, repo_owner, repo_name)`.
3. `analyses` — unique on `project_id`.

Uniqueness is enforced by database constraints rather than a check-then-insert,
so two tabs submitting the same URL at once still end with one row. A
repository that does not exist still gets a row; that row fails in the `fetch`
stage, which is where the failure belongs.

The action then calls `claimAnalysis` synchronously — so the page already shows
the run as started — and hands the rest to Next's `after()`, so the run outlives
the response.

### 2.2 The stages

`lib/pipeline/stages.ts` defines the vocabulary both the pipeline and the
browser use:

```
status: queued | running | complete | failed
stage:  fetch | select | parse | store
```

| Stage | What happens |
|---|---|
| `fetch` | Resolve the repository's HEAD commit, then download the tarball at exactly that commit. |
| `select` | Walk the extracted tree, decide which files are code, hash them, detect projects and frameworks. |
| `parse` | Group the admitted files by language stage and run each stage (`lib/parser/dispatch.ts`); the JS/TS stage (`lib/parser/js-ts.ts`) privately owns ts-morph: extract imports and exports, resolve every specifier to a file or classify why it could not be resolved. |
| `store` | Write files, edges, routes and roles to the database, and the coverage report to the analysis row. |

The commit is resolved *before* the download, deliberately: the recorded sha is
the code that was parsed, not whatever HEAD became while the download ran.

### 2.3 Fetching

`lib/pipeline/github.ts`:

- `resolveHeadCommit` — `GET api.github.com/repos/{owner}/{name}/commits/HEAD`
  with `Accept: application/vnd.github.sha`, a 15-second timeout, and **no
  token**. A `404` becomes `"{owner}/{name} doesn't exist on GitHub, or it isn't
  public"`. A `403`/`429` with `x-ratelimit-remaining: 0` becomes a message
  saying the anonymous rate limit is used up and when it resets.
- `downloadArchive` — `GET codeload.github.com/{owner}/{name}/tar.gz/{sha}`,
  streamed through a `tar` extractor with `strip: 1` to drop GitHub's wrapper
  directory. `tar` refuses absolute paths and `..`, so nothing lands outside
  the target directory.

Two limits, both stated rather than engineered around, because there is no
queue or worker to hand a huge repository to:

| Limit | Value |
|---|---|
| `MAX_ARCHIVE_BYTES` | 100 MB, checked against `content-length` and again while streaming |
| `ARCHIVE_TIMEOUT_MS` | 5 minutes, covering the request *and* the body |
| `API_TIMEOUT_MS` | 15 seconds, for the commit and single-file requests |
| `MAX_FILE_BYTES` | 1 MB per source file (in `lib/parser/walk.ts`) |

The archive is extracted into a temporary directory created with `mkdtemp` and
removed in a `finally` block, so a failed run leaves nothing behind.

### 2.4 Storing

`lib/pipeline/store.ts` writes, in order:

1. **Clear** the previous run's `files` rows. Edges, routes and roles go with
   them by foreign-key cascade.
2. **Files** — parsed and skipped rows together, in slices of 1000.
3. **Edges** — through the `insert_edges` RPC, in slices of 2000.
4. **Roles** — through `insert_file_roles`, in slices of 2000.
5. **Routes** — through `insert_routes`, in slices of 2000.

Each of the three RPCs resolves the JSON it is given against the stored files
and **raises an exception if the number of rows it inserted is not the number
it was given**. An edge pointing at a file that is not stored is a bug
upstream, and the write aborts rather than dropping it.

The chunks are not one transaction. A failure part-way leaves partial rows
until the run is marked failed — the run is not reported complete until the
final update lands, so nothing reads a half-written analysis as finished.

### 2.5 Progress

Progress is published by the **database**, not the application. A trigger on
`analyses` calls `realtime.send` on the private topic `analysis:{id}` whenever
`status`, `stage` or `stage_message` actually changes:

```sql
create trigger publish_progress
  after update of status, stage, stage_message, error on public.analyses
  for each row
  when (old.status is distinct from new.status
     or old.stage is distinct from new.stage
     or old.stage_message is distinct from new.stage_message)
  execute function public.publish_analysis_progress();
```

The payload is `{ status, stage, message }` — the stage and its message, not
the row — so a subscriber shows what arrives without interpreting it. The
browser subscribes with `config: { private: true }` and, after joining, reads
the row once, because a stage that moved between the render and the join was
published to nobody. After that it is the channel only, never a poll.

Who may subscribe is a policy on `realtime.messages`, not application code.

### 2.6 Concurrency and staleness

A run is claimed with a conditional update:

```sql
update analyses
   set status = 'running', stage = 'fetch', started_at = now(), ...
 where id = ?
   and (status <> 'running' or started_at < <five minutes ago>)
```

- A second claim of a live row matches nothing and raises
  `AlreadyRunningError`.
- A row whose `started_at` is older than `STALE_AFTER_MS` (5 minutes) can be
  taken over.
- Every later write by a run is scoped by `started_at = <the claim's own
  timestamp>`. When a run has been taken over, those updates match nothing and
  the run raises `SupersededError` and stops — it cannot overwrite the newer
  run's row.

**Known gap:** the file, edge, route and role writes in `store.ts` are *not*
scoped by `started_at`. Two overlapping runs on the same analysis can delete
and rewrite each other's rows. Tracked in [TODO.md](../TODO.md).

---

## 3. The parser

`lib/parser/` — path in, data out. It imports nothing from Next.js, React or
the database client.

### 3.1 Walking (`walk.ts`)

`walkRepository(root)` returns the candidate files, the skipped files, the
excluded directories, the detected projects and the adapter chosen for each.

- **Code files only, by the language registry.** `isCodeFile` admits exactly
  the source extensions the registry (`lib/ir/languages.ts`) supports — today
  that is the JS/TS family (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`,
  `.mjs`, `.cjs`), compared case-sensitively via `path.extname` (the parser's
  historical contract: `X.TS` is not admitted). Files a stage will not parse
  but a manifest could name — unsupported-language sources such as `.py` or
  `.cxx`, and non-code formats such as `.json` — are recorded as
  `otherFiles`, so an entry point at one can be reported as existing-but-
  unindexed ("not indexed") rather than "not found". Anything else is not a
  code file, is not counted, and is not recorded as skipped.
- **Excluded directories**: `node_modules` ("dependency directory") and any
  name starting with `.` ("dot-directory"), at any depth. NestJS additionally
  excludes its own `dist` ("NestJS build output").
- **Symlinks are never followed.** A symlinked directory is excluded; a
  symlinked code file is skipped with the reason `symlink`.
- **A project** is the repository root plus any directory that has a
  `package.json` *and* whose framework is detected. `package.json` is read for
  its `name`, `dependencies` and `devDependencies` only.
- **The hash** is SHA-256 over the raw file bytes, so the bytes the parser read
  can be compared with the bytes GitHub has later.
- **Skipped files** carry a reason: `declaration-file`, `too-large`, `binary`,
  `symlink`, `unreadable`, or `syntax-error` (added by the parse step).

### 3.2 Parsing (`index.ts`)

Admission and parsing are separated by a language-neutral seam
(`lib/parser/dispatch.ts`): the walker's candidates are grouped by stage, each
stage receives only its own files plus generic inputs (paths, manifest reads,
shared settings), and a stage that cannot parse an admitted candidate fails
loudly instead of silently dropping it. The JS/TS stage (`lib/parser/js-ts.ts`)
privately owns the ts-morph handle and the FrameworkView builder; the generic
assembly (`index.ts`) imports no parser library and reads no syntax handle.
The stage boundary carries `configs: ConfigReport[]`, never a resolver.
The JS/TS stage snapshots reports after all resolution consumers finish.
Dispatch sorts reports by path, collapses exact same-path/diagnostic-array
duplicates, rejects conflicting same-path reports, and preserves diagnostic
order. Zero-stage runs emit empty reports; other merge ordering is unchanged.

The JS/TS stage creates one ts-morph `Project` with `skipFileDependencyResolution`
and `noResolve`, so the compiler does not resolve anything: **every import
outcome is classified by Anatomy's own resolver, not by the compiler's.**

A file whose syntactic diagnostics are non-empty is skipped with the reason
`syntax-error` and the compiler's message. "A file that doesn't parse cleanly
would give a partial import list. Absent beats approximate."

The function ends with a self-check:

```ts
if (files.length + skipped.length !== walk.found) {
  throw new Error(`Coverage doesn't add up: found ${walk.found}, parsed ${files.length}, skipped ${skipped.length}`);
}
```

### 3.3 Extracting (`extract.ts`)

| Form | Recognised as | Notes |
|---|---|---|
| `import x from "y"` | `import` | Top-level statements. |
| `export { a } from "y"` | `re-export` | `export { a }` with no module names a local, not a file. |
| `import x = require("y")` | `import` | TypeScript import-equals. |
| `import("y")` | `dynamic-import` | Found anywhere an expression can appear. |
| `require("y")` | `require` | Only the first argument is considered. |

**Type-only** is decided from the bindings, not the syntax shape: `import type
{ A }` is type-only, `import { type A, type B }` is type-only, and
`import { type A, b }` is **not** — one value binding keeps it.

**Non-literal specifiers** (`import(someVar)`, `require(someVar)`) are seen and
reported, with the reason `non-literal-dynamic-import` or
`non-literal-require`. There is no path to resolve.

**Export names** are collected in source order, once each, from ESM statements
and from CommonJS assignment (`module.exports = …`, `exports.name = …`,
`Object.defineProperty(exports, "name", …)`). An object literal assigned to
`module.exports` contributes its property names; a spread or a computed
property makes the whole thing the single name `module.exports`, rather than a
partial list.

### 3.4 Resolving (`resolve.ts`)

`createResolver(index).resolve(fromAbsolute, specifier, kind)` returns one of
`internal`, `external`, `excluded` or `unresolved`, always with a reason.

The order of attempts:

1. **Node built-in** → `external: builtin`.
2. **TypeScript's own resolver**, using the nearest `tsconfig.json` or
   `jsconfig.json` — searched upward from the importing file, and **never
   outside the repository root**.
3. **Relative and absolute paths** — resolved directly, with the extension and
   `index` variants tried.
4. **Subpath imports** (`#foo`) → `unresolved: subpath-import-not-found`.
5. **Path aliases** from `tsconfig` `paths`, each target tried in order.
6. **Workspace packages** — a package declared in this repository but not
   linked → `unresolved: workspace-package-not-linked`.
7. **`baseUrl`**, from the config.
8. **Anything else** → `external: package`.

A resolved path inside the repository becomes an `internal` edge. A resolved
path in `node_modules` is `external: package` — except a linked workspace
package, which resolves through `node_modules` to a real path in the repository
and is therefore an internal edge.

The complete set of unresolved reasons:

| Reason | Meaning |
|---|---|
| `file-not-found` | Nothing at that path, with any extension or `index`. |
| `directory-without-index` | The path is a directory with no index file. |
| `alias-target-not-found` | A `paths` alias matched, but no target existed. |
| `workspace-package-not-linked` | The package is declared here but its dependencies are not installed. |
| `subpath-import-not-found` | A `#`-prefixed specifier, with no `imports` entry to resolve it. |
| `non-literal-dynamic-import` | The path is computed at runtime. |
| `non-literal-require` | The path is computed at runtime. |

And the excluded reasons: `non-code-file`, `declaration-file`, `target-skipped`,
`in-excluded-directory`.

> **Note on `package.json` `exports`.** The parser does not read the `exports`,
> `main`, `module`, `types` or `imports` fields itself. Package resolution is
> delegated to TypeScript's resolver, so those fields are honoured only
> insofar as TypeScript honours them.

### 3.5 The contract (`contract.ts`)

`serializeParseResult` / `deserializeParseResult` / `validateParseResult`
define what a parse result *is*. `SCHEMA_VERSION` is `7`, and it is checked
**first**, so a result written by an older parser fails loudly with the field
that is wrong rather than becoming a parse result by assertion.

Beyond per-field type checks, the validator enforces the structural
invariants:

- every edge's `source` and `target` must be a path in `files`
- every route's `file` must be a path in `files`
- `projects[0].path` must be `"."`
- `coverage.files.parsed` must equal `files.length`
- `coverage.files.found` must equal `parsed + skipped`

Reading is byte-stable: the reader preserves every optional `ParsedSymbol`
field the schema declares (`endLine`, `exportKind`, `parameters`,
`returnType`, `signature`, `documentation`, `isPublicApi`) and reconstructs
the parser's own key order, so serialize → deserialize → serialize returns
the original bytes — the round-trip the `--out` self-check relies on.

The same validator runs over data read back out of the database, so the map
cannot draw an edge to a file that is not on it.

---

## 4. The graph engine

`lib/graph/` — pure functions over a list of files and a list of edges. No
imports of Next.js, React or a database client, so the browser can run them
and they can be reasoned about on their own.

| Module | Responsibility |
|---|---|
| `fold.ts` | Fold the directory tree into a readable number of groups. |
| `view.ts` | Project the folded graph onto the canvas: objects, edges, handles. |
| `labels.ts` | Shortest unique trailing path segment for each object. |
| `reach.ts` | Blast radius and dependency chain. |
| `highlight.ts` | What stays bright when something is selected. |
| `detail.ts` | Neighbour lists and repository rankings for the pane. |
| `categories.ts` | A file's kind, read off its extension. |
| `insights.ts` | Unimported files, heavily-imported files, import cycles, long files. |

### 4.1 Folding

`foldDirectories(files)` raises a threshold from 2 toward a target of
`MAX_GROUPS` (24). Sparse directories may merge upward only within their actual
top-level folder. Nested files never merge into the repository root; its group
contains actual root files only. If the number of top-level boundaries plus
actual root membership exceeds 24, preserving those boundaries takes priority
over the overview target. Each admitted file still has exactly one group.

The repository's own shape decides the depth. Nothing about which folders
matter is picked in advance.

### 4.2 The canvas projection

`buildView(files, edges, folding, open)` produces the objects and edges the
canvas draws:

- A group is a **folded box** until it is opened, and a **panel of rows** after.
- A panel shows at most `MAX_ROWS` (14) rows and scrolls through the rest;
  rows outside the window are represented by the `^` and `v` handles.
- Rows are ranked by fan-in, so the most-depended-on file is at the top.
- Folder labels show the complete repository-relative directory path; root
  membership is labelled `(root files)`. File rows keep shortest unique labels.
- Each file maps to an **endpoint** on the canvas — a row, a handle, or the
  folded box standing for it. Every edge is drawn between endpoints.
- An edge whose two endpoints are on the same canvas object is not drawn, but
  still counts towards the fan figures.

`buildView` **throws** if an edge has an endpoint outside the folding, rather
than drawing a partial graph.

The approved graph usability first pass adds `focus.ts` as a pure emphasis filter
over these same files/edges. It reuses `adjacency`, traverses one or explicitly
two hops in the chosen direction, then projects the emphasis subset via
`buildView` while retaining the complete graph. Filtering precedes projection so shared folder/overflow endpoints
cannot introduce unrelated file edges. Complete folder counts remain intact.
The full overview retains every group and projected edge. Direction/depth
selection computes emphasis only; it never removes unrelated nodes or existing
open panels. Opening/closing remains local through the original `open` map.
Existing dagre/React Flow layout retains the complete graph. Larger cards use
shared 220 x 80 minimum dimensions and 14px labels. Initial zoom is at least 1;
opening a group preserves current zoom and pans to its centre. File selection
does not reset the camera. Offscreen groups remain reachable by pan; Fit View
is explicit. The grid and spanning-tree experiments were rejected and removed.
Within-folder links remain listed
in the existing detail pane rather than drawn as self-loops.

The generic hierarchy clarification (2026-12-08) adds top-level visual
containment through `layoutWithScopes`. Dagre first places groups inside each
scope, then places the scopes using real cross-scope imports as constraints.
React Flow parents are dashed boundary boxes without dependency handles;
existing group/file endpoints keep every projected import. Boundary headers
are excluded from file/folder counts. No artificial hierarchy edges, new graph
engine, repository-specific folder names or persisted schema were introduced.
See [the hierarchy spec](specs/graph-hierarchy.md).

Serving stabilization (2026-12-02): additive indexes match publication equality
filters plus exact cursor collation; dependency statistics describe their
correlation. A security-invoker batch wrapper calls the original authorized
16-row RPC at most 16 times, within a smaller 512 KiB total response. Every
frame still passes the existing page/ownership/cursor validator. Queued resident
memory is charged to the same validation limits; a large legal page uses the
original RPC for that page, then batching resumes. Older schemas can fall back
to the original RPC. No independent-validator or sealing path is replaced.

Dashboard/Q&A opt into a bounded process-local cache only after successful
physical reconstruction, replanning and digest validation. Complete authenticated
snapshot identity keys immutable payloads. Every hit still reads a caller-authorized
snapshot, fresh mutable model roles and a final exact snapshot fence; Q&A source
and citation rechecks remain unchanged. Retention is 32 MiB / two entries / ten
minutes, with detached local binary DTOs and bounded in-flight deduplication.
Cold/expired/oversize entries keep the original validation path. See
[load evidence](DASHBOARD_LOAD_VALIDATION.md) for limits and measurements.

### 4.3 Traversal

`adjacency(edges)` builds both directions. `reach(graph, start, direction)`
walks breadth-first:

- `"dependents"` — what imports this file, directly or through others. This is
  the **blast radius**.
- `"dependencies"` — what this file imports. This is the **dependency
  chain**.

`DEFAULT_DEPTH` is 2. Past that, a well-connected file reaches most of the
repository and the list stops being an answer; files further out than the
depth are counted and reported as a number rather than listed.

Type-only edges count in traversal — changing a type still breaks whatever
imports it, at compile time — but are **excluded** from cycle detection, since
they are erased before the code runs.

### 4.4 Cycles

`findCycles` uses Tarjan's algorithm for strongly connected components, with an
explicit stack instead of recursion, because a real repository has import
chains deep enough to overflow the call stack. Each component containing a loop
is reported as one shortest loop through its first file, largest component
first.

### 4.5 Insights

| Insight | Rule |
|---|---|
| Unimported | `fanIn === 0` **and** no convention reaches it. A file a framework or a test runner reaches is not unused. |
| Heavily imported | Fan-in above a Tukey far-out fence, `q3 + 3 × (q3 − q1)`, computed over this repository's own distribution. |
| Cycles | Strongly connected components containing a loop. |
| Long files | More than `LONG_FILE_LINES` (1000) lines. |

---

## 5. Framework adapters

Framework knowledge lives in `lib/parser/adapters/`, never inside parsing
code. An adapter is asked about **project-relative** paths and returns a role,
a `reachedBy` reason, and a route report. Adapters never touch syntax directly:
they read the language-neutral **FrameworkView** (`FRAMEWORK_VIEW_VERSION` 1)
that the JS/TS stage builds for each project — declarations, calls,
directives, JSX, directives and resolved imports — so framework detection is
decoupled from ts-morph structures, and a second language stage could feed the
same adapters by producing the same view.

```ts
interface FrameworkAdapter {
  name: Framework;
  detect(project: ProjectInfo): boolean;
  excludeDirectory(projectRelativeDir: string): string | null;
  reachedBy(projectRelativePath: string): string | null;
  roleOf(file: ViewFile): Role | null;
  routesFromView?(view: FrameworkView, unparsed: readonly string[]): RouteReport;
  routes?(project: ProjectFiles): RouteReport;
}
```

`routesFromView` is the sole production route interface: the orchestration
reads it, or `NO_ROUTES` for an adapter with no route logic. `routes` survives
only as the compatibility oracle the route-migration tests deep-equal against
`routesFromView`; it is never invoked in production.

Selection order is fixed — **Next.js, NestJS, Express, Docusaurus, React,
fallback** — first match wins. Frameworks built on React come before React
itself, because they depend on it too; Express comes after the frameworks that
can run on it.

Every adapter applies the same **tool conventions** afterwards, so a file is
recognised as a test or a config even in a project with no framework:
`*.test.*` / `*.spec.*` / `__tests__/`, and a named set of `*.config.*` and
`.*rc.*` files.

### 5.1 Withheld routes

`RouteReport.withheld` is a string, and a non-null value means **no routes are
shown for that project at all** — with the reason stated. The reasons are
literal strings in the adapters:

| Adapter | Withheld when | Reason |
|---|---|---|
| Next.js | `next.config` cannot be parsed | `"{path} couldn't be parsed, so basePath is unknown"` |
| Next.js | `pageExtensions` is set | `"{path} sets pageExtensions, so which files are route handlers is uncertain"` |
| Next.js | `basePath` is computed | `"{path} sets basePath to a computed value"` |
| Next.js | `basePath` is set more than once | `"{path} sets basePath more than once"` |
| NestJS | some files were not parsed | `"{n} file(s) weren't parsed, and one could set a global prefix"` |
| NestJS | versioning is enabled | `"{path} enables versioning, which can add a version to any path"` |
| NestJS | `RouterModule` is used | `"{path} uses RouterModule, which prefixes whole modules"` |
| Express | always | `"Express puts each route together at runtime from the routers and paths it's mounted on"` |

The last one is not a limitation to work around — it is the whole reason
Express is not in the route table. A wrong route is the same failure as an
invented edge.

Individual routes can also be **omitted** with a reason, for example
`"a pages/api handler chooses its method at runtime"` or
`"no exported HTTP method was found"`.

### 5.2 What the adapters do not do

They read **paths and syntax**. They do not execute the code, resolve
configuration, or read a framework's runtime. A `next.config.ts` that imports a
helper from another file may be read as if it were self-contained.

---

## 6. The AI layer

`lib/ai/` — see [docs/ai-system.md](ai-system.md) for the full description.
In outline:

- **One client.** `lib/ai/client.ts` is the only place `openai` is imported.
  A client built anywhere else would work and silently go untraced.
- **Two pinned models.** `explain` and `classify`. The model name is part of
  every cache key, so re-pinning one invalidates only its own answers.
- **Any OpenAI-compatible endpoint.** The base URL, the key and the model
  names are environment variables. Unset, it is OpenAI's own API with its own
  defaults.
- **Three tasks.** `explain-file`, `explain-folder`, `classify-file`.
- **The cache read is inside the traced call**, so a cache hit is a recorded
  run containing no model call. A cache nobody can verify is just a cache.
- **Context comes from the stored analysis**, never from the request.
  `lib/analysis/context.ts` reads the edges the parser stored and builds the
  question from them.

---

## 7. Identity, tenancy and data access

### 7.1 Identity

Clerk issues the session token. The application reads it and never asks Clerk
a question at runtime. The token carries:

- `sub` — the user
- `o.id` — the active organization
- `org_name` — added by a customized session token, and read by the dashboard
- `role` — `authenticated`, added by the Clerk↔Supabase integration, and needed
  by PostgREST to switch the database role

### 7.2 Authorization is a policy

Every policy in the schema reads the organization off the token:

```sql
using (organization_id = (select coalesce(auth.jwt() -> 'o' ->> 'id', auth.jwt() ->> 'org_id')));
```

There is no `where organization_id = ...` in application code. If a query
needed one, the policy would be wrong.

### 7.3 Two clients, deliberately

| Client | Key | Bypasses policies | Used by |
|---|---|---|---|
| `createServerSupabase()` | publishable key + the session token | No | Every read a person makes. |
| `createAdminSupabase()` | secret key | Yes | The pipeline's writer, and the cache. |

The writer bypasses policies, so **every write it makes is responsible for its
own `organization_id`**. The policy covers reads; the writer covers writes.

### 7.4 Row-level security is on by default

An event trigger enables RLS on every table created in `public`:

```sql
create event trigger ensure_rls on ddl_command_end
  execute function public.rls_auto_enable();
```

A table where someone forgot to enable it returns every organization's rows
silently. The second failure mode must be impossible, not unlikely.

---

## 8. The web application

| Route | Renders |
|---|---|
| `/` | The dashboard: the organization's analyses, and the form that submits a new one. |
| `/analyses/{id}` | The map, the detail pane and the route table — or the progress view while a run is unfinished. |
| `/start` | First sign-in: resolves or creates the organization, then returns to `/`. |
| `/sign-in`, `/sign-up` | Clerk's own components. |

`proxy.ts` (Next.js 16's name for middleware) protects everything except
`/sign-in` and `/sign-up`, so a signed-out visitor never receives the page's
HTML.

The page for an analysis renders the map only when the stored `schema_version`
matches the parser's current `SCHEMA_VERSION`. An analysis stored by an older
parser says so, rather than presenting what that parser never looked for as
checked and found empty.

### 8.1 Server actions

| Action | Does |
|---|---|
| `submitAnalysis` | Creates the analysis and starts the run. |
| `rerunAnalysis` | Claims and restarts a run. |
| `explainFileAction` | Explains one file, labelling it first if no convention identified it. |
| `explainFolderAction` | Explains one folder. |
| `repositoryHeadAction` | The repository's current HEAD, once per page load. |
| `fileAtHeadAction` | Whether a file changed since the analysed commit. |
| `resolveOrganization` | Joins or creates the organization on first sign-in. |

There are **no REST or GraphQL endpoints**. Everything is a server action or a
page. This is a deliberate choice, not an omission — see
[TODO.md](../TODO.md#5-developer-experience) for the API surface question.

---

## 9. The explanation store

Answers are held in a store of their own (`components/explanation-store.ts`),
backed by the browser's `session storage`, and read with
`useSyncExternalStore`.

The reason is that a server action re-renders the page it was called from, and
an answer that took a minute to fetch should not be lost to that. Only a
*finished* answer is written to disk: a request still in flight when the page
went away died with it.

The server keeps its own cache of answers in the `ai_cache` table, so asking
again is instant even if the browser forgot.

---

## 10. Deployment and trade-offs

### 10.1 What it needs

- A Node host that can run Next.js 16 and a background task.
- A Postgres database reachable over the network, with the `auth` and
  `realtime` schemas Supabase provides.
- A Clerk application.
- A model provider.

The optional annotation transport is a Node-only PostgreSQL connection with
a separate login. It exposes a fixed identity probe, annotation persistence
and cleanup. The annotation table binds each model role to a single managed
file. Members can read annotations for the current sealed publication.
The fixed writer operation takes the analysis lock, checks its serving
pointer and returns the first committed role for the file. An isolated
non-login role owns the function. Set ANATOMY_ANNOTATION_DATABASE_URL only in the server environment
and provide ANATOMY_ANNOTATION_DATABASE_CA when the endpoint's certificate
requires an explicit PEM trust root. Verified TLS is required outside
literal loopback. Each Node process has at most two pooled connections.
Select and verify the endpoint and total connection budget for the eventual
deployment before provisioning credentials.

The serving read RPCs run as the authenticated Clerk-token caller under
the existing policies. The snapshot verifies serving eligibility, returns
PostgreSQL's commitment preimage and measures bounded physical input.
The page RPC rechecks the pinned publication and freeze token and returns
complete-key pages from the immutable writer catalog, with explicit byte
limits. The canonical loader validates those pages using the physical
inverse, projects ParseResult v7 and reads annotations by exact file ID.
It rechecks the serving identity after both reads. Analyses with a null
serving pointer use the legacy reader.

Explanation actions scope file, neighbor and folder reads to the same
serving publication. A target convention role takes precedence over its
annotation. On classification, the dedicated writer returns the stored
winner before the explanation prompt is built. Managed source reads retain
the sealed file's status, and a final serving recheck gates the response.

### 10.2 Trade-offs taken

| Decision | Why | What it costs |
|---|---|---|
| The pipeline runs inside the web server, in `after()` | No queue to operate | A long run is tied to a serverless invocation's lifetime. The 5-minute stale window and the `SupersededError` fence are what make that survivable. |
| The parser is unauthenticated against GitHub | No token to store, no token to leak | The anonymous rate limit. |
| Routes are withheld rather than approximated | A wrong route is the same failure as an invented edge | Some frameworks have no route table at all. |
| The graph is computed in the browser | No request for anything derivable from data already there | A very large repository costs browser memory. |
| Explanations are cached in Postgres, scoped by organization | A repeat is instant, and isolation is the policy's job | Retention bounds the growth: expired rows and over-cap rows (per organization, 25,000-row pruning target) are reclaimed once per successful analysis completion; eviction can cost one regeneration. |

### 10.3 Not yet decided

- **Where the pipeline should run** for large repositories. See
  [TODO.md](../TODO.md#8-security-reliability-and-performance).
- **Whether a public deployment exists.** There is none yet.

The earlier open question — "how the AI cache should be invalidated when a
repository moves" — was answered in Phase 2 (decision F7): invalidation
stays hash re-verification on every hit, and growth is bounded by the
retention/pruning policy documented in §11.6.

---

## 11. Current state of the retrieval and Q&A path (as implemented)

> The Phase 6 Batch 4 verification is recorded in
> [PROJECT_STATE.md](PROJECT_STATE.md). Deep design narrative lives in
> [ai-system.md](ai-system.md) and [coverage-audit.md](coverage-audit.md);
> decision reasoning lives in [DECISIONS.md](DECISIONS.md).

### 11.1 The Q&A data flow

```
UI question
  → askQuestionAction            app/(workspace)/analyses/[id]/actions.ts
  → pin serving identity         lib/analysis/question-publication.ts
  → retrieveWithCoverageLoop     lib/ai/retrieval-loop.ts   (deterministic, no LLM)
      pass 0: retrieveGroundedContext   lib/ai/retrieval.ts
      evaluateCoverage                  lib/ai/coverage.ts
      while categories are partial/unknown: ≤ 2 focused retrievals per pass,
      ≤ 3 additional passes; append-only merge with atomic bounded
      replacement; per-package served-cost ledger (16-file / 28k-character
      budget enforced across passes)
  → formatRetrievedContext       lib/ai/retrieval.ts
  → answerQuestion               lib/ai/tasks.ts
      cache read (task, prompt version, model, rendered input and serving identity)
        hit  → citations re-verified before serving
        miss → complete() LLM call → verify → cache write
  → verifyCitationsEvidence      lib/ai/citations.ts     (line- + hash-bound)
  → extractCitations (UI: components/qa-panel.tsx renders result.citations)
```

Within `retrieveGroundedContext`, seeding is multi-strategy over the indexed
data: symbol names (with subtoken/variant matching), explicit paths,
recovered `routes` rows, graph edges (bounded expansion), and **file roles** —
`ROLE_HINTS` maps query vocabulary onto the files the parser labelled, and
broad (onboarding-style) queries additionally seed modern routable roles as
entry points. A missing-category evaluation drives the focused follow-up
queries; their vocabulary comes from `CATEGORY_QUERY_WORDS` in
`lib/ai/retrieval-loop.ts`, which carries both planner categories and
taxonomy role ids.

For Q&A, the page sends the publication ID of its map. The server compares it
with the caller-authorized serving identity. Concept discovery, focused
retrieval passes, packaging, source windows and the citation allowlist all
filter rows by organization, analysis and publication. Historical analyses
use null publication ownership and their revision and run timestamps.
Source reads check the indexed hash and revision before backfill. A managed
file may keep its immutable `absent` marker even when the content store has
the bytes. Q&A resolves that exact file under caller RLS, reads hash-verified
bytes through the existing backend client, then rechecks the file under caller
RLS before using the bytes. Answer-cache entries are isolated by serving
identity. The request rechecks identity and source eligibility around cache
and model operations and before returning an answer.

The existing managed serving loader supplies validated SemanticFacts once
per question. Query-matched repository declaration sites can seed up to 32
additional candidates per retrieval pass when the source path and SHA-256
match an eligible file. They use the existing symbol ranking and verified
source windows. Citation syntax, range checks, and package budgets still apply.
Managed requests currently pay the cost of bounded envelope reconstruction.

### 11.2 The role taxonomy

`lib/roles.ts` is the single source of truth: **28 roles** in rail display
order (7 routable surfaces, 12 layers, 9 plumbing), plain data with no
imports so the browser can read it. Convention assigns roles first; a model
may label only the 7 `MODEL_ROLES`, none of which is routable, and never
overwrites a convention role. Retrieval and coverage treat the raw role ids
(`page-route`, `api-endpoint`, `repository`, `guard`, …) as first-class
categories, while comparisons against analyses stored under the older
taxonomy keep the legacy values (`route`, `frontend`, `cli`) working.

### 11.3 Known limitations of the retrieval path

- No call graph exists in the schema; call-like relationships are derived at
  query time from retrieved windows and are never presented as indexed edges
  ([coverage-audit.md](coverage-audit.md) §4).
- Bidirectional prefix matching at length ≥ 4 can cross concepts
  (`authorize` matches `authorization`-family queries).
- Graph islands (e.g. `packages/src/*`) are unreachable by edges and are
  found only through concept vocabulary.
- Express-style repositories can have zero recovered routes, emptying the
  route axis for them.
- Retrieval is lexical/symbol/path/role only — no semantic retrieval
  (deliberate; see [DECISIONS.md](DECISIONS.md) D1).
- The answer cache retains bounded, not indefinitely: rows become cleanup-
  eligible after 90 days; the growth bound is a per-organization pruning
  target of 25,000 rows, enforced once per successful analysis completion
  (§11.6).

### 11.4 Where the reliability programme sits

Development is inside delivery **Phase 1** (retrieval & answer reliability):
subphases 1A/1B are committed (`c1ac975`), subphase 1C (role-taxonomy audit
fixes F1–F4) and subphase 1D (Q&A reliability batches) are committed and
pushed (1C at `7262316`, 1D closure at `e78ee56`, both on `origin/ravi`).
Current status and evidence: [PROJECT_STATE.md](PROJECT_STATE.md).

### 11.5 Long-term multi-language direction (Phase 5 foundation committed; parser adapters in progress)

This subsection is the deliberate exception to this document's "everything
here describes code that exists" rule, kept separate so it can never be
mistaken for the shipped system. The long-term target is one shared
ingestion infrastructure with multiple language-specific parser adapters and
framework-specific adapters, all feeding one canonical repository model
(a language-neutral intermediate representation), one shared relationship
graph, and one shared retrieval and Q&A engine. Order of work: the
intermediate representation first, then parser adapters (Python, Go, Java,
Rust), then framework adapters (Django, FastAPI, Gin, Spring).

What exists today (Phase 5, committed): the canonical IR contract
(`lib/ir/`, `IR_VERSION` 1), the eight-language registry with honest
extraction coverage (`lib/ir/languages.ts` — only JS/TS has an extraction
adapter), the FrameworkView contract, and the view-fed adapter migration
(decision D13: one shared retrieval/graph/Q&A engine; registry-aware
admission). Registry-driven admission and stage dispatch are committed as
`be7ef03`; loading and retrieval already use the shared admission predicate.
The uncommitted Batch 2 cleanup removes the JS/TS Resolver from dispatch
and assembly, replacing it with deterministically merged configuration facts.
Batch 1 symbol persistence repair remains separately reviewed and uncommitted.
No additional language parser exists. The P8 semantic persistence design is
approved in D15; production integration remains pending. ParseResult v7 stays
the production persistence input without adding IR-first persistence.

Batch 4B.5.1 adds pure `lib/semantic/storage-codec.ts` and `storage-profile.ts`.
J is a JSON string token in text; M is canonical validated metadata text.
Explicit presence flags and allowlisted signed-zero markers preserve DTO
representation. The profile describes publication/context ownership, unchanged
semantic IDs, deterministic subordinate ordinals, typed dependencies and order.
Nested encoded values support pure reconstruction tests; they are not the
future physical relational rows or a second semantic model. SQL lowering and
FK dependency planning are implemented by the staging writer described below.

The compatibility supplement stores original root, config reports, environment
declarations, optional public-API flags, original dependency projects and
object-key layout. It does not
duplicate a full ParseResult. Main collections retain their input order and
optional fields. Transient candidates require explicit projection with a
payload-free exclusion report. No current store/load/content code calls these
modules. All five existing model/envelope versions remain unchanged.

The approved MVP keeps one analysis row per repository and one replacement
compatibility set per analysis; old results may be unavailable during rebuild.
The explicitly approved 4B.5.2 amendment supersedes that storage restriction:
multiple publication attempts may coexist, with only an active sealed result
readable. Application publication switching remains later work. A checked
publication key represents legacy NULL for composite uniqueness/FKs; this is
an internal relational discriminator, not a semantic ID.
Before 4B.5.2, file/edge/route/manifest uniqueness did not permit concurrent
staged compatibility versions. The publication-scoped indexes below supersede
that restriction. Atomic freeze/seal remains future database work.
The sealed-metadata codec validates representation, not a real commit or proof
of semantic correctness. It introduces no writer or loader integration.

Batch 4B.5.2 adds the physical schema in three ordered 20261115 migrations:
30 normalized semantic tables, 3 publication/control tables and 4 compatibility
supplement tables. Organization/analysis/publication and context keys use real
composite FKs; relation endpoints and evidence premises use typed nullable
columns, not polymorphic strings. Input/subordinate ordinals preserve ordering.
Declarations/signatures/calls retain their deterministic IDs and distinct
occurrences. J/M text, optional masks, position-specific zero markers and typed
scalar residuals preserve information PostgreSQL text/JSONB otherwise loses.
Coverage zero markers are metadata, not a second copy of coverage facts.

Compatibility tables retain native reader columns. Separate legacy-NULL and
managed path indexes allow same-path staging versions. A checked reserved-zero
publication key makes NULL-safe child ownership enforceable. File roles derive
scope from their sole file parent. Templates/unresolved entries use guarded
nullable path references; resolved managed records cannot borrow another
publication's files/manifests. No historical data is rewritten or backfilled.

Explicit RLS/grants and a fixed-search-path, organization-authorized visibility
helper hide managed data unless its publication is active/sealed and the
analysis is complete. Restrictive policies tighten existing compatibility
policies; legacy unmanaged behavior remains. Service-role bypass is intentional
and alone does not imply fencing. The 4B.5.3 RPC/guard layer below supplies
staging orchestration; freeze/seal remains unimplemented.
Canonical metadata, raw-byte spans, ownership cycles beyond self-links, child
cardinalities and semantic evidence still require the future validation/seal
boundary. Existing multi-request loaders are not atomic publication readers.

Migrations/type generation are verified only in a positively identified
disposable local Supabase project, with authenticated HTTP RLS requests and
legacy relationship embeds (79 checks). No production schema or runtime
integration is changed. Later rollout must plan existing-table lock/index costs,
validate old data without rewriting it, and keep managed ingestion disabled
until fencing/sealing/loading is approved. Rollback is feature-disable/forward
repair: do not drop populated tables or restore global path uniqueness while
multiple publication versions exist. No operational garbage collector is added.
Batch 4B.5.3 implements only publication staging and SQL lowering. Its one
additive migration widens compatibility measurements to bigint (managed values
remain JavaScript safe integers) and adds projects_json/coverage_json text to
the publication supplement. The columns remain nullable for old rows; new
writer payloads require both. Canonical codec text preserves exact headers,
signed zero, escaped NUL/lone surrogates and skipped-file diagnostics. Typed
residuals retain exceptional native text leaves without changing legacy readers.

The reusable writer service lives in lib/semantic/writer.ts. Separate lowering,
physical table/FK catalog and deterministic SCC chunk planning keep database
logic out of analyzers. The planner bounds the lowered graph and sends at most
500 rows/512 KiB per transaction. Recursive dependency groups commit together;
missing dependencies or oversized groups fail before creation. These limits
are provisional safety budgets, not measured production capacity.

Service-only fixed-search-path RPCs lock the analysis before its publication,
allocate attempts, supersede prior staging attempts and link the current
staging pointer. Linking hides earlier results; it is not serving activation.
Every chunk verifies exact ownership/attempt/state and the declared envelope
digest. Static SQL dispatch writes data and per-collection counts, forces all
deferred FKs immediate and then inserts the chunk receipt in the same
transaction. A global ordered stream uses collection=files for receipts;
normalized collection counts remain independently named. Equal retries return
the receipt, conflicting retries fail, and failed transactions leave neither
data nor receipt. Failure/cancellation serialize on the same locks and cannot
be revived by workers. Ambiguous transport errors remain explicitly resumable.

Direct service writes to normalized/control/supplement tables are revoked.
Database guards stop legacy inserts/updates/deletes on managed analyses while
leaving unmanaged ingestion available. File-role writes additionally validate
their sole parent publication inside the RPC. Function owners are trusted
administrators; a client-set session flag cannot bypass the guards.

All 30 semantic and 13 compatibility table families are exercised using valid
contract fixtures. At the end of Batch 4B.5.3, production parsing and legacy
storage still used the historical pipeline.
This batch does not add freeze, read-back validation, seal, completion, semantic
loading, retrieval/graph integration or any language adapter. Those require
separate approvals beginning with the lifecycle work below.

Batch 4B.5.4B reserves active_publication_id for serving. The private
candidate_publication_id fences the replacement independently. Completed
analysis metadata continues to describe the prior result during replacement,
including the legacy NULL-publication result before the first managed seal.
Candidate termination clears only its fence. Initial attempts record failed
analysis status when they terminate without a prior complete result.

The writer allocates against a caller request UUID and installs an immutable
versioned plan. It records the complete ordered chunk descriptors and explicit
counts for all physical table families. The database checks each chunk against
its descriptor and writes the data, receipt and logical counters atomically.
Freeze locks analysis then publication, compares the full ordered receipts
and verifies logical and physical counts. It records the commitment and
frozen timestamp in the same transaction as the state change. Frozen rows
remain hidden.

Batch 4B.5.4C adds a backend query interface with exact organization,
analysis, publication and attempt scope and primary-key pagination. The
pure inverse restores semantic facts and ParseResult from stored physical
rows. It restores compatibility layout, validates the DTO and hashes
UTF-8 canonicalJson with array order and no newline. It then replays
planner/mapping version 1 and compares chunk descriptors and every
normalized physical row. The comparison accounts for database defaults
and the managed absent/excluded content status. The validator rechecks
candidate eligibility before returning. This verification runs under
bounded row, field, query and memory estimates.

Batch 4B.5.4D separates attestation and sealing privileges from the writer's
service role. The NOLOGIN validator role grants reads limited to current
frozen candidates and execution of the attestation and seal functions.
A separate login is provisioned outside these migrations. It is supplied
only to the process that runs the existing physical read-back, with no
writer membership or authenticator grant.

Immutable attestations bind exact scope, frozen commitment, actual ordered
receipts, digest, versions and prior serving identity. Both RPCs lock analysis
then publication. Seal verifies the stored proof and commits publication
state, serving cutover, candidate clearing and completion metadata together.
Repeated sealing returns the stored publication outcome. The compatibility
completion projection keeps legacy JSONB representable while the frozen
header preserves exact source values and layout. The application loader
is a later gate.

#### Managed production ingestion

Repository submission, explicit reruns and the CLI share
`claimAnalysis` and `continueRun` in [run.ts](../lib/pipeline/run.ts).
The claim RPC locks the analysis before retiring a stale candidate. It
keeps the last completed status, revision and metadata intact during a
replacement. The run UUID also serves as the publisher request UUID.
Only one callback can execute a claim. Candidate creation checks that
same lease under the row lock. Existing candidate fences govern all
subsequent writes. Taking over a stale run fences its candidate before a
new run can begin.

The pinned GitHub revision and repository key enter the existing opt-in
JS/TS producer. The durable projection removes transient non-code
candidates according to the existing storage contract. Source bodies use
the existing hash-addressed writer. Physical publication rows use the
existing compatibility content state and preserve the durable ParseResult
v7 shape.

After freeze the application starts a Node 24 subprocess with only the
publication scope and dedicated validator connection settings. The
subprocess checks its database identity, uses bounded physical reads,
and calls the existing attestor and seal RPC. It receives no service
writer credential. The application process supplies the validator
connection settings, so both credentials are trusted at the application
host boundary. Atomic seal and candidate termination release the lease
alongside the pointer update. A failed replacement leaves the previous
completed result eligible, including an unmanaged legacy result.

The backend must be run from the application root with the validator
source and dependencies installed. Apply the reviewed migrations in the
target environment and provision a dedicated database login named
`anatomy_publication_validator_login` with only the
`anatomy_publication_validator` role inherited. Configure
`ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL` as a server-side direct
PostgreSQL connection and optionally set
`ANATOMY_PUBLICATION_VALIDATOR_DATABASE_CA`. Non-loopback connections
require verified TLS. A deployment must provision these settings before
starting managed ingestion. The existing five-minute stale-run window
still applies, and the child has a two-minute deadline.

Batch 3 adds the private Tree-sitter WASM foundation (decision D14), not an
adapter. `lib/parser/tree-sitter/manifest.ts` pins nine official grammar
variants and `web-tree-sitter@0.27.2`; assets and MIT notices live under
`lib/parser/tree-sitter/assets/`. Hashes are verified before loading, then
ABIs are checked exactly. No automatic substitution occurs.

`runtime.ts` owns one initialization promise and one loading promise per
reviewed grammar per isolate. A future asynchronous host awaits `prepare`
before entering `withAnalysis`; synchronous `withParser` borrows read-only
syntax for neutral fact extraction. No Web Parser/Tree/Node escapes the
infrastructure. Trees are deleted in finally, parsers reset between files,
and parsing traps discard the affected parser. Whole-file rejection includes
root mismatch, ERROR, root.hasError, and any missing token, including anonymous
children. Operational failures throw typed errors, never syntax skips.

The active analysis is exclusive, with two FIFO waiting slots; parsing is
non-reentrant with at most one live tree and the existing 1 MiB file ceiling.
No production worker pool or memory watchdog is added. Future hosts must
enforce one parsing worker per process. Deadlines poll synchronously; event-loop
timers cannot preempt synchronous parsing. Cache lifetime is the isolate,
and releasing handles does not establish leak-free RSS behavior.

Current parser entrypoints/callers stay synchronous and JS/TS never initializes
WASM. The pipeline's existing async runner is a future preparation point;
standalone callers will need explicit preparation when a new stage is admitted.
Next's literal, scoped tracing includes carry the foundation, runtime and
grammars in the actual build. Relocated Node 24 workers (native TypeScript
stripping) run on Windows and musl Linux from unrelated working directories.
Standalone output is not enabled; no Dockerfile/Compose exists or is added.
These tests establish packaging, not cloud deployment or full self-hosting.
Tracking and status: [ROADMAP.md](ROADMAP.md), Phases 5–8.

### 11.6 Answer-cache retention (as implemented)

> Verified 2026-11-09 against the uncommitted F7 code and the running
> local Supabase (`20261109000000_ai_cache_retention.sql`,
> `lib/content/gc.ts`, `lib/pipeline/run.ts`); see
> [PROJECT_STATE.md](PROJECT_STATE.md) for evidence and
> [DECISIONS.md](DECISIONS.md) D7 for the decision. Migration deployment to
> the linked remote project is **pending** — everything below describes the
> locally verified schema and code.

**Cache key identity.** The key is a sha256 of the task, `PROMPT_VERSION`,
the pinned model, and the fully rendered prompt input — including the
per-file content hashes in every window header, so a byte change changes
the key ([ai-system.md](ai-system.md) §4). Retention never touches the
key: pruning removes rows; it never rewrites or reinterprets them.

**Verify-before-serve is untouched.** Expiration is *cleanup eligibility*,
not answer validity. An expired row is storage to reclaim; an unexpired row
is not a guarantee. Every cache hit — at any age — re-verifies its
citations against the current evidence map before serving, and a hit that
stops verifying is deleted and regenerated exactly once
([ai-system.md](ai-system.md) §4.3). Read path, RLS scope, and key
behaviour are byte-for-byte unchanged by retention.

**The prune function.** `prune_ai_cache(p_organization_id, p_batch_size,
p_max_deletions, p_cap_rows)` (plpgsql, `security definer`,
`search_path = ""`): deletes *expired-first* (`expires_at < now()`), then —
only after expired rows are gone — trims an organization past its cap,
evicting *oldest by `created_at`*. Batches of 500 within one invocation,
bounded overall by `p_max_deletions = 5,000`, each batch a CTE
`DELETE … FOR UPDATE SKIP LOCKED`; the whole organization is held under one
`pg_advisory_xact_lock`, so two concurrent prunes of the same organization
serialize instead of racing. Exact `octet_length(body)` bytes are summed
over deleted rows and returned per organization. Execution privilege is
service-role only (anon/authenticated denied); RLS policies and table
grants are unchanged.

**The GC wrapper and the production invocation point.**
`garbageCollectExpiredAnswers(db, options)` (`lib/content/gc.ts`) refuses
destructive behaviour unless `execute: true` is passed explicitly, and
normally applications pass an explicit `organizationId` — a `null` scope
(all organizations) is an operator-only mode. The production wiring,
`pruneRetiredAnswers(db, analysisId, organizationId)`
(`lib/pipeline/run.ts`), reuses the pipeline's service-role writer and is
called from `continueRun` after successful seal. An exact active-pointer
match also confirms seal when the subprocess result was lost. A failed or
superseded attempt exits before pruning. There is one pruning RPC per
confirmed completion.

**Failure isolation and logging.** The wrapper never rethrows. A failure
is caught inside `pruneRetiredAnswers` and recorded as one structured JSON
`console.error` line — `{event: "answer_cache_prune_failed", analysisId,
organizationId, error}` — carrying no client, connection, or credential
detail. Because the error is swallowed at the wrapper, it can never reach
`continueRun`'s catch, so retention can never mark a completed analysis
failed or roll back its results. A prune that removed rows logs a compact
summary (`<analysisId>: answer-cache pruning removed N expired and M
over-cap rows (B body bytes)`); nothing removed logs nothing.

**Bounded execution, eventual convergence.** There is no scheduler, no
worker, and no retry between completions. Each successful analysis
completion costs one bounded, awaited pruning call (inside `after()` in the
app; awaited in `scripts/analyze.ts`), capped at 5,000 deletions. The
25,000-row cap is a **pruning target, not an instantaneous bound**: ordinary
cache writes never take the prune lock, never check the cap, and are never
rejected for exceeding it (verified live — an insert completed in 85 ms
under a held 6 s prune lock), so a burst of inserts can temporarily push an
organization past the target; the next completion's prune converges it
back. A prune may also delete a row a concurrent writer just added; that
answer simply misses on the next ask and regenerates through the normal
path — one regeneration, never a correctness change, since every read is
still verified before serving.
