# Live repository Q&A

Approved 2026-12-08. Branch: `feature/qa-live-progress`, based on `44cf7ee`.
Planning: deep / dependency / impact / delegation none (authenticated streaming,
shared retrieval and publication fences).

Asking a question shows real retrieval stages, source window reads, and indexed
dependency expansions. The map highlights exact files (or their folded folder)
and only existing projected edges. No invented traversal, automatic pan or zoom.
Motion respects reduced-motion preferences. A stop control aborts the request.

Answer text streams as a clearly labelled, noninteractive draft. Only the
complete, citation-verified, publication-checked result becomes a final answer.
Truncation, interruption, invalid citations and stale publications discard the
draft and cannot produce a cache write. Cache hits appear immediately, without
simulated typing. Existing model/context budgets and RLS remain in force.

Use one shared question service for the action and an authenticated same-origin
POST streaming route. Bound request, event queue and draft sizes. No schema,
new dependencies, model configuration changes, or live provider requests.

Verification: deterministic local transport, cancellation, projection and mock
provider regressions; existing retrieval/publication/citation suites; types,
lint, build, full tests and budget checks. Browser acceptance is the user's:
ask, inspect progress/highlights, stop/retry, and confirm final citation links.
