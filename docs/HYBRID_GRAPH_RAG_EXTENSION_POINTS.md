# Hybrid Graph RAG extension points

Stage 3C implements this candidate seam in existing Q&A, coverage and graph
retrieval. Source admission, equal RRF, default-disabled activation, bounded
ownership and fresh remote permission are locally verified. `betweenBatches`
cannot coordinate independent application processes: a shared exclusive lock
enforces the accepted single-host boundary, with fallback on contention.
[Current report](STAGE3C_IMPLEMENTATION.md). The Stage 3B planning text below is
historical. Hosted/live acceptance and broad quality promotion remain deferred,
including the unmet Anatomy source-span target.

[Stage 3B](STAGE3B_IMPLEMENTATION.md) implements optional durable indexing and
authenticated exact candidate/status primitives using existing IR-aware chunks,
verified source, model-specific providers and publication ownership. It does not
connect semantic candidates to Q&A. The generic evaluator/model experiments remain
outside that request path. The existing [ownership contract](EMBEDDINGS_OWNERSHIP.md)
now includes the explicit executor's provider, lease and resource boundaries.

Stage 3C can call `semanticIndexStatus` / `searchSemanticCandidates` at the seed
seam below, coordinate query embedding at the executor's `betweenBatches` boundary,
then implement lexical/vector fusion and graph expansion inside existing retrieval.
Existing deterministic routing remains an optional optimization; every miss keeps
the grounded path. No new planner, parser, chat endpoint or evidence contract is
needed. The remaining production integration below is future work.

## One request path

[answerRepositoryQuestion](../lib/analysis/answer-question.ts) owns auth,
publication pinning, validated serving inputs, source-scoped early caching,
optional structured lookup and grounded fallback. Semantic retrieval should
enter [retrieveWithCoverageLoop](../lib/ai/retrieval-loop.ts) →
[retrieveGroundedContext](../lib/ai/retrieval.ts), preserving the same answer
task, transport and citation checks. Do not add a semantic question planner,
another chat endpoint or a routing-model call. The deterministic grammar and
fact renderer need no change merely to introduce another candidate source.

## AST/IR-aware chunk generation

Existing inputs are the [canonical IR](../lib/ir/types.ts), the validated
[analysis envelope and SemanticFactsV1](../lib/semantic/types.ts), source
hashes, declaration sites/name spans, signature/container/owner links and
capability assessments. Chunk generation can consume those verified records
and the [source reader](../lib/content/read.ts), without selecting syntax by
filename or introducing another parser. Keep exact source coordinates and
hashes; byte offsets, line coordinates and JavaScript string offsets are not
interchangeable. A declaration chunk is justified only by recorded declaration
extent/provenance, not by a guessed identifier or a lexical match.

Partial/absent semantic coverage must remain explicit. Fall back to an honestly
labeled file window when no trustworthy declaration span is available. Future
native adapters supply canonical names/scopes directly; the current compatibility
[symbol resolver](../lib/ir/convert.ts) is a legacy projection adapter, not a
language-independent parsing algorithm for future source code.

Proposed chunk identity must include tenant/analysis/publication, source hash,
exact extent and chunker/producer policy versions. Chunking/indexing belongs
at the existing validated-publication/ingestion seam; do not place unverified
source or candidate-publication data into the serving answer path. Any persistent
chunk/vector schema and retention/security policy requires its own approved stage.

## Semantic candidate retrieval

The current `TargetWindow` and seed-candidate collection inside
`retrieveGroundedContext` are the natural boundary. A future candidate provider
can return source identities, bounds, provenance and ranks into that collection
before graph expansion and final evidence selection. This is an extension point
to implement later, not an already-available plugin API.

Vector matches are discovery hints. Resolve every match through the current
caller-authorized publication, current file eligibility and expected hash before
it becomes evidence. Tenant filters on a vector request alone do not authorize
source access. Missing/stale/partial vector indexes must leave lexical retrieval
available and must not establish that a repository has no relevant evidence.
Keep delayed index construction and its revision/coverage explicit.

## Lexical/vector rank fusion

Fuse candidate ranks before the existing seed sort/budget selection, retaining
lexical exact-symbol/path signals and deterministic tie-breaking. Evaluate a
rank-based fusion policy rather than assuming lexical and vector raw scores
share a scale. Deduplicate using file/hash/span identity and preserve the exact
implementation cores represented by `coreStart`/`coreEnd`.

Use the existing `mergeCandidateWindows`, evidence accounting and coverage-loop
merge/replacement invariants. A semantic score is not a new indexed graph edge,
a verified category or a citation. Record semantic discovery separately from
indexed/derived relationship provenance. Choose parameters using held-out
retrieval/answer evidence, not by tuning deterministic question regex patterns.

## Graph evidence expansion

Reuse the existing publication-pinned edges and bounded expansion in
`retrieveGroundedContext`. Preserve direction, direct versus transitive meaning,
targeted coverage passes and append/replace protections in `retrieval-loop.ts`.
The existing `deriveReferences` path remains separately labeled derived; vector
similarity must never silently become an import/call/ownership relationship.
Do not lower evidence budgets or drop hard lexical anchors to make recall or
latency figures appear better.

## Configuration and invalidation

Existing seams are `RetrievalBudget`/`computeEvidenceLimits`, model profiles,
`RETRIEVAL_VERSION`, `ANSWER_ALGORITHM_VERSION` and
[qaConfiguration/earlyAnswerKey](../lib/analysis/qa-cache.ts). A future semantic
configuration fingerprint must include embedding provider/model/version,
chunker/index revision, fusion policy/weights and retrieval limits, alongside
the existing publication/freeze and mutable annotation identity.

Model answers affected by a semantic index/configuration change must miss the
old cache. Keep indexed/model answer-source separation, bounded memory and
failed-flight eviction. A transient semantic/source failure must not leave an
early model entry that suppresses later recovery. Exact question identity stays
exact; semantic retrieval does not authorize similarity answer caching.

## Source verification and citations

All candidate providers still pass through `getFileContent`/`getFileLines`,
publication/organization predicates, expected hashes, quarantine/eligibility
checks, budgeted packaging, the shared citation verifier, and final
publication/caller/abort fences. Embeddings, summaries and similarity scores
are never evidence for source assertions. Keep every served citation inside
the actual verified source windows and the existing 250-line preview bound.
If re-ranking is ever proposed, its output remains untrusted selection data.

Reuse existing [retrieval measurement](../scripts/measure-repository-retrieval.ts),
[golden retrieval evaluation](../scripts/eval-golden-qa.ts),
[answer evaluation](../scripts/eval-answer-quality.ts) and the controlled
[performance harness](../scripts/qa-performance-harness.mjs). Measure candidate
yield, grounded recall, coverage, verification failures, query/provider counts,
time to first token and total latency separately. No raw question, source or
credential belongs in new metric logs. Unknown intent, inadequate retrieved
evidence, known unsupported facts and infrastructure failures remain distinct.
