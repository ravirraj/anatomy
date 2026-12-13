# Stage R2 — retrieval engine simplification

2026-12-13. **Verdict: retain the primary policy experimentally; retain committed
R1 retrieval as the production policy.** The experiment improves several actual
final-evidence measures, but loses useful p-limit evidence at the current cap and
regresses one Anatomy cache control at both caps. No production adoption, quality
promotion or generated-answer improvement is claimed. One primary policy, no
alternative and no ranking-constant sweep were run. Stop after this checkpoint.

## 1. Verified baseline and governing scope

Git: `feat/hybrid-graph-rag`, `542d9b4` (committed R1), initially clean under normal
ignore rules. Earlier R1 uncommitted notes are historical. Read project documents,
Stage 3C.1/3C.2, 3D, R0 and R1 reports, extracted retrieval/source/coverage/fusion
modules, canonical structural facts and relevant tests. Gravitas policy: deep /
dependency / impact / no delegation. The [selection contract](specs/stager2-selection.md)
was written before experimental results. External `contract.json` records scope.
The skill's observed project/runtime validators are used; no unavailable Gravitas
CLI invocation or independent model review is claimed.

Baseline full suite: 60 commands pass. Baseline archive: `stager2/baseline.zip`.
Production entry points, deterministic routing, lexical fallback, discovery/fusion,
ranking/graph/allocation defaults, embedding space, indexing/schema, parser/IR/
SemanticFacts, caller/publication/citation checks, provider ownership, caches,
prompts, model configuration and semantic activation defaults are retained.
No external generation/embedding requests, inference, reembedding, dependency,
schema or indexing work. RPC validation and fallback stream alignment are untouched.

## 2. Proposed contract and before/after data flow

The primary policy is **declaration packets with marginal rendered-cost selection**.
It acts before presentation merging can erase selectable occurrences:

```mermaid
flowchart TD
  D[Shared R1 discovery and semantic admission] --> L[Separate original lexical and semantic candidates]
  L --> U[Independent evidence identities and verified declaration context]
  U --> P[Compatible declaration packet options]
  P --> A[One anchor then marginal utility per rendered character decision]
  A --> W[Grouped presentation within existing file/window/cost caps]
  W --> F[Existing formatter and final task preflight]
  W --> C[Existing bounded coverage queries]
  C --> D
  C --> M[Add-only compatible focused merge]
  M --> F
```

The committed path instead overlap-fuses candidates, expands graph windows, merges
cores, applies breadth/order rules, compacts/pads/rescues evidence, enriches API
appendices and later permits score-based coverage replacement. Those controls
remain in production. The offline experiment bypasses those downstream decisions
as a unit, rather than renaming `fusionRank`/score and allowing them to compete again.

No second complete engine is created. The external runner instruments the existing
R1 entry point: it captures channels immediately before legacy fusion and invokes
the experimental selector at the existing selection seam. It reuses discovery,
semantic admission, source authority, coverage evaluation/queries, service,
formatter and task/citation preflight. Loader hooks are offline-only; there is no
environment flag, production registration or public application API for R2.

## 3. Candidate identity, structure and relevance

`scripts/hybrid-quality-selection.ts` defines one `EvidenceUnit` interface plus
small region/input records. A unit retains file/hash, physical line coordinates,
available byte span, channel, original ordinal rank and score, original
TargetWindow (including separate lexical/semantic cores), occurrence/chunk and
declaration identity, provenance and optional verified static-call relationship.
Distinct overlapping identities remain distinct; overlap alone is never deduplication.
The legacy window is only presentation, not the unit identity or ranking authority.
Independent identities and their selected coverage remain in the diagnostic sidecar.

Verified SemanticFacts sources must match file path/hash; definition extents are
validated against original source bytes. The smallest enclosing function/method/
constructor definition provides implementation context where available. Declaration,
type, call-site, reference and unknown roles remain distinct. Missing metadata uses
the original source window; no parser or language-specific syntax recognizer is added.

This is an incomplete semantic-role taxonomy. Imports/comments are not reliably
tagged at line granularity by these facts. Test functions can still compete as
implementation context: the primary allocator does not yet use file-level test
roles as a relevance constraint. Selected p-limit test code demonstrates this
limitation. It does not infer execution or nonexistence from comments/imports or
unknown metadata. Those limits matter to the experimental-only verdict.

Occurrences sharing an enclosing declaration form compatible presentation options.
A complete declaration is preferred when it fits the entire envelope. If it is too
large, the policy retains original candidate context and the verified declaration
start as partial context. It does not claim the whole implementation was supplied.
This can still fail when an original lexical candidate/core already spans the
oversized function; that confirmed limitation is not patched through a new sweep.

One utility contract controls allocation: best reciprocal original rank per channel
is summed within a packet; behavioral nonimplementation/type/reference material has
half weight when it lacks executable enclosing context. Named anchors have priority.
Among fitting options, marginal utility per added rendered character wins, with
deterministic stable order. Original scores are recorded, not used as competing
synthetic replacement thresholds. Completely covered source has no extra novelty
benefit even when its independent identity remains recorded.

## 4. Allocation, presentation, graph and coverage

Slots are charged after compatible grouping. Overlapping/adjacent presentation
intervals coalesce without removing selected source. If per-file window limits
require joining separate intervals, the smallest gap is filled with real verified
source and charged in full; if the resulting package does not fit, the option is
rejected. No raw occurrence receives a file/window slot before this calculation.
This differs from Stage 3C.2's failed independent-fragment slot allocation.

The selector uses the existing renderer and exact serialized evidence character
cost/token estimate. It omits the optional API-surface appendix rather than spending
source capacity on all exports of a line-1 file. Packaging facts still enter the
same envelope; the sampled mock corpora supply no packaging blocks. There is no
new prompt instruction or citation grammar. The older baseline ledger estimates
headers differently; the new selector's complete-string token check is stricter,
not a larger allowance. Final actual system/user preflight is checked in both modes.

Selective structural expansion is subordinate to direct evidence. Only already
resolved static-call targets in SemanticFacts can fill remaining capacity, bounded
by existing seed/file limits. The relationship keeps its actual occurrence/from/to
identity and does not assert a stored graph edge or a runtime call guarantee.
Imports never become call edges. **Zero such targets were selected in the 136
observations**; graph benefit is not established. A component test exercises the
resolved-target branch. Missing structural metadata means no such expansion, not
speculative import-neighborhood evidence.

Focused queries use the same selector. Their final merge can add complementary
fitting source but cannot evict earlier evidence because a focused synthetic score
is higher. Existing coverage mapping/affiliation, pass bounds, cancellation and
request-scoped semantic discovery reuse remain. Thus poor focused vocabulary can
still limit recovery; it is not presented as solved.

## 5. Original-byte source access and authorization

R1 `readWindow` normalizes line endings and removes a terminal newline. It cannot
be used to validate canonical byte spans against original bytes. Added an optional
`readContent` operation at the R1 source boundary, delegating to existing verified
`getFileContent` with the expected hash and publication. It checks cancellation
and emits existing reading/read activities. It does not memoize authorization or
failures. The ordinary window path is unchanged and does not call the new operation.

The selector owns at most 16 verified files / 8 MiB within one request, validates
byte indices once per file and locally slices grouped ranges. Each file used by a
new focused pass is re-read through the authority boundary; cached private text is
not authority. DB/analysis/publication identities must remain equal. Existing final
caller/file/publication checks still run before generation and final return.
No persistent source cache, caller-check bypass or failed-read cache is introduced.

The source-boundary regression fails on committed R1 because that original-byte
operation does not exist, then passes with the addition. An eligibility change
after a successful read does not return old bytes. Cancellation and scope changes
remain fail-closed. No SQL functions or acceptance rules change, so no historical
SQL/FP32 infrastructure matrix is repeated.

## 6. Frozen experiment and independence

One primary experiment: 32 isolated worker jobs / **136 observations**. Stage 3D's
five questions use lexical and hybrid, baseline and R2, current and 2,048 envelopes
(40 observations). Exposed 24 controls use hybrid baseline/R2 under both envelopes
(96 observations): **20 positive references and four unknown controls**. Old 22/70
results remain historical; they are not relabeled independent or rerun as a sweep.

Reused compatible frozen corpus snapshots and cached exact-query/document vectors:
Anatomy `b6fc0be` subset, p-limit, Express and Got. Exact source digests, vector-space
identity and query availability are checked. No new question embeddings or document
inference. Policy/adapter/source hashes are frozen before scoring. Expected spans
are absent from worker/selector inputs and validated separately against corpus bytes.
All questions are previously exposed agent-authored diagnostics, not development
targets or independent acceptance. No externally authored unfamiliar inputs were
available. **Independent quality acceptance remains pending.**

The current envelope is the unchanged application-derived selection allowance,
approximately 827–844 ledger tokens / 2,646–2,702 characters for the main questions.
The 2,048 experiment uses the previously established 6,144-character package cap
and an isolated conservative 32,768/1,500 context/output profile. Both policies get
identical configured caps in each pair. Larger model/profile values remain offline;
no production default is adopted. This is two envelopes, not a context sweep.

All 136 final payloads use numbered source and pass the actual task preflight.
Generation is a local synthetic completion used only to finish citation checks;
no synthetic body is scored for answer quality. Auth/serving/DB are explicit mocks,
semantic discovery is cached and production semantic admission still executes.
No actual PostgreSQL, embedding provider or answer API request occurs.

## 7. Actual final-evidence results

Span recall is any overlap with each labeled span. Complete coverage requires all
bytes of every labeled span. File recall is relevant-file Recall@10. Survival counts
the relevant labeled fragment of cached top-40 occurrences reaching final source.
Metrics read the definitive final package, not intermediate candidates.

| Main five questions | Span recall baseline→R2 | Complete baseline→R2 | File recall baseline→R2 | Relevant occurrence survival |
| --- | ---: | ---: | ---: | ---: |
| Current lexical | .2000→.0500 | 0→0 | .2667→.4667 | 1/10→0/10 |
| Current hybrid | .2000→.2500 | 0→0 | .5333→.8000 | 2/10→3/10 |
| 2,048 lexical | .2000→.2500 | 0→1 | .2000→.5333 | 2/10→2/10 |
| 2,048 hybrid | .3333→.5167 | 1→1 | .6333→.8000 | 4/10→6/10 |

| Exposed positive controls (20) | Span recall baseline→R2 | Complete baseline→R2 | File recall baseline→R2 | Survival |
| --- | ---: | ---: | ---: | ---: |
| Current hybrid | .3750→.5000 | 6→9 | .9500→.9000 | 9/19→10/19 |
| 2,048 hybrid | .6250→.7000 | 11→13 | 1.0000→.9000 | 12/19→14/19 |

At the current cap, controls have six span wins / three losses / fifteen ties
including unknowns; complete coverage has five gains and two losses. At 2,048:
four span wins / two losses / eighteen ties, four complete gains and two losses.
These are paired finite diagnostics, not significance or universal-performance claims.
All four unknown controls retrieve some source in both policies at both caps;
this does not establish feature existence or calibrated answerability.

Main per-question span recall makes the regressions explicit:

| Question | Current lexical baseline→R2 | Current hybrid | 2,048 lexical | 2,048 hybrid |
| --- | ---: | ---: | ---: | ---: |
| Language onboarding | .333→0 | .333→.333 | 0→0 | .333→.333 |
| Tenant/publication authority | 0→.250 | 0→.250 | 0→.250 | 0→.250 |
| Interrupted generation/cache | 0→0 | 0→.667 | 0→0 | .333→.667 |
| Custom hosted model | 0→0 | 0→0 | 0→0 | 0→.333 |
| P-limit durability/rejection | .667→0 | .667→0 | 1→1 | 1→1 |

Only p-limit becomes complete among the main questions, at 2,048. No main Anatomy
question becomes complete. Complete executable definition counts increase in the
controls (.40→1.35 and 1.45→2.70 means), but include irrelevant/test functions and
nested definitions; they are not proof of necessary implementation coverage or
correct executable reasoning. Type declarations also remain in the selected source.

## 8. Candidate survival examples and confirmed limitations

- Authority: the publication helper reference `question-publication.ts:33–39`
  reaches final source in both modes/caps, but three other required source regions
  remain missing. This is partial retrieval, not a tenant-isolation proof.
- Hybrid interruption: `qa/progress.ts:42–56` and `ai/tasks.ts:331–344` overlap
  survives under the current cap; legacy baseline misses both. The terminal stream
  reference remains absent. No generated answer is evaluated.
- Hybrid custom-model at 2,048 newly reaches the `budget.ts:276–284` reference,
  while leaving the other execution spans missing.
- Current p-limit regresses: final R2 source includes `index.js:1–2`, `93–104`,
  `test.js:154–235` and `index.test-d.ts:6–10`; the needed queue/run body is absent.
  Top lexical occurrences have context `index.js:3–91`, too large for the current
  package, while small helper/test declarations win cost-aware selection. Structural
  grouping solves slot fragmentation but not the choice of useful partial bodies.
- Exposed `p-limit-fresh-02/03` lose current-cap spans; `p-limit-fresh-01` loses at
  2,048. `anatomy-fresh-08` (unmanaged publication's early-cache identity) regresses
  from full overlap/complete evidence to zero at both caps. These losses block adoption.
- Gains include current `express-fresh-01/03` and `anatomy-fresh-01/04/07` complete
  proof sets, plus 2,048 `got-fresh-03` and `anatomy-fresh-01/07`. Exact pairs and
  missing/recovered label indices are saved; averages do not hide losses.

No alternative was run. The primary's partial-body/cost-density and scope-taxonomy
limits are now concrete, but a new heuristic chosen to repair these exposed rows
would not establish general acceptance. The observed final-package gains justify
retaining the prototype, not replacing R1 or restoring the failed fragment policy.

## 9. Actual costs, source coverage and performance

Raw tokens below are the code-only estimate. Numbered tokens count the **whole
actual numbered evidence package**, including headers, not just raw numbered lines.
Whole input includes system, question, coverage and wrappers. All are application
heuristics, not provider tokenizer/usage measurements.

| Main set / policy | Raw source token range | Numbered package range | Maximum whole input |
| --- | ---: | ---: | ---: |
| Current lexical baseline / R2 | 384–790 / 140–743 | 607–980 / 234–891 | 3,809 / 3,726 |
| Current hybrid baseline / R2 | 432–807 / 569–693 | 696–1,089 / 847–1,039 | 3,898 / 3,850 |
| 2,048 lexical baseline / R2 | 942–1,649 / 825–1,865 | 1,357–2,176 / 1,067–2,260 | 5,012 / 5,089 |
| 2,048 hybrid baseline / R2 | 1,162–1,853 / 1,521–1,772 | 1,935–2,483 / 2,037–2,254 | 5,292 / 5,083 |

Control maximum whole inputs are 3,893→3,809 currently and 5,272→5,149 at 2,048.
Numbering can exceed a nominal raw package-token target; final full-prompt checks
remain authoritative. **Zero selection-ledger/full-prompt budget violations and
zero source-coordinate violations** in all observations. R2 additionally checks
complete rendered unnumbered cost rather than the baseline's approximate header
token ledger. Neither model capacity nor production evidence defaults increase.

| Set/cap/mode | Unique source bytes baseline→R2 | Median mock DB operations | Median retrieval ms | Median extra passes |
| --- | ---: | ---: | ---: | ---: |
| Main current lexical | 9,806→8,941 | 554→109 | 948→574 | 1→1 |
| Main current hybrid | 10,701→9,500 | 398→166 | 712→703 | 1→1 |
| Main 2,048 lexical | 20,930→23,833 | 540→109 | 927→480 | 2→1 |
| Main 2,048 hybrid | 24,251→25,837 | 394→166 | 691→787 | 1→1 |
| Controls current hybrid | 42,286→37,270 | 171→118.5 | 258→346 | 1→1 |
| Controls 2,048 hybrid | 100,569→96,234 | 182→126 | 249→708 | 1→1 |

Redundant overlapping source bytes are zero for every group. Unique bytes are
deduplicated within a question and summed; this is not a semantic redundancy score.
The control CPU latency regression is significant despite lower query counts:
structural searches and repeated presentation-cost projections are expensive.
No latency improvement is claimed. Largest paired control DB increases are four
operations currently and 46 at 2,048; other pairs often decrease substantially.
The p-limit main pairs add two hybrid operations. No authorization check is dropped
to obtain lower counts.

Workers are process-isolated by corpus/cap/mode/policy, with several ordered questions
per worker and fresh request snapshots. Existing process caches can warm between
questions. Counts/latencies therefore differ from R0's one-question cold workers;
they are matched mock observations, not actual PostgreSQL/production performance.
No additional performance optimization project or sweep was undertaken.

## 10. Freeze disclosure and correctness evidence

`freeze.json` records the evaluated source, adapter and cached-vector hashes.
The final component review found a provenance error in the unselected static-call
branch: it labeled a canonical static-call target `indexed`, which could imply a
stored edge row. A ninth test fails on that claim, then passes after removing it
and explicitly wording the reason as a SemanticFacts target with no stored-edge
claim. This is a **post-freeze metadata invariant correction**, not ranking tuning.

The exact evaluated policy is preserved as `evaluated-hybrid-quality-selection.ts`.
All 136 observations selected zero structural targets, so their scored packages
do not exercise the changed assignment. No new quality comparison is claimed for
the corrected branch. A final inventory records the corrected source separately;
the measured freeze is not overwritten. Independent acceptance is still pending.

Focused tests cover independent overlapping identities, grouped slot use, partial
large definitions, real gap costs, monotonic merge, foreign-hash structural facts,
cancellation/fresh authorization, original-byte source eligibility and static-call
provenance. The initial test harness needed a proper `after` cleanup hook for its
local listener; the corrected suite terminates normally. An optional Python edit
command was unavailable in the sandbox; native PowerShell completed the edit.
Neither incident is counted as product or quality evidence.

After the final code change: typecheck, lint (zero errors / 53 existing warnings),
full 61-command test suite including nine new focused checks, all 330 budgets and
production build pass. The build retains three existing filesystem-tracing warnings.
Ten default-policy service captures still exactly match R1's saved results/prompts/
candidate order/coverage decisions/events/DB counts, proving the unregistered
experiment does not alter the default path. Existing authorization, publication,
citations, streaming, deadline, cache, disabled/enabled semantic and ownership tests
remain in the full suite.

Thirteen ordinary build traces contain zero optional embedding runtime/weights,
quality experiment files or shared offline harnesses. The trace exclusion/checker
now covers TypeScript experiments as well as MJS. Existing parser relocation/asset
checks pass. The experiment freeze includes the new selector and source boundary;
the existing answer-plan inventory already covers the modified source modules.
Final links, whitespace, source/settings preservation and complete review-patch
checks are recorded in `final-ledger.json`.

## 11. Remaining debt and stop decision

The prototype bypasses competing downstream mechanisms, but does not erase them
from production. Small declarations can still outbid necessary large implementation
regions; test scope, imports/comments and partial executable-body structure need
stronger existing-fact grounding. The 16-file admission bound, existing coverage
affiliation and naive focused vocabulary can still miss useful evidence. Structural
expansion has component correctness evidence, not demonstrated sample benefit.
Presentation projections need CPU work before any production consideration.

Retain the offline policy and its reproducibility evidence for review. **Do not
adopt it, increase production budgets, change lexical fallback, promote hybrid,
start answer optimization or begin another stage automatically.** Independent
inputs, broader controls and a separately approved direction are needed before
addressing these limitations. No commit or push is authorized by this stage.

External evidence is under
`C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stager2`:
`contract.json`, `baseline.zip`, `plan.json`, measured/final freezes, 32 job outputs,
`run.mjs`, `score.mjs`, `scores.json`, red/green and validation logs,
`final-ledger.json` and `stager2-changes.patch`. Historical negative results and
existing commands are preserved; only the new focused test is added to the suite.
