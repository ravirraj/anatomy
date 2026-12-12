# Stage 3C.1 — hybrid retrieval quality recovery

2026-12-12. **Partial recovery; broad quality acceptance is not achieved.**
Fresh Anatomy any-overlap span recall improves from 12.5% to 43.75%, below
semantic-only 62.5% and lexical/graph 56.25%. Complete evidence improves from
12.5% to 25%. The exposed 70-question replay also contains an Anatomy regression.
Passing implementation checks does not supersede these quality results.

## 1. Verified baseline and scope

Branch `feat/hybrid-graph-rag`, baseline `23f70a7`, committed Stage 3C.
The preceding commits are `f2916ca`, `e357004`, `b6fc0be`, `b3cd801`.
The initial project tree had only unrelated local settings; that file is preserved.
The Stage 3C section in project state is historical and its old uncommitted/next-task
statements are superseded. This stage remains uncommitted. No push occurred.

Applied policy: deep planning / dependency context / impact verification / no
delegation. Read the required project documents and installed Next tracing guide.
Scope is the existing retrieval engine, evaluation integrity and confirmed budget
defects. No model, parser, planner, schema/migration, dependency, UI, provider owner,
answer cache or worker deployment redesign.

All large inputs, snapshots, traces, logs, experiment variants and review patch are
in the [external evidence directory](C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stage3c1).
Names below are relative to that directory. `baseline.zip`/`baseline` preserve the
commit; `instrumented-baseline` adds diagnostics without ranking corrections.
Repository entry points are [the spec](specs/embeddings-stage3c1.md),
[evaluation](../scripts/eval-hybrid-quality.mjs) and
[focused regressions](../scripts/test-hybrid-quality.mjs).

## 2. Confirmed root causes

1. RRF ranks projected to scores only 0.01 apart are subsequently reversed by
   support-file penalties and cumulative merge bonuses. Scores do not preserve
   the rank policy they are supposed to express.
2. Connected overlapping lexical windows absorb multiple semantic occurrences.
   Symbol-core unions can become too large to compact; semantic occurrences had
   no separate verified serving core. Beginning-of-window clipping then omits
   later relevant source.
3. Directory breadth and graph/derived context compete with direct seeds before
   serving. Explicit rank alone does not remove all ordering constraints.
4. Ordinary lowercase prose can accidentally protect local symbols such as
   `file` or `row` as exact anchors.
5. Coverage truncation counts an initial blank line but previously discarded its
   text. Reported source coordinates then disagree with delivered source.
6. Final compaction previously retained one oversized window even above the cap.
7. Actual SQL/FP32 acceptance additionally exposed packaging omitted from the
   serving ledger and enriched API appendices larger than discovery-time estimates.

These are observed failures, not explanations inferred solely from aggregate recall.

## 3. Candidate-survival evidence

Opt-in `QAObserver.onRetrievalTrace` follows lexical candidates, semantic admission,
fusion, expansion, merging, budget order/cost, rejection, serving and final source.
Coverage snapshots include pass additions/replacements/rejections; the evaluator's
definitive `llm-evidence` event records the final coverage-loop package. Intermediate
`coverage-final` snapshots can occur while the loop evaluates its current state.

Metadata includes a hashed query identity, source/hash, physical lines, ranks,
scores, semantic core/provenance and available character/token costs. Production
traces contain no source text or raw questions, are inactive without a callback,
and are not added to UI progress transport. Offline traces separately include
expected evidence for diagnosis; production retrieval never receives it.

Representative traces are `development-baseline-diagnostic.json.traces`,
`development-P.json.traces`, `holdout-final.json.traces` and final accounting-replay
trace directories. Full per-question metadata is retained rather than selecting
only successful examples.

## 4. Evaluation integrity

The Stage 3C 70-question comparison used historical top-10 candidate rankings,
initial retrieval and another selection in the scorer. Those numbers are historical,
not directly comparable to this stage's final-loop metrics. This stage reconstructs
exact corpus bytes, checks source SHA256 and pinned labels, uses top-40 exact cosine
candidates, and scores every actual final served window without another filter.
Top-10 runs remain as diagnostic evidence. The exposed 22-question set has file
labels only; no source-span result is invented for it.

Every scored window must equal the real source slice at its claimed coordinates.
Baseline mismatches are reported and receive no span credit. Rendered characters,
estimated serving tokens and violations are recorded even for invalid baselines.
The single-window and leading-blank defects have red/green evidence. Any-overlap
span recall counts an evidence label hit by at least one served byte; complete
evidence requires continuous coverage of every labeled range. Neither is a live
answer correctness measurement. Declaration recall is occurrence metadata recall,
not proof that an entire declaration is delivered. Unlabeled useful evidence can
lower label precision; the labels are not exhaustive ground truth.

Semantic-only B is an evaluator-only serving control: verified whole lines, same
global/header/token/per-file limits, no lexical/graph/oracle selection. Its database
count of zero describes cached evaluation, not a deployable free search path.
The C-no-graph control disables indexed edges; source-derived reference hints
remain. It must not be described as disabling every relationship expansion.

## 5. Ranking correction

`fusionRank` carries the selected RRF order through seed sorting, serving,
per-file extras and rescue. Unranked graph context cannot gain direct-seed priority
through score arithmetic. Scores remain compatible with coverage thresholds;
absent semantic candidates retain the legacy score-based path.

In the development queue question, the relevant `lib/embeddings/provider.ts` starts
first at score 90. Baseline merging raises `local.ts` from 89.97 to 121.97 and the
provider window to 98, reversing them. Explicit rank prevents that mechanism.
Equal channel weights remain. Development selected RRF k=10 and syntax-aware exact
anchors; no repository-specific vocabulary, relevance labels or LLM reranker is used.

## 6. Source-span conservation and budget fixes

Admission attaches a verified semantic core and actual semantic rank. Fusion/merging
retain the best-ranked core separately from the unioned symbol core. Serving
allocates compact cores before padding; rescue uses those cores and respects direct
fusion priority. Physical hash/span/source checks are unchanged. The remaining
single-core-per-merged-window limitation is explicit below.

Coverage compaction preserves leading blank text using a line-count check. Final
compaction can remove the last oversized window. The small real acceptance run
then found 14 hybrid packages above 8192 rendered characters: 8317 without packaging
and up to 9912 with 1593 packaging characters, despite a ledger near 8190.
`actual-budget-red.json/.log` preserve that failure.

The final invariant correction reserves packaging/separators in the existing
envelope and computes final appendix costs from the enriched symbols actually
rendered, dropping tail windows through the existing compaction path. Oversized
packaging alone is not admitted. It does not increase a cap or add source fetching.
The actual check now asserts source-coordinate agreement and fails on any total
budget violation after saving its report. Its green run has zero violations.

## 7. Graph and coverage competition

Graph expansion remains bounded and uses admitted fused seeds. Derived references
remain hints, never indexed facts. A development trace put fused rank 8 at serving
position 67 after directory diversification. Bypassing breadth was tested and
rejected because it did not improve development recall and reduced complete coverage.
No new graph engine or global graph ban was introduced.

Coverage still uses its existing score-based affiliation/replacement policy. The
trace exposes rejected overlap, budget, quality and replacements. Initial and final
loop results are reported separately: selected Anatomy development recall rises
from 33.33% initial to 66.67% after coverage. Existing coverage/replacement and hybrid
request-reuse regressions run in the full suite. No universal evidence-conservation
claim is made for later coverage replacement.

## 8. Controlled development ablations

Eighteen new questions: Anatomy 6, p-limit 4, Express 4, Got 4. All source labels are
hash/byte-pinned before scoring. Values below are final-loop any-overlap span recall;
columns are Anatomy / p-limit / Express / Got. `variants` and development JSON/logs
retain all experiments. Exploratory builder tools are external, not product flags.

| Variant | Correction | Recall |
| --- | --- | --- |
| Baseline | diagnostic old policy | 0 / 1 / .25 / .25 |
| D | explicit rank only | .333 / 1 / .25 / .75 |
| E | semantic core only | 0 / 1 / .5 / .25 |
| F | E plus core-first allocation | 0 / 1 / .5 / .5 |
| G | blank-line and single-window cap fixes | 0 / 1 / .25 / .25 |
| H | rank, core/allocation and G, k=60 | .333 / 1 / .5 / .75 |
| I | H plus directory-breadth bypass | no net recall gain; lower complete coverage |
| J | H plus syntax-aware anchors | no Anatomy recall gain |
| K | H plus distinct-occurrence fusion | .167 / 1 / .25 / .75 |
| L | combined I/J/K | .167 Anatomy; rejected |
| M | H plus balanced context padding | no recall gain |
| N | H with k=10 | .333 Anatomy; no loop gain |
| P | H, syntax-aware anchors and k=10 | .667 / 1 / .5 / .75 |

B semantic-only is .667 / .75 / 1 / 1. Individual changes are insufficient;
P was selected on development-loop evidence, including its interaction between
rank concentration and anchor handling. The small set and multiple experiments
create selection risk. Failed alternatives are not silently combined into the product.

## 9. Freeze and final correction chronology

`policy-freeze.json` records selected P and four source SHA256 values before fresh
questions were authored or embedded. `data/holdout-provenance.json` verifies those
hashes before/after generating exactly 24 new query embeddings. The freeze's
`holdoutCreated:false` records its state at creation, not the current work status.

Ranking policy was never retuned against the exposed 22/70 or fresh results.
After fresh scoring, real-runtime acceptance exposed the independent evidence-cost
invariant defect in section 6. That correction changes `retrieval.ts` after the
original freeze; the original full-source hash freeze therefore no longer describes
the final implementation. Both frozen results and final accounting replays are
retained. This is an explicit post-freeze correctness correction, not a second
blind evaluation or an undisclosed ranking selection. The final ledger records
the changed hash and replay comparison. No new policy was selected from the replay.
Final replay verification finds identical summaries and final evidence in all 96
fresh-set and 210 exposed-70 trace files; exposed-22 summaries also match. Both
final replay datasets have zero source-consistency and budget violation records.

## 10. Before/after and exposed regressions

Fresh final-loop results, before the subsequent accounting replay:

| Corpus | Old hybrid span | Selected hybrid span | Lexical/graph | Semantic-only | Old → selected complete |
| --- | ---: | ---: | ---: | ---: | ---: |
| p-limit | 100% | 100% | 25% | 100% | 100% → 100% |
| Express | 50% | 50% | 0% | 50% | 50% → 50% |
| Got | 50% | 75% | 75% | 75% | 50% → 75% |
| Anatomy | 12.5% | 43.75% | 56.25% | 62.5% | 12.5% → 25% |

The exposed 70-question final-loop replay, using corrected scoring, is separate:

| Corpus | Old hybrid span | Selected hybrid span | Semantic-only |
| --- | ---: | ---: | ---: |
| p-limit | 100% | 100% | 83.33% |
| Express | 37.5% | 62.5% | 62.5% |
| Got | 44.44% | 55.56% | 72.22% |
| Anatomy | 18.75% | 6.25% | 18.75% |

Anatomy complete coverage in that replay falls from 12.5% to zero. The baseline
also has four character/token violation records (maximum 10409 characters and
3452 estimated tokens), while the selected result respects caps. The regression
is real; a stricter budget does not excuse or conceal it.

The exposed 22-question set has ten positive questions per historical split.
With indexed graph enabled (D), file recall@10 improves from .20 to .85 on its
development portion and .15 to .50 on its old held-out portion. Semantic-only is
.85/.50. Old held-out MRR is .20 → .4283 versus semantic .595. C excludes indexed
edges and reaches only .40 old held-out recall@10. File success does not establish
source-span success. Historical splits are exposed regressions, not fresh evidence.

## 11. Held-back independence and provenance

The new 24 questions comprise Anatomy 8 positive + 1 unknown, and each smaller
repository 4 positive + 1 unknown. They were authored after the policy freeze and
are separate from development and the old 22/70 questions. However, the same agent
authored the source labels: **external independent/blind holdout acceptance was
not obtained**. No independent human-label or blind-benchmark claim is made.
They form a small local held-back test, subsequently exposed by inspection/replay.

The pinned corpora contain p-limit 3 files/15 nonblank chunks, Express 6/211,
Got 21/390 and Anatomy 165/2569. `data/manifest.json` records revisions, source
digests and exact label/vector paths. Official historical FP32 document vectors
were reused only after exact input/model-space verification. Only 27 Anatomy
document occurrences lacked compatible inputs; no full Anatomy reembedding occurred.
Preparation created 627 distinct missing inputs in 359 native model calls, then
24 fresh held-back query inferences. Other small-corpus missing document inputs
were generated locally. No export/parity/quantization/GPU matrix was repeated.

The broad evaluation computes current top-40 rankings from that verified vector
pool and uses production modules with mock DB transport. No model calls occur
during its cached evaluation. Mixed historical official/reference and new native
FP32 origins are recorded; this is not an all-live database benchmark.

## 12. Representative successes and remaining losses

Fresh Anatomy source-coordinate validation (`anatomy-fresh-06`) admits semantic
rank 1, preserves lines 7–18 through merging/core serving and supplies lines 5–18
finally: complete labeled evidence. Cache-identity question 08 preserves its
rank-6 core through rescue and final coverage. Question 04 only intersects its
label near line 40; it has span recall 1 but incomplete coverage of lines 40–45.

Question 01's required `lib/content/store.ts:137–143` is semantic rank 2 and
admitted. Adjacent merging retains a rank-1 core at 163–165 instead; later focused
passes recover the desired core but reject it for budget. Final span recall is zero.
Question 02 retains one of two expected spans; `question-publication.ts:33–39`
merges with a stronger 7–11 core and does not reach final source. Question 07's
`lib/ir/convert.ts:169–178` is raw rank 3 and admitted, but fusion/adjacent merging
keeps the 164–168 core. Both individual channels cover it; hybrid does not.

Questions 03 and 05 have no overlapping labeled span in the top-40 semantic set.
Lexical windows contain the right region but semantic-core allocation can select
a different region (03: cache lines 19–39 rather than 47–56; 05: citation lines
339–347 rather than 363–371). The unresolved mechanism is occurrence collapse plus
single-core selection, followed by fixed-budget allocation/coverage competition.
The distinct-occurrence rewrite regressed development and was rejected. No further
fix was selected from fresh answers. Unknown questions still retrieve neighbors;
there is no new answerability gate or evidence of calibrated abstention.

## 13. Evidence budgets

Every compared mode targets 8192 rendered characters, 2730 estimated serving
tokens, ten files and two windows per file. No budget expansion is used. Native
tokenizer limits for embedding preparation remain separate from prompt estimates.
Fresh selected hybrid maxima are 8161/8190/8189/8190 rendered characters and
2664/2575/2539/2584 estimated tokens (p-limit/Express/Got/Anatomy), with zero source
consistency or budget errors. Median Anatomy characters are 8127 → 8175, not a
material increase in evidence allocation. Final accounting replay and actual
acceptance evidence supersede any earlier incomplete accounting measurements.

## 14. Runtime comparison

Cached-transport fresh hybrid medians (milliseconds), old → selected:
p-limit 50.4 → 60.6; Express 110.2 → 94.6; Got 231.0 → 155.6;
Anatomy 593.7 → 691.7. Anatomy maximum is 1030.2 → 789.9 ms, but its median DB
query count rises 331 → 441. These are local instrumented runs, not controlled
production latency or a universal speedup. P-limit and Anatomy median costs worsen.
Default pass/file/window caps and provider deadlines remain unchanged.

The actual FP32 acceptance report measures cold/warm query costs, indexing,
contention, cancellation and child RSS separately. It is a small functional/resource
check, not another full-source performance matrix. Disabled cases compare exact
behavior/counts; their timings are not used to claim a speed improvement.

## 15. Regression, security and packaging checks

Required scripts run via `npm.cmd run` against the existing installation: typecheck,
lint (zero errors, 53 existing warnings; two unused-variable warnings resolved), full test suite, all 330 budget checks
and production build. The pnpm wrapper's prior reconciliation behavior is an
environment limitation; no dependencies were installed or lockfile changed.
Six focused model-free tests cover coordinates, final cap, label isolation,
rank displacement, semantic-core conservation and explicit anchors/direct-vs-graph
priority. Existing tests cover empty/failed channels, request reuse, coverage
replacement, deterministic routing, citation/auth/publication and resource failures.
Red evidence and final logs are retained externally.

Actual PostgreSQL checks pass: lifecycle/security 15, cancellation/recovery 4,
hybrid remote authorization/ownership 4. Remote revocation is checked before
transmission. No migration changed. Caller/tenant/project/publication validation,
source hash/span checks, citation validation, compatibility, cancellation/deadlines,
process isolation and exclusive local resource ownership remain in place.
Semantic Q&A stays disabled by default; planner grammar, deterministic renderer,
cache policy and provider owner are unchanged.

Four performance and seven routing cases compare against `23f70a7`: identical
files, passes, DB/provider counts and routing/cache behavior; factual answers retain
zero generation. Ordinary builds have 13 traces and zero optional native/model
assets. The new labels/helpers initially leaked into two traces through broad
parser path discovery. The installed Next guide supports the narrow exclusions
added in `next.config.ts`; an isolation check fails on the old traces and passes
after rebuild. No serving module imports evaluation fixtures. This is a confirmed
packaging correction, not a deployment redesign.

## 16. Actual PostgreSQL and official FP32 acceptance

`actual-hybrid-final.json/.log` uses the task-owned isolated pgvector database,
authenticated SQL adapter and existing verified official FP32 model. It exercises
the corrected production coverage loop (up to three passes), actual indexing,
query embeddings, caller-scoped vector search, source admission and graph traversal.
Every query uses one embedding/search despite coverage passes. Initial index has
15 new units; identical reimport reuses all 15 with zero inference. Four concurrent
queries complete; cancellation recovers; stale-publication discovery rejects.
Contention admits no second native session. Source coordinates and full rendered
caps are checked; final budget violations are zero.

Actual small-corpus scores after truthful cost accounting are lexical span .4167,
hybrid .5833, and complete .3333/.5833 across twelve positives and two unknowns.
The earlier apparent hybrid 1.0 undercounted the envelope and is not accepted.
Respecting the real cap drops evidence: this result limits the quality claim too.
The final report contains all per-query timings and Windows parent/child RSS.
Final small-run hybrid median is 196 ms, maximum 2007 ms (including cold work),
versus lexical median 18.4 ms. Initial indexing takes 9.44 seconds and identical
reuse .301 seconds. Query-parent RSS is 155643904 bytes; one native child has
665686016 RSS / 755892224 peak bytes. Four concurrent queries pass; cancellation
recovers in about 1800 ms; contended acquisition rejects in .79 ms. These are
one-machine observations, not deployment latency or memory guarantees.
Transport is real SQL/RLS under a test adapter; hosted PostgREST/Clerk, live remote
embeddings and live answer generation remain untested.

Docker initially failed to restart because its Secrets Engine could not rename a
stale socket. A bounded supported stop/restart restored it; no reset/data deletion
was performed. PostgreSQL startup was checked before retry. Intermediate failures
are not acceptance evidence. The owned container is restored to its initial
stopped state and no inference lock remains after close.

## 17. Remaining work and limits

Anatomy is below its strongest channel on fresh questions and regresses on the
exposed 70; complete coverage remains poor. Multiple correct occurrences within
one merged file are not conserved as independent budget choices. Directory breadth,
graph/coverage replacement and padding still compete with evidence. No externally
blind evaluation, calibrated unknown handling, live answer-quality improvement,
hosted/multi-host acceptance or production latency guarantee is established.
The final budget correction is after the original freeze and is disclosed; final
replays are exposed verification. A future separately approved iteration needs a
new development split and independently authored evaluation, focusing on occurrence
conservation and coverage allocation, with complete source-span and cost accounting.

## 18. Verdict and handoff

**Engineering checkpoint: reviewable with passing local gates and actual-runtime
invariant acceptance. Broad quality acceptance: rejected. Automatic promotion or
default enablement: rejected.** This is not a completed quality recovery target.
The remaining failures and regression are material to a commit decision; do not
describe the patch as a general Anatomy quality win. A user may review it as an
explicit partial checkpoint, but no commit or push is authorized for this stage.

Final verification/hash/replay evidence is in `final-ledger.json`; the complete
review patch is `stage3c1-changes.patch`, excluding local settings. Project state,
roadmap, decisions, architecture, feature catalogue and TODO record the same limits.
Next task is user review of this partial checkpoint, then separately scoped work
on the remaining occurrence/allocation bottleneck if approved.
