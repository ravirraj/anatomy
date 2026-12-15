# Stage 2 — indexed factual Q&A (2026-12-10)

Baseline: `perf/qa-optimization` at `7d7eff0` (Stage 1B). Tracked tree was
clean at start; unrelated `.claude/settings.local.json` is preserved. No commit,
push, dependency install, live database write, schema change, new agent or parser change.
Contract: [Stage 2 spec](specs/qa-stage2.md).

## Existing architecture reused

- [Planner](../lib/ai/planner.ts): the same deterministic planner now exposes
  anchored structured forms. The service calls only its lightweight grammar
  helper; ordinary retrieval still performs the existing full plan once per pass.
- [IR](../lib/ir/types.ts) and [compatibility projection](../lib/ir/convert.ts):
  shared file/symbol/relationship/route/dependency/manifest/entry/coverage records.
  A structural IR view accepts the validated serving projection without another
  index, parser or persistence schema. Existing semantic facts and concept
  retrieval remain available to the unchanged grounded fallback.
- [Serving loader](../lib/analysis/serving.ts) and
  [publication fences](../lib/analysis/question-publication.ts): authorization,
  sealed identity, fresh model annotations and final publication/file checks.
- [Content reader](../lib/content/read.ts),
  [packaging](../lib/ai/packaging.ts) and
  [citation verifier](../lib/ai/citations.ts): only eligible stored source is
  used by the factual path; hash/line identity is checked and the shared
  verifier remains mandatory. Manifest/configuration explanations still use
  the existing packaging/retrieval path.
- [Stage 1B cache](../lib/analysis/qa-cache.ts) and
  [NDJSON transport](../lib/qa/transport.ts): bounded detached early entries,
  source/publication revalidation and the existing verified completion event.

## Supported forms and fallback

| Category | Example | Conditions |
|---|---|---|
| Exact symbol | Where is `AuthService` defined? | Exact qualified name, one declaration; optional exact file qualifier |
| Positive file location | Does file `src/auth-service.ts` exist? | Exact path or unique basename, indexed and eligible verified source |
| Direct file imports | What files does `main.go` directly import? | Explicit indexed import/require/dynamic-import edges only |
| Reverse file imports | Which files import `worker.py`? | Explicit reverse endpoints; no transitive traversal or call edges |
| Declared dependency | What is the declared version of dependency `serde`? | One declaration; optional manifest qualifier; clean manifest and matching verified bytes |
| HTTP routes | List API routes / Which file handles GET /items? | No omitted/withheld route coverage, unique method/pattern records |
| Indexed entry points | List indexed entry points | Resolved indexed targets; declared/inferred identity retained, declarations also cite their manifest |

Grammar is anchored to the whole question and retains identifier/path casing.
Extra explanatory clauses, behavioural/architectural/investigative wording and
misleading keywords do not create a factual fast path. Symbol leaf names are
not guessed from qualified names. Multiple definitions/overloads, missing facts,
duplicate route identities, unresolved/excluded imports, skipped source files,
unresolved entries, partial manifests and failed source/citation checks fall back.
No negative existence or empty-graph absence claim is synthesized.

**Resolved dependency versions are not supported by the current indexed data.**
The [manifest contract](../lib/parser/manifests.ts) explicitly records
declarations, not lockfiles or installed trees. Recognized resolved-version
questions therefore use the grounded pipeline with an explicit limitation note.
No lockfile ingestion, resolution schema or external version inference was added.

Factual output is bounded to 16 facts / 16 source files; larger results fall back
whole, never truncate an allegedly complete list. Manifest records have file-level
provenance, so their verified manifest is cited rather than inventing a precise
field span from a string match. Manifest previews over 250 lines fall back to
preserve the existing citation-source API limit. Only already-stored source is
eligible; absent/quarantined/unreadable content does not gain a bypass.

For fallback answers, a verified fixed note identifies an ambiguous/incomplete
lookup or unavailable resolved versions. This does not add invented repository
facts. Normal grounded explanation and cross-file investigation retain their
existing evidence budgets, ranking, expansions and targeted-pass limits. The
existing planner intent supplies normal/investigation telemetry; no unvalidated
budget reductions or routing model calls were introduced.

## Security, cache and streaming integration

Factual lookup follows ordinary auth, publication pinning and validated serving
load. Its source reader uses the caller's RLS client, analysis/organization/
publication predicates, eligible non-skipped file row and expected hash.
`getFileContent` still verifies content; the fact renderer additionally checks
SHA-256, parser line counts, index/source identity and citation bounds. Final
ownership/hash/eligibility/publication checks precede response/cache admission.

The existing shared citation verifier checks the entire generated body. Facts
remain labeled direct, type-only/dynamic where applicable, declared versus
resolved, and declared versus inferred entries. Unsafe fact values, source
contradictions and unsupported relationships do not become prose guesses.

Early keys include the existing caller/tenant/publication/freeze/input/annotation/
question/provider/model/prompt identity plus `structured-facts-1` and an explicit
`indexed:<kind>` or model source. `stage2-1` invalidates prior retrieval-policy
keys. Legacy model cache scope also includes current configuration/algorithm
identity; legacy analyses have no new deterministic or cross-request fact path.
Tampered citations trigger recomputation/fallback, never serving the poisoned
body. Indexed answers reuse the same 32-entry / 4 MiB / 60-second bounded LRU.

The response retains its shape, with optional `answerSource` and an honest
`structured-lookup` stop reason. Coverage counters stay zero when the coverage
engine did not run. Indexed responses report `indexed repository facts` as
their source, send no simulated deltas, and reach the existing NDJSON complete
event only after verification. Cancellation stops admission and does not call
the provider. Existing streaming/deadline/cancellation code is preserved.

Telemetry adds fixed selected-route/reason/outcome/planning-class values,
routing/factual durations and provider-attempt counts to numeric stage/query/
pass/latency metrics. It does not log question text, identifiers, source,
credentials or headers. Provider counts represent logical generation attempts;
the controlled benchmark separately counts actual local HTTP requests.

## Golden evaluation and regression evidence

The checked-in [28-question golden set](../scripts/fixtures/qa-routing-golden.json)
mixes exact lookups, missing/ambiguous facts and adversarial explanatory keywords.
The additional eight source-backed consumer questions cover every supported
category using IR-shaped Python/Go/Rust records. These are consumer fixtures,
not a claim that any new language parser or admission gate was enabled.

| Measurement | Result |
|---|---:|
| Golden route/fallback decisions | 28/28 expected |
| Golden deterministic answers | 4/4 correct; zero provider calls |
| Additional consumer fact answers | 8/8 correct; zero provider calls |
| Combined deterministic precision | 12/12 = 100% on these fixtures |
| Combined deterministic coverage | 12/36 = 33.3%; real-fixture golden subset 4/28 = 14.3% |
| Incorrect final fast-path routing | 0/36 |

These finite, deliberately selected fixtures do not estimate production routing
accuracy or question distribution. Mock-provider explanatory answer quality was
not graded. Existing grounded retrieval/citation/prompt/evaluation regressions
remain required alongside the new factual checks.

The 15-check routing suite covers all requested categories and ambiguity,
unresolved/call/transitive exclusions, declaration/source contradictions,
missing resolved-version evidence, preview/list bounds, tampered citations,
caller/tenant/publication/eligibility changes, algorithm/source cache separation,
actual NDJSON consumption, cancellation and language-neutral facts. Stage 1B's
15 cache/security checks also continue to pass. Running the new service
regression against an isolated, unchanged Stage 1B archive fails on the first
expected indexed symbol answer; it passes against Stage 2.

## Controlled Stage 1B → Stage 2 measurements

Five fresh-process samples per version/workload; medians in milliseconds.
Uses the same controlled Stage 1B harness: real service/retrieval/packing/
citations/SDK, local HTTP provider (3 ms artificial response delay), and mocked
auth/serving/DB (1 ms per operation). Counts are mock DB operations, not live
SQL measurements. No live provider request or hosted DB mutation was made.

| Mixed workload request | Before ms | After ms | DB operations | Provider calls |
|---|---:|---:|---:|---:|
| Exact symbol, first request | 148.35 | 33.70 | 55 → 13 | 1 → 0 |
| File location | 67.84 | 22.24 | 43 → 13 | 1 → 0 |
| Identical symbol repeat | 19.33 | 19.20 | 12 → 12 | 0 → 0 |
| Qualified symbol | 53.23 | 18.12 | 35 → 12 | 1 → 0 |
| First explanation after facts | 65.53 | 157.76 | 48 → 54 | 1 → 1 |
| Ambiguous definition | 50.23 | 57.83 | 33 → 34 | 1 → 1 |
| Complex investigation | 67.65 | 69.87 | 42 → 42 | 1 → 1 |

Provider requests fall **6 → 3 (50%) across this seven-question workload**.
The first explanation is slower because Stage 2's earlier answers did not warm
the provider client, concept index or broader content cache. The extra six
mock operations are cold concept/content work, not reduced evidence quality.
Warm ambiguous fallback also pays a small extra source-cache miss caused by
the changed preceding workload. Neither regression is hidden as an improvement.

Separate equivalent cold/warm explanation controls investigate that difference:

| Explanation control | Before ms | After ms | DB operations |
|---|---:|---:|---:|
| Both start cold | 148.64 | 156.58 | 55 → 55 |
| Identical repeat | 17.35 | 16.59 | 12 → 12 |
| Warm distinct investigation | 74.20 | 73.04 | 43 → 43 |

Evidence file order and targeted-pass counts agree with Stage 1B for every
fallback/control. The equivalent cold control has about 8 ms additional median
latency (first-routing cost plus timing noise); warm timings are close. No
production SLA, large-publication speedup or statistical generalization is claimed.
The early implementation redundantly ran the full planner at service entry;
measurement exposed that overhead, and the final implementation uses only the
lightweight helper there, reusing the retrieval plan for investigation metadata.

Reproduce with an isolated LF checkout of `7d7eff0` linked to the existing
node_modules, without resetting the current checkout:

```text
node scripts/compare-qa-routing.mjs <stage1b-checkout> 5 mixed
node scripts/compare-qa-routing.mjs <stage1b-checkout> 5 control
pnpm test:qa-routing
pnpm bench:qa-routing
```

## Changed files and final validation

| File | Reason |
|---|---|
| lib/ai/planner.ts | Shared anchored structured grammar and optional plan field |
| lib/ai/deterministic.ts | Language-neutral indexed fact resolution and source-bound rendering |
| lib/analysis/answer-question.ts | Authorized dispatch, shared verification, fallback notes, source-separated caching and metrics |
| lib/analysis/qa-cache.ts | Retrieval/answer algorithm version and explicit source identity |
| app/(workspace)/analyses/[id]/actions.ts | Additive response source and structured stop metadata |
| scripts/fixtures/qa-routing-golden.json | Adversarial real-fixture question expectations |
| scripts/test-qa-routing.mjs | 15 factual/security/transport/consumer regression groups |
| scripts/bench-qa-routing.mjs, scripts/compare-qa-routing.mjs | Controlled baseline and explanation-control measurements |
| package.json | Full-suite inclusion and targeted test/benchmark commands |
| Spec, project state, roadmap, decisions, architecture, features and TODO | Current scope, decisions, evidence and limitations |

Final command outcomes after the last code/test change:

| Check | Result |
|---|---|
| `pnpm typecheck` | PASS, exit 0 |
| `pnpm lint` | PASS, exit 0; 0 errors / 55 existing warnings |
| `pnpm test` | PASS, exit 0; all 53 chained commands, including Stage 2 15/15, Stage 1B 15/15 and fixtures 14/14 |
| `pnpm test:budget` | PASS, exit 0; 87 prompt + 51 retrieval + 97 task + 95 edge = 330/330 |
| `pnpm build` | PASS, exit 0; 3 existing parser filesystem tracing warnings |
| `node scripts/check-links.mjs` | PASS; 387 relative links across 53 Markdown files |
| `git diff --check` | PASS |

No remaining baseline or introduced test failure was observed. Exact Git state
and next task are recorded in [project state](PROJECT_STATE.md).
Initial golden assumptions that class-methods contained import edges were
corrected after reading its actual empty edge index; that fixture properly
falls back. Positive relationship tests use explicit source-backed IR facts.

The required final checks pass; this scoped implementation is suitable
for a user-authorized commit. Remaining limits are strict wording/coverage,
stored-source and managed-publication eligibility, lack of lockfile facts,
bounded factual lists/previews, serving preparation cost and deferred warm-up
for the first subsequent model question. No new language support is claimed.

VERDICT: PASS
