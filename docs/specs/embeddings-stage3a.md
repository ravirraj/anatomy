# Stage 3A — optional chunking and embedding foundations

Authorized 2026-12-10. Implement only standalone, deterministic source chunking,
an optional embedding contract and remote adapter, integrity-gated local model
distribution, configuration and explicit evaluation tooling. No live ingestion,
Q&A, database, parser, grammar or retrieval-ranking change.

Acceptance: exact source-byte provenance and complete bounded coverage; stable
tenant/publication occurrence identities distinct from embedding input identity;
canonical declaration metadata and honest fallback windows; bounded, cancellable
embedding calls with validated ordering/dimensions/model identity; disabled mode
has no external effects. Artifact setup must fail closed unless a pinned manifest
is approved. Local export incompatibility is a blocker, never permission to
substitute a different model or claim mock inference as live performance.

Verify focused regressions, ordinary full tests/types/lint/budgets/build, chunk
benchmarks and unchanged Q&A behavior against commit `196acda`. Preserve the
Stage 2B cold-latency caveat. Record actual inference/deployment limits. No weights,
credentials, dependencies, commits or pushes are part of ordinary execution.
