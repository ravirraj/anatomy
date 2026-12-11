# Stage 3A.2 — official FP32 local inference acceptance

Authorized 2026-12-11. Baseline `b3cd801` on `feat/hybrid-graph-rag` is committed
Stage 3A.1. Implement optional CPU inference behind the existing provider,
verified official CodeRankEmbed FP32 conversion/parity, isolated worker lifecycle,
explicit distribution/setup, realistic offline chunk/retrieval/resource evaluation.
No production ingestion/retrieval/Q&A, parser/admission, grammar, DB or fusion change.

Policy: deep planning, dependency context, impact verification, no delegation.
Development-only Python and explicitly installed optional Node runtime are
authorized by the user; the application must never require Python or download
models/dependencies during normal install/test/start/build. Review pinned upstream
code before execution; safetensors only, no unrestricted remote-code loading.

Freeze numerical gates before evaluation: dimensions 768, all finite/nonzero;
FP32 reference vs ONNX max absolute error <= 0.002 and mean absolute error
<= 0.0002, cosine >= 0.99999; batch/padding max difference <= 0.002; identical
top-10 ranking on the frozen evaluation set except explicitly reported numerical
ties. Token IDs/masks must match exactly. No normalization after upstream CLS.
Initial operational cap 1,024 model tokens (including specials/query instruction),
distinct from the upstream architectural 8,192 ceiling. Exact tokenizer counting,
no truncation; any unsupported lengths must fail explicitly. Evaluate before
claiming larger limits. Report failures instead of widening gates after results.

Acceptance requires actual reference/Node inference, parity, offline retrieval
labels frozen before results, real resources and all existing regression gates.
Separate Windows/container/platform and artifact-publication status. A locally
generated unpublished artifact is developer-only distribution, not downloadable
contributor setup. Keep blocked INT8 inactive. No commit/push/publication.
