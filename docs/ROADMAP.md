# Roadmap

ScopedAnalysisReader Phase 4 test migration, cleanup & CI integration (2026-12-15), on `refactor/scoped-analysis-reader` over `800babe`: removed `ensureScopedAnalysisReader`/`isScopedAnalysisReader` and consumer `db`/optional `readerArg` compatibility parameters, deduplicated symbol pagination in `retrieval-source.ts`, migrated retrieval unit mocks to `createInMemoryScopedAnalysisReader`, and integrated `test-scoped-analysis-reader-db.ts` into `.github/workflows/ci.yml`. Full `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm test:budget`, `pnpm build`, and all 12 CI DB suites pass against isolated disposable `supabase_db_cartograph`. Next: user review for merge/push.

ScopedAnalysisReader Phase 3 consumer migration (2026-12-15), on `refactor/scoped-analysis-reader` over `b2eb1bd`: migrated `retrieval-discovery.ts`, `retrieval-expansion.ts`, `retrieval-evidence.ts`, `packaging.ts`, `concepts/loader.ts`, `retrieval-loop.ts`, and `retrieval.ts` to one request-scoped `ScopedAnalysisReader`. Full `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm test:budget`, `pnpm build`, `test-scoped-analysis-reader-db.ts`, and all 11 CI DB integration suites pass. Next: Phase 4 (broad test-mock migration, compatibility-wrapper removal, and CI DB workflow integration).

Hybrid CodeRankEmbed integration & adaptive expansion (2026-12-14), over `3d5d7a2`: wired Linux `embedding_runtime_node_modules` volume, cold-start-safe local query timeouts (`20s`/`25s`), `[Semantic retrieval]` latency/readiness instrumentation, outward subregion expansion in `selectEvidence`, and `RETRIEVAL_VERSION=verified-executable-evidence-4`. Indexed `p-limit` locally (`62` units, `768` dims, `ready`); all 3 authenticated hybrid `p-limit` questions pass. Next: larger-repository validation on `expressjs/express` (`142` files, `564,484` bytes; needs local CodeRankEmbed indexing).

Q&A quality and performance recovery (2026-12-13), over `6bec5fa`: implemented `resolveQuestionOwnerRegion` (complete blocks <= 160 lines/4800 chars, query-scored subregions for larger declarations), benchmark/support penalties and expansion filtering, adaptive complete-file retention and bounded subregion fallback in `selectEvidence`, honest `coverage.verified` filtering (`qa-request.ts`), `PROMPT_VERSION=6`, `RETRIEVAL_VERSION=verified-executable-evidence-3`, and request-local DB metadata reuse (`analyses`, `entry_points`, `edges`, iterative packaging skip). `p-limit` retains `index.js` on all direct questions lexically (verified in authenticated Docker Q&A) and all 5 questions (including held-out `clearQueue`) with local CodeRankEmbed FP32. Full `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm test:budget`, `pnpm test:qa-eval`, and `pnpm build` pass. Docker dev workflow optimized for image reuse, bind-mounted Webpack polling hot reload, and persistent `node_modules`/pnpm-store/`.next` caching. Next: local CodeRankEmbed indexing for `p-limit` and hybrid authenticated testing.

Focused runtime-quality recovery (2026-12-13), baseline 76d1721: real p-limit
evidence loss is corrected and replayed through final numbered packaging at the
unchanged R3 target. R1 remains production; R2 stays offline. Full gates pass;
frozen breadth tradeoffs and the separate behavioral coverage limitation remain
explicit. Uncommitted, no inference calls, no Stage 4. Running app image is not
updated by this diagnostic. [Results and next boundary](RETRIEVAL_EVIDENCE_RECOVERY.md).

Provider follow-up (2026-12-13), baseline `76d1721`: configured Flash also times out
on Windows native; separately approved Flash Lite succeeds on Windows native, Docker
native and Docker compatible streaming. User approved a question-model-only local
configuration change; running app now uses Flash Lite with unchanged R3 budgets.
Provider transport ready for one user-run authenticated Q&A test. Older blocked
notes below are historical; Stage 4 remains stopped. [Evidence](RUNTIME_RECOVERY.md).

Runtime recovery (2026-12-13), after committed R3 `5625cae`: Docker profile injection
and literal-loopback dev assets fixed in the running container. Provider generation
remains blocked: SDK/raw HTTPS controls receive no headers before the unchanged
45-second deadline despite working TLS/model metadata. No Stage 4 or quality claim.
Next is provider-path recovery under bounded call authorization.
[Confirmed causes, fixes and limits](RUNTIME_RECOVERY.md).

Stage R3 (2026-12-13): production model-profile/evidence-budget correction is
implemented over committed R2 `0992285`, reviewable/uncommitted. One optional
unnumbered package target, validated explicit context/output, single packaging
charge and effective cache isolation retain final payload guards and R1 selection.
Default frozen behavior and explicit R0-2048 payloads match; required gates pass.
No semantic quality promotion or R2 adoption. Stop; next is authenticated application
testing with actual developer questions, after review/explicit commit decision.
[Configuration, measurements and readiness](STAGER3_MODEL_BUDGET_IMPLEMENTATION.md).

Stage R2 (2026-12-13): one declaration-packet/rendered-cost policy is implemented
offline over committed R1 `542d9b4`. Matched current/2048 diagnostics show actual
final-evidence gains and material regressions; retain experimentally and keep R1
production selection. No ranking sweep, default budget change or answer-quality
promotion. Independent acceptance remains pending. Required gates and default-
behavior equivalence pass; review this checkpoint before any commit/future scope.
[Contract, paired results and stop decision](STAGER2_RETRIEVAL_SIMPLIFICATION.md).

Stage R1 (2026-12-13): behavior-preserving architecture refactor over committed
R0 `a7ac98e`, reviewable/uncommitted. Explicit retrieval stages, coverage policy/
merge/focused collection and Q&A cache/lookup/input phases replace intertwined
orchestration. Ten frozen service observations, 25 unchanged helper ASTs and all
required gates pass; build isolation also removes two known offline helper leaks.
New evaluation freezes cover extracted code. Ranking, cores, budgets, prompts,
source/auth/cache/default contracts remain unchanged. Keep hybrid experimental;
review before any commit or separately approved Stage R2.
[Architecture, equivalence and readiness](STAGER1_ARCHITECTURE_REFACTOR.md).

Stage R0 (2026-12-13): one diagnostic context-budget comparison completed over
the committed Stage 3D checkpoint `55ed672`. Fallback/long-prompt accounting
explains the small evidence cap; larger context partially improves overlap,
but complete Anatomy coverage remains zero. Hybrid's only complete proof set
is p-limit, already at 2048. Keep hybrid experimental. No production change,
API/inference request or additional sweep. A minimal explicit-profile/evidence
correction needs separate approval; selection remains unresolved.
[Accounting, measurements and stop decision](STAGER0_CONTEXT_BUDGET_AUDIT.md).

Stage 3D (2026-12-12): twelve authorized actual Gemini requests evaluate five
exploratory unfamiliar questions plus a repeat using the frozen production service
with mock auth/DB and cached semantic candidates. Same-agent source review gives
7.6 lexical / 5.6 hybrid mean, with two hybrid material interpretation failures.
**Keep hybrid experimental; quality improvement is not demonstrated.** Independent
human and authenticated app/pgvector acceptance remain pending. Local validation
passes; production retrieval/prompts/defaults stay unchanged. Stage 3C.2 tooling is
committed at `c3c2f9c`; earlier uncommitted notes are historical.
[Actual scope, results and Stage 4 recommendation](STAGE3D_EVALUATION.md).

Stage 3C.2 (2026-12-12): bounded occurrence/interleaving/direct-first experiments
are rejected for development or exposed source-span regressions. Stop rule reached;
production remains committed Stage 3C.1 `2cb33b6`. Added offline cost/survival/DB
diagnostics and frozen unfamiliar-question input tooling. Required local/actual
SQL-FP32 checks pass; independent acceptance and the quality objective remain
pending. No new delivery phase, infrastructure or retrieval promotion.
[Negative results and handoff](STAGE3C2_IMPLEMENTATION.md). Earlier uncommitted
statements describe historical checkpoints; Stage 3C.1 is committed.

Stage 3C.1 (2026-12-12): explicit fusion rank, semantic cores and corrected evidence
accounting pass local engineering/actual SQL-FP32 checks. Fresh agent-authored
Anatomy span recall improves 12.5% → 43.75% but remains below semantic-only 62.5%;
exposed 70-question Anatomy regresses 18.75% → 6.25%. **Quality recovery target is
not complete; no broad promotion.** Post-freeze budget correction and final replays
are disclosed. Independent blind evaluation is outstanding. Reviewable uncommitted
partial checkpoint; Stage 3C is committed at `23f70a7`. Earlier next-task/commit
statements are historical. [Results and remaining bottleneck](STAGE3C1_IMPLEMENTATION.md).

Stage 3C (2026-12-12): optional semantic candidates now enter existing Q&A,
coverage and graph retrieval through verified windows and frozen RRF. Bounded
ownership, remote authorization and actual PostgreSQL/official FP32 acceptance pass;
disabled behavior/build isolation remain. Ready for local engineering review,
**not broad quality promotion**: Anatomy held-out span recall is still zero.
Hosted/live/multi-host acceptance is unclaimed. Stage 3B is committed at `f2916ca`;
earlier review/commit statements below are historical. [Report](STAGE3C_IMPLEMENTATION.md).

Stage 3B (2026-12-12): optional durable publication-bound pgvector indexing,
tenant/project-scoped persisted reuse, fenced explicit executor, authorized exact
candidate/status primitives and retention are implemented with real SQL/local
FP32 acceptance. Full required gates and ordinary-build isolation pass after a
confirmed tracing correction. Ready for review/commit as a local checkpoint.
No production semantic Q&A/fusion, new parser, model promotion or hosted deployment
is included. [Evidence and deployment limits](STAGE3B_IMPLEMENTATION.md).

Stage 3A.3 (2026-12-11): verified offline profiling, bounded length scheduling,
source/input identity reuse, generic span evaluation and provider corrections.
Actual full-source FP32 indexing takes 21.51 minutes; the 10–15 minute CPU target
is not met. INT8 is rejected, GPU remains experimental, and live semantic
retrieval/persistence is not implemented. [Results](STAGE3A3_IMPLEMENTATION.md).

Stage 3A.2 (2026-12-11): official FP32 local inference, repeatable export/parity,
CPU process isolation/recovery, exact-token bounds, optional runtime/setup and
real offline retrieval/resources are verified. This is a working developer
checkpoint: the artifact is not published, API live and SSR/authenticated-Q&A
impact remain unverified. No production semantic retrieval/index/fusion or new
delivery-programme phase is declared complete. [Evidence](STAGE3A2_IMPLEMENTATION.md).

Stage 3A Q&A foundations (2026-12-10): standalone source chunks, optional bounded
embedding contract/API adapter and integrity-gated model setup are locally
verified. Live ingestion/retrieval is unchanged. Local CodeRankEmbed inference
remains blocked by export/pooling verification; no semantic answer improvement
or full local-inference completion is claimed. [Results](STAGE3A_IMPLEMENTATION.md).

Stage 2B Q&A hardening (2026-12-10): locally verified corrections to transient
fallback caching, caller consistency, misleading notes and fact/source consistency.
The grammar is frozen; held-out evaluation has 0/38 incorrect fast paths and
6/38 deterministic coverage, with every unrecognized question retaining general
retrieval. Existing completeness guards, budgets and provider/query savings
remain. Cold timing caveats and results are in the
[review](QA_STAGE2B_HARDENING.md). [Hybrid Graph RAG extension points](HYBRID_GRAPH_RAG_EXTENSION_POINTS.md)
are documented only; no RAG or new delivery-programme phase is implemented.

Q&A Stage 2 (2026-12-10): locally verified conservative structured routing
reuses the existing planner, validated fact projection, source reader, citation
checks, early cache and NDJSON contract. Eligible factual lookups avoid a model;
ambiguous/unsupported/incomplete requests keep existing retrieval budgets.
Controlled precision/call/latency evidence and the cold-explanation trade-off
are recorded in the [Stage 2 report](QA_STAGE2_ROUTING.md). No new parser,
language, infrastructure or delivery-programme phase is declared complete.

Stage 1B Q&A caching (2026-12-10): scoped early exact-question reuse and managed
concept reuse follow fresh authenticated serving/annotation validation.
Request-local source/symbol reuse reduces duplicate reads without changing
evidence budgets or depth. Controlled medians/query counts improve in all four
measured scenarios; no live speedup is claimed. See the
[performance report](QA_STAGE1B_PERFORMANCE.md). No parser, language, database
schema or additional delivery phase was introduced.

Stage 1 Q&A performance patch (2026-12-10): reviewed on `main` at `17d49f4`.
Parallel concept reads, request-local retrieval metadata reuse, generation
deadlines and timing instrumentation pass local verification after correcting
failed optional snapshot loads. Fixture inputs now use LF across platforms.
Full patched and LF-normalized baseline suites pass. See the
[review evidence](STAGE1_QA_REVIEW.md). No additional delivery phase, live
latency result, early answer caching or new language support is declared.

Landing page (2026-12-08): implemented on `feature/landing-page`; `/` serves a
public landing page with a static example dependency map and source-cited Q&A
specimen, while the authenticated dashboard moves to `/dashboard`. Typecheck,
lint, build, and link checks pass; browser acceptance remains pending. This does
not declare a new delivery phase complete.

Live Q&A (2026-12-08): implementation on `feature/qa-live-progress` extends
Phase 6 interaction with real retrieval activity, graph evidence highlights,
indexed expansion animation, cancellation and provisional answer streaming.
Authenticated transport and final citation/publication/cache fences reuse the
existing question pipeline. Local mock/terminal checks pass; browser acceptance
remains pending. This does not declare a new delivery phase complete.


The public-facing view. For the authoritative task list, see
[TODO.md](../TODO.md); for what is true *right now* — branch, uncommitted
work, next approved task — see [PROJECT_STATE.md](PROJECT_STATE.md).

Anatomy turns a public repository into an interactive dependency map, from
real parsing, with answers that cite the code. This is where it is going.

The accepted Phase 6 small-repository Local MVP now has a Docker
development setup. The [Docker development guide](DOCKER_DEVELOPMENT.md)
tracks container and browser verification separately.

Generic graph hierarchy (2026-12-08): implemented on `fix/graph-hierarchy`,
after checkpoint commit `295e789` for the existing startup/Q&A fixes. Sparse
folders stay inside top-level boundaries, root membership is honest, full
directory labels retain context and dashed containment is separate from import
arrows. Twenty graph checks and read-only real-data replay pass. The user
reviewed the local preview and approved committing it; no push/merge or further
delivery phase is authorized.

Output-cutoff diagnosis (2026-12-08): Docker now forwards existing optional
model-budget settings, cutoff diagnostics name the actual request cap, and
prompt v5 prefers concise complete answers. Limits and truncation rejection
remain unchanged. Mock-provider/config checks are distinct from live demo
readiness, which remains unverified.

Q&A guidance correction (2026-12-08): rendered manifest metadata now labels
bare-path citation permission using the existing verifier gate. Prompt v4
directs answers away from metadata-only filenames. Verification rules stay
unchanged; live browser/model retest remains pending. No new delivery phase.

Windows startup fix (2026-12-08): pin the executable Docker wrapper to LF and
normalize it in the bootstrap image, preventing a CRLF `node\r` interpreter
failure. This changes packaging only; no new phase or database change.

Development documentation (2026-12-08): the README offers two short quick starts;
the detailed [without-Docker hosted Supabase guide](HOSTED_DEVELOPMENT.md)
is separate to keep setup instructions in one place.
The hosted guide uses five numbered steps, credential sources and collapsible
first-project/advanced instructions, with a shortcut for existing team members.
It covers setup from scratch and explicitly records the unverified hosted
workflow and current validator incompatibility with pooler usernames. No runtime
or infrastructure change, no hosted migration and no new delivery phase.

Phase 7 large-repository capacity, approved on 2026-11-22 ahead of opening the
MVP PR, is verified for pinned `ravirraj/answerLoops` on Windows Docker Desktop.
This approved priority supersedes the framework-adapter Phase 7 label in the
historical delivery programme below. No additional phase has started.

The 2026-12-02 graph clarification restores the full original map: all groups
and projected connections, additive local expansion, emphasis without hiding
unrelated nodes. Both the grid and spanning-tree filtering were rejected.
Real browser verifies all 24 answerLoops nodes remain after two expansions.
The later sizing clarification increases cards/text and preserves readable
zoom on expansion; groups outside the viewport remain reachable by panning.
See [graph verification](GRAPH_UX_VALIDATION.md). Separate approved load
stabilization adds cursor indexes/statistics, bounded transport batching and
authorized reuse of validated immutable payloads. Warm dashboard loads improve
to about 4 seconds; cold loads remain a documented limitation. See
[load verification](DASHBOARD_LOAD_VALIDATION.md). No additional phase has started.
Test hiding and pane resizing remain deferred.

Approved development convenience (2026-12-02): migration-first native and Docker
startup reuse the existing CLI/bootstrap. Verified on isolated Windows Docker;
native CLI process and Linux/macOS hosts remain unverified. See
[startup migration checks](DEV_STARTUP_MIGRATIONS.md). No new delivery phase.

Batch 7A passes bounded metadata fragmentation, lossless v7 reconstruction,
independent attestation/sealing and failed-replacement/rollback safety. Batch
7B uses deterministic budgeted selection: 301/1,204 file units, 4,588/17,533
declarations, with declaration sites in 279 files. Full v7/source inventory
is retained; this is partial fact coverage. Batch 7C passes actual browser
submission, complete dashboard, multiple live Gemini questions, source-line
citations, failed replacement/recovery and automatic serving replacement.
The p-limit regression passes after the final UI correction.

The measured final large run sealed in about 163 seconds and automatically
showed the new dashboard by about 318 seconds. Fresh post-turnover Q&A took
143.9 seconds, mostly publication preparation. The sampled combined app/children
peak was 3.349 GiB. Existing publication safety caps and validator deadline remain
in force; the dedicated V8 runtime is now sized more strictly within them.

See [large-repository validation](LARGE_REPOSITORY_VALIDATION.md) for exact
changes, test evidence, measurements and the supported envelope. Arbitrary
large repositories, monorepos, the separate 5,000-file benchmark and Linux/macOS
host setup remain unverified. Changes remain uncommitted; no commit, push, merge,
deployment or further roadmap work is authorized automatically.

---

## The delivery programme — eight phases

The approved ordering (November 2026):

1. **First**, make JavaScript/TypeScript question answering reliable and
   excellent — it is the only capability real users can exercise today.
2. **Next**, make the platform's architecture language-independent, so that
   no later language work has to change the graph engine, the retrieval
   engine or the answer path.
3. **Later**, introduce language adapters and expand ingestion, parsing,
   symbol extraction, dependency analysis, repository understanding and Q&A
   to multiple languages.

Long-term target: one shared ingestion infrastructure, multiple
language-specific parser adapters, framework-specific adapters, one canonical
repository model, one shared relationship graph, one shared retrieval and
Q&A engine. Tree-sitter WASM is selected for future adapters by the approved
Batch 3 foundation (decision D14); existing JS/TS remains on ts-morph.
No additional language adapter has been implemented.

### The phases

| # | Phase | Status (2026-11-15) | Depends on |
|---|---|---|---|
| 1 | **Retrieval & answer reliability** (JavaScript/TypeScript) | **In progress** on branch `ravi` | — |
| 2 | **Answer integrity & safety hardening** | **Complete** (2026-11-06…09, branch `ravi`; F5 and F8 resolved 2026-11-09) | Phase 1 |
| 3 | **Retrieval quality & performance measurement** | **Complete** — 3A baseline + comparator (`b3e469f`) and 3B retrieval measurements (`d152ea5`), committed and pushed; the 2026-11-09 audit's further plan items (P2/P3/P5, O1–O4) were recorded as candidates and never approved | Phase 1 |
| 4 | **Source-content & search completion** (symbol and full-text search) | **Complete** (2026-11-12, branch `ravi`) | Phase 1 |
| 5 | **Language-neutral intermediate representation** | **Complete** (2026-11-14, branch `ravi`) | Phase 1 |
| 6 | **Multi-language parser adapters** (Python, Go, Java, Rust) | **In progress** — prerequisites committed as `be7ef03`; follow-up Batches 1/2/3 uncommitted on `phase6-language-adapters` | Phase 5 |
| 7 | **Framework adapters** (Django, FastAPI, Gin, Spring) | Planned | Phase 6, per language |
| 8 | **Product completion & public release** (demo deployment, licence, repository evolution) | Planned | Phases 1–4 |

Statuses above are verified against Git and the recorded test runs — see the
phase notes below and [PROJECT_STATE.md](PROJECT_STATE.md). Nothing is marked
done without evidence.

### Phase 1 — Retrieval & answer reliability (in progress)

Make repository-wide Q&A answer *the question that was asked*, grounded and
complete, for JavaScript/TypeScript repositories. The work sequence is
audit-driven: audit a behaviour, fix it, prove the fix with regression tests
that fail against the old implementation.

| Subphase | Content | Status |
|---|---|---|
| 1A | **Role-scoped concept affiliation** — coverage categories and loop-focused queries work off the raw taxonomy role ids | **Done, committed** (`c1ac975`) |
| 1B | **Atomic iterative-merge replacement + served-cost accounting** — the coverage loop replaces weak evidence atomically and every package carries a served-size ledger | **Done, committed** (`c1ac975`) |
| 1C | **Role-taxonomy audit fixes F1–F4** — completed `ROLE_HINTS`, corrected stale role checks and `CATEGORY_AFFILIATION`, curated focused-query vocabulary for role-valued categories | **Committed** (`7262316`, pushed to `origin/ravi`) — see [PROJECT_STATE.md](PROJECT_STATE.md) |
| 1D | **Q&A reliability batches** (audit-driven): B retrieval families → E budget/profile plumbing → C citation span-merge → A coverage/loop oov semantics → D golden-eval loop swap + fixture adapter role → G glue-term breadth cap + explicit-anchor stop → F answer-stage evaluation | **Committed and pushed** (`e78ee56` on `origin/ravi`) — see [PROJECT_STATE.md](PROJECT_STATE.md) |

**Deliverables per subphase:** targeted fixes in `lib/ai/retrieval.ts`,
`lib/ai/coverage.ts`, `lib/ai/retrieval-loop.ts` (and planner only when an
audit item names it), plus regression tests in `scripts/test-retrieval.ts`,
`scripts/test-coverage.ts`, `scripts/test-retrieval-loop.ts`.

**Acceptance criteria (every subphase):** `pnpm test`, `pnpm test:budget`,
`pnpm typecheck` and `pnpm lint` all pass after the last change; the new
tests are demonstrated to fail against the pre-fix implementation; no
scoring redesign, no new dependencies, no weakening of content-trust or
citation checks; changes are backward-compatible with analyses stored under
the legacy role values.

#### Phase 1D batch notes (implemented 2026-11-04…06, committed at `e78ee56`)

Executed as the approved consolidated plan (order B → E → C → A → D → G → F),
scope drawn from [phase-1d-qa-audit.md](phase-1d-qa-audit.md). Evidence and
baselines are recorded in [PROJECT_STATE.md](PROJECT_STATE.md); decision
records D8 and D9 in [DECISIONS.md](DECISIONS.md).

- **B** — retrieval match-family fixes (`lib/ai/retrieval.ts`): symbol-echo
  and path-token scoring so question wording cannot double-count a file.
- **E** — budget/profile plumbing: fallback-profile visibility (V4) and
  prompt-budget assertions where generated prompts are assembled.
- **C** — citation span-merge: adjacent window ranges verify as one span
  instead of failing on gap arithmetic.
- **A** — coverage `oov` semantics: self-named concepts evaluate by their own
  name (`lib/ai/coverage.ts` `selfNamedPositive` echo rule), and the loop
  drills a dry self-named pair once before leaving it unknown
  (`lib/ai/retrieval-loop.ts` V1/V7b).
- **D** — golden eval runs the production loop (`--single-pass` opt-out) and
  the fixture adapter assigns parser roles to code files; frozen baseline
  15 PASS / 1 WARN (QA-05), recorded byte-for-byte.
- **G** — V7a glue-term breadth cap (`MAX_TERM_FILE_FRACTION`/floor, D8) and
  V10 explicit-anchor stop (D9): the golden set is identical in loop and
  single-pass modes (15 PASS / 1 WARN, micro-precision 43.2%), QA-07 back to
  PASS in both modes, superseding the earlier approved QA-07 WARN trade-off.
- **F** — answer-stage evaluation (`scripts/eval-answer-quality.ts`,
  `pnpm test:qa-answer`): provider-gated, opt-in, quota-costing, never gates
  CI; scores answer bodies against expected facts and completion policies.
  First full baseline run recorded in [PROJECT_STATE.md](PROJECT_STATE.md),
  with fact-scoring gaps (`reads_config`, wildcard `imports`) fixed
  afterwards and the affected cases re-run PASS.

### Phase 2 — Answer integrity & safety hardening (implemented 2026-11-06…09; F5 and F8 resolved 2026-11-09)

Untrusted repository content today reaches a powerful model with limited
defences. Implemented: prompt-injection defences for retrieved content
(audit batches B1–B4 — trust-boundary system prompt rule with
`PROMPT_VERSION` 2→3, full-hash window headers, packaging-line sanitizing,
JSDoc appendix cap — committed as `9f4f942`, tests in
`scripts/test-prompt-hardening.ts` and [TODO.md](../TODO.md) near-term P1),
a bounded eviction/retention policy for the answer cache (F7-1…F7-3:
90-day `expires_at`, per-organization pruning target of 25,000 rows,
service-role pruning once per successful analysis completion — implemented,
DB-verified against the local Supabase and committed as `3e6c7ff`;
lifecycle in [architecture.md](architecture.md) §11.6, decision in
[DECISIONS.md](DECISIONS.md) D7), and the closure of audit finding F5
(2026-11-09): the `contextText` bare-path rescue removed — a bare citation is
grounded only by the structured served-evidence map or the manifest gate, so
a comment, string literal or packaging row can no longer authorize a citation
to a file whose content was never served (decision D10; regression coverage
in `scripts/test-citations.ts`, `scripts/test-citation-context-integration.ts`
and `scripts/test-qa.ts`). Audit finding F8 (2026-11-09): the explain tasks'
legacy Set tier was formally accepted for whole-path naming (D11) while every
line-bound citation token is now rejected there — explain tasks serve no
line-addressable evidence, so fabricated or hallucinated line ranges can no
longer pass verification and be cached. Hash-bound citations evolved without
weakening their fail-closed property (B2/B1 re-keying). Acceptance: the existing
citation and cache tests still pass, plus new tests demonstrating a
poisoned repository cannot make the answer cite or reveal what the
evidence does not contain (prompt-hardening and golden-QA suites).

### Phase 3 — Retrieval quality & performance measurement (complete: 3A and 3B)

Formalise what has so far been measured ad hoc (`scripts/measure-authsphere.ts`,
the baseline tables in [coverage-audit.md](coverage-audit.md)): a repeatable
retrieval-quality and latency benchmark over fixture repositories at
realistic sizes, and budget-constrained performance ceilings for large
repositories ([TODO.md](../TODO.md) §2.4). Acceptance: benchmark numbers in
the documentation are produced by the benchmark, not written by hand.

Delivered through the audit-revised plan (the 2026-11-09 read-only audit of
the evaluation system, report delivered in-session): **3A** — the
machine-readable golden-QA baseline (`fixtures/golden-qa.baseline.json`,
dataset SHA `62f98110d4d3…`) with the comparator `scripts/eval-golden-diff.ts`
(`pnpm test:qa-diff`, live in the `pnpm test` chain), committed as `b3e469f`
and pushed; **3B** — deterministic retrieval effectiveness measurements
(3B.1 window provenance, 3B.2 per-pass ledger deltas and marginal gold yield,
`scripts/test-qa-retrieval.ts` 64 checks), committed as `d152ea5` and pushed.
With both approved subphases delivered, **Phase 3 is complete**. The audit's
further plan items (P2 budget/loop metrics, P3 rank metric, P5 dataset
governance, O1–O4) and the original large-repository benchmark framing
([TODO.md](../TODO.md) §2.4, unchecked) were recorded as candidate follow-ups
and never approved — they are not outstanding Phase 3 deliverables.

### Phase 4 — Source-content & search completion (complete 2026-11-12)

Source content is stored content-addressed ([ADR-0001](architecture/decisions/0001-source-content-storage.md));
the retrieval engine remains lexical/symbol/path/role. Delivered as five
audited, test-first batches on branch `ravi`, each gated by the full
verification battery and committed against the frozen golden-QA baseline
(15 PASS / 1 WARN / 0 FAIL — byte-identical after every batch):

| Batch | Commit | Content |
|---|---|---|
| 1 | `230c99a` | **Qualified-name search** — symbols matched by their qualified names and identifier subtokens in retrieval |
| 2 | `c44cdf2` | **Method and nested-function indexing** — the parser indexes methods and nested functions as searchable symbols |
| 3 | `a0c4466` | **Search-strategy evaluation hardening** — `scripts/eval-search-strategy.ts` attributes each served file to the strategies that found it (discovery vs ranking split) |
| 4 | `0a61d77` | **Express route indexing** — Express routes recovered by static analysis, with conservative withholding when unparsed files exist |
| 5 | `508dd03` | **Entry-point and packaging discovery** — declared/inferred entry points seed retrieval candidates for startup queries; workspace globs resolve to member packages (negation honoured); packaging relevance also fires on declared dependency/manifest/config names, not only on vocabulary |

Documented limitations: uppercase-only explicit HTTP-method detection in
queries; the golden dataset has zero unanchored discovery cases, so the
strategy diagnostics measure only path-anchored discovery; `isPublicApi`
remains deferred (no `symbols` column, no persistence — see
[PROJECT_STATE.md](PROJECT_STATE.md)). Full-text search over the stored
content was not part of the delivered batch scope.

Acceptance at the project's own bar: "no feature appears in the README that
the fixtures do not demonstrate."

### Phase 5 — Language-neutral intermediate representation (complete 2026-11-14)

The prerequisite for every language below ([TODO.md](../TODO.md) §4.1):
one canonical repository model — files, modules, symbols, imports, exports,
unresolved references — that the graph engine and the retrieval/AI layer
consume without knowing which language produced it. Delivered in audited,
test-first batches on branch `ravi` (commits `59e320b`…`f14bb71`, all pushed;
evidence and the verification battery in
[PROJECT_STATE.md](PROJECT_STATE.md) §3 Phase 5):

- **5.1 — Canonical IR v1 contract** (`IR_VERSION` 1, `lib/ir/`): the
  language-neutral repository contract with a round-trip projection against
  the parser's `ParseResult` (schema v7).
- **5.2 — Eight-language registry** (`lib/ir/languages.ts`): JavaScript,
  TypeScript, Python, Go, Rust, Java, C, C++ — with extraction coverage
  stated honestly: **only JS/TS has an extraction adapter today**. The
  registry recognises the other languages; no parser produces IR for them
  yet.
- **5.3 — FrameworkView foundation** (`FRAMEWORK_VIEW_VERSION` 1,
  `lib/parser/adapters/view.ts`): framework detection, role detection and
  route recovery (Express, NestJS, and Next.js — the routes-contract change
  set committed as `3f96a3a` during closeout) decoupled from ts-morph
  structures, with the production adapter registry pinned by the harness
  (`scripts/test-adapter-view.ts`, Section 12 invariant).
- **5.4 — Persistence-seam audit**: closed with **no implementation and no
  schema changes** (decision D12).
- **5.5 — Retrieval & graph integration audit**: closed with **no
  implementation changes** (decision D13).

Architectural conclusions (recorded in [DECISIONS.md](DECISIONS.md)
D12–D13): the canonical IR is an **in-process normalization contract** —
the existing database tables remain the persistence source of truth
(`ParseResult` schema v7 is the current persistence input; `toIr()` is not
on the production ingestion path); **no separate retrieval, graph or Q&A
engine is needed per language** — the existing engines are already
language-neutral in scoring, expansion, serving, coverage and citations;
language-specific semantics belong in adapters and IR extensions, never
flattened into misleading common edges; and no speculative persistence
abstraction or database migration was introduced. No new parsing
technology was adopted in this phase; tree-sitter remains an unselected
candidate at Phase 5 closure (subsequently adopted in D14).

### Phase 6 — Multi-language parser adapters (managed ingestion and publication-pinned Q&A)

One parser adapter per language, each producing the Phase 5 representation
with its own resolver reasons, symbol extraction, graph integration and
fixture corpus ([TODO.md](../TODO.md) §4.2): **Python, Go, Java, Rust**, in
that order of demand. Nothing is promised before its fixtures demonstrate it.

**Progress (2026-11-15):** registry-aware admission, stage dispatch,
FrameworkView ownership and prerequisite hardening are committed as `be7ef03`.
All three admission gates use the registry-derived predicate. On
`phase6-language-adapters`, Batch 1 symbol persistence repair is reviewed
and uncommitted. Batch 2 is implemented and verified, also uncommitted:
stages emit `ConfigReport[]`, keeping resolvers private. Reports merge in
stable path order; identical duplicates collapse and contradictory reports
fail loudly without losing diagnostic order or content. JS/TS fixtures stay
byte-identical (14/14), admission tests pass (38/38), adapter-view tests pass
(500/500), and full tests/typecheck/lint/links pass. The existing QA baseline
remains 15 PASS / 1 WARN / 0 FAIL. Evidence:
[PROJECT_STATE.md](PROJECT_STATE.md) §3 Phase 6.

Batch 3 integrates the approved pinned WASM runtime and nine reviewed
grammars, strict syntax gate, exclusive leases, lifecycle tests and scoped
Next production tracing. All 14 foundation checks pass; the actual build
packages all 21 required files in 8 page traces, and relocated execution
passes on Windows and musl Linux. Existing 14 fixtures remain byte-identical.
No adapter is registered and no API/schema/version change was introduced.
Full evidence and limits: [PROJECT_STATE.md](PROJECT_STATE.md) §3 Batch 3.

Batch 4B.4 subsequently approved dedicated semantic storage and fenced
staging/freeze/seal publication. Batch 4B.5.1 implements only pure codecs and a
typed storage profile: J/M text, signed-zero and presence handling, a bounded
compatibility supplement and explicit transient projection. New tests are
41/41 and 33/33, including all fourteen fixture round trips. Production storage,
loading, admission and all contract versions remain unchanged. Physical SQL
mapping and database integrity/publication work require Batch 4B.5.2 approval.
**Batch 4B.5.2 is implemented, uncommitted:** amended publication profile,
37 additive tables, compatibility ownership/uniqueness, typed integrity, RLS,
local generated types and 79 disposable database checks. Multiple attempts may
coexist; only active sealed data is visible. Historical NULL ownership remains
compatible. **Batch 4B.5.3 adds staging writer/fencing RPCs**, one approved migration,
bigint compatibility measurements and publication-scoped lossless headers.
All 30 semantic and 13 compatibility families are exercised in 38 grouped
disposable database checks; 10 writer unit checks pass. No production JS/TS
semantic producer is integrated. No freeze, seal, completion, loading or remote
operation. Batch 4B.5.4A audited lifecycle semantics. Batch 4B.5.4B adds
separate serving and candidate pointers, an immutable expected chunk manifest
and atomic freeze. 4B.5.4C adds the bounded physical inverse and validation of
frozen rows. Batch 4B.5.4D adds independent attestation and atomic serving
cutover. The 4B.5.5A design separates model classifications from immutable
publication data. 4B.5.5B.1 adds the Node PostgreSQL transport for the
dedicated backend identity. 4B.5.5B adds annotation storage and its isolated
insert-once operation. 4B.5.5C.1 adds the caller-authorized serving snapshot
and complete-key page RPCs. 4B.5.5C integrates canonical loading with the
exact-file annotation projection. 4B.5.5D integrates publication-scoped
lookup and persistence for explanations. The producer and its ingestion
integration are tracked in the following batches.

**Producer Batch 1 (2026-11-17, uncommitted):** the opt-in JS/TS
SemanticFacts v1 producer behind `parseRepositoryEnvelope`/
`parseSelectionEnvelope` — 18 producer checks green; production parsing,
storage and loading unchanged (evidence: [PROJECT_STATE.md](PROJECT_STATE.md)
§1 Batch 1 checkpoint). **Producer Batch 2 (2026-11-18, uncommitted):** the
disposable end-to-end publication runner
`scripts/test-semantic-js-ts-publication-e2e.ts` drives real producer facts
through the existing lifecycle — create, install, chunks, freeze,
independent physical validation, attestation, atomic seal, canonical
serving reconstruction — plus the §8 failure matrix; 30/30 checks green
twice on a task-owned disposable project that was then removed without
backup (zero containers/volumes). It adds no schema, contract, storage,
serving, writer or loader surface and is not registered in `package.json`.
Production integration was outside Batch 2. Evidence:
[PROJECT_STATE.md](PROJECT_STATE.md) §1 Batch 2 checkpoint.

**Producer Batch 3** wires newly submitted and explicitly rerun repositories
through managed publication. A database lease fences execution while the
prior result remains eligible. The service writer stages and freezes the
candidate. A subprocess with the dedicated validator login verifies the
physical rows, attests, and atomically seals.

**Producer Batch 4** pins the shared Q&A path to the serving publication
and scopes its reads, citations and answer cache to that identity. Validated
JS/TS declaration locations supplement existing retrieval when their source
hashes match. Historical analyses keep their compatibility path.
Batch 5 verified the local small-repository MVP through fresh sign-in,
submission and rerun, real Gemini Q&A, pinned citation excerpts and
failure recovery. A rerun can require a dashboard reload. The independent
answerLoops ingestion budget limits remain open for separate capacity work.
All existing follow-up changes remain uncommitted.

The P8 persistence design is approved (D15). The production envelope
contains the durable `ParseResult` schema v7 and JS/TS SemanticFacts.
`toIr()` is outside ingestion.
Schema changes stay conditional on actual adapter requirements (the
`symbols.kind` and `manifests.ecosystem` constraints are the known
candidates). First-adapter recommendation: **Python**, followed by
end-to-end retrieval and QA evaluation — one adapter proving the complete
pipeline, not several languages in parallel.

### Phase 7 — Framework adapters (planned)

Framework-specific adapters over the Phase 6 parsers ([TODO.md](../TODO.md)
§4.3): Django and FastAPI (Python), Gin (Go), Spring Boot (Java). A framework
adapter is six methods — detection, roles, route recovery, route withholding
with reasons, conventions, and stated limitations — following the existing
adapters (Next.js, NestJS, Express, Docusaurus, React).

### Phase 8 — Product completion & public release (planned)

Public demo deployment with a recorded walkthrough, a licence decision, and
repository-evolution features (impact analysis beyond a fixed depth,
commit-to-commit comparison — [TODO.md](../TODO.md) §6). Acceptance: a
deployed instance whose claims are the ones the documentation makes.

### 8-phase numbering — read this once

Three numbering systems exist in this repository. They are different things:

| System | Where | Meaning |
|---|---|---|
| **Build phases 01–10** | [docs/specs/](specs/) | The original construction of the product (auth, parser, canvas, …). **Historical.** |
| **Coverage-driven Q&A plan, Phases 1–6** | [coverage-audit.md](coverage-audit.md) | The plan behind repository-wide Q&A: audit → retrieval → coverage → loop. Historical record of that work. |
| **Delivery phases 1–8** | this section | The current delivery programme, approved November 2026. |

When a document says "Phase N", check which of the three it means.

---

## Shipped milestones

### *A map you can trust*

**Shipped.** The pipeline runs end to end against live repositories, the map
renders a real dependency graph, and the routes are recovered from syntax or
withheld with a stated reason.

- TypeScript and JavaScript, parsed with ts-morph
- Next.js, NestJS, Express, Docusaurus and React recognised
- Blast radius and dependency chain, computed in the browser from the edge list
- Explanations for a file or a folder, cached and traced
- Row-level security on every table, verified against a live database

**What that list left out, as written at the time:** no repository-wide
questions, no symbol search, no other languages, no call graph, no public
deployment. The first of those has since shipped (next milestone); symbol
search, other languages, the call graph and a public deployment are still
not shipped, and are sequenced in the delivery programme above.

---

## Milestone (shipped) — *Answers that cite code*

**Shipped (Phase 5).** Repository-wide question answering grounded in real code, with hash-bound verifiable line citations.

### 1. A parser we can measure

A fixture corpus of real repositories (`fixtures/`), checked on every build (`scripts/test-fixtures.ts`), with an F1 score of 1.0 against ground truth (`scripts/accuracy-fixtures.ts`).

### 2. Questions across the whole repository

> *How does authentication work in this repository?*

An interactive question interface over a whole analysis. Answers cite real files and line ranges (`lib/auth/session.ts#L10-L40`), open in the map, and highlight the nodes on the canvas. When the stored analysis does not contain sufficient evidence, the answer clearly states so.

**Hash-bound citation verifier:** Every citation is verified against the stored analysis, valid line ranges, and SHA-256 content hashes (`lib/ai/citations.ts`). Any invented or out-of-bounds citation produces a `CitationError` and prevents caching.

---

## Near-term priorities

The two P0 rows below are done (verified in [TODO.md](../TODO.md) §3.1);
the rest live in the delivery programme above.

| | Deliverable | Programme phase |
|---|---|---|
| **P0** | ~~Parser fixtures, regressions and an accuracy measurement~~ — **done** | Phase 1 |
| **P0** | ~~Verify every citation against the stored analysis~~ — **done** | shipped |
| **P0** | Tenant-isolation tests, runnable against a test database | Phase 2 |
| **P1** | Symbol and full-text search | Phase 4 |
| **P1** | Change impact analysis beyond a fixed depth | Phase 8 |
| **P1** | ~~Prompt-injection defences for untrusted repository content~~ — **done** (audit batches B1–B4, committed `9f4f942`) | Phase 2 |
| **P1** | A public demo deployment, with screenshots and a recorded demo | Phase 8 |

---

## Longer-term direction

- **More languages.** The parser is built on one grammar. Making it
  multi-language now means language adapters over the delivered Phase 5
  intermediate representation and registry ([DECISIONS.md](DECISIONS.md)
  D12–D13), so the graph engine, the adapters and the AI layer never need to
  know which language a file is in. Python, Go, Java and Rust are the
  candidates, in that order of how much they are wanted.
- **More frameworks.** Django, FastAPI, Gin and Spring Boot, as their
  languages arrive.
- **Repository evolution.** Compare two commits, see the dependency edges that
  changed, recalculate the blast radius for a change set, and track whether the
  shape of a codebase is getting worse.
- **Call graphs.** The import graph is not the call graph. Recovering function
  calls exactly — or not at all — is its own project.

---

## What is deliberately not planned

**Autonomous code modification, and multi-agent orchestration.** Neither has a
demonstrated user need here, and both would put a model in a position to decide
structure — the one thing the model is never allowed to do in this product. If
a proposal arrives, it is evaluated against a real need, not against novelty.

---

## Reading the details

| | |
|---|---|
| [TODO.md](../TODO.md) | Every task, with status, acceptance criteria and effort |
| [docs/features.md](features.md) | What exists today, and what does not |
| [docs/architecture.md](architecture.md) | How it is built |
| [docs/development.md](development.md) | How to run it, and how to extend it |
| [docs/ai-system.md](ai-system.md) | The AI layer, and the design for repository-wide Q&A |
| [docs/security.md](security.md) | Trust boundaries, data flow, known limitations |
