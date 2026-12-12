# Stage 3C.2 — occurrence allocation and retrieval simplification

2026-12-12. **Reject the tested policies and retain committed Stage 3C.1.**
Two occurrence-allocation policies regress the separate development set. A simpler
direct-first schedule lowers development query counts, but loses an existing
Anatomy evidence span on the exposed Stage 3C.1 set. The stop rule was reached;
no additional heuristics, larger caps or ranking sweep were attempted.

## 1. Verified baseline and scope

Git: `feat/hybrid-graph-rag`, HEAD `2cb33b6` —
`fix(retrieval): preserve fusion ranks and enforce evidence budgets`.
Preceding commits: `23f70a7`, `f2916ca`, `e357004`, `b6fc0be`.
Initial tree unchanged except ignored local settings. That file is preserved.
Stage 3C.1's old uncommitted statements are historical; the Git commit supersedes
them. No commit or push is performed in this stage.

Applied Gravitas policy: deep planning / dependency context / impact verification /
no delegation. Read the required project documents, prior report/ablations/traces,
current fusion/serving/coverage/source-reader contracts and installed tracing guide.
Approved scope is [the experiment spec](specs/embeddings-stage3c2.md).

All snapshots, candidate sources, frozen hashes, detailed metrics, traces and logs
are in the [external evidence directory](C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stage3c2).
Names below refer to that directory. `baseline.zip`/`baseline` preserve HEAD;
`variants/D`, `E`, `F` preserve rejected code. They are outside the application,
lint discovery and runtime bundle. No rejected implementation is shipped.

## 2. Why the previous distinct-occurrence experiment failed

Inspected Stage 3C.1 variant K against H, its builder and saved candidate-survival
traces, rather than interpreting the previous aggregate result as a general
rejection of occurrence identity. K let padded lexical windows vote for each
overlapping semantic occurrence, discarded overlapping non-protected lexical
candidates, and kept existing breadth/per-file allocation. Semantic overlap could
still form connected groups. It was not complete separation of identity and
presentation, nor a marginal-cost evidence allocator.

For `express-dev-02`, K first serves `request.js:30–91` and `16–16`.
The semantic rank-1 region `132–180` has become fused rank 9 and is rejected at
the two-window cap. H groups the file differently and serves `132–180`.
In `anatomy-dev-03`, K first serves `provider.ts:15–15`; the useful rank-1
`41–54` region is fused third, then rejected for budget after other files consume
the envelope. H serves that region first. Later passes do not restore it.
`prior-diagnosis.json` retains the full relevant stage sequences.

Confirmed causes: overlap-vote ranking distortion, per-file caps, breadth/packing
order and subsequent budget competition. Extra headers/small fragments increase
cost but are not a sufficient explanation: the decisive traces explicitly show
cap/budget rejection after poor allocation. Coverage also fails to repair losses.
The previous K metadata policy identifier still says k=60; it is a historical
variant, not the current k=10 control. No new RRF parameter sweep was run.

## 3. Separate development set and bounded alternatives

Ten new agent-authored development questions: Anatomy four, each smaller corpus
two. Questions cover prompt headroom, numeric signed-zero serialization, rerun
publication, terminal-stream handling, microtask scheduling, execution counts,
media parsing, weak/strong key storage and IPv6 options. They are source/byte/hash
pinned before scoring in `development-data`. They are not blind acceptance.
The narrow small corpora necessarily share some source regions with old tests;
new wording does not establish independent source coverage.

All document vectors are reused from the verified Stage 3C.1 pool. Exactly ten
new query inputs are embedded with the installed official FP32 provider; zero
document inferences. Corpus/model-space digests are checked. No full Anatomy
indexing, export, quantization, GPU or storage matrix was repeated.

Controls: committed Stage 3C.1 hybrid, semantic-only B and lexical/graph A.
Cached evaluations use actual top-40 cosine candidates, verified source admission
and production retrieval modules under mock DB transport. Semantic-only is the
existing evaluator-only whole-line serving control, not a second production engine.

Only three alternatives were tried:

- **D:** exact-extent occurrence candidates for both lexical and semantic cores;
  k=10 equal RRF votes only for equivalent extents; explicit anchors protected.
  Direct candidates bypass destructive preallocation merging. Fully covered
  candidates are skipped; partial overlap is retained and measured. Existing
  breadth, graph, per-file, padding and coverage policies remain.
- **E:** the same independent candidates with alternating semantic/lexical ranks,
  admitted through the existing exact-cost envelope. No corpus-specific weights.
- **F:** after D/E regress, a standalone simplification of the committed policy:
  direct fused rank order before file/directory breadth and graph/context slots.
  It does not combine either rejected occurrence policy. Existing bounded graph
  expansion and merged-core representation remain.

D/E retain hashes, physical core bounds, source/provenance and semantic declaration
references where available; canonical channel ranks are attached for diagnosis.
They do not claim optimal marginal-cost packing. Compacting lexical context and
equating only exact extents are explicit experimental trade-offs. No post-selection
presentation-merging subsystem was added after the policies failed; that would be
another unmeasured combination beyond the stop rule.

## 4. Controlled development results

Final-loop any-overlap span recall (complete coverage in parentheses):

| Method | p-limit | Express | Got | Anatomy |
| --- | ---: | ---: | ---: | ---: |
| Committed hybrid | 1 (1) | .5 (.5) | 1 (1) | .5 (0) |
| Semantic-only B | 1 (1) | .5 (.5) | 1 (1) | .375 (0) |
| Lexical/graph A | 0 (0) | 0 (0) | .5 (.5) | .5 (.5) |
| D independent RRF | 1 (1) | 0 (0) | .5 (.5) | .375 (0) |
| E interleaving | 1 (1) | .5 (.5) | .5 (.5) | .375 (0) |
| F direct-first | 1 (1) | .5 (.5) | 1 (1) | .5 (0) |

Initial and final-loop span/complete aggregates are identical for these ten
questions; coverage does not repair the failures. All hybrid variants and semantic
control have file Recall@10 of 1 on these development positives; the lexical control
has lower file recall. File recall therefore conceals the hybrid losses. Anatomy
lexical complete coverage is .5 while all hybrid variants remain at zero.

Final-loop label precision, in p-limit/Express/Got/Anatomy order:
committed `.3333/.05/.0940/.0528`; D `.25/0/.0333/.0491`;
E `.25/.0417/.0417/.0521`; F `.3333/.05/.0940/.0563`.
This measures overlap with limited labels, not the value of all unlabeled evidence.

The raw top-40 semantic cohort contains 3/2/2/6 relevant occurrences across the
four corpora. Their labeled fragments survive final evidence 3/1/2/4 times in the
committed policy, 3/0/1/2 in D, 3/1/1/2 in E, and 3/1/2/3 in F. Survival of a
semantic cohort does not measure lexical-only evidence; separate span labels do.

`development-*.json`, their trace directories and `results-summary.json` contain
per-question initial/final metrics, bytes, estimated tokens, query counts and times.

## 5. New occurrence failures and coverage findings

D fixes the isolated identity defect but not allocation. The synthetic
`occurrence-regression.mjs` requires independently selectable lexical 30–40 and
semantic 100–110/170–180 regions in one file. It fails against committed fusion and
passes D. Red/green logs are preserved externally because D itself is rejected.
Passing a component invariant is not sufficient retrieval acceptance.

In new Got question 01, D admits `weakable-map.ts:1–5` and `5–8` before the
relevant `10–16` region. The two slots are spent on class-prefix/constructor
fragments; the enclosing class 1–33 is also a lower-ranked candidate. Final source
contains the wrong two slices even though the right file and relevant occurrence
are found. In Express question 02, `utils.js:265–269` and `80–86` occupy both
slots before the useful `87–118` parser region. E fixes that Express case but
not the Got failure.

The rerun question needs two regions. D's useful `16–22` occurrence is fused
fifth but scheduled at serving position 57 behind breadth/extras; only `24–30`
survives finally. The committed wider window intersects both labels. Complete
coverage remains zero, including in the retained control. Existing affiliation,
overlap rejection and coverage replacement do not rescue these cases.

Thus identity preservation alone is insufficient. Early small occurrences can
consume limited presentation slots, while compacting lexical candidates removes
context that previously contained a needed region. Partial redundancy exists but
is not the sole bottleneck. No cap increase or new replacement heuristic follows.

## 6. Freeze and exposed regression results

F preserves development recall/complete coverage and reduces some DB costs, so
`candidate-freeze.json` records its hashes before exposed replay. No further policy
changes or combinations were made after replay. D/E were not promoted to acceptance.
Existing 22, 70 and Stage 3C.1 24 are all explicitly **exposed regression sets**.

| Exposed set / corpus | Committed span → F | Committed complete → F |
| --- | ---: | ---: |
| 24 / p-limit | 1 → 1 | 1 → 1 |
| 24 / Express | .5 → .5 | .5 → .5 |
| 24 / Got | .75 → .75 | .75 → .75 |
| 24 / Anatomy | .4375 → .3125 | .25 → .25 |
| 70 / p-limit | 1 → 1 | 1 → 1 |
| 70 / Express | .625 → .625 | .625 → .625 |
| 70 / Got | .5556 → .5556 | .3889 → .3889 |
| 70 / Anatomy | .0625 → .1875 | 0 → .0625 |

F loses `anatomy-fresh-04`'s cache-access span. That question has no relevant
top-40 semantic occurrence, so a semantic-cohort survival metric alone would miss
the regression. F improves exposed-24 Anatomy file Recall@10 from .9375 to 1
while losing source evidence. The 70-set file measure improves .4375 → .6875.
Neither improvement justifies the span regression elsewhere.

The old 22-set has file labels only. With graph enabled, F's Recall@10 changes
from .85/.50 to .90/.55 on its historical development/held-out portions; those
names do not make the portions blind. Its old held-out MRR changes .4283 → .4226.
No source-span metric is invented for this file-only set. Full reports are retained.

**F is rejected for adoption despite a cost benefit and some exposed gains.**
The final `policy-freeze.json` selects the committed implementation, with current
production hashes, before any externally supplied acceptance scoring. No such
independent scoring has yet occurred. Production retrieval remains byte-for-byte
at `2cb33b6`; retained-policy quality is unchanged, not a new recovery result.

## 7. Exact costs, redundancy and evaluation integrity

All methods use the same pinned corpus and corrected 8192-character / 2730-token
estimated serving envelope, ten files and two windows per file. Packaging, headers
and enriched appendices remain included. No final source-coordinate or budget
violation occurs in development or the exposed 24/70 comparisons. The invalid
over-cap runs from prior stages are not substituted for committed controls.

Development maximum rendered characters, p-limit/Express/Got/Anatomy:
committed `8161/8190/8190/8183`; D `5450/5094/7806/8170`;
E `5450/5066/8017/8186`; F `8161/8190/8190/8190`.
Estimated-token maxima are respectively `2664/2534/2529/2631`,
`1700/1463/2302/2603`, `1700/1453/2430/2538`, `2664/2534/2471/2557`.
Some failed policies underfill the envelope because window/file choices are already
spent. More budget would not establish that their selection policy is sound.

Mean unique source bytes in that order: committed `7621/6957/5391.5/7073.5`;
D `4364/2193/4830.5/6450`; E `4364/2541/4987.5/6454.5`;
F `7621/6956.5/5439/6920.75`. D/E repeat 3 source bytes across the two p-limit
questions and 201 across Got; retained/F repeat zero. These are UTF-8 source
interval bytes including physical terminators, separate from normalized rendered
characters and header/appendix bytes. Full per-query ledgers are in the JSON.

Scoring adds unique/redundant source coverage and relevant occurrence survival.
A relevant occurrence survives only if its **labeled fragment** reaches served
bytes, not merely an unrelated portion of the same chunk. Complete occurrence
coverage is measured separately. The added counters were finalized from saved
verified final-coordinate traces, without another policy sweep or inference;
`occurrenceMetricRevision` records that step. Existing quality scores are unchanged.
Source-coordinate mismatches remain invalid and cannot gain credit by reconstruction.

Any-overlap recall is not byte recall or answer correctness. Complete evidence is
the stronger continuous-label-coverage metric. No answer generation is scored.

## 8. Database overhead and latency

Added per-table deltas to the existing offline harness; no production cache or
authorization shortcut. On the exposed Anatomy 24-set, Stage 3C old policy's final
median is 333 calls in this replay versus the earlier 331 measurement; committed
Stage 3C.1 is 441. Mode order/global payload-cache warmth can affect payload reads
and timings; this is not a controlled deployed latency benchmark.

Initial retrieval is cheaper in the newer policy (155 → 123 median calls), while
final-loop counts rise. Median pass count falls from 2 to 1, so the increase cannot
be explained simply as more passes. File-row checks dominate: across nine Anatomy
queries, final old/new counts are 3049/3067 `files`, 24/18 `symbols`, 78/54 `edges`,
39/27 each manifests/dependencies/config-reference reads. Several questions improve
while others worsen: question 01 files 211 → 417; question 06 257 → 451; question
02 305 → 143. The median shift is not a 33% increase for every question.

`readWindow` snapshots exact `(file, hash, start, end)` ranges; different candidate
ranges re-enter `getFileLines`. `loadSource` resolves the caller-visible pinned
file before/after content use. Cached payload bytes therefore do not remove repeated
file authorization/state checks. Semantic admission caches verified sources per
request, so admission does not embed every pass or reload every occurrence's bytes.
Packaging reads remain per focused pass, while files/symbols/routes use the existing
request snapshot. The measured dominant cost is candidate-range/source validation
fanout, especially in focused retrieval, not repeated model loading.

Development final-loop median queries (p-limit/Express/Got/Anatomy):
committed `38/76/129/437`; D `40/67/139/217`; E `40/65/179/257`;
F `38/76/121/328`. Median milliseconds: committed `56.7/110.6/190.5/696.7`;
D `64.9/100.2/195.0/363.8`; E `63.1/89.1/267.1/487.5`;
F `69.2/118.2/178.8/525.5`. These small local observations include instrumentation.

F's cost benefit is not consistent across exposed data: Anatomy 24 median calls
441 → 298, but Anatomy 70 392 → 408 and latency 608.8 → 704.1 ms. No broad
overhead improvement or source-validation-cache change is adopted. Reusing full
verified source views safely would need its own authorization/publication/failure
proof; skipping these checks merely to lower counters is not acceptable.

## 9. Independent acceptance and unfamiliar input

**Independent acceptance is pending.** No previously unseen, externally authored,
source-pinned dataset for these frozen revisions was supplied. Existing local
22/70/24 and golden regressions are already exposed. The ten new development
questions were agent-authored, not a substitute independent holdout. No large new
benchmark was manufactured after the results were seen.

The [question preparation tool](../scripts/prepare-hybrid-quality-questions.mjs)
accepts arbitrary unfamiliar question prose, optional source-line labels and safe
trace IDs. This is offline input structure, not a production question grammar.
Example user file:

```json
{
  "authorship": "User-authored after Stage 3C.2 freeze",
  "questions": [{
    "id": "user-01",
    "corpus": "anatomy",
    "q": "Your unfamiliar question in your own words",
    "evidence": [{"path": "lib/example.ts", "startLine": 10, "endLine": 20}]
  }]
}
```

Replace the illustrative path/range with real source from the pinned corpus.
Omit evidence to inspect retrieval without making a scored positive claim.
Supported corpus IDs are `anatomy`, `p-limit`, `express`, `got`. Labels are checked
against exact bytes and kept outside production. The tool checks model-space and
source identities, reuses compatible vectors, embeds only missing query inputs,
and verifies frozen hashes before/after preparation. Local inference is explicit.

From the repository, with task artifacts available:

```powershell
$artifacts = 'C:\Users\thorfinn\.codex\visualizations\2026\12\12\01a2694e-1c33-77c2-aca8-e3aa2204fd9b'
$questionFile = 'C:\path\questions.json'
$pinned = 'C:\path\pinned-questions'
$freeze = "$artifacts\stage3c2\policy-freeze.json"
$env:EMBEDDING_LOCAL_ACCEPTANCE = 'true'
node scripts/prepare-hybrid-quality-questions.mjs "$artifacts\stage3c1\data" $questionFile $pinned --freeze=$freeze
node scripts/eval-hybrid-quality.mjs $pinned 'C:\path\results.json' --labels=$pinned --freeze=$freeze --modes=A,A-loop,B,C,C-loop
```

Evaluation also enforces the freeze against the evaluated source root before and
after scoring; incomplete reports are marked `completed:false`. Query IDs cannot
escape the trace directory. Supplying labels does not confer blind independence
automatically: authorship, exposure and freeze chronology must still be recorded.
No externally supplied acceptance result is claimed in this report.

## 10. Verification and preserved contracts

Required package scripts run through the existing `npm.cmd` installation because
the earlier pnpm wrapper tried dependency reconciliation. No dependency or lockfile
change. Typecheck, lint, full tests, 330 budget checks and build pass. Lint has zero
errors / 53 existing warnings. Eight focused hybrid-quality tests pass, including
new overlapping UTF-8 coverage/coordinate rejection and unfamiliar-input/freeze
checks. The latter use supplied synthetic cached vectors, not native inference.
They test real input/output behavior, safe IDs, stale freezes and invalid labels.

Actual task-owned PostgreSQL checks pass again: lifecycle/security 15, recovery 4,
hybrid authorization 4. `actual-hybrid.json/.log` exercises the retained production
coverage loop with actual official FP32 indexing/query embeddings and pgvector/RLS
through the existing SQL test adapter. Initial small index embeds 15 units; identical
reimport reuses all 15 with zero inference. One query embedding/search is reused
through coverage. Source-coordinate assertions and final full-envelope caps pass
with zero violations. Concurrency, cancellation recovery, graph traversal,
publication turnover and exclusive native ownership pass. The small actual hybrid
span/complete result remains .5833/.5833 versus lexical .4167/.3333; it is not a
new full-corpus quality result or hosted/live-answer acceptance.

Four disabled performance and seven routing cases match committed evidence,
passes, DB/provider counts and routing/cache behavior. Factual routes retain zero
generation. Thirteen ordinary build traces contain zero optional native/model
assets and zero quality labels/helpers. New files match the existing narrow trace
exclusions; no Next configuration change is needed.

Production `lib`, app, schema/migrations, indexing jobs, parser/AST/IR/SemanticFacts,
deterministic grammar, default-disabled semantic activation, authorization,
tenant/project/publication isolation, hashes/citations, remote permission,
cancellation, fallback and provider/resource ownership are unchanged. No future
language admission or persistent answer cache is added. The isolated container is
restored to its initial stopped state and the inference lock is absent after close.
Final hashes, gate results, diff checks and artifact details are in `final-ledger.json`.

## 11. Recommendation, remaining limits and handoff

**Adopt:** offline diagnostic metrics, supplied-question preparation/freeze checks
and associated tests/documentation, subject to user review.
**Reject:** D/E for development regressions; F for inconsistent exposed quality and
cost results. **Retain:** committed Stage 3C.1 production retrieval. No quality
promotion or default enablement is justified, and the occurrence-recovery objective
has not been achieved. This is a completed bounded experiment with a negative result.

Semantic-only is a useful simpler research control and is strongest on the old
Anatomy 24-set, but does not consistently beat the committed policy on the new
development set. A production switch to it is not justified here. Neither RRF nor
graph expansion is forced into an alleged success.

Specific remaining question: can an allocator choose an enclosing declaration
versus several short prefix/core occurrences using marginal verified coverage and
presentation cost, without consuming both file slots before complementary lexical
evidence? That question needs a newly approved small experiment and independently
authored acceptance, rather than another heuristic selected on these exposed rows.
Coverage replacements, occurrence identity, contextual information and cost still
interact. Full-source request reuse is a separate correctness/performance proof.

**Commit-readiness:** the evaluation/documentation checkpoint is reviewable with
passing required checks; no production allocation change is recommended. Independent
quality acceptance remains pending. No automatic commit/push. The complete review
patch is `stage3c2-changes.patch`; local settings are excluded and preserved.
