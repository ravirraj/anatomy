# Stage 3C — optional AST-aware Hybrid Graph RAG

2026-12-12. Local engineering checkpoint; disabled by default. Integration and
bounded single-host operation are verified. Broad source-span quality promotion
is **not** accepted: Anatomy held-out source-span recall remains zero under the
matched evidence cap. No production-ready or live answer-quality claim is made.

## 1. Verified baseline

`feat/hybrid-graph-rag`, committed Stage 3B `f2916ca`. Initially only unrelated
`.claude/settings.local.json` was untracked; it is preserved. The former project
state incorrectly called Stage 3B uncommitted; the new state corrects that.
No commit, push, dependency installation, paid request, model publication or remote
production migration occurred. A new migration was generated with the installed
Supabase CLI and applied only to the labeled task-owned PostgreSQL container.

Baseline, logs and JSON evidence are under this chat's artifact workspace:
`C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stage3c`.
The source baseline is a Git archive, not a worktree or another branch.

## 2. Existing architecture reused

One path remains: `answerRepositoryQuestion` → indexed factual routing → existing
coverage/retrieval → existing generation/citation validation. Canonical IR,
SemanticFacts, source reads, TargetWindows, lexical discovery, graph expansion,
coverage, budgets, publication fences and Stage 3B persistence/search are reused.
There is no new endpoint, UI, parser, planner, graph or vector store.

## 3. Files and reasons

| Files | Purpose |
|---|---|
| `lib/embeddings/query.ts` | Request-local availability, embedding/search reuse and verified occurrence admission |
| `lib/ai/hybrid-fusion.ts` | Pure bounded RRF and source-overlap identity |
| `lib/ai/retrieval.ts`, `retrieval-loop.ts` | Fused seeds enter existing expansion/serving and coverage |
| `lib/analysis/answer-question.ts` | Post-deterministic activation and cache bypass |
| `lib/embeddings/query-owner.ts`, `resource.ts`, `config.ts` | Explicit optional runtime loading, retained bounded owner, exclusive local session lifetime |
| `lib/embeddings/candidates.ts`, migration | Abortable caller RPCs, authorization failures and fresh remote permission |
| `lib/qa/progress.ts` | Numeric retrieval instrumentation |
| Hybrid tests, acceptance, SQL transport and evaluation scripts | Model-free, actual DB, actual FP32 and frozen-corpus evidence |
| Package scripts, environment example and documentation | Explicit setup and repeatable verification; no dependency changes |

## 4. Actual Q&A integration point

The service constructs a semantic request only after a successful indexed answer
has been ruled out. `retrieveGroundedContext` establishes eligible files, starts
semantic discovery alongside lexical symbol/route/path reads, admits verified
semantic TargetWindows, and fuses seeds immediately before existing graph expansion.
The production deterministic grammar and fact renderer are unchanged.

## 5. Availability and configuration

`EMBEDDING_QUERY_ENABLED=true` is separate from `EMBEDDING_MODE` and
`EMBEDDING_INDEXING_ENABLED`. Both model/provider configuration and a compatible,
complete ready index for the exact current publication are required. No indexing
is triggered by questions. Disabled mode performs no semantic RPC, inference,
runtime import or external request. Unmanaged publications retain lexical serving.

| Variable | Requirement |
|---|---|
| `EMBEDDING_QUERY_ENABLED` | Explicit `true`; otherwise disabled |
| `EMBEDDING_MODE` | Existing `local` or explicitly authorized `api` settings |
| `EMBEDDING_QUERY_MODULE` | Absolute server path to the separately deployed `lib/embeddings/config.ts` |
| `EMBEDDING_QUERY_TOPOLOGY` | Local mode requires `single-host-shared-lock` |
| `EMBEDDING_RESOURCE_LOCK` | Local queries require one absolute lock path shared with every indexing/app process |
| Model/runtime/API variables | Existing Stage 3B/FP32 setup and identity contracts |

Apply `20261212081747_semantic_query_authorization.sql` through normal deployment
migration review. Ordinary contributors do not need to enable or install anything.

## 6. Query embedding lifecycle

One promise retains success **and failure** for the original exact trimmed question.
All coverage passes reuse its vector/candidates. No persistent vector/question
cache is introduced. Existing provider preprocessing, query instruction, tokenizer,
model identity and vector validation remain authoritative. Discovery has a
five-second total deadline, with a four-second inference request deadline including
queue/initialization. Caller cancellation escapes even an uncooperative transport.

## 7. Local provider ownership

One explicitly configured process owner is retained on `globalThis` across Next
module duplication/HMR. Identity and a hashed configuration fingerprint prevent
reuse after provider, credential or configuration changes. The existing common
provider retains one active slot and four pending slots. Initialization is lazy.
Ten idle seconds close the provider; `closeQueryEmbeddingOwner()` supplies explicit
shutdown. Native exit precedes lock release. The backend still contains native
failures/cancellation in its credential-isolated child process.

## 8. Indexing/query scheduling

The shared configured local backend exclusively creates the filesystem lock before
native initialization and holds it until close. This applies to the explicit worker
and application owner, independent of their process boundaries. A competing owner
returns bounded `queue-full` fallback without opening a second native session.
Indexing does not preempt active inference; a query owner releases after idle close.
The worker's `betweenBatches` callback is **not** represented as distributed scheduling.

All accepted processes must share one host and physical lock file. Crash residue
is never stolen automatically. Stop/verify the old owner and child before manually
removing a stale lock. Uncoordinated offline benchmark processes, multiple hosts,
network filesystems without exclusive-create guarantees and serverless local
inference are outside the accepted topology. No supervisor redesign was added.

## 9. Remote-processing authorization

The existing authenticated status function now returns current per-project operator
permission. API discovery rechecks caller/publication and that permission after
lazy acquisition, immediately before query inference; explicit provider permission
and vector-space identity are checked again. Interactive API providers have zero
HTTP retries, preventing later retransmission under an old authorization snapshot.
Question text alone is submitted. Worker credentials are never used for search.
Revoked database/provider permission and foreign callers pass real SQL tests with
mock embeddings. No paid/live API or hosted authorization acceptance occurred.

## 10. Discovery and latency

Availability, inference and search overlap lexical Stage 2 discovery. Concept-index
loading and initial eligible-file loading still precede that overlap. Semantic
search returns at most 40 occurrences. Source admission retains at most 16 source
indexes and eight MiB of source bytes per request. These caps supplement existing
evidence/token/file budgets. Deadline expiry cannot initiate later inference.

## 11. RRF and rationale

Frozen policy `rrf-60-equal-overlap-1`: sum `1 / (60 + rank)` with equal channels.
Raw cosine and lexical scores are never added together. Exact duplicates within a
channel vote once. Connected overlapping ranges in the same source share the best
rank per channel. Ties use lexical path/start/end ordering. At most 100 fused seeds
enter existing selection. Frozen ranks are projected onto its score scale;
existing support-file penalties and evidence/diversity policies remain in force.
No weights or policy were tuned against held-out results.

## 12. Exact anchors

Explicit paths and full indexed identifier matches have protected admission before
ordinary fused ranks. Symbol cores remain available for existing budget compaction.
This adds no deterministic question grammar. Empty/failed semantic channels preserve
the original lexical ordering and scoring.

## 13. Deduplication and occurrence identity

Fusion deduplicates compatible file/hash/span occurrences, then existing serving
merges adjacent ranges. Merge groups now bind file ID, path **and hash**, preventing
different sources from merging under a reused ID. Semantic unit/chunk/declaration
references and exact byte extents survive as discovery provenance. They are not
claims that every referenced byte survived evidence compaction or a new citation
contract. Citations describe only actual served line ranges.

## 14. Graph integration

Existing bounded one/two-hop import/re-export/dynamic-import/require relationships
consume fused top seeds. Edge direction, provenance, fan-out and budgets remain.
No unsupported call/callee relation is invented. Real p-limit acceptance records
`test.js → index.js` and `index.test-d.ts → index.js` traversals from fused seeds
under an explicit one-seed graph test.

## 15. Coverage loop

The same request discovery enters base and focused retrieval passes. Original
question candidates are reused rather than embedding every synthetic category
query. Existing affiliation, missing-category, append/replacement, protected-file,
budget and citation behavior remains. Semantic similarity does not establish
coverage, answerability or nonexistence.

## 16. Cache behavior

Enabled general answers deliberately bypass both early and evidence-answer caches.
Consequently readiness, model/preparation/fusion changes and transient failures
cannot retain a lexical answer that suppresses later hybrid retrieval. There are
no cached semantic answers needing a readiness key. Indexed factual answers keep
their existing independently scoped cache. Disabled-mode keys/counts stay unchanged.
The trade-off is repeated generation for enabled general questions; cache design
optimization is deferred, rather than introducing a semantic answer cache.

## 17. Source and citation verification

Candidates must resolve in the caller-authorized current file universe and match
organization, analysis, publication, revision, file/path/hash and coordinate policy.
The authenticated Stage 3B SQL resolves project/model/preparation ownership. The
existing source reader checks current eligibility and immutable content. The
canonical source index independently verifies hash, UTF-8 boundaries and exact
byte/line/column extents, including BOM, CRLF and half-open newline ends.
Malformed/stale/quarantined candidates are discarded. Existing final file/caller/
publication checks and citation validation remain mandatory.

## 18. Failure and fallback

Safe outcomes distinguish unavailable/incompatible indexes, remote permission,
provider outcomes, status/search failure, invalid search and timeout. Numeric
metrics and a bounded status/candidate-count event contain no raw question, source,
vector, provider body or credential. Optional failure falls back without coverage
retry amplification. Caller denial, publication turnover and cancellation propagate
to fail-closed completion. Local failures never switch to remote inference.

## 19. Security and turnover

Existing RPC authorization remains authoritative. Fresh caller/publication checks
surround inference/search, and final Q&A checks remain intact. Actual SQL covers
remote revocation during acquisition, explicit permission revocation, current
caller search and cross-tenant rejection. Existing 19 lifecycle/security/recovery
checks remain green. Actual reimport rejects the old publication pin and serves
the new ready index. Hosted PostgREST/Clerk freshness remains unverified.

## 20. Actual PostgreSQL/FP32 acceptance

The labeled task-owned `anatomy-stage3b-db` container hosts a newly created
`anatomy_stage3b_c_1212` database; 35 migrations replay cleanly. Tests use real
publication writing, attestation/sealing, indexing executor, private pgvector
storage, authenticated search, query FP32 inference, source admission and retrieval.
The test SQL adapter only replaces Supabase transport and preserves authenticated
RLS; it does not implement another vector store/search. Existing absent-source
writer access is explicitly bound to this isolated database, not live Supabase.

Pinned public p-limit source has three indexed files / 15 inputs. Initial indexing
performs 15 inferences; identical reimport performs zero new / 15 reused. Fourteen
questions include 12 positives and two unknowns. Each query performs one embedding
and one search. Additional acceptance covers real concurrent queries, cancellation/
recovery, graph traversal, stale publication rejection and resource contention.

## 21. Retrieval comparison

A = existing lexical/graph; B = semantic only (evaluation); C = fused retrieval
without graph expansion (evaluation); D = fused retrieval plus existing graph.
E = existing deterministic routing, separately preserved by routing/Q&A tests.

The 70-question comparison reuses exact-corpus-verified **historical actual FP32
top-ten rankings**, then executes current fusion, source admission and retrieval
with mock transport. It avoids repeating full Anatomy inference. Serving caps are
8,192 characters / 2,730 estimated tokens / ten files; common scoring caps are ten
candidates / 8,192 bytes. B serves exact semantic chunks without graph expansion.
Production permits 40 semantic occurrences, so this is an explicitly truncated
rank-policy comparison, not live persisted-index quality for all four repositories.

Held-out positive questions (p-limit 6, Express 8, Got 10, Anatomy 8):

| Corpus | Mode | File R@1 | R@5 | R@10 | MRR | Span recall | Complete coverage |
|---|---|---:|---:|---:|---:|---:|---:|
| p-limit | A | .333 | .333 | .333 | .333 | .333 | .167 |
| p-limit | B | .333 | 1 | 1 | .611 | 1 | .833 |
| p-limit | C | .500 | .833 | .833 | .639 | .833 | .833 |
| p-limit | D | .500 | .833 | .833 | .667 | .833 | .833 |
| Express | A | .125 | .500 | .500 | .292 | 0 | 0 |
| Express | B | 1 | 1 | 1 | 1 | .875 | .875 |
| Express | C | .750 | 1 | 1 | .838 | .750 | .750 |
| Express | D | .500 | 1 | 1 | .713 | .625 | .625 |
| Got | A | 0 | .300 | .300 | .100 | .200 | .100 |
| Got | B | .200 | .800 | .800 | .412 | .800 | .300 |
| Got | C | .300 | .600 | .600 | .383 | .600 | .400 |
| Got | D | .200 | .300 | .500 | .281 | .500 | .300 |
| Anatomy | A | 0 | 0 | 0 | 0 | 0 | 0 |
| Anatomy | B | .375 | .625 | .625 | .500 | .250 | .125 |
| Anatomy | C | .125 | .250 | .250 | .188 | 0 | 0 |
| Anatomy | D | .125 | .250 | .250 | .188 | 0 | 0 |

The preserved 22-question fixture also runs with exact-input-verified historical
official reference vectors and 40 semantic candidates. Held-out file Recall@10 is
A .10 / B .50 / C .15 / D .10; MRR is .20 / .595 / .30 / .20. These are file-only
labels, not source-span evidence. Its historical larger-budget baseline is not
interchangeable with this matched 8,192-character experiment.

## 22. Source-span and complete-evidence results

Correct filenames are insufficient. Anatomy D reaches file Recall@10 .25 on its
held-out set but source-span recall and complete coverage remain **zero**. B's .25
span recall also remains weak. Graph expansion can consume budget without improving
the needed implementation span. Full per-question declaration recall, label-based
precision, estimated code tokens, bytes, candidate diversity, retrieval latency
and mock DB counts are retained in `quality-70-final.json`; no human/blind labels
or production source-accuracy improvement are claimed.

Actual PostgreSQL/FP32 p-limit acceptance separately improves aggregate positive
file Recall@10 .417 → 1.0 and span recall .333 → 1.0 with the production 40-candidate
search. Its small source files and visible labels limit generalization.

## 23. Representative successes/failures

Natural-language queue-capacity/slot-release questions reach verified p-limit
implementation windows despite lexical vocabulary misses. Express/Got gain
source-span coverage. Anatomy is the material failure: relevant files and semantic
neighbors often do not yield the labeled span after merging/budgeted serving.
No repository-specific mapping, expected-answer lookup or relevance threshold was
introduced. The failed quality target is retained for Stage 3D, without tuning
against those answers.

## 24. Unknown questions

Nearest neighbors are returned for unknown features too. Source presence does not
prove the feature exists, and semantic discovery is not an unrelatedness gate.
Existing coverage, uncertainty instructions and citation verification still govern
generation. Unknown cases are reported separately and excluded from positive recall.
The mock generator only emits source references; this cannot establish live
hallucination/uncertainty quality on unknown questions.

## 25. Answer acceptance

Four new model-free Q&A entry-point cases pass through the real service, evidence,
generation adapter and citation checks: indexed bypass, pending→ready/cache behavior,
arbitrary wording with source citations, and caller revocation during inference.
Existing factual, cross-file, coverage, citation, prompt-hardening and unknown/
insufficient-evidence suites remain green. Generation and semantic providers are
deterministic mocks there. No live answer-generation credentials were used.

## 26. Query latency and resources

Real retrieval measurements, native-process memory samples, concurrent-query and
cancellation results are recorded in `hybrid-local-final.json`. Cold startup is
reported separately from warm inference/search/retrieval. The interactive discovery
cap is five seconds; timeout is lexical fallback, not an end-to-end answer SLA.
Actual indexing contention rejects a second local owner in under one millisecond
on this host. Independent Node-process tests also prove lock exclusion.
The query/indexing resource samples are direct Windows process working-set/peak
working-set measurements; they do not establish a multi-user deployment envelope.

Final post-recovery-fix 14-question sample: lexical retrieval p50/p95 7.42/34.67 ms;
hybrid 94.49/124.37 ms; first cold hybrid request separately 1,616.52 ms. Four concurrent
embeddings complete through one owner. Integrated cancellation rejects and recovers
in 1,518.26 ms including native reinitialization. Exactly one native query process
is observed: 662,159,360 working-set / 752,656,384 peak bytes. Indexing observes one
native process at 669,827,072 / 752,488,448 bytes. Parent RSS is recorded separately.
Resource sampling adds orchestration time to indexing totals; no throughput claim
is based on these sampled totals. Small-sample nearest-rank p95 excludes the cold
maximum; both are reported so startup cost remains visible.

## 27. Disabled-mode comparison

All 11 matched baseline performance/routing cases retain identical evidence files,
retrieval passes, database queries, provider calls, answer source and cache behavior.
Factual successes retain zero generation and zero embedding/status/search calls.
Single-run local timings are observations, not a speedup claim. Stage 2B's unresolved
cold-latency caveat is preserved. Unrelated SSR/authentication code is unchanged.

## 28. Validation

Required scripts run via `npm.cmd run` using existing installed dependencies.
The `pnpm` wrapper attempted automatic dependency reconciliation and stopped before
installation; it was not allowed to replace dependencies. Equivalent package
scripts were used. Typecheck, all 58 commands (16 new unit/resource tests and four
entry-point cases), 330 budget assertions and build pass;
final lint has zero errors and the same 55 existing warnings. Build retains three
existing parser filesystem-tracing warnings. New unit/resource tests and entry-point
tests are included in the ordinary model-free suite.

Real SQL: existing lifecycle/security 15/15, recovery 4/4, new hybrid authorization
4/4. Actual official FP32/pgvector integration passes. Build traces: 13, optional
weights/native runtime matches zero. New pending→ready cache regression fails
against committed `f2916ca` (`earlyHit: true`) and passes with Stage 3C.
An additional red/green owner regression proves failed factory loading no longer
retains a configuration fingerprint that rejects corrected setup indefinitely.

An initial acceptance adapter incorrectly returned pg bigint strings/timestamp
objects rather than Supabase JSON numbers/strings; those runs are invalidated.
Initial quality scoring used serving caps larger than scoring caps; the corrected
matched-cap results replace them without changing retrieval policy. A copied Git
baseline inside the project caused lint to inspect deliberately invalid fixture
sources; moving the snapshot to the external artifact workspace fixed discovery.
No checker was weakened. Final logs and exit-code ledger are retained.
`hybrid-local-post-fix.json` is the final real-runtime measurement; earlier runs
remain for comparison. The isolated test container is restored to its initial
stopped state after acceptance; the task-owned test database remains for review.

## 29. Deployment and packaging

Metadata-only imports remain separate from local backend construction. The optional
factory path is operator configuration, never user request data. Local query hosts
need Node 24 native TypeScript loading, the external module/source dependencies,
the separately installed verified FP32 bundle/runtime, and the shared absolute lock
path. Next's ordinary traces contain none of the optional native/model files.
This is explicit self-hosted setup, not automatic standalone/serverless support.
Use the [FP32 guide](EMBEDDINGS_LOCAL.md) and [ownership contract](EMBEDDINGS_OWNERSHIP.md).

## 30. Remaining limitations

No hosted PostgREST/Clerk, live remote embedding, live answer quality, multi-host
local ownership or serverless acceptance. No general Anatomy span-quality gain,
INT8/GPU promotion, ANN optimization or worker supervision redesign. General-answer
cache bypass increases repeated generation. Lock crash cleanup is manual. Broader
quality runs reuse historical ranks/reference vectors with mocked transport; only
the small p-limit corpus exercises actual persisted-index retrieval here.

## 31. Stage 3D recommendations

Use new independently authored spans/questions and freeze policy before scoring.
Study span loss from overlapping/adjacent merging, graph budget competition and
file-first evidence packing on a separate development split. Compare live answers
only with explicit credentials/authorization. Evaluate unknown-feature uncertainty,
multi-user resource contention, hosted authorization turnover and deployment
shutdown before promotion. Do not retune against this visible holdout.

## 32. Acceptance and commit-readiness verdict

**Local optional integration: accepted for engineering review**, with required
regression and isolated actual-runtime evidence. **Broad retrieval-quality
promotion: not accepted**; Anatomy source-span target remains unmet. **Production
semantic Q&A: not claimed.** Reviewable uncommitted changes are left in the working
tree. The next task is user review/commit decision; Stage 3D or a new development-
split quality iteration needs its own scope. No automatic commit or push.
