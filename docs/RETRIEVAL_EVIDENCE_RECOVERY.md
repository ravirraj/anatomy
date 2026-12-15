# Real retrieval evidence recovery — 2026-12-13

Focused correctness fix over verified branch `feat/hybrid-graph-rag`, HEAD
`76d1721`. No commits or pushes. The five pre-existing provider-recovery document
changes were preserved. Stage 4 remains stopped.

## Result and scope

The actual sealed p-limit publication at revision
`a8a6fbec4e0e866d6d779b10889bb4f5567e70eb` now retains all five required executable
regions through discovery, allocation, coverage refinement and final numbered
rendering. This is retrieval acceptance, not a new generated-answer evaluation.
The existing early-cache retrieval version is bumped to prevent the prior insufficient
answer from masking the corrected pipeline; the generation cache already keys its
actual evidence payload. Neither cache was cleared or written in the real replay.
The application container still runs its earlier image: the changed source was
loaded only into an isolated diagnostic process under /tmp for the read-only
replay. No app recreation or authenticated generation attempt occurred.

Question: How does p-limit schedule queued tasks, enforce the concurrency limit,
and continue processing when a task rejects?

## Root cause to correction

| Confirmed cause | Scoped correction |
|---|---|
| Admitted parameter concurrency retained only its line; core scheduling names were not lexical query hits | Resolve its explicit SemanticFacts owner, corroborate smallest physical executable containment, validate bytes/hash/coordinates, retain bounded implementation context |
| File and directory breadth placed score-22 helper before score-104 implementation in the same file | Allow verified owner cores to cross weaker evidence; preserve explicit/fusion precedence and ordinary breadth |
| Enriched API text arrived after allocation, and final overflow popped array tail | Load existing enriched rows before admission; charge all live appendices in every fit path; evict by retained priority |
| Source-only estimates missed full hash headers and citation prefixes | Share conservative numbered rendering costs between base allocation and iterative merging; unchanged caps |
| Existing early answer cache could mask the packing correction | Bump the existing retrieval cache version; regress old-key misses without deleting entries or writing data |
| Bare test.js and *.test-d.ts escaped support penalties | Small filename classification correction; tests stay eligible and explicit test questions still retrieve them |
| Vocabulary coverage was described as behavioral proof | Diagnostic reasons now state vocabulary-only evidence; behavioral coverage and its synthesis verified mapping remain a separately documented limitation below |

## Regression and executable owners

The maintained public-source fixture contains the exact imported revision,
question, source text, physical hashes and SemanticFacts. Expected regions exist
only in regression data, never production policy. The maintained regression fails
on HEAD before the fix: required implementation does not survive final packaging.
A separate real-database baseline replay reproduces the original four files and
3294 source characters. The fixture transport is explicitly simulated and is not
presented as an authenticated application run.

Owner resolution preserves the original parameter reason and match ID. For the
admitted concurrency declaration at line 3 it resolves pLimit (3–131); the bounded
core is 3–68, ending at an indexed child boundary. It does not expand every
parameter to the whole 129-line function. The policy is at most 80 physical lines
and 2400 source characters, taking a complete child boundary when available.
For the separate concurrency parameter at line 144 it resolves the small
validateConcurrency function (144–148). Original source and publication access
remain in the existing verified content service; selection rechecks source access.

Explicit nearest ownership must agree with the unique smallest containing
executable definition. Cross-context, equal/overlapping ambiguous definitions,
wrong physical coordinates, changed hashes, cycles, absent ownership and unknown
callable intermediaries fall back to prior behavior. Function/method/constructor
facts and explicitly callable value declarations use existing neutral contracts.
No parser, IR, schema or embedding-index changes.

### Initial ranked candidates — before

| Rank | Original match | Candidate | Score | Core / owner |
|---:|---|---|---:|---|
| 1 | symbol "testClearQueueRejects" (const) matches token "rejects" | test.js:182–222 | 107 | 197–197 |
| 2 | indexed declaration "concurrency" (parameter) matches token "concurrency" | index.js:1–28 | 100 | 3–3 |
| 3 | indexed declaration "concurrency" (parameter) matches token "concurrency" | index.js:129–148 | 100 | 144–144 |
| 4 | symbol "validateConcurrency" (function) matches token "concurrency" | index.js:129–148 | 95 | 144–148 |
| 5 | symbol "limitWithRejectOnClear" (const) matches token "rejects" | index.test-d.ts:1–30 | 89 | 5–5 |
| 6 | symbol "limitFunction" (function) matches token "limit" (generic verb only, demoted) | index.js:118–148 | 75 | 133–142 |
| 7 | symbol "limit" (const) matches token "limit" (generic verb only, demoted) | index.test-d.ts:1–29 | 75 | 4–4 |

### Initial ranked candidates — after

| Rank | Original match | Candidate | Score | Core / owner |
|---:|---|---|---:|---|
| 1 | indexed declaration "concurrency" (parameter) matches token "concurrency" | index.js:1–68 | 100 | 3–68 / pLimit |
| 2 | indexed declaration "concurrency" (parameter) matches token "concurrency" | index.js:129–148 | 100 | 144–148 / validateConcurrency |
| 3 | symbol "validateConcurrency" (function) matches token "concurrency" | index.js:129–148 | 95 | 144–148 |
| 4 | symbol "testClearQueueRejects" (const) matches token "rejects" | test.js:182–222 | 107 | 197–197 |
| 5 | symbol "limitFunction" (function) matches token "limit" (generic verb only, demoted) | index.js:118–148 | 75 | 133–142 |
| 6 | symbol "limitWithRejectOnClear" (const) matches token "rejects" | index.test-d.ts:1–30 | 89 | 5–5 |
| 7 | symbol "limit" (const) matches token "limit" (generic verb only, demoted) | index.test-d.ts:1–29 | 75 | 4–4 |

### Merged candidates — before

| Rank | Candidate | Raw / effective score | Required core |
|---:|---|---:|---|
| 1 | test.js:182–222 | 107 / 107 | 197–197 |
| 2 | index.js:1–45 | 104 / 104 | 3–3 |
| 3 | index.js:118–148 | 116 / 116 | 133–148 |
| 4 | index.test-d.ts:1–30 | 97 / 97 | 4–5 |
| 5 | benchmark.js:1–45 | 37 / 37 | 1–20 |
| 6 | scripts/benchmarker.js:1–45 | 22 / 22 | —–— |

### Merged candidates — after

| Rank | Candidate | Raw / effective score | Required core |
|---:|---|---:|---|
| 1 | index.js:1–68 | 104 / 104 | 3–68 |
| 2 | index.js:118–148 | 116 / 116 | 133–148 |
| 3 | test.js:182–222 | 107 / 92 | 197–197 |
| 4 | index.test-d.ts:1–34 | 109 / 94 | 1–20 |
| 5 | benchmark.js:1–45 | 37 / 37 | 1–20 |
| 6 | scripts/benchmarker.js:1–45 | 22 / 22 | —–— |

### Serving order — before

| Rank | Candidate | Raw / effective score | Required core |
|---:|---|---:|---|
| 1 | index.js:118–148 | 116 / 116 | 133–148 |
| 2 | scripts/benchmarker.js:1–45 | 22 / 22 | —–— |
| 3 | test.js:182–222 | 107 / 107 | 197–197 |
| 4 | index.test-d.ts:1–30 | 97 / 97 | 4–5 |
| 5 | benchmark.js:1–45 | 37 / 37 | 1–20 |
| 6 | index.js:1–45 | 104 / 104 | 3–3 |

### Serving order — after

| Rank | Candidate | Raw / effective score | Required core |
|---:|---|---:|---|
| 1 | index.js:118–148 | 116 / 116 | 133–148 |
| 2 | index.js:1–68 | 104 / 104 | 3–68 |
| 3 | scripts/benchmarker.js:1–45 | 22 / 22 | —–— |
| 4 | index.test-d.ts:1–34 | 109 / 94 | 1–20 |
| 5 | test.js:182–222 | 107 / 92 | 197–197 |
| 6 | benchmark.js:1–45 | 37 / 37 | 1–20 |

No lexical scoring weights or fusion ranks changed. Different derived/corroborated
windows can result from the larger verified source span. The test/type-test
penalty now applies at allocation priority.

## Final evidence and exclusion decisions

Before: index.js:118–148; scripts/benchmarker.js:1–45; test.js:182–222;
index.test-d.ts:4–5. All required implementation regions were absent. Prior
allocation compacted the head to the parameter line, then late enrichment added
280 helper-appendix characters. Overflow removed the tail parameter window and
benchmark core while retaining the weaker helper. The original investigation
ledger records those late removals; the original production trace did not emit
final-eviction reasons.

After:

| File and physical region | Raw source characters | Shared numbered window cost (chars / estimated tokens) |
|---|---:|---:|
| index.js:131–148 | 520 | 742 / 248 |
| index.js:1–68 | 1999 | 2441 / 814 |
| index.test-d.ts:1–21 | 641 | 855 / 285 |
| test.js:194–198 | 186 | 329 / 110 |

| Required region | Before | After |
|---|---|---|
| index.js:16–25 | absent | retained |
| index.js:27–30 | absent | retained |
| index.js:32–48 | absent | retained |
| index.js:50–64 | absent | retained |
| index.js:66–68 | absent | retained |

The score-22 scripts helper and score-37 benchmark are rejected as
budget-does-not-fit after stronger cores are admitted. Their appendices cannot
consume the implementation reservation. No final eviction occurs in this replay.
The fallback eviction regression separately places the weaker helper first and
stronger core last and verifies that priority removes the helper. Another
regression verifies that an oversized optional appendix is omitted atomically,
that the core survives, and that later symbol reload cannot resurrect it.

Physical text slices, original hashes and publication identity are preserved.
Every final numbered slice is checked against the stored source, not a summary or
reconstructed implementation. Cross-file tests cover both two implementation
modules and the actual benchmark.js / scripts/benchmarker.js path; explicit test
questions still retrieve test.js.

## Effective budget and measured replay

Running question model: gemini-3.5-flash-lite. Context 32768, maximum output 1500,
evidence target 2048 estimated tokens / 6144 characters; semantic query disabled.
R1 remains active; R2 remains offline. Model, env files, prompts and deadlines are
unchanged by this patch.

| Metric | Before | After |
|---|---:|---:|
| Raw source characters | 3294 | 3346 |
| Plain rendered characters | 5565 | 5570 |
| Numbered rendered characters | 6221 | 6135 |
| Numbered rendered token estimate | 2074 | 2045 |
| Enforced character ledger | 5567 | 6137 |
| Enforced token ledger | 1779 | 2047 |
| Packaging characters / estimated tokens | 1522 / 508 | 1522 / 508 |
| Attached API appendix characters / estimated tokens | 280 / 94 (helper) | 246 / 82 (index.js) |
| Retrieval wall time, one local replay | 214.18 ms | 236.28 ms |
| Observed retrieval database HTTP operations | 39 | 42 |
| Provider / embedding requests | 0 / 0 | 0 / 0 |

The conservative final ledger includes a trailing two-character separator reserve;
actual numbered output is two characters smaller. The old token ledger excluded
citation prefixes and full header cost. The new package fits both caps. These are
single warm diagnostic-process timings, not a latency distribution or new browser
performance result. DB counts cover retrieval only, excluding post-retrieval
publication recheck and independent source verification reads. There are three
retrieval invocations: base plus the unchanged focused schedule/tasks queries in
one refinement pass; they add no candidates and stop no-candidates. Request-local
metadata caching is used. Shared content cache is disabled for this real replay.

The existing sealed physical envelope was reused; real metadata and source reads
use the actual internal Supabase service. A fetch guard allows only internal
read-only requests; GitHub fallback and all external requests are forbidden.
Publication is checked again after retrieval. No database writes, grants,
reindexing or publication replacement occurred.

## Coverage limitation kept separate (section F)

The validation/queue-clearing negative control reproduces superficial vocabulary
hits even though it lacks the requested execution implementation. Found still
means lexical source-text presence; the new reasons explicitly say implementation
behavior is unverified. Actual before/after coverage remains 5 found, 5 partial,
0 unknown, and refinement does not prove scheduling completeness.

The unchanged synthesis adapter in groundedQuestionInput maps found into its
verified list. The regression captures this remaining overstatement explicitly.
This patch does **not** claim to solve behavioral coverage. Distinguishing guards,
queue-clearing tests and executable behavior for arbitrary languages/questions
requires a separate coverage contract/design and prompt-consumer review. That is
deferred under the user's explicit section-F boundary; no prompt template or
synthesis mapping was changed here.

## Existing frozen controls and limits

Reused the ten previously frozen Stage 3D lexical/hybrid controls under the current
2048/R3 envelope, with cached semantic vectors only in the existing hybrid control
transport. No embedding inference or generation API calls. All ten runs pass source,
coordinate, payload-fit and no-network guards. No new questions, parameter sweep,
framework or generated-answer evaluation was introduced.

Evidence is not byte-identical after the correction. Seven controls lose at least
one old peripheral file; the two p-limit durability controls keep their files.
The p-limit lexical core grows from 1–31 to 1–59. Hybrid p-limit source shrinks from
1–104 to 1–80 and test evidence from 94–217 to 117–217: execution/rejection and
queue clearing remain, but concurrency-setter tail/wrapper/validation and a
rejection-test block lose coverage. This is a real breadth tradeoff of counting the
literal numbered package. Anatomy controls change selected cores, including
question-publication, adapter contracts and generation tasks. Lost transport/cache
and other secondary regions are recorded in the external full comparison.
These exploratory frozen questions have no independent behavioral gold labels;
no global quality non-regression or improved answer score is claimed.

## Verification and readiness

- Maintained real-source red/green regression; separate actual sealed read-only replay: PASS.
- Owner ambiguity/nesting/hash/coordinate/fallback, priority eviction, enriched appendix,
  final caps, cross-file and explicit tests, coverage negative control: PASS.
- pnpm test: PASS (complete chain, including retrieval/citations/security/publication,
  deterministic routing, hybrid controls and the new regression).
- pnpm typecheck: PASS.
- pnpm test:budget: PASS.
- pnpm lint: PASS, 0 errors / 54 warnings.
- pnpm build: PASS.
- Build trace check: 13 traces, no optional runtime/weights or quality benchmark leakage.
- Parser packaging: 9 grammars and 10 actual Next traces verified.
- Relative links and diff whitespace: checked after documentation finalization.

Existing synthetic ledger tests now use independent numbered serialization costs.
One synthetic multi-pass cap is derived to preserve its add/replace/dry-pass
scenario under those costs; production evidence limits were not increased.

Commit-ready for the scoped evidence-retention correction, with the separate
behavioral coverage limitation and frozen breadth tradeoffs above. Not broader
answer-quality acceptance. Rebuild/recreate the app from the reviewed patch before
any separately authorized authenticated generation. No generation attempt, commit,
push or Stage 4 work is included.
