# Stage 3D — real-world Q&A evaluation

Approved 2026-12-12 from `c3c2f9c`; production retrieval remains `2cb33b6`.
Gravitas policy: deep / dependency / impact / no delegation. Reasons: production
service instrumentation, actual provider calls, privacy and source-grounded judging.

Freeze production retrieval, prompts, generation configuration and corpus identity.
No ranking, selection, grammar, budget, provider-owner or default changes. Inspect
capabilities first and distinguish authenticated application/DB execution from
mock transport, cached vectors and actual generation. Credentials stay out of logs.

User confirmed configured Gemini key is free-tier only and authorized at most six
matched lexical/hybrid pairs (twelve generation requests). Stop on provider/quota/
configuration blockers; no paid requests, account changes, retries or silent fixes.
Use a small clearly labeled exploratory set if no unfamiliar external questions
are supplied. No independent blind acceptance claim. Deterministic factual controls
must not incur generation. Keep expected evidence/rubrics out of model inputs.

Reuse the existing Q&A service, source admission, prompt packing and citation checks
through opt-in evaluation tooling. Balance order, isolate fresh caches, save exact
evidence/prompt inputs, telemetry and provisional/final outcomes. Judge against
verified source with 4/3/2/1 rubric and a material-fabrication veto. Unknown/ambiguous
questions must reach general retrieval. Provide manual current-app comparison steps
without a new endpoint/UI or requiring labels before asking questions.

Report actual capabilities, failures, live blockers and paired evidence/answer
results in STAGE3D_EVALUATION.md. Run applicable checks, verify frozen source hashes,
preserve local settings and update handoff docs. No repeat indexing/native matrices,
commit, push, publication or default semantic activation.
