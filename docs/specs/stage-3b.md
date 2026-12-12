# Stage 3B: durable optional semantic indexing

Approved scope: persist exact model-specific vectors and current source occurrences
against existing sealed publications; run explicit resumable workers; expose an
internal exact candidate primitive. No Q&A retrieval integration.

The index is also the durable job. Vectors are reusable only within one organization
and project. File plans and batch commits are durable; readiness is derived from
committed plans/occurrences. A lease UUID fences every write. Publication locks
serialize writes with replacement. A database advisory lock limits executors to
one provider for the database; no inference runs inside a transaction.

Use a private schema, a trusted read-only-source worker role with mutation function
grants only, composite foreign keys, RLS and caller-authorized search. A private
operator permission is required for remote processing of each project. Default
ingestion performs no extra work. Enabling indexing adds a bounded enqueue only.

Read through the existing physical publication validator, source hash verification,
structural chunker, preparation policy and bounded length-aware document batches.
Retain historical/terminal indexes for seven days and unused vectors for one day;
explicit bounded maintenance uses the same database reference/locking approach as
existing content GC. No scheduled cleanup is claimed without running the executor.

Acceptance: real isolated full migration replay, missing-extension rollback, RLS,
ownership constraints, lease takeover/cancellation/publication turnover and GC races;
real local inference followed by persisted reuse; typed status/candidate APIs;
default-disabled regression equivalence; required type/lint/test/budget/build gates.
Report blocked/deployment-only checks separately. Keep source/model artifacts and
diffs outside Git. Preserve unrelated files; no commit or push.
