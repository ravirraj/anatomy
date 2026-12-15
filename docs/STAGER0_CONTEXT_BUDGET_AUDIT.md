# Stage R0 — context budget audit

2026-12-13. **The fallback profile and a long system prompt restrict evidence;
more context helps partially, but does not resolve selection.** One offline
comparison is complete. No production changes or further sweep are proposed here.
The smallest tested improvement is the approximately 2,048-token allocation:
hybrid recovers a cache-write implementation span and complete p-limit reference
coverage. Neither mode achieves complete Anatomy reference coverage even at 8,192.
These are evidence metrics, **not improved generated-answer quality**.

## Verified baseline and scope

Git: `feat/hybrid-graph-rag`, `55ed672 test(qa): add frozen paired answer-quality
evaluation`; initially clean under ordinary Git ignore rules. Stage 3D is committed;
its older “uncommitted” handoff notes are historical. Production files still match
the Stage 3D freeze. Read [Stage 3D](STAGE3D_EVALUATION.md), the project instructions,
budget resolution, service, retrieval, coverage merge, renderer and task preflight.
Gravitas policy: compact / dependency / impact / no delegation; diagnostic writes
only. The user request is the governing bounded experiment specification.

Reused all five exposed Stage 3D questions, their pinned reference spans, the
Anatomy `b6fc0be` corpus (165 files / 2,569 chunks), p-limit
`7d14b3f04aa990f621a853e24e2a4b796baf1ec9` (three files / 15 chunks), and compatible
cached CodeRankEmbed vectors. No document or query inference. No new dataset or
independent acceptance claim. Stage 3D's 7.6 lexical / 5.6 hybrid answer scores
remain historical; R0 generates no answers for quality assessment.

Forty process-isolated observations: five questions × two modes × four allocations.
Baseline order reuses the balanced Stage 3D order; allocation order is current,
2,048, 4,096, 8,192. All policies other than the experimental profile/evidence
allocation remain frozen. No rank, fusion, graph, coverage heuristic, prompt,
fixed file/window limit, embedding identity, schema, dependency, cache policy,
authorization or citation contract changes.

## Complete budget calculation

The relevant call chain is:

1. [client.ts](../lib/ai/client.ts) selects `AI_MODEL_QUESTION`, then
   `AI_MODEL_EXPLAIN`, then provider-specific defaults. `AI_BASE_URL` takes priority
   over the OpenRouter fallback endpoint.
2. [budget.ts](../lib/ai/budget.ts) matches both a known model and a trusted host.
   Gemini at `generativelanguage.googleapis.com/v1beta/openai/` has no table entry.
   With neither context/output override set, it receives the unknown-model profile.
3. [retrieval.ts](../lib/ai/retrieval.ts) `computeEvidenceLimits` reserves the
   system prompt, question, fixed framing and any effective packaging costs; it
   intersects token and character allowances with explicit/default evidence caps.
4. [answer-question.ts](../lib/analysis/answer-question.ts) multiplies that initial
   evidence character allowance by .8 and token allowance by .75 for line prefixes.
5. The base and focused retrieval passes share those limits. Source headers,
   packaging and line-1 API appendices enter serving/merge ledgers. The coverage
   loop recomputes the same ceiling; it does not subtract the system a second time
   from an already depleted balance. Defaults remain 16 files, two windows/file,
   one file/directory in the first round, five seeds and at most three extra passes.
6. `formatRetrievedContext` adds headers, original line numbers and applicable API
   appendices. [tasks.ts](../lib/ai/tasks.ts) selects numbered context only when
   the exact final system/user strings pass `evaluatePromptBudget`; otherwise it
   retains unnumbered context. All 40 R0 captures use numbered context. Final
   `assertPromptBudget` checks characters, estimated input and total context load.

Unknown-model capacity reconciles exactly:

| Application allocation | Tokens |
| --- | ---: |
| Operational input | 4,500 |
| Output reserve | 1,500 |
| Safety headroom | 2,192 |
| Total | 8,192 |

Input character ceiling is separately 13,500. Prose estimate is `ceil(chars/3.5)`;
code/user-message estimate is `ceil(chars/3)`. They are heuristics, not tokenizer
measurements. The system is unusually large relative to this fallback profile.
For the language-onboarding question, both modes start with the following ledger:

| Reservation / remaining allowance | Characters | Estimated tokens |
| --- | ---: | ---: |
| Base QUESTION_SYSTEM | 8,452 | 2,415 |
| Question | 207 | 60 (prose reservation) |
| Fixed framing | 1,500 | 500 |
| Packaging in this corpus/run | 0 | 0 |
| Reserved subtotal | 10,159 | 2,975 |
| Remaining before character/token intersection | 3,341 | 1,525 |
| Default evidence target after intersection | 3,341 | 1,114 |
| Service's .8 / .75 selection caps | 2,672 | 835 |

`1,114 = ceil(3,341/3)` and `835 = floor(1,114*.75)`.
Across questions this is **2,646–2,702 characters / 827–844 ledger tokens**.
That figure is an unnumbered **package selection cap**, including approximate
header/API costs, not an observed count of raw source tokens. Stage 3D's shorthand
“raw evidence allocation” should not be read as actual raw-source usage.

Actual final lexical language prompt reconciles independently:

| Actual payload component | Characters | Estimated tokens |
| --- | ---: | ---: |
| System, including numbering instruction | 8,613 | 2,461 |
| Raw source including inter-window separators | 2,370 | 790 |
| Headers/other evidence framing | 249 | — |
| Original line prefixes | 320 | — |
| Final numbered evidence package | 2,939 | 980 |
| Other user content: question, wrappers, coverage and answer instructions | 1,104 | 368 marginal |
| Whole user message | 4,043 | 1,348 |
| Total system + user | 12,656 | 3,809 |

`3,809 + 1,500 + 2,192 + 691 unused input = 8,192`.
Character slack is 844. Component estimates use ceiling operations; “marginal”
is the whole-user estimate minus its evidence estimate, so the total adds exactly.
The final user text has no prior chat history or full-repository summary. Structural
metadata here consists of the coverage block, source headers and occasional API
surface. Repository facts used internally for discovery are not all sent to the model.

### Conservative and duplicated reservations

- The principal restriction is the unknown-model fallback **combined with** 8,452
  system characters. The system alone uses 62.6% of the fallback character ceiling.
  Its many grounding/citation/onboarding rules are actual payload, not phantom cost.
  R0 does not determine which instructions can safely be shortened.
- The character ceiling binds before the 4,500-token operational target: mixed
  prose/code estimation leaves 1,525 token headroom but only 3,341 characters.
- Fixed framing and numbering reserves overlap actual framing but are not proven
  duplicate charges: numbering and coverage genuinely cost space. In the example,
  fixed 1,500 characters exceed actual non-evidence user content by 396, while the
  additional numbering system instruction costs 161 characters / 46 tokens.
  Final baseline input has 602–1,084 estimated tokens unused across all ten prompts.
  These margins are conservative; removing them without exact final accounting
  would not be justified by this experiment.
- Output is reserved once. The task target is 3,500, but the dispatched maximum
  is `min(profile.maxOutputTokens, task target) = 1,500`. `reasoning_effort: low`
  adds no separate application reasoning reserve. Provider-side thinking usage
  is unmeasured and may consume the completion allocation.
- Token target, character target and context-load checks are intersections/checks,
  not three additive deductions. Repeated preflight checks do not reserve again.
- There is a **conditional packaging double reservation** in the code: effective
  packaging is deducted when calculating available evidence, then included in the
  package ledger. Explicit smaller evidence caps can mask its effect. All 40
  observations have zero packaging characters, so this cannot explain R0/3D.
  API appendices are deliberately charged when rendered; their cost is not a
  second independent system-prompt reserve.
- Window-token ledgers estimate headers as path-prose tokens plus 15, while final
  prompt estimation counts the full header/hash at code density. Thus an 835-token
  ledger cap can render an 873-token unnumbered package. Final exact-string
  preflight, not the nominal evidence ledger alone, establishes prompt validity.

## Documented versus configured model limits

Safe allowlisted inspection confirms the configured model remains
`gemini-3.5-flash`, endpoint `https://generativelanguage.googleapis.com/v1beta/openai/`,
with no context/output override. No credentials are read into this report.

Google's current [Gemini API model documentation](https://aistudio.google.com/docs/models/gemini-3.5-flash)
lists 1,048,576 input tokens and 65,536 output tokens. It also says the deprecated
identifier now routes to Gemini 3.6 Flash. These are provider documentation limits,
not Anatomy safeguards or evidence of the immutable backend that answered Stage 3D.
The [OpenAI compatibility documentation](https://aistudio.google.com/docs/openai)
confirms the configured endpoint pattern. Documentation was read on 2026-12-13;
no model-list, token-count, generation or embedding API request was made.

For the three larger offline configurations, explicitly set **only in isolated
workers** a conservative 32,768 context / 1,500 output profile, below the documented
capabilities. Existing profile arithmetic yields 4,915 safety tokens, 26,353
operational input tokens and 79,059 input characters. Its maximum observed prompt
is 12,081 estimated input tokens; `12,081+1,500+4,915=18,496 < 32,768`.
The profile is a defensible test envelope, not an invented provider model entry or
claim of account-level availability. R0 leaves the production fallback untouched.

Unknown hosted/local models must continue to fall back safely. A separately
approved correction should remain host/model specific or use explicit validated
operator limits, rather than inferring capacity from a model's name. Neither a
Gemini-specific assumption nor this diagnostic profile belongs on arbitrary local
models. No model-name migration or limit increase is applied.

## Single controlled offline comparison

Existing service, retrieval, admission, coverage merge, prompt renderer and task
preflight execute over mock auth/serving/DB. An external Node load hook changes
only the service's two evidence cap expressions for nonbaseline cases and inserts
read-only captures plus a local `deps.complete` callback. Prompt text is unchanged.
The callback captures the **actual selected final system/user strings** after
preflight and returns one synthetic citation solely to let existing checks finish.
That string is not a generated answer and is never scored. `fetch` is blocked;
the harness's local mock HTTP listener receives zero requests. Cached top-40
cosine ranks feed unchanged production semantic admission, exactly as in Stage 3D.

All ten current-allocation system/user payloads match their Stage 3D API payloads
**byte for byte**. Frozen source/instrumentation hashes and corpus source digests
pass before/after. Exact selected numbered evidence, window counts, paths, hashes,
source text and line coordinates are checked. Labels are used only after retrieval.

The 2,048/4,096/8,192 targets are **unnumbered evidence-package ledger tokens** with
three characters/token, including headers/API costs, not total context windows or
guaranteed raw source amounts. Only the baseline applies the production .8/.75
shrink; larger workers set explicit replacement evidence caps and use the wider
profile to accommodate actual numbering and full-prompt overhead. There is no
new selection algorithm. Actual source amounts below make underfilling explicit.

File recall is relevant-file Recall@10; span recall means any overlap with each
labeled source span. Complete coverage requires every byte of every reference
span. Means are across the same five unique questions; no repeat is included.

| Target | Mode | File recall | Span recall | Complete questions | Relevant top-40 occurrences surviving |
| --- | --- | ---: | ---: | ---: | ---: |
| Current | Lexical | .2667 | .2000 | 0/5 | 1/10 |
| Current | Hybrid | .5333 | .2000 | 0/5 | 2/10 |
| 2,048 | Lexical | .2000 | .2000 | 0/5 | 2/10 |
| 2,048 | Hybrid | .6333 | .3333 | 1/5 | 4/10 |
| 4,096 | Lexical | .4667 | .2667 | 0/5 | 3/10 |
| 4,096 | Hybrid | .6333 | .3333 | 1/5 | 4/10 |
| 8,192 | Lexical | .4333 | .3833 | 0/5 | 3/10 |
| 8,192 | Hybrid | .7667 | .4000 | 1/5 | 4/10 |

Occurrence denominator is the ten relevant cached top-40 semantic occurrences
across questions, for both modes. Survival requires the labeled fragment of that
occurrence to reach final source, not just another part of the same file/chunk.

### Actual final prompt amounts

Ranges are minimum–maximum across questions. Raw/numbered source counts include
inter-window separators; numbered source excludes headers/API appendices. Total
input includes the full selected system and user messages. Every system uses
8,613 characters / 2,461 prose-estimated tokens. Other user content adds 348–379
marginal estimated tokens, varying with question/coverage.

| Target / mode | Raw source tokens | Numbered source tokens | Whole input tokens | Headers/API/packaging characters |
| --- | ---: | ---: | ---: | ---: |
| Current lexical | 385–790 | 464–897 | 3,416–3,809 | 249–827 |
| Current hybrid | 433–808 | 480–1,015 | 3,536–3,898 | 220–648 |
| 2,048 lexical | 944–1,650 | 1,140–1,819 | 4,166–5,012 | 650–1,951 |
| 2,048 hybrid | 1,164–1,854 | 1,261–2,303 | 4,773–5,292 | 542–2,021 |
| 4,096 lexical | 944–3,738 | 1,140–4,158 | 4,166–7,293 | 650–5,227 |
| 4,096 hybrid | 2,002–3,533 | 2,163–3,946 | 6,279–7,336 | 541–4,387 |
| 8,192 lexical | 944–7,168 | 1,140–8,241 | 4,166–12,081 | 650–7,513 |
| 8,192 hybrid | 2,654–6,420 | 3,290–7,125 | 6,279–11,695 | 541–11,695 |

Packaging is zero throughout; the last column contains actual headers and API
appendices. Large appendices, including many exported declarations under line-1
windows, can consume substantial budget without expanding executable source.
No exact provider tokenizer, message-envelope tokens or provider usage telemetry
is available; these are the application's estimates, checked with its safeguards.

### Unique source, cost and latency

Source coverage is UTF-8 bytes summed across five questions, deduplicated within
each question. “Outside labels” does not prove semantic irrelevance: references
are a limited proof set. Redundant bytes mean exact overlapping source bytes,
not conceptual duplication, repeated boilerplate or API-summary repetition.

| Target / mode | Unique bytes | Outside-label bytes | Redundant bytes | Median retrieval ms | Median mock DB operations |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current lexical | 9,806 | 8,641 | 0 | 1,110 | 648 |
| Current hybrid | 10,701 | 10,180 | 0 | 839 | 468 |
| 2,048 lexical | 20,930 | 20,228 | 0 | 1,147 | 665 |
| 2,048 hybrid | 24,251 | 22,808 | 0 | 847 | 468 |
| 4,096 lexical | 39,618 | 38,749 | 0 | 1,208 | 648 |
| 4,096 hybrid | 42,737 | 41,294 | 0 | 876 | 449 |
| 8,192 lexical | 83,110 | 81,434 | 0 | 1,243 | 665 |
| 8,192 hybrid | 76,191 | 74,174 | 0 | 797 | 332 |

All 40 observations: **zero prompt/selection-ledger budget violations, zero
source-coordinate violations, zero external requests, zero model/embedding calls,
zero actual PostgreSQL operations**. Per-table mock counts are saved. Some query
counts fall because different windows and coverage states stop drilling sooner;
this is not measured real-database acceleration. Every answer worker is cold and
process-isolated; cached cosine computation is recorded separately. One observation
per cell/question, sequential increasing allocation order, and validation jobs
overlapping part of the run mean latency is diagnostic, not a controlled benchmark.
Larger prompts would cost more generation input/attention if dispatched; R0 has
no measured provider cost, latency or answer-quality benefit.

## Candidate survival and remaining bottlenecks

On Anatomy alone, span recall is lexical/hybrid .0833/.0833 currently,
.0000/.1667 at 2,048, .0833/.1667 at 4,096 and .2292/.2500 at 8,192.
**Complete Anatomy coverage remains 0/4 in every configuration/mode.** Gains are
not monotonic: changing fit decisions can replace an earlier useful window.

Measured recovered implementation evidence:

- At 2,048, hybrid retains `lib/ai/tasks.ts:331–344` overlap (generation verification
  and cache write), absent at baseline. P-limit's missing API-region overlap
  `index.js:61–88` appears in both modes; only hybrid covers the entire proof set.
- At 8,192, hybrid additionally reaches `lib/parser/dispatch.ts:130–141` overlap;
  it still misses the parser-entry reference. Lexical newly reaches the language
  registry, publication helper and stream-finalization references, while losing
  its original parser-entry evidence. Overlap is not complete proof of the flow.
- Hybrid security still has zero labeled span recall at 8,192. Caller/publication
  candidates reach ordering, but do not survive in the final package. Both modes
  still miss all three custom-model execution reference spans at 8,192, despite
  ordered candidates and recorded `budget-does-not-fit` events. Related types,
  early branches, unrelated windows and appendices use the allocation instead.
- Hybrid interruption at 8,192 retains 15 files / 16 windows but misses the
  stream-consumer reference and the terminal stream branch. Across its base and
  focused passes, traces include 108 file-cap and 44 per-file-window-cap candidate
  rejections, alongside 67 budget-fit rejections. These counts include unrelated
  and repeated candidates; a rejection in one pass is not proof it determines
  the final state. No cap was raised to test a counterfactual.
- A stronger capacity counterexample is lexical p-limit: at 8,192 it leaves
  **21,094 evidence characters unused**, yet serves `index.js:1–31` and `79–104`,
  missing the intervening proof bytes. Its merged/ordered candidates contain
  those same extents; padding expands only within already-fetched bounds.
  The file has its two allowed windows, but traces do **not** show a relevant
  third-window cap rejection here. This is bounded candidate/window construction
  and no useful drill candidate, not evidence that more tokens alone can recover
  the gap. Hybrid p-limit is already complete at 2,048 and underfills larger caps.

Thus fixed limits and bounded extents remain operative even with profile headroom,
but R0 cannot attribute every missing span specifically to a file/window cap.
Coverage affiliation, quality floors, atomic cores and order/fit competition are
also visible. Larger source amounts overwhelmingly fall outside the pinned labels:
at 8,192 only 1,676 lexical / 2,017 hybrid unique bytes overlap them. Exact redundant
source remains zero; “mostly extra context” must not be mislabeled byte duplication.

## Answers to the diagnostic questions and next change

1. **Cause:** unknown-model safeguards plus long actual instructions, character
   density and secondary framing/numbering margins. Conditional packaging double
   reservation is real but inactive here. No doubled output/reasoning reservation.
2. **Complete coverage:** rises only from 0/5 to 1/5 for hybrid, entirely p-limit;
   no broad Anatomy completeness recovery.
3. **Hybrid benefit:** slightly greater total span improvement (+.2000 versus
   +.1833 lexical), more file recall and one complete question. Not a general
   superiority or generated-answer claim.
4. **Still missing:** yes, especially security and custom-model implementation.
5. **Mostly irrelevant/redundant?:** mostly outside the labels; no exact redundant
   source bytes. Semantic irrelevance and conceptual repetition are not fully judged.
6. **Smallest useful tested allocation:** 2,048, with hybrid interruption recovery
   and complete p-limit coverage. Lexical Anatomy regresses there; not a universal win.
7. **Dominant remaining problem:** selection is still decisive, shown by missing
   implementation under larger caps and lexical p-limit's large unused allocation.
   Small fallback capacity contributes, but is not a sufficient explanation.

For **separate approval**, recommend a narrowly scoped budget correction: validated
operator context/output settings for a documented provider/model, and one explicit
approximately 2,048 unnumbered evidence-package target with exact numbered/full
prompt preflight. The tested conservative 32,768/1,500 profile is sufficient for
that envelope; it is not a recommendation to fill the advertised million-token
window. Preserve unknown-model fallbacks and hosted/local portability. An env-only
context increase by itself is not identical to this experiment: production derives
its evidence allowance dynamically and still applies .8/.75.

Do not adopt 4,096/8,192 by default: their extra Anatomy overlap does not produce
complete proof sets and mostly expands unlabeled material. Any selection correction
needs its own scope and independent evaluation. No prompt shortening, cap lifting,
architecture refactor, model migration or follow-up sweep is undertaken in R0.

## Evidence, validation and limitations

External artifacts are under this chat's `stager0` directory:
`C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stager0`.
`contract.json` records policy/scope; `freeze.json` pins source and the capture
script; `audit.mjs` runs the single comparison; forty JSON/log pairs contain actual
selected prompts, source windows, survival traces and per-table metrics;
`analyze.mjs`, `summary.json` and `analysis.log` verify baseline equivalence and
aggregate results. The runner refuses an existing contract to prevent accidental
sweeps. Reanalysis of saved outputs performs no retrieval or generation.
Instrumentation stays external; no evaluation code enters app packaging.

Applicable gates after the diagnostic script was fixed in place: full `npm run test`,
`typecheck`, `lint` (zero errors / 53 existing warnings) and `test:budget` (330 checks)
pass. Build, all 536 relative links across 80 markdown files, frozen production
hashes, preserved local-settings hash and whitespace checks also pass. No production defect implementation changed,
so there is no old-implementation failing-test claim. The executable audit checks
actual source/prompt invariants instead of synthetic answer quality.

Limits: five exposed agent-authored questions, broad/nonexhaustive references,
partial old corpus snapshots, mock auth/serving/DB, cached semantic discovery,
heuristic token counts, no exact provider revision, no live account capability
verification, no generated-answer comparison and no independent acceptance.
Provider documentation is current, not proof of Stage 3D's historic routing.
No external generation/embedding calls, document reembedding, production defaults,
local settings changes, commits or pushes. **Stop rule reached: comparison complete.**
