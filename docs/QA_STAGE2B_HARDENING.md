# Stage 2B hardening — 2026-12-10

This reviews the complete uncommitted Stage 2 tree on `perf/qa-optimization`
at `7d7eff0`. That tree was copied outside Git before edits, including its new
files and excluding `.claude/settings.local.json`. Stage 2 is preserved; no
commit, push, dependency install, schema change or new parser/agent/RAG feature.
Scope: [Stage 2B spec](specs/qa-stage2b.md).

## Confirmed issues and corrections

1. **Transient fallback could suppress recovery.** A failed source-row read
   could fall back successfully to a model and populate the early model cache;
   the next request then returned that model hit before retrying the shortcut.
   Early model reuse for recognized questions now requires an explicitly stable,
   publication-bound fallback reason. Read/unverified-source failures are not
   admitted there. The evidence-based model cache remains available after normal
   retrieval. Answer-policy version changes invalidate old entries. The test
   reproduces the old failure and verifies that the next request recovers an
   indexed answer with zero provider calls.
2. **A fixed note overstated incompleteness.** Failure of an optimization did
   not justify saying a successful grounded answer “may be partial.” That generic
   note is removed. Specific verified limitations about unavailable resolved
   versions or non-unique indexed matches remain; no new relevance claim is added.
3. **Fresh completion lacked an equivalent caller check.** Cache hits already
   compared final user/org identity; fresh indexed results did not. A small
   shared request-local caller assertion now protects indexed admission,
   cache-hit return and model rechecks. Existing RLS file/analysis/publication
   checks remain in place. Tests reject caller and publication turnover before
   return or admission. No new authorization or database API is introduced.
4. **Citation locations alone could support an inconsistent indexed assertion.**
   A valid file/hash/line could previously render a symbol/import/route even
   when the cited line lacked the asserted name/specifier/method/path. Native
   name/scope metadata now comes from the existing canonical IR conversion seam;
   the renderer checks source anchors and enclosing scope ranges. Import
   specifiers and route method/literal paths also require source anchors. It
   still trusts validated producer semantics and resolution; these guards are
   consistency checks, not a new parser or proof that arbitrary matching text
   is executable syntax. Manifest declarations retain their existing clean
   indexed-record plus verified whole-manifest provenance.

Four isolated regression groups fail against the saved Stage 2 snapshot and
pass after correction: transient recovery, generic fallback note, caller
turnover, and unsupported facts at otherwise-valid citation coordinates.

## Verified requirements left unchanged

The production planner is unchanged. Its LF-normalized SHA-256 is
`35117081d006bc3e232c95befa09dfbaa135eb93151d60f0835067f009475ac5`.
No regex is tuned to the held-out set. Unrecognized wording enters general
retrieval; a failed shortcut does not declare a question unrelated.

Global import checks can reject useful local positive edges, but the response
enumerates applicable relationships. The current projection has global excluded/
skipped counts and unresolved records without a complete scoped omission proof.
In particular, reverse lookup can be incomplete because of other source files.
Relaxing these guards would require a sound per-source/per-target completeness
contract; no such proof is added here. A regression verifies conservative fallback.

Indexed and model responses retain cancellation and the existing NDJSON
verified-completion contract. Indexed answers emit no fake deltas. Existing
stream/deadline/abort tests and Stage 1B cache bounds/isolation tests are rerun.
General retrieval budgets and targeted-pass limits are untouched.

Source hardening can narrow eligibility: e.g. a convention-derived route path
that is not present at its cited declaration has no explicit source anchor in
the current route projection and falls back to general retrieval. Unsupported
scope provenance does likewise. This is correctness hardening, not new routing
coverage or a new interpretation of programming-language syntax.

The old synthetic consumer fixtures omitted import specifiers and used a route
record without a route marker in its source. They now contain matching source
facts; the qualified-symbol positive fixture has an actual enclosing declaration.
Their positive-answer assertions are preserved, alongside negative proof tests.

## Held-out generalization

[qa-routing-heldout.json](../scripts/fixtures/qa-routing-heldout.json) was authored
after freezing the Stage 2 grammar and is separate from the design golden set.
The test asserts the grammar hash. It includes paraphrases, informal/typo wording,
conversation, compounds, unexpected repository questions, unrelated questions,
misleading keywords, Unicode names, case-sensitive paths and future IR consumer
records. It is a locally authored post-design holdout, not an external blind
benchmark or a production accuracy estimate.

| Result | Count |
|---|---:|
| Held-out questions | 38 |
| Verified indexed answers, all zero provider calls | 6 |
| General retrieval reached | 32 |
| Unrecognized questions, all reaching general retrieval | 29 |
| Evaluator-labeled unrelated questions, all reaching general retrieval | 6 |
| Incorrect fast paths | 0/38 |
| Deterministic coverage | 6/38 = 15.8% |

Incorrect fast-path routing and deterministic coverage are different measures.
Fallback is an acceptable outcome for a paraphrase. Unicode/case-sensitive
positive facts remain verified without any new language parser or admission.
The ordinary provider is a local mock, so its answer quality/relevance on
unrelated questions is not graded as if it were a live model.

## Distinct outcomes

| Condition | Behavior/evidence |
|---|---|
| Unrecognized structured intent | `selectedRoute=grounded`, general searching/retrieval remains accessible |
| Recognized intent with missing/ambiguous/incomplete facts | Specific lookup reason, then ordinary retrieval |
| Transient lookup read failure | `lookup-read-failure`; no suppressing early model admission; later retry can recover |
| Insufficient retrieved repository evidence | Successful neutral abstention with `insufficientEvidence=true`, no provider call |
| Read/infrastructure failure in general retrieval | Failed request with retrieval phase; not a successful no-evidence answer |
| Provider failure | Failed request with provider phase; no invalid cache admission |
| Genuinely unrelated question | Evaluator ground truth; the router does not claim to classify unrelatedness from recognition or retrieval misses |

The added `evidenceOutcome` metric records available/insufficient/not-retrieved
separately from routing recognition and request failures. All new telemetry
values are fixed labels or numbers, never raw questions/source/credentials.

## Security and implementation scope

The source reader still uses the caller's RLS client and publication predicates;
hash, line-count, eligibility, citation, file ownership and publication identity
checks remain mandatory. Early entries retain caller/tenant/freeze/input/
annotation/question/configuration/source identity and existing memory/TTL bounds.
The compatibility bridge exports/reuses its existing symbol conversion rather
than splitting future native names inside the renderer. Future canonical IR
providers can supply native names/scopes directly. No new trust is given to
an inferred relationship or a lexical/source anchor alone.

Changed implementation: `lib/analysis/answer-question.ts`,
`lib/ai/deterministic.ts`, `lib/analysis/qa-cache.ts`, and the export of the
existing symbol converter in `lib/ir/convert.ts`. Test changes: held-out data,
`scripts/test-qa-hardening.mjs`, one controlled failure hook in the existing
harness, source-backed positive fixtures, and full-suite script inclusion.
Documentation records the review and the
[Hybrid Graph RAG extension points](HYBRID_GRAPH_RAG_EXTENSION_POINTS.md).

## Final validation and performance

| Command | Result |
|---|---|
| `pnpm typecheck` | PASS, exit 0 |
| `pnpm lint` | PASS, exit 0; 0 errors / 55 existing warnings |
| `pnpm test` | PASS, exit 0; all 54 chained commands; Stage 2B 8/8, Stage 2 15/15, Stage 1B 15/15, parser fixtures 14/14 |
| `pnpm test:budget` | PASS, exit 0; 87 prompt + 51 retrieval + 97 task + 95 edge = 330/330 |
| `pnpm build` | PASS, exit 0; 3 existing parser filesystem tracing warnings |

Existing routing and general-performance comparison scripts ran with five samples
per version against the full saved Stage 2 tree (not merely HEAD/Stage 1B).
All evidence-path/targeted-pass assertions pass. Query counts and provider calls
are unchanged. Routing workload calls remain 3; Stage 1B's earlier count was 6.

| Routing workload median, ms | Stage 2 | Stage 2B | DB operations |
|---|---:|---:|---:|
| Symbol | 37.84 | 39.84 | 13 → 13 |
| File | 25.38 | 20.73 | 13 → 13 |
| Symbol repeat | 19.01 | 17.01 | 12 → 12 |
| Qualified symbol | 17.78 | 19.42 | 12 → 12 |
| First explanation | 194.56 | 163.31 | 54 → 54 |
| Ambiguous lookup | 69.78 | 62.51 | 34 → 34 |
| Complex | 69.73 | 70.14 | 42 → 42 |

The initial parallel general-performance comparison reported cold 177.16 →
221.26 ms, repeat 19.24 → 18.29, warm distinct 67.59 → 66.54, complex
67.39 → 71.48. Because validation and two benchmark workloads overlapped, an
additional idle five-pair control alternated before/after process order:

| Counterbalanced general median, ms | Stage 2 | Stage 2B | DB operations |
|---|---:|---:|---:|
| Cold | 181.43 | 199.31 | 55 → 55 |
| Identical repeat | 17.02 | 17.46 | 12 → 12 |
| Warm distinct | 60.03 | 62.49 | 37 → 37 |
| Complex | 67.44 | 75.31 | 42 → 42 |

The cold control still increases about 18 ms, concentrated in local SDK/mock
generation (median generation span 40.46 → 61.03 ms). The non-structured path
does not invoke the new fact renderer. No extra provider or DB operation is
introduced, but the cause of that timing increase is not fully diagnosed; it is
an explicit performance limitation, not a claimed speedup. These synthetic
small-sample timings do not establish live-model latency or a production SLA.
The large Stage 2 factual-query/provider savings remain intact.

No outstanding test failure or correctness/security blocker remains. Stage 2
with these corrections is ready for user review and a user-authorized commit,
with the documented cold-benchmark caveat. Nothing is committed or pushed.
Final Git state and next task are recorded in [project state](PROJECT_STATE.md).
The next semantic-retrieval stage
can add candidate discovery inside the existing retrieval engine without
changing deterministic routing or creating a competing answer pipeline.

VERDICT: PASS
