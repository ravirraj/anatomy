# Optional provider ownership and indexing/query boundaries

This contract applies to the existing shared provider, not a new service/pool.
The Stage 3A.3 tools remain offline. Stage 3B adds optional durable post-seal
enqueue and an explicit executor. Stage 3C queries reuse the provider contract
through an explicit bounded process owner; they never start indexing.
See [durable ownership, leases and deployment](STAGE3B_IMPLEMENTATION.md).
See [accepted query ownership and limits](STAGE3C_IMPLEMENTATION.md).

## One explicit owner

Create one configured provider for a caller-owned indexing/evaluation lifetime.
Retain it across batches; use `try/finally { await provider.close(); }`. The
local backend owns one lazy CPU session in one child process, not one per chunk.
Do not create a provider per file, batch or question. The explicit Stage 3C
process query owner is the bounded exception to indexing's caller-owned lifetime;
do not add implicit global owners. Concurrent owners each cost another model/session; orchestration
must account for that explicitly before future integration.

For local inference keep the common provider's concurrency at one, pending queue
at four, and exact per-request deadline. Queue wait and initialization consume
that deadline. Long indexing loops need a caller-owned overall AbortSignal and
must stop submitting work on cancellation. Pass the signal to both
`documentBatches` and every `provider.embed`. Do not enqueue a whole repository.
An interactive request submitted between document batches can use the same FIFO
provider; it waits for the active batch. No hidden query priority or preemption
pool is implemented.

Production query/worker processes can be independent. Stage 3C uses exclusive
filesystem ownership around the configured local backend's complete native
session lifetime. Accepted app/worker processes share one absolute
`EMBEDDING_RESOURCE_LOCK`. Queries need explicit `single-host-shared-lock` topology
and an absolute optional configuration-module path. The query owner has one
active/four pending slots, four-second inference/five-second discovery caps,
ten-second idle close and `closeQueryEmbeddingOwner()` for explicit shutdown.
Indexing contention yields lexical fallback, without a second native session.
Never delete stale locks until the old owner and child are verified stopped.
Offline tools with direct backend ownership must not run concurrently on that
accepted boundary. Multiple hosts and serverless local inference are not accepted.
Interactive API owners have zero HTTP retries and require current project/provider
permission immediately before transmitting question text.

Artifact verification and initialization happen once per retained session.
Cancellation terminates the process; reinitialization waits for its exit. Failed
initialization is evicted. Closing settles queued work and terminates the child.
Reuse after a failure is possible; reuse after `close()` is forbidden. Native
worker threads must not replace this boundary: termination during ORT execution
previously crashed the Windows host process.

The worker gets only allowlisted OS environment variables, no `NODE_OPTIONS`,
embedding API key or answer credentials, and **no inherited Node execArgv**.
Parent `--env-file`, `--import` or `--require` would bypass environment filtering;
the Stage 3A.3 sentinel regression verifies that they are not propagated.
Only finite nonnegative allowlisted numeric diagnostics cross the metric seam.
Raw inputs/vectors are private operation payloads, not instrumentation.

## Source chunks and optional embedding units

`createChunker` remains the authority for exact verified source partitions.
`prepareEmbeddingUnits` may combine only contiguous chunks of one file/hash,
tenant/analysis/publication/revision, source, declaration and provenance. Every
original occurrence remains attached. Whitespace-only source stays in the source
snapshot without requiring a standalone vector. The current source-only input
does not attach path/symbol prose or infer enclosing extents.

Exact tokenizer counts govern grouping/model limits; byte estimates do not.
The grouping target is not a license to truncate an existing chunk. A large
existing chunk stays whole up to the verified 1,024-token cap; larger inputs
fail explicitly. Prepare per verified file for bounded future jobs. This layer
does not authenticate supplied chunks or authorize evidence serving.

`documentBatches` buffers at most 64 inputs by default (configurable up to 256),
sorts only that window, and carries each original index. Scatter results back
to those indices; never zip reordered results with the original source array.
No input text/model-space identity changes when scheduling changes. A window is
drained completely before the next, preventing long-input starvation.

The evaluated conservative grouping candidate is retained as an explicit
experiment; the default evaluator uses single exact chunks. Unit reduction is
small, so broader sibling/file/enclosing/context merging is not adopted without
separate quality evidence. Lexical pattern categorization in the fragmentation
report is diagnostic only and is not production source admission or routing.

## Pure reuse and Stage 3B

`planEmbeddingReuse` accepts caller-supplied, already authorized previous vectors.
It performs no I/O and retains no cache. Match organization, full vector-space
identity, input hash, preparation/source policy and valid vector dimensions.
Current occurrences always replace old occurrence metadata. Changed exact input,
context/preprocessing template, policy or model space must miss. Renamed files
can reuse a raw-source-only vector when the exact input is unchanged; a future
path-context template would change that input. Duplicate conflicting vectors
are rejected rather than arbitrarily chosen.

Stage 3B implements durable jobs, idempotence, resume/checkpoint state, RLS,
retention, publication coverage and persistent vector storage. Its explicit
executor owns one provider and a database-wide advisory lock across model batches.
Store occurrence identities separately from input/vector identities. Do not use
an embedding hash as permission to read source. Semantic candidates still enter
the existing retrieval seed boundary and follow existing graph, source hash,
evidence budget, citation and final caller/publication/abort checks. Keep lexical
retrieval available when semantic infrastructure is absent or fails. No new
planner, endpoint or competing retrieval/provider abstraction is necessary.
