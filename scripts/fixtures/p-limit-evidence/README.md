# Sealed p-limit evidence regression

Public source and indexed SemanticFacts from `sindresorhus/p-limit` revision
`a8a6fbec4e0e866d6d779b10889bb4f5567e70eb`, recovered read-only from the
existing imported publication. No organization IDs, authentication data,
credentials or generated answers are included.

`snapshot.json` preserves physical hashes, coordinates and the original facts.
Expected locations and the exact failing question are fixture data only.
`scripts/test-real-evidence.mjs` uses the existing evaluation transport and runs
production retrieval, coverage refinement and numbered final rendering. It
performs no generation or embedding inference. A separate read-only replay
against the real sealed publication validates the database path.

The baseline failed final retention before the fix. See
[the recovery report](../../../docs/RETRIEVAL_EVIDENCE_RECOVERY.md) for evidence.
