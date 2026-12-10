# Stage 1B Q&A caching and measurement

Authorized by the attached 2026-12-10 request. Policy: deep planning,
dependency context, impact verification, no delegation. No commit or push.

Only fully validated managed publications are eligible for early answers.
Authorization, serving eligibility and fresh annotations precede every lookup.
Identity includes caller, tenant, analysis/publication/freeze identity, validated
data, current annotations, exact unnormalized question, model/provider/budget
configuration, prompt and retrieval version. Before returning, revalidate the
current serving inputs, evidence ownership/hashes/statuses and citations. An
unverifiable entry falls back to the existing retrieval/evidence-cache path.
Legacy publications remain on that path. Failed/partial/abstained/cancelled
answers never enter the early cache. Cache contents are bounded and detached.

Concept construction may share bounded successful managed-publication work
only after fresh authorized file/role inputs match. Concurrent construction is
deduplicated; failures are evicted. Request-local immutable metadata may be
reused, but failed reads and source integrity checks must remain retryable.
Coverage depth, evidence budgets and the language-independent IR stay intact.

Instrument safe numeric timings/counts for serving, concepts, retrieval/passes,
packing, cache lookup, generation/first token, verification and total time.
Benchmarks use local fixtures, a local mock provider and counted mock database
reads; distinguish cold, warm, exact-repeat and complex requests. Compare the
same harness against Stage 1A; never label mocks as live performance results.

Acceptance: targeted hit/miss/isolation/invalidation/citation/cancellation/
failure/eviction/concurrency checks; before/after latency and query counts;
typecheck, lint, full tests, budget tests and production build. No schema,
dependency, parser migration, semantic similarity caching or new language work.
