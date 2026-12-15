# Stage 1B Q&A caching and performance — 2026-12-10

Branch/baseline: `perf/qa-optimization` at `180c5d4` (Stage 1A). Tracked tree was clean at start;
`.claude/settings.local.json` is unrelated and preserved. No commit or push.
Contract: [Stage 1B](specs/qa-stage1b.md).

## Redundant work and changes

The evidence-based answer cache was consulted after publication preparation,
concept discovery, retrieval/coverage passes, source-window verification and
context packing. Even an identical repeated question paid those costs.
Each pass also reloaded enriched symbols and reverified identical source
slices, although the request's publication/hash identity had not changed.
Concept construction repeated its symbol/route/edge reads across requests.

Stage 1B adds a bounded exact-question cache after authenticated serving
validation and fresh annotation loading, before concepts/retrieval. Hits still
recheck serving eligibility/annotations, file ownership/hashes/statuses,
manifest eligibility, citation allowlists and citations. An unverifiable hit
is deleted and falls back to the normal pipeline. Legacy analyses do not use
either new cross-request optimization. The existing evidence cache remains.

The early cache key hashes caller ID, organization/analysis/publication,
attempt/freeze token/revision/run dates, the validated parse projection and
fresh model annotations, exact question, model/provider/account/profile,
prompt version/text and an explicit retrieval-policy version. Configuration
and credentials are never logged or stored in an entry. The evidence cache
also receives this scope. Its former question lowercasing was removed and
an `exact-v1` discriminator prevents reuse of old lossy keys.

File roles are not assumed immutable just because publication IDs match.
Managed model roles are read by the serving loader on every request; their
current content participates in the digest. Concept hits additionally require
a fresh authorized files/roles read. The validated scope includes the caller,
so users do not share early answers or concept flights. Managed immutable
symbols/routes/edges are bound by the sealed publication/freeze identity.

Concept construction reuses the existing detached, bounded serving-cache
primitive: 8 entries, 8 MiB retained serialized data, 60-second TTL, at most
8 coalesced flights. Failed promises are removed; overflow uses uncached work.
Early answers use a separate detached LRU: 32 entries, 4 MiB serialized data,
60-second TTL. Oversized entries are skipped. Neither cache crosses a process
boundary. Failed/abstained/partial/cancelled generation is never admitted.

Within a single request, identical verified `(file ID, hash, start, end)`
source windows and enriched symbol metadata are reused across passes. Failed
reads remain retryable. Different windows/questions still run their own
ranking, concept expansion, graph traversal and coverage decisions; final
evidence/publication fences remain. No budgets or retrieval depth were reduced.

## Controlled before/after measurements

Five fresh-process samples per version; medians in milliseconds. Each process
runs cold Q&A caches/provider client, an exact repeat, a warm distinct question,
then a complex question. This is not a server-startup or live-provider benchmark.

The harness uses the real question service, retrieval/coverage engine, context
packing, evidence cache logic, citation checks and OpenAI SDK over local HTTP.
Clerk/auth, serving reconstruction and database storage are controlled mocks.
Mock DB operations wait 1 ms; the mock provider waits 3 ms. The serving mock
represents its authorization/annotation/recheck work with three counted reads.
Counts below are mock database operations, not measured production SQL calls.

| Request | Stage 1A median | Stage 1B median | DB operations before → after |
|---|---:|---:|---:|
| Cold | 222.22 | 180.78 | 81 → 55 |
| Identical repeat | 97.10 | 16.96 | 74 → 12 |
| Warm distinct | 83.09 | 66.58 | 48 → 37 |
| Complex | 84.45 | 72.54 | 53 → 42 |

Both versions selected the same ordered evidence file paths and recorded the
same targeted-pass counts in all four cases. The repeat calls no provider in
either version; Stage 1B additionally avoids concepts/retrieval/packing. Its
12 operations pay the deliberate authorization, annotation and evidence checks.

For the cold question, file operations fall 39 → 15 and symbol operations
5 → 3. For the repeat, file operations fall 38 → 2, symbols 5 → 0, routes
2 → 0 and edges 4 → 0. Warm distinct questions avoid the concept's three
symbol/route/edge reads, plus duplicate source checks. Query-sensitive packing
metadata and graph traversal are still read when the retrieval plan needs them.

Reproduce using an isolated LF checkout of `180c5d4` with the already-installed
dependencies linked as node_modules, then:

```text
node scripts/compare-qa-performance.mjs <baseline-checkout> 5
pnpm bench:qa-performance
```

The archive was created outside `.next` with `git -c core.autocrlf=false archive`;
the current checkout was not reset/stashed/replaced. Benchmarks made no live
provider requests or database writes. Timing noise and synthetic DB delays
mean these numbers cannot establish production latency or a large-repo SLA.

## Instrumentation

`[Q&A Metrics]` records numeric pin/serving/concept/retrieval/packing/cache/
generation/citation-verification/total durations, targeted-pass counts, database
transport attempts plus answer-writer operations, cache-hit state and a bounded
failure phase. `firstTokenMs` is measured from answer-stage entry;
`requestFirstTokenMs` is measured from request entry. Neither is emitted as a
fake token for cache hits. Existing `[Q&A Timing]` logging remains available.
Failures distinguish authorization/serving/retrieval/cache/provider/verification;
provider quota/cutoff tests are separate from citation/eligibility failures.
No question, source window, delta, credential, URL or request header is added
to these metric logs. Preparation is still outside the generation deadline.

## Tests and verification

The exact-question regression was run against isolated Stage 1A with only the
new expectation copied in: it failed (`model=1`, `lowered=true`). The original
baseline test was then restored from HEAD. Stage 1B passes that regression.

The dedicated 15-check suite exercises the actual question-service control
flow with mocked boundaries: valid early hits and misses, case/whitespace
identity, separate callers/tenants, access denial, changed annotations,
annotation turnover during validation, configuration/version changes, invalid
citations, publication changes, legacy bypass, changed hashes/quarantine,
provider quota/cutoff/missing completion, cancellation, concurrent concept
construction, failed-flight recovery and annotation invalidation, plus detached
LRU/TTL/byte bounds. Existing serving-cache regressions cover bounded flights
and failed-load recovery; existing streaming tests cover the generation deadline.

Final results after the last code change:

| Check | Result |
|---|---|
| `pnpm typecheck` | PASS, exit 0 |
| `pnpm lint` | PASS, exit 0; 0 errors / 55 existing warnings |
| `pnpm test` | PASS, exit 0; all 52 chained commands, including Stage 1B 15/15 and parser fixtures 14/14 |
| `pnpm test:budget` | PASS, exit 0; 87 prompt + 51 retrieval + 97 task + 95 edge = 330/330 |
| `pnpm build` | PASS, exit 0; 3 existing parser tracing warnings |
| `node scripts/check-links.mjs` | PASS; 365 relative links across 51 Markdown files |
| `git diff --check` | PASS |

No remaining baseline or introduced test failure was observed. The baseline
comparison runs used restored Stage 1A code; the single deliberately failing
exact-question regression demonstrates the behavior changed by this task.
The initial implementation typecheck caught non-erasable constructor parameter
properties in the new cache; explicit fields corrected that before final checks.
The first benchmark attempt exposed an alias resolver error in the new harness;
it was corrected before all reported measurements. No dependency was installed.

## Files

| File | Purpose |
|---|---|
| lib/analysis/qa-cache.ts | Explicit identity and bounded detached early-answer LRU |
| lib/analysis/answer-question.ts | Authenticated early lookup/revalidation/admission and stage metrics |
| lib/ai/concepts/loader.ts | Fresh-role-gated bounded managed concept reuse/coalescing |
| lib/ai/retrieval-loop.ts | Pass validated scope and measure concept work |
| lib/ai/retrieval.ts | Request-local verified windows and enriched symbol reuse |
| lib/ai/tasks.ts | Exact evidence-cache identity, shared citation check and timing hooks |
| lib/qa/progress.ts | Optional internal concept/pass metrics callback |
| lib/supabase/server.ts | Count request-local member DB transport attempts |
| lib/supabase/cache.ts | Count answer-writer operations without logging requests |
| scripts/test-qa-performance.mjs | 15 service/cache security and recovery regressions |
| scripts/qa-performance-harness.mjs | Controlled auth/serving/DB and local HTTP provider boundaries |
| scripts/bench-qa-performance.mjs | Four real-service scenarios |
| scripts/compare-qa-performance.mjs | Repeated Stage 1A/1B comparison and evidence/pass assertions |
| scripts/test-qa.ts | Require exact question identity |
| scripts/test-retrieval.ts | Require enriched metadata reuse after recovery |
| package.json | Include the regression in full tests and expose targeted/benchmark commands |
| Project state, roadmap, decisions, architecture, features and spec | Current scope, evidence, decisions and limits |

## Limits and recommendation

Early lookup deliberately follows validated serving reconstruction. A hit
performs another serving/annotation check before returning; this can remain
expensive for large publications. Digesting the validated projection also costs
CPU. No production improvement is claimed without a real authorized measurement.
There is no atomic global annotation revision, so a fresh content digest is
used rather than a TTL-only validity assumption. Final checks define the same
request snapshot boundary as the existing publication checks; they cannot lock
out a mutation that begins after the request's final validation.

Concurrent concept construction is coalesced; concurrent answer generation is
intentionally independent so one user's Stop/disconnect cannot cancel another
stream. Cross-process workers do not share these caches. Legacy mutable inputs
remain uncached across requests. No schema/dependency/IR/parser change or new
language assumption was introduced.

Suitable for a user-authorized commit; the required final checks pass.
No commit is performed by this task.

VERDICT: PASS
