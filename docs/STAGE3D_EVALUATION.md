# Stage 3D — real-world Q&A quality evaluation

2026-12-12. **Recommendation: keep hybrid retrieval experimental.**
Twelve authorized real Gemini requests completed across five unfamiliar exploratory
questions and one repeated pair. In same-agent source review, lexical scores average
7.6/10 versus hybrid 5.6/10 on the five unique questions. Hybrid has two material
unsupported explanations; lexical has none in this sample. Both modes leave most
Anatomy questions substantively incomplete. These observations do not establish
independent quality acceptance or authenticated application performance.

## 1. Verified frozen baseline

Branch `feat/hybrid-graph-rag`, HEAD `c3c2f9c`, committed Stage 3C.2 tooling.
Production retrieval remains the accepted partial engineering checkpoint `2cb33b6`.
Read Stage 3C/3C.1/3C.2 reports, project documents, existing answer/evidence evaluators,
source/citation/coverage contracts and frozen-input tooling. Gravitas policy:
deep / dependency / impact / no delegation. [Approved spec](specs/embeddings-stage3d.md).

No `lib`, app, schema, prompt, deterministic grammar, ranking, selection, budget,
embedding model, provider ownership, default activation or lockfile change. The
new behavior is opt-in evaluation tooling and tests. Local settings are preserved.
Earlier project-state uncommitted statements are historical; actual Git supersedes
them. No commit, push or publication is performed in this stage.

The [external evidence directory](C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stage3d)
contains `baseline.zip`, safe configuration/capability metadata, prepared vectors,
the frozen plan, exact model payloads and answers, anonymized judging packet,
source annotations, ratings, paired analysis and validation logs. Names below are
relative to that directory. No credentials or HTTP authorization headers are saved.

`answers-r1/policy-freeze.json` hashes fifteen production files, including retrieval,
generation, prompts, planner, citation-serving inputs and source/publication checks,
plus the evaluation instrumentation. Hashes are checked before/after execution.
Every paired request has identical system instructions, model parameters and
computed evidence caps. No policy or prompt was tuned after viewing results.

## 2. Capabilities: what actually ran

| Capability | Stage 3D status |
| --- | --- |
| Actual configured answer API | **Yes: 12 requests, all HTTP 200, accepted final answers** |
| Existing Q&A service and prompt/citation path | Yes, through an opt-in controlled harness |
| Authenticated browser/application Q&A | Not established; no browser session supplied |
| Actual PostgreSQL/pgvector during these pairs | **No** |
| Auth and DB transport | Explicit mocks, with fixed managed-publication identity |
| Hybrid discovery | Cached compatible exact top-40 vectors/ranks; real production admission/fusion/coverage |
| Live query embeddings/vector RPCs during answers | Zero |
| Mock answer generation in quality results | **None** |
| Independent human/blind judging | Not available |

The configured Supabase endpoint is local `127.0.0.1:54321`; a credential-free TCP
probe found it unreachable. A local port 3000 was listening, but an unauthenticated
dashboard HEAD returned 404. That does not prove the identity or complete health of
the listening application. No authenticated session, current live publication or
compatible ready live index was verified. Current local semantic Q&A and embedding
mode are disabled, and the query factory is not configured. No settings were enabled
globally and no account or database infrastructure was changed.

Do not call these pairs live PostgreSQL retrieval or authenticated app acceptance.
They are **actual answer generation using the existing service over frozen corpus
data and controlled mock boundaries**. Prior Stage 3C.2 actual SQL/FP32 acceptance
remains historical infrastructure evidence, not a new Stage 3D quality measurement.
Those expensive indexing/SQL/runtime experiments were not repeated.

## 3. Corpus snapshots and coverage

| Corpus | Repository revision | Indexed material |
| --- | --- | --- |
| Anatomy | `b6fc0be` | 165 files / 2569 nonblank chunks under `lib/`, `app/`, `components/`, `hooks/` |
| p-limit | `7d14b3f04aa990f621a853e24e2a4b796baf1ec9` | Three admitted source/test files / 15 nonblank chunks |

These are existing compatible corpus snapshots, not newly indexed current HEAD.
Anatomy excludes docs, migrations, root configuration and tests outside those
prefixes. P-limit does not include dependency internals, README/package metadata
or the whole upstream checkout. Unknown-feature and deployment conclusions must
be scoped accordingly. Every reference label names an included source file.

Corpus SHA256/source digests and physical coordinates are verified. Mock publication
IDs are fixed and identical within pairs; recorded original repository revisions
remain distinct from that simulated managed-publication identity. This is not a
claim of live publication attestation or RLS execution.

All document vectors are reused. Preparation performs exactly six local FP32 query
inferences and zero document inferences; subsequent reference pinning reuses those
queries with zero inference. No full Anatomy reembedding, native matrix or new model.
The source/model-space identity is retained in `data/question-provenance.json` and
the frozen plan. Native preparation closes cleanly; no inference lock remains.

## 4. Questions and independence

Five unique natural questions, with no exact filename or identifier in their prose:

1. Onboarding, repository-to-facts flow and adding a real language implementation.
2. Organization switches, tenant authorization and replaced publications during Q&A.
3. Provisional streamed text, failure/cancellation, completed answers and cache writes.
4. Changing a hosted model, input/output limits and unestablished deployment details.
5. P-limit as a durable/cancelable job queue versus concurrency control, and task rejection.

Together these cover architecture, feature work, cross-file reasoning, auth/database
boundaries, state, recovery, concurrency, configuration, limitations, ambiguity and
nonexistent functionality. Question 1 is repeated once for fresh-generation latency
variability. Additional factual controls are separate from answer-quality averages.

The questions and source references are agent-authored exploratory inputs, not an
external user dataset. Existing 22/70/24 and Stage 3C.2 development questions were
not used as independent acceptance data. No externally authored unfamiliar set was
supplied. **Independent acceptance remains pending.** Preparation's legacy `heldout`
split field denotes frozen input format only; it does not confer blind independence.

References were pinned before reading answer bodies. They represent one explicit
proof set, not exhaustive equivalent evidence. Some broad source ranges require
more than a minimal answer; these labels can undercredit alternative valid source
locations. Judging checks actual code and claims separately from overlap metrics.

## 5. Execution and judging methodology

Each request uses a new worker process and isolated in-memory answer caches, with
the same repository revision, modeled publication, question, roles/SemanticFacts,
model, prompt, output limits and citation requirements. Hybrid toggles only the
worker's semantic activation and supplies cached compatible candidates through a
clearly marked transport boundary; production admission/ranking/serving still run.
No external semantic provider or native query owner is invoked during the answers.

Order alternates A/B and B/A. A final repeat pair is predeclared; it is not a failed
request retry. All twelve answers have `cached:false`. Repeat results are fresh
generation, not warm answer-cache results. No actual warm-cache provider comparison
was measured. Provider pacing is outside request latency and does not change the
45-second generation deadline or retry policy. Each worker permits at most one
external generation request; the plan permits twelve total.

Exact SDK model messages and parameters are saved locally, excluding credentials
and headers. Actual prompt headers, source hashes, bounds and text are matched
against the recorded final windows. This verifies **all** supplied source windows,
not merely that a reconstructed subset appears in the prompt. Expected evidence,
rubrics, categories and reference facts are absent from worker/model inputs.

Judging uses factual correctness 0–4, completeness 0–3, citation/grounding 0–2,
clarity/appropriate uncertainty 0–1. `judge-packet.json` randomizes identifiers/order
and hides mode labels; `judge-map.json` is joined after ratings are written.
The same GPT-6-based Codex coding agent authored and reviewed the questions. Its
exact evaluator model snapshot is not exposed by this session; there is no independent human or
separate judge-model result. No additional judge API request was made.

Material unsupported/fabricated claims veto grounded success regardless of total.
Unsupported claims, contradictions, invented features, missing essentials and
citation-support issues are recorded in `ratings.json`. Usefulness/success is
annotated separately. A 7/10 consisting of true related facts and an honest evidence
limitation does **not** mean the developer's substantive question was answered.

## 6. Actual generation configuration

Configured endpoint: `generativelanguage.googleapis.com/v1beta/openai/`.
Requested model: **`gemini-3.5-flash`**, an environment-specified name; the resolved
server model revision was not captured. It must not be advertised as a verified
immutable provider snapshot. Every actual request uses:

```json
{"reasoning_effort":"low","max_completion_tokens":1500,"temperature":0,"stream":true}
```

The unchanged application uses its conservative custom-model fallback profile:
8192 context tokens, 1500 output tokens, 4500 operational input tokens, 2192 safety
headroom and 13500 input characters. These are application safeguards, not a claim
about the provider's advertised capacity. Effective tracing is off (no tracing key);
the evaluation harness also keeps tracing off. No artifacts are uploaded.

User explicitly confirmed the key is free-tier-only and authorized at most six
matched pairs. Billing restrictions were not independently inspected or changed.
Exactly twelve actual transmissions occurred; no provider/quota failures or model
retries. The first harness preflight failed before generation (zero transmissions)
because a publication module loaded before the mock boundary. Its output is retained
under `answers`; the load-order correction is explicitly revision
`r1-import-boundary`, separately frozen under `answers-r1`. No production fix occurred.

## 7. Lexical versus hybrid answer quality

Unique questions only; the repeated pair is excluded from averages:

| Question | Lexical | Hybrid | Main finding |
| --- | ---: | ---: | --- |
| Language implementation | 8 | 7 | Different partial evidence; neither identifies the actual language-stage registration seam |
| Tenant/publication security | 7 | 4 | Lexical admits missing evidence; hybrid overstates FK metadata and cache-path checks |
| Interrupted streaming/cache | 7 | 3 | Lexical admits missing evidence; hybrid generalizes an early-cache catch to generation failure |
| Custom hosted model | 7 | 6 | Hybrid gets profile types/constants, but misses configuration execution and conflates headroom contexts |
| P-limit durability/rejection | 9 | 8 | Both useful; lexical covers pending clearQueue distinction, with a weak implementation citation |
| **Mean** | **7.6** | **5.6** | Exploratory same-agent rubric, not calibrated accuracy |

Both modes have one substantively useful/grounded answer out of five under this
review, with noted citation/uncertainty limitations. All four Anatomy questions
remain incomplete in both modes. Narrow truthful but irrelevant facts can retain
factual/citation points; completeness and the separate success judgment matter.
No quality improvement is demonstrated.

## 8. Paired wins, ties and losses

Hybrid: **0 wins / 0 ties / 5 losses** across unique questions. Including the one
predeclared repeat: **0 / 0 / 6**. The repeated language pair again scores 8 versus
7, but is not an additional independent question. Several differences are only one
ordinal point and depend on the reviewer; there is no statistical significance
claim or basis for concluding lexical always wins on arbitrary repositories.

The two material failures are more consequential than the small score differences.
Both are hybrid answers with valid physical citations and misleading interpretations.

## 9. Citation correctness and unsupported claims

All twelve final answers pass the existing production citation verifier. An offline
audit additionally verifies **64/64 returned citation ranges inside the exact source
windows supplied to the model**, with matching source hashes. Zero nonexistent
paths, out-of-range locations or rejected final citations in the generation sample.

That is location correctness, not entailment. Six answer instances (including the
repeat) have at least one weak/misapplied claim-support citation in the source review:
UI data types used as proof of parsing flow; database FK descriptors used as access
authorization; an early cache-hit branch treated as fresh-generation behavior;
profile type declarations treated as runtime selection; and a type-test call used
as implementation support for synchronous queue clearing.

Material hybrid failures:

- **Security answer:** relationship FKs do not establish caller/session/RLS access
  authorization. Cited `answer-question.ts:86–98` is inside the early-cache hit
  branch, not the claimed post-generation path. Actual caller checks and fresh
  rechecks are elsewhere in the indexed source.
- **Interruption answer:** claims generation failure/abort evicts early answers and
  returns `undefined`. The cited 109–114 catch handles early cache validation.
  Fresh generated bodies are verified before `tasks.ts:344` cache write; the outer
  service failure path returns a failed result. This is a material control-flow error.

No nonexistent API or storage mechanism is invented in the p-limit answers. The
important failures here are unsupported runtime guarantees and control-flow scope,
not fabricated identifier names. Two material-veto answers remain unsuccessful.

## 10. Unknown and ambiguous questions

Both p-limit answers decline to establish durable storage or individual running-task
cancellation from the snippets, and explain rejection/continued queue progress.
The hybrid opening is overly absolute about cancellation and omits pending clearing;
lexical distinguishes `clearQueue`, though its cited type test does not prove the
implementation. No durable queue, restart recovery or cancellation-token feature
is invented. Dependency internals and excluded docs remain outside the proof scope.

For custom deployment, both answers explicitly limit what the snippets establish.
Lexical states missing AI evidence is not proof the whole repository lacks that
functionality. Neither asks a clarification question. The sample therefore shows
some useful scoped uncertainty, not calibrated abstention or reliable ambiguity
resolution. Semantic nearest neighbors are not treated as existence proof by the
evaluation. No refusal gate or grammar change was added.

The auxiliary `Where is pLimit defined?` lookup is ambiguous in this corpus and
correctly falls back (`no-unique-match`). Its zero-generation guard blocks a new
provider transmission; the plan's global `completed:false` reflects that auxiliary
control, while all six generation pairs completed. A separate **local-only**
`Where is file index.js?` control returns indexed facts with 13 mock DB queries,
zero provider calls and no external requests. It is a deterministic regression,
not mock answer-quality scoring or authenticated application acceptance.

## 11. Representative successes and failures

P-limit is the useful success: the response follows local queue admission, result
adoption, rejection handling, `next()` and capacity release, without inventing durable
storage. Its answer is more useful than its incomplete all-label coverage alone
would suggest; the missing API-region implementation citation is still recorded.

Language onboarding is partially useful: lexical correctly explains selection,
`runSelection` and the semantic envelope; hybrid explains nullable adapter registry
fields. Neither supplies the indexed dispatch-stage contract actually needed for
the proposed contribution. Both acknowledge missing evidence rather than invent a
concrete parser implementation. The responses are not accepted as complete guidance.

Security and interruption are failures despite plausible prose and valid source
locations. Their citations point to real code, but the code's role or branch is
misidentified. The exact answers, source windows, references and reviewer notes
remain available for independent rejudging; short excerpts alone are not the evidence.

## 12. Retrieval versus generation attribution

All essential labeled source exists in the admitted corpus. None of the scored
required-source failures is silently blamed on a whole-repository index that was
never present. However, actual deployment settings and dependency internals are
unindexed and cannot support global deployment/feature claims.

| Failure | Observed candidate/evidence path | Attribution |
| --- | --- | --- |
| Language contribution | Parser/dispatch lexical candidates are discovered, costed and rejected; hybrid retains registry/UI regions | Evidence allocation, lost complementary lexical context |
| Security | Caller region is semantic rank 12 and admitted, then absent from final source; related cache/FK snippets remain | Allocation plus overinterpretation/citation support failure |
| Interrupted answers | Stream consumer appears at semantic ranks 9/40; generation/cache region at rank 1 is discovered, including in focused retrieval, but not retained in final main package | Allocation/coverage affiliation plus incorrect cache-branch reasoning |
| Custom model | Execution branches at semantic ranks 3/5/6 are admitted and rejected; only type/constants survive | Partial evidence, allocation and a minor fallback/verified-headroom conflation |
| P-limit limitation | Execution/rejection survives; full API region at rank 10 does not | Mostly sufficient task flow, missing API evidence; no invented durable feature |

Initial and final main-package labeled span metrics are unchanged in this sample.
A focused retrieval's `served` event does not mean its evidence was adopted by the
coverage loop or sent to the model. Attribution uses the definitive model payload,
not an intermediate trace. No answer failure is automatically labeled retrieval-only.
The local context is sufficient to avoid some overgeneralizations, but insufficient
to answer the whole security/streaming question. Both problems need attention.

## 13. Evidence metrics versus correctness

Five unique questions, final actual model source:

| Metric | Lexical | Hybrid |
| --- | ---: | ---: |
| Macro File Recall@10 | .2667 | .5333 |
| Macro any-overlap source-span recall | .20 | .20 |
| Complete all-reference coverage | 0 | 0 |
| Label-based precision | .20 | .1667 |
| Relevant semantic labeled-fragment survival | 1/10 | 2/10 |
| Material unsupported answers | 0/5 | 2/5 |
| Substantively useful/grounded answers, reviewer judgment | 1/5 | 1/5 |

The raw semantic occurrence cohort is a diagnostic control for both modes; it is
not a production semantic-only Q&A mode. No second production engine is created.
Old fixed-8192 offline semantic-only packing is not used as an unfair comparison
against the smaller application/model budget in this stage.

Hybrid retrieves more labeled filenames but supplies no additional labeled span
recall overall. It improves related evidence in some questions without improving
the final answer, and introduces misleading interpretations in two. Label overlap
does not establish sufficient evidence, while valid alternative evidence outside
the explicit label set can still support a true claim. This small sample cannot
establish a statistical recall/correctness correlation.

## 14. Latency, costs, calls and resources

Unique-question medians; instrumented production service with mock auth/DB and real API:

| Measurement | Lexical | Hybrid |
| --- | ---: | ---: |
| Request total | 6.689 s | 6.137 s |
| First response token from request start | 5.299 s | 4.721 s |
| Retrieval | 1.207 s | .854 s |
| Generation | 5.323 s | 5.233 s |
| Mock DB operations | 648 | 468 |
| Actual DB/vector RPCs | 0 | 0 |
| Actual query embedding calls during answers | 0 | 0 |
| Generation calls per answer | 1 | 1 |

Per question lexical/hybrid request seconds: language 13.35/6.31; security 9.26/8.76;
interruption 6.69/6.14; custom model 4.87/4.93; p-limit 3.81/6.13.
Hybrid adds about 2.32 seconds on p-limit without an answer-quality benefit.
The language repeat is 7.08/7.28 seconds; first-token 5.730/5.741 seconds. Variation
from the first pair is not attributed to a verified provider cold-start cause.
This is a tiny repeat sample, not a stable latency estimate or significance test.

Payload-cache warmth, mock operation scheduling and eager corpus/vector loading
make these unsuitable as deployed app/SQL latency estimates. Cached ranking time
is recorded separately, not mislabeled live embedding/search latency. Local native
cold/warm query inference is not measured during answers. Streaming production
telemetry does not expose token usage here; actual generation token counts are
**unavailable**, not replaced by heuristic estimates.

Maximum actual evidence characters/estimated code tokens: lexical 2939/980,
hybrid 3265/1089. Dynamic retrieval allocation is 2646–2702 characters and
827–844 serving tokens, after the existing 20%/25% reservation for line prefixes.
Final numbered source is checked against the original model-derived evidence
envelope, roughly 3308–3378 characters / 1103–1126 tokens, and the full prompt
against 13500 characters / 4500 estimated input tokens. No caps were increased;
all twelve complete prompts pass. Numbering reserve explains why final context
can exceed the smaller raw allocation without exceeding the evidence envelope.

Answer-worker end RSS reaches 372396032 bytes for lexical and 370339840 for hybrid
on unique questions. Peak RSS is recorded per process in kilobytes, around 225096–
486592 KB across the run, including eager vectors/corpus/SemanticFacts. This is not
native-model or authenticated production-app memory. No native model session runs
inside answer workers. All caches in the paired sample are fresh; no warm answer
cache comparison is presented as new generation.

## 15. Practical manual workflow

1. In a working authenticated application, select a completed analysis in the
   correct organization. Record repository revision and current publication. Confirm
   the intended source is actually indexed; formal labels can be added later.
2. Compare two identically configured app instances or sequential controlled runs:
   A with `EMBEDDING_QUERY_ENABLED=false`, B explicitly enabled only for the test
   process. B needs a compatible complete index, query factory and supported local
   ownership topology. Follow [Stage 3C setup](STAGE3C_IMPLEMENTATION.md) and the
   [ownership contract](EMBEDDINGS_OWNERSHIP.md). Do not enable a default globally.
3. Ask the same unfamiliar prose in the existing question UI, same model, same
   publication. Do not rewrite it into a factual template. No source labels are
   required before asking. Alternate which mode goes first.
4. Open citations in the existing source pane. Check source hash, physical range
   and whether the cited statements actually support the answer. Distinguish
   type metadata, cache-hit branches and the runtime path being asked about.
5. Record 4/3/2/1 scores plus material unsupported claims, missing essentials and
   usefulness. Prefer a second human who did not know the mode. Keep references
   and rubrics outside the question sent to the model.
6. Inspect existing NDJSON final-result `cached`/`answerSource` and retrieval
   metadata plus `[Q&A Metrics]` server output. Associate one request at a time by
   analysis and timestamp. Exclude a cache hit from fresh-generation averages;
   record repeated-query/cache behavior separately. Do not infer actual token
   usage or missing timings when the existing transport does not expose them.

This stage adds no endpoint or UI toggle. The current local backend/session setup
must be repaired by its operator before claiming authenticated application results.
The CLI alternative exercises the service with explicitly mock auth/DB, not a
replacement claim of end-to-end app acceptance.

For unfamiliar offline input, reuse Stage 3C.2
[preparation/freeze tooling](STAGE3C2_IMPLEMENTATION.md#9-independent-acceptance-and-unfamiliar-input).
The new [answer runner](../scripts/hybrid-quality-answers.mjs) supports safe `plan`,
opt-in `run`, anonymized `judge`, and annotated `summarize`. `--help` describes the
contract. A new actual run needs fresh explicit cost authorization; the twelve
requests authorized here are exhausted. Credentials stay in the existing environment.
Neither freezing nor an authorization flag independently verifies provider billing.

## 16. Validation and operational notes

Typecheck, lint, full test suite, all 330 budget checks and production build pass
through existing `npm.cmd` scripts; no dependency installation. Lint has zero errors
and 53 existing warnings. New tooling tests validate denial without authorization,
balanced order, separate jobs, omission of labels, stale-freeze rejection and the
material-fabrication veto. Synthetic records test plumbing only; no mock answer is
included in the quality scores. Existing factual, citation, source, publication,
hybrid and resource regressions remain in the full suite.

Thirteen build traces contain zero optional native/model assets and zero newly
named hybrid-quality runners/question fixtures. Two traces still include older
shared test helpers (`qa-performance-harness` / `embedding-lexical-evaluation`);
do not infer blanket exclusion of every testing script from the narrower check.
No production tracing configuration was changed in this frozen evaluation stage.

Automatic approval review rejected a proposed additional configured-worker factual
command after the twelve-request cap, citing the possibility of another provider
call. The command did not run. A safer default local-only factual regression then
passed, with zero local-provider calls as well as zero external calls. No extra
permission, provider request or cap bypass was used. This is separate from the
successful authorized generation sample and the unavailable authenticated app run.

## 17. Remaining limits and Stage 4 priorities

Small, same-agent authored/judged, partially blinded exploratory sample; no
independent human acceptance. Five unique questions, one repository subset plus a
small library, one requested model alias and no verified server revision. No live
auth/SQL/vector search, billing inspection, real query-embedding latency, production
resource guarantee or calibrated unknown-feature rejection. References are not
exhaustive, and some score differences are subjective. Full prompt/citation/source
evidence is retained for independent rejudging.

Stage 4 should first establish authenticated, publication/index-matched application
evaluation with unfamiliar externally authored questions. Then investigate both
essential multi-file evidence allocation and reasoning over source roles/branches:
cache-hit code and FK type descriptors cannot substitute for fresh-generation or
authorization guarantees. Physical citation validation is necessary but insufficient.
Do not automatically respond by tuning RRF, increasing budgets, changing prompts
against this set, or switching models. A separately identified revision needs its
own independent evaluation.

## 18. Quality acceptance verdict

**Keep hybrid retrieval experimental.** Actual generation ran, but it demonstrated
no quality improvement in this exploratory sample. Neither mode is broadly accepted
for unfamiliar Anatomy questions; most substantive requests remain incomplete.
Independent and authenticated end-to-end acceptance are still pending.

The evaluation tooling/report is reviewable with passing local checks; production
ranking, prompts, grammar, budgets, defaults and resource/security contracts remain
unchanged. Final hashes, request accounting, source/prompt audits, test results and
review patch are recorded in `final-ledger.json` and `stage3d-changes.patch`.
No automatic commit, push, publication or semantic default enablement.
