# Stage R1 — architecture refactoring and technical debt recovery

2026-12-13. **Behavior-preserving retrieval/coverage/Q&A refactor completed.**
The existing production entry points remain. Ten frozen end-to-end observations
match the baseline exactly, including ordered candidates, evidence, prompts,
coverage decisions, activity events and operation counts. Required regressions,
budget checks and build pass. No retrieval-quality improvement is claimed.

**Merge-readiness: ready for review with passing local evidence. Commit-readiness:
ready for an explicit user-approved commit; nothing is staged, committed or pushed
by R1.** Independent code review remains a reviewer responsibility; passing this
stage does not promote hybrid answer quality or authorize Stage R2.

## 1. Verified baseline and scope

Branch `feat/hybrid-graph-rag`, HEAD `a7ac98e` (committed R0); initial Git status
clean with ordinary ignore rules. Local settings are preserved. Read project
instructions, architecture/decisions, Stage 3C.1/3C.2 implementation reports,
[Stage 3D](STAGE3D_EVALUATION.md), [R0](STAGER0_CONTEXT_BUDGET_AUDIT.md), affected
implementations, callers, tests and installed Next.js output-tracing guidance.
The user's Stage R1 request governs implementation. Gravitas policy: deep /
dependency / impact / no delegation. The contract, decisions, baseline archive,
captures and validator evidence are in the external `stager1` artifact directory.
The Gravitas CLI is not installed on PATH; the skill's policy/contract and actual
project/runtime/structural validators are used, rather than claiming a CLI run.

Historical size estimates were stale. Measured function spans include signatures
and bodies, excluding leading documentation; file counts exclude a final empty line:

| Source | Before file lines | After file lines | Before orchestrator | After orchestrator |
| --- | ---: | ---: | ---: | ---: |
| `retrieval.ts` / `retrieveGroundedContext` | 2,846 | 75 | 1,785 | 52 |
| `retrieval-loop.ts` / `retrieveWithCoverageLoop` | 1,141 | 528 | 491 | 342 |
| `answer-question.ts` / `answerRepositoryQuestion` | 383 | 300 | 346 | 276 |

The historical 2,673/1,750/1,091 estimates are not the current baseline. Line counts
are descriptive, not acceptance targets. Formatting also affects them. Direct
control-flow AST nodes in those orchestrators change 260→2, 48→27 and 45→35;
the measurement excludes nested function bodies and counts if/loop/conditional/
catch nodes. It demonstrates responsibility movement, **not a reduction in the
underlying ranking/allocation algorithm's complexity**.

Baseline full tests: all 60 existing test commands pass. The source archive is
`baseline.zip`. No dependency, model, budget, prompt, grammar, public application
API, UI, schema, indexing worker, parser representation or native ownership change.
No external generation/embedding request, corpus preparation, reembedding or new
quality experiment. Supabase boundary inspection changes no SQL or RPC acceptance.

## 2. Dependency structure and responsibility boundaries

Before: one retrieval module combined linguistic helpers, contracts, discovery,
source access, graph expansion, allocation/rescue, enrichment and rendering.
Planner and packaging imported its linguistic helpers, creating runtime cycles
back through the engine. Coverage contained its own large pure merge plus focused
discovery and mutable request state. Q&A intertwined early-cache verification,
lookup source reads and prompt-input assembly with caller/serving/generation flow.

After, the production flow remains a single engine:

```mermaid
flowchart TD
  QA[Q&A caller and publication orchestration] --> QH[Request policy, early cache, factual lookup and prompt input]
  QA --> Loop[Coverage loop]
  Loop --> CP[Coverage policy, focused collection and atomic merge]
  Loop --> R[Existing retrieval entry point]
  R --> D[Candidate discovery]
  R --> G[Indexed and derived expansion]
  R --> E[Evidence selection and enrichment]
  D --> S[Scoped metadata and source access]
  G --> S
  E --> S
  D --> Q[Linguistic query vocabulary]
  Planner[Planner] --> Q
  Packaging[Packaging] --> Q
  R --> W[Existing window merge and serving comparisons]
  E --> W
```

Contracts, budget derivation and rendering are shared through `retrieval-model.ts`;
they do not call a second retrieval engine. Existing named exports remain available
from `retrieval.ts`; coverage's prior merge/category/affiliation exports remain
available from `retrieval-loop.ts`. The early-answer cache is one singleton in
`qa-request.ts`, re-exported through the original service module.

| Boundary | Ownership / explicit data flow |
| --- | --- |
| `retrieval-query.ts` | Existing tokenization, variants, linguistic/role vocabulary and query predicates; planner, packaging and concept consumers import it directly |
| `retrieval-model.ts` | Candidate/result/source-access contracts, unchanged default budgets, evidence-limit calculation, API/source rendering and symbol-row projection |
| `retrieval-source.ts` | Request-local snapshot, scope checks, verified window reads and reading/read activity; failure eviction stays unchanged |
| `retrieval-windows.ts` | Existing support penalty, overlap/core merge and serving comparator; no unified ranking policy |
| `retrieval-discovery.ts` | Eligible file universe; symbol/declaration, route, path, role and entry-point candidates; semantic admission/fusion; returns candidates, file map and API blocks |
| `retrieval-expansion.ts` | Existing indexed hops and inspected-source reference hints, constrained to eligible files; returns expanded candidates |
| `retrieval-evidence.ts` | Breadth ordering, packaging bounds, private allocation transaction, compaction/pad/rescue, selected-symbol enrichment and final accounting |
| `retrieval-coverage.ts` | Pure atomic merge, coverage/affiliation policy and focused-result collection through the existing retrieval callback |
| `retrieval-loop.ts` | Owns current evidence/provenance, pass order, shared snapshot/semantic request, ledger updates, stop decisions and final construction |
| `qa-request.ts` | Request policy, verified early-cache lookup, deterministic source lookup and grounded prompt-input projection |
| `qa/retrieval-trace.ts` | Precise diagnostic stage/event/candidate contracts; type-only dependencies, no runtime transport change |

The source-access object contains only publication/read operations. Query records
contain the query/plan identity. Allocation owns its mutable maps and returns the
selected package/ledger; it does not receive an entire mutable request context.
Q&A's authorized scope contains DB/publication/caller verification/observer, not
retrieval state, metrics or ranking controls. No classes, generic DI framework,
alternate allocator or second retrieval implementation were introduced.

## 3. What was simplified and what remains complex

The retrieval entry point now visibly performs scope setup, query planning,
discovery, insufficient-evidence handling, expansion, merge/order and selection.
Discovery splits symbol/declaration and route work into methods returning their
own candidate/matched-token sets. Optional semantic discovery still overlaps the
same lexical reads and is observed at the same admission/fusion point.

Selection has separate order, allocation and enrichment functions. Its private
allocation transaction deliberately retains the existing tightly coupled maps and
atomic rescue sequence. The selected-symbol loader cannot mutate that transaction's
internal bookkeeping. API enrichment and final overflow compaction remain after
allocation, preserving query and source order.

Coverage policy now constructs evaluation/affiliation functions once for the base
plan. Focused collection owns candidate affiliation/dedup counters and absorbs
symbol knowledge without taking over loop state. The loop still performs pass
selection, protected-evidence discovery, merge application, provenance updates,
coverage reevaluation and stopping in their original order. Final construction
stays local because it reads that owned state; its repeated diagnostic emissions
are preserved, not “cleaned up” as alleged duplicates.

Q&A retains caller/session/publication resolution, effective verification boundaries,
error classification, generation/finalization and metrics. Early-cache resolution,
deterministic source reads and prompt-input projection have named phase boundaries.
The semantic request policy controls model-cache bypass and whether a general early
answer may be stored. Indexed cache lookup retains priority. Existing tracing names,
cache identities and final verification/write order remain.

Removed duplication is narrow and verifiable: one serving comparator replaces the
same comparison at merge/order sites; symbol-row projection is reused by discovery,
selected enrichment and coverage re-enrichment; planner/packaging/concept consumers no longer load the
engine for query vocabulary. Ranking comparisons with different semantics remain
separate. The old lexical `coreStart/coreEnd` and semantic `semanticCore` both remain,
as do `fusionRank`, scores, tie breaks and displacement thresholds.

This is not algorithmic debt elimination. Remaining cohesive methods include
discovery (482 lines), private allocation (520), atomic coverage merge (323) and
the coverage orchestrator (342). Their complexity is now located by responsibility;
splitting every closure or fitting an arbitrary line limit would obscure the state
invariants. No dead production branch was deleted without an equivalence argument.

## 4. Typing, RPC boundaries and source correctness

Opt-in diagnostics previously accepted arbitrary stages and
`readonly Record<string, unknown>[]`. They now name every existing stage and type
file/hash/range/rank/score, lexical and semantic cores, strategies, occurrence spans
and optional cost fields. Emitted values and ordering are unchanged. Diagnostic
reasons remain strings, including the existing serialized coverage counters, for
compatibility. Source provenance is still distinct from citation authority.

RPC review confirms `embeddings/candidates.ts` currently checks object/status shape
then uses `as unknown as SemanticCandidateResult` / `SemanticIndexStatus`. Full
nested identity, counters, candidate arrays/metadata and coordinates are not all
validated at that transport boundary. Existing request admission subsequently
checks scope, current file identity, hashes and physical spans. These are different
responsibilities; downstream checks do not make the casts runtime validation.

**No cast was disguised as a validator and no external payload was newly accepted
or rejected.** A stricter RPC decoder would be a separately approved correctness
change with malformed-payload/security tests and relevant database verification.
Existing unknown/legacy behavior remains. No database migration or actual PostgreSQL
verification is required by this mechanical refactor: RPC functions, SQL, schemas,
query strings and effective authorization boundaries are unchanged. Actual hosted
RLS/application acceptance remains outside these mock regressions.

Source reading/backfill, publication fencing, citation checks and native/provider
ownership implementations are unchanged. Language-neutral stages gain no new
extension assumptions; existing reference-extraction compatibility rules are moved
unchanged. Independently cohesive embedding modules were not combined.

## 5. Behavior-equivalence evidence

`capture.mjs` runs the existing Q&A service in fresh processes over Stage 3D's
frozen five questions and cached compatible corpora/vectors, both lexical and
hybrid. It captures actual final system/user payloads at the existing task
completion seam, plus every retrieval result, loop result, diagnostic event,
activity event, service result and DB/provider/route counters. It uses mock
auth/serving/DB and a local synthetic completion, never external generation or
embedding inference. Synthetic bodies are plumbing controls, not quality data.

The baseline was captured **before source changes**. Each baseline and final
payload also matches the corresponding real Stage 3D saved API messages exactly.
R0's current-allocation captures established the same payload match; R0's larger
experimental allocations are not rerun in R1. No ranking/allocation sweep occurs.

| Acceptance surface | Observed evidence |
| --- | --- |
| Candidate order, ranks, fusion/core/provenance metadata | Exact diagnostic arrays and intermediate retrieval results in all 10 captures |
| Selected paths/ranges, rendered evidence and full prompts | Exact intermediate/final results and selected system/user strings; all 10 match Stage 3D |
| Pass count, stop reason, replacement/final provenance | Exact loop result and merge diagnostic records in all 10 captures |
| DB/provider routing and activity order | Exact operation/table counters, result/route fields and activity arrays; zero external calls |
| Deterministic facts/cache invalidation | Existing routing and hardening tests; 16 routing checks including the new characterization |
| Citation/auth/publication failures | Full citation, publication-Q&A, content, authorization and hybrid regressions |
| Cancellation/deadline/stream failures | Existing progress, streaming, hardening, performance and hybrid resource regressions |
| Disabled/enabled semantic behavior | Both frozen modes, existing disabled matrices and enabled hybrid tests; admission/provider failure contracts preserved |
| Low-level moved algorithms | 25 helper AST fingerprints identical, ignoring export visibility/formatting/comments |
| Existing public retrieval entry points | Static export-name equivalence check passes |

Only timing-valued fields (`ms`, `*Ms`) are removed recursively for stable capture
comparison. They inherently depend on scheduling and machine load. No candidate
IDs, query hashes, source hashes, paths, coordinates or ranks are excluded. This
finite exact replay is regression evidence, not proof for every possible query.
Actual network generation parameter behavior remains covered by the unchanged
tasks/client code and existing local provider tests, not by dispatching R1 API calls.

## 6. Confirmed streaming divergence, deliberately preserved

For a structured lookup falling back with `unsupported-resolved-version`, the
service prepends its explanatory note **after** generation. Provisional model
deltas contain no note; the verified terminal body contains the note plus those
deltas. A subsequent early-cache hit returns that final body without provisional
deltas. This behavior existed before R1 and can cause a final-text change from
the displayed draft. It is not silently corrected here.

The new routing characterization passes against both the committed production
source and refactored source: fresh provider count one, exact note+delta body,
then cached provider count zero and no deltas. Any desired stream/final alignment
needs a separately scoped correctness fix.

## 7. Scripts, historical artifacts and build isolation

Historical negative experiments, question fixtures and CLI entry points remain.
No new repository evaluation framework or command is added. External R1 capture,
structure and baseline-loader scripts are validation artifacts, outside app imports.
Existing reusable harness/corpus/scoring functions are reused; no second harness
implementation is installed in production.

One necessary tooling correction: new answer evaluation plans must freeze the
extracted implementation modules, not just the now-small facades. The existing
plan's explicit source inventory now includes all new stage/request/diagnostic
modules and packaging. A test corrupts the extracted evidence module's recorded
hash and proves execution stops before generation. Against the committed old
planner, that test fails specifically because the module is absent from the
freeze; it passes after correction. Historical manifests/artifacts are not rewritten.
Old production freezes naturally fail against R1; a new run needs a new freeze
and, if external generation were requested, fresh cost authorization.

The previous build leaked two shared helpers into two page traces (four entries).
Added narrow exclusions for `qa-performance-harness.mjs` and
`embedding-lexical-evaluation.mjs` alongside the existing quality exclusions, and
extended the existing build-trace checker. Red evidence: the new checker fails on
the preserved old build with four entries. Green evidence: **13 final traces,
zero optional embedding runtime/weights, zero quality benchmark files, zero of
those shared helpers**. This is a scoped isolation claim, not a blanket claim
about every development file in every trace.

The existing parser packaging check also passes: ten page/route traces include
all 21 required files, nine packaged grammars execute from a relocated worker,
and the missing-asset failure is verified. No runtime/model dependency is installed.

The two intentional non-retrieval differences are therefore explicit: stricter
completeness of **new evaluation freezes**, and removal of known offline-only
files from deployment traces. Production answer/retrieval behavior is unchanged.

## 8. Validation, failures and readiness

After the final relevant implementation/tooling changes:

- Typecheck: PASS.
- Lint: PASS, zero errors / 53 existing warnings; no new warnings.
- Full existing suite: all 60 commands PASS; routing 15→16 checks, answer-plan
  tests remain two with stronger stale-stage coverage.
- All budget checks: 330 PASS; defaults and algorithms unchanged.
- Production build: PASS, three existing dynamic-filesystem tracing warnings.
- Exact ten-fixture final replay, 25 helper AST comparisons and export comparison:
  PASS.
- Native/model/offline-helper isolation and relocated parser packaging: PASS.
- All 544 relative links across 81 markdown files resolve. Git whitespace,
  preserved-settings and complete patch reverse-applicability checks are recorded
  in the handoff ledger.

Intermediate problems were corrected before continuing: extraction compilation
identified type exports and a header-cost closure scope; native Node execution
required explicit type-only imports. The formatting/structural validation scripts
needed their API/declaration selection corrected. A test initially assumed an
unavailable cache `clear()` method; it now uses a fresh question without changing
the cache API. An old-source replay initially used an invalid Windows preload
path; after using a file URL it reaches the intended freeze assertion and the
old routing characterization passes. Those harness/compile failures are retained
in logs and are not counted as expected product regression evidence. Expected
red results are only the old freeze inventory and old build isolation checks.

Merge and commit readiness are limited to this refactor's engineering scope.
Stage 3D/R0 answer-quality limitations, real authenticated app/pgvector acceptance,
historic model routing uncertainty and independent question/human evaluation
remain unresolved. No SQL infrastructure, model export, quantization, indexing or
full embedding benchmark was repeated.

## 9. Remaining debt and recommended R2 scope

Keep competing rank and core representations explicit until a separately approved
R2 policy design can justify changing them. R1 does not collapse lexical and
semantic spans, infer capacity from model names or adopt R0's larger budgets.

R2 may address occurrence conservation, candidate/selection fit competition and
coverage affiliation with a new approved evaluation split and independent evidence.
Any budget/profile change, stricter RPC decoder or fallback-stream correction
should be separately scoped and tested; none is bundled into a claim of mechanical
refactoring. Request-snapshot string keys, serialized diagnostic reasons and the
large but coherent allocation/merge functions are remaining maintainability debt.

Stop after review of this checkpoint. External evidence lives at
`C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stager1`:
`contract.json`, `baseline.zip`, `baseline/`, `after/`, `capture-final.log`,
`structure.json`, validation/red-green logs, `final-ledger.json` and
`stager1-changes.patch`. No automatic commit, push or Stage R2 work.
