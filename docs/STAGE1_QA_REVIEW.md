# Stage 1 Q&A patch review — 2026-12-10

Reviewed all seven original modified files against `main` / `17d49f4`, then
reviewed the scoped corrections. No commit, push, dependency install, database
write, new language adapter or deferred retrieval feature was performed.

## Fixture investigation

System Git configuration (`C:/Program Files/Git/etc/gitconfig`) sets
`core.autocrlf=true`; no `core.eol` or `core.safecrlf` override was reported.
Initially `.gitattributes` pinned only declared-entries and polyglot-manifests
fixture inputs to LF. Both failing directories showed `i/lf w/crlf` and no
text/eol attribute. The parser correctly hashes the actual source bytes.

| Source | CRLF bytes | LF / expected bytes | CRLF pairs |
|---|---:|---:|---:|
| class-methods/repo/src/auth-service.ts | 122 | 113 | 9 |
| express-routes/repo/app.js | 704 | 675 | 29 |

LF SHA-256 equals the unchanged expected hash exactly:

- auth-service.ts: `07973c172861af4d242adb88600921f6a8a56618d1786d900584bbbf25569cf6`
- app.js: `57a6179c93d6dccde553a5236c89d8f1ac05036745275bb3e92caa93ffd537f8`

All eight parsed class-methods files and all six parsed express-routes files
reproduce their expected byte counts and hashes after CRLF-to-LF conversion.
The smallest durable correction is one `fixtures/**/repo/** text eol=lf`
checkout rule, replacing the two narrower rules. Other fixture inputs also
need that protection on fresh Windows checkouts. Existing CRLF files in the
two failing directories were normalized, including express package.json.
No expected.json, parser hashing or integrity assertion was changed.

## Patch audit

| Area | Finding |
|---|---|
| Parallel queries | `readComplete` still rejects query/pagination/count failures. `Promise.all` propagates failure; the existing concept-index caller still falls back to lexical retrieval. The early return for no files and edge endpoint filtering remain. Concurrent in-flight reads may finish after a sibling rejects; they only read data. |
| Snapshot isolation | Created inside each coverage-loop call, with no module/global cache. Reuse requires the same DB client, analysis ID and exact pin object; authenticated client/RLS and publication predicates remain on loads. Source windows are not cached here. Tests reject other clients, analyses, organizations and publications. |
| Snapshot failures | **Introduced bug fixed:** route errors and exhausted symbol fallbacks resolved to empty arrays, which the snapshot retained. Optional failed reads now return an internal undefined sentinel that is evicted, while callers retain the prior graceful degradation. Rejections are also evicted; successful empty tables remain cacheable. |
| Deadlines | Both provider modes receive the combined caller/deadline signal. The 45-second generation deadline covers response headers and the whole stream. Loop/end checks reject aborts before a result can be accepted. It starts at generation, not at request entry; database work and verification have no new deadline. |
| Cancellation | Caller abort remains authoritative via `AbortSignal.any`; stream cleanup aborts its controller. Existing transport disconnect and buffer limits remain. Mock tests cover pre-abort, abort during chunks, stalled non-streaming responses and stalled streams. |
| Answer caching | Completion termination, citations, abort and publication checks still precede cache writes. Failed, empty, incomplete, filtered, tool-call, timed-out and cancelled generation does not reach cache writes in the exercised cases. Publication turnover after generation is rejected. |
| Retry scope | `maxRetries: 0` and suppression of the outer transient-error retry apply only when task is `answer-question`. Explain tasks retain SDK defaults and their existing outer retry loop; classification code is untouched. Q&A now fails on the first transient provider error as intended. |
| Timing logs | New fields contain analysis identity, durations, counts, boolean state and bounded internal stop reasons. They do not log questions, source text, deltas, credentials, tokens or request headers. `firstTokenMs` is measured from generation-stage entry; cache/non-streamed responses report n/a. |

The snapshot recovery regression first reported two failures against the
applied patch (`routes=1 symbols=4`), then passed after the correction. Deadline
tests assert the production 45,000 ms setting and substitute a 100 ms timer
while exercising the real local HTTP/SDK abort paths; they do not wait 45 seconds.

## Files and purpose

Original applied patch:

- `lib/ai/concepts/loader.ts`: parallel authorized paginated metadata reads.
- `lib/ai/retrieval.ts`: request-local metadata reuse and scope checks; this
  review adds failure eviction for optional reads.
- `lib/ai/retrieval-loop.ts`: share that snapshot across one request's passes.
- `lib/ai/tasks.ts`: Q&A generation deadline, combined cancellation and one attempt.
- `lib/analysis/answer-question.ts`: duration and first-token instrumentation.
- `scripts/test-provider.ts`: streaming/non-streaming quota failures do not retry/cache.
- `scripts/test-retrieval-loop.ts`: assert metadata reuse rather than repeated queries.

Review additions: `.gitattributes` for portable fixture bytes;
`scripts/test-retrieval.ts` for recovery/reuse/isolation regressions;
`scripts/test-qa-streaming.ts` for deadline/cancellation/cache regressions.
Project state, roadmap, decisions, architecture, features and this review record
the verified state and limits. Physical fixture normalization has no source
content diff against Git's LF blobs. Untracked `.claude/settings.local.json`
was preserved and is unrelated.

## Validation

| Command | Result |
|---|---|
| `pnpm typecheck` | PASS, exit 0 |
| `pnpm lint` | PASS, exit 0; 0 errors / 55 warnings |
| `pnpm test` | PASS, exit 0; all 51 chained commands complete; fixtures 14/14 |
| `pnpm test:budget` | PASS, exit 0; 87 prompt + 51 retrieval + 97 task + 95 edge = 330 passed / 0 failed |
| `node scripts/test-provider.ts` | PASS, 35 checks |
| `node scripts/test-retrieval.ts` | PASS, 130 checks |
| `node scripts/test-retrieval-loop.ts` | PASS, 291 checks |
| `node scripts/test-qa-streaming.ts` | PASS, both result groups, including deadline/cancellation cases |
| `node scripts/test-publication-qa.ts` | PASS, 11 checks |
| `pnpm build` | PASS, exit 0; 3 existing parser filesystem tracing warnings; review artifacts relocated outside .next |
| `node scripts/check-links.mjs` | PASS; 356 relative links across 49 Markdown files |
| `git diff --check` | PASS |

The first optional build attempt failed because its own review log was open
under `.next`, a directory Next cleans. This was a review harness mistake,
corrected before the successful rerun. An initial typecheck also caught typing
errors in the newly added test double/publication pin; those were corrected
before the successful final checks. Neither is a remaining product failure.

## Baseline comparison and commit recommendation

An isolated archive of unmodified HEAD was tested without replacing, stashing
or resetting the current patch. With the original checkout's line endings,
fixture validation reproduces 12 passed / 2 failed and the same byte/hash
mismatches. With canonical LF inputs, unmodified HEAD's full `pnpm test`
also exits 0. The patched suite exits 0 after normalization and the snapshot
correction. There are no remaining introduced test failures.

The reviewed patch is suitable for a user-authorized commit with the snapshot
correction and portability/regression changes included. No live provider,
cross-user database integration, browser acceptance or measured latency
improvement is claimed by this review. The deadline is generation-only, so
total request latency may exceed 45 seconds. No new correctness/security
blocker was found after the correction.

VERDICT: PASS
