# Stage 3C.1 — retrieval quality recovery

Approved 2026-12-12, baseline `23f70a7` on `feat/hybrid-graph-rag`.
Policy: deep planning / dependency context / impact verification / no delegation.
Reasons: shared ranking/serving contracts, evidence loss, evaluator compatibility.

First preserve the baseline and validate the evaluator, source identities, labels,
transport, final served extents and equal budgets. Capture opt-in candidate-survival
metadata through admission, fusion, expansion, merging, serving and coverage.
Ordinary production logs must not contain raw source or question text.

Use a separate development set for policy selection. Existing 22/70 questions are
exposed regressions. Freeze the selected policy before fresh held-back scoring;
disclose agent authorship and absence of external blind labels. Reuse exact-input
compatible document vectors and generate only required fresh queries/small-corpus
vectors. Do not regenerate full Anatomy embeddings.

Investigate score projection, exact anchors, verified semantic cores, graph/coverage
competition and allocation independently. Implement only corrections supported by
development traces/ablations. Measure actual served source spans at unchanged total
budgets. Preserve disabled behavior, source/citation/auth/publication contracts,
model/schema, resource ownership, caching and default-disabled semantic activation.

Required gates: typecheck, lint, full tests, 330 budget checks, build, deterministic/
citation/hybrid/resource regressions, actual isolated PostgreSQL/FP32 acceptance,
disabled-mode comparison, trace isolation, controlled development/held-back results.
Record failures and unfinished quality objectives, not just green tests. Produce
`docs/STAGE3C1_IMPLEMENTATION.md` and update project/architecture state.
No commit, push, dependency installation, migrations, UI/new parser/model/planner,
LLM reranking, budget increase or deployment redesign is authorized. The confirmed
offline-label build-trace leak permits a narrow packaging correction, recorded in
the implementation report. The later actual-runtime cost invariant correction is
disclosed as post-freeze; final replays cannot be represented as another blind set.
