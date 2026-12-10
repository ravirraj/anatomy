# Stage 3A implementation and verification

Date: 2026-12-10. Baseline: committed Stage 2B `196acda`, preserved outside Git
before changes. Scope: [approved foundations](specs/embeddings-stage3a.md).
No commits/pushes, weights, dependency installation, migrations or live source
transfer. `.claude/settings.local.json` is preserved.

## Architecture reused

The standalone chunker validates analysis inputs with `readAnalysis`, consumes
canonical IR or the existing ParseResult-to-IR converter, and uses
SemanticFactsV1 declaration sites/owner/context/capabilities when present.
`createSourceIndex` verifies exact source bytes, hash, UTF-8 boundaries and
physical coordinates. No language syntax detection, new parser or admission
change exists. The host must supply an authorized sealed-publication snapshot
and RLS-read eligible file rows. Equality of identity strings inside a pure
function is not authorization. No database/network/source fetching occurs there.

Nothing imports these foundations into live ingestion or Q&A. The existing
extension seams in [Hybrid Graph RAG planning](HYBRID_GRAPH_RAG_EXTENSION_POINTS.md)
remain the sole future retrieval path. The deterministic planner is byte-unchanged.

## Files and reasons

| Files | Purpose |
|---|---|
| `lib/embeddings/chunks.ts` | Standalone validated structural chunks and provenance |
| `lib/embeddings/provider.ts` | Typed bounded/cancellable provider contract and vector validation |
| `lib/embeddings/remote.ts`, `config.ts` | Explicit optional API processing and default-disabled configuration |
| `lib/embeddings/model-manifest.ts`, `setup.ts` | Blocked pinned candidate and integrity/activation tooling |
| `scripts/test-embedding-chunks.mjs`, `test-embeddings.mjs` | Source, identity, privacy, failure and setup regressions |
| `scripts/bench-embedding-chunks.mjs`, `bench-embeddings-live.mjs`, `setup-embeddings.mjs` | Explicit offline/live/setup tools |
| `scripts/qa-performance-harness.mjs`, `test-qa-{routing,performance,hardening}.mjs` | Selected-checkout imports; held-out provenance maintenance |
| `package.json`, `.env.example`, `.gitignore`, `.dockerignore` | Commands, safe configuration and artifact exclusions; no dependencies |
| Project/spec/setup/extension documentation | Actual state, constraints, results and next-stage seams |

## Chunk algorithm and identity

Each source is verified against its indexed hash/size and copied before use.
Semantic extents are rechecked against bytes. Invalid physical extents cannot
establish declaration authority and become explicitly labeled bounded windows;
malformed analysis contracts fail explicitly. Canonical compatibility symbols
use only recorded inclusive line extents, never guessed declaration ends.
Missing extents produce windows. The old direct IR contract's ASCII identifier
restriction remains; Unicode semantic-envelope records work without changing
that pre-existing contract or parser.

Meaningful structural kinds include functions/methods/constructors, classes,
interfaces/types/records/enums, namespaces/modules and module-level constants/
variables. Parameters, local variables and member fields remain within enclosing
implementation code. A sorted boundary sweep with an innermost-extent heap
partitions nested/overlapping declarations deterministically. Parent fragments
retain their identity and owner/scope. Equal extents have deterministic ties;
duplicate identical units are removed. Every byte, including imports, comments,
module context, gaps and tails, is emitted exactly once. No code is dropped for
a token budget. Empty files explicitly return zero chunks.

Default target: 384 estimated tokens, with a 1,152 UTF-8-byte maximum window.
It is a sizing estimate, not model-token measurement. Splits prefer nearby LF
boundaries and never split UTF-8 code points. CRLF/BOM/source bytes are preserved.
Oversized declarations become bounded declaration windows. Limits are explicit:
8 MiB source and 10,000 selected declaration sites per file; oversized resources
return `resource-limit`, not partial success. Skipped/quarantined files and scope
mismatches fail closed. Partial/missing semantic coverage is recorded, not
upgraded to complete coverage.

Occurrence IDs bind organization, analysis, publication, repository/revision,
file ID/path/hash, exact half-open byte span, declaration/producer identity,
policy version and target. Physical positions use one-based lines and zero-based
UTF-8 byte columns. They are not JavaScript UTF-16 offsets. `embeddingInputId`
hashes the exact raw source input separately; model/vector-space identity and
any future context template must also key an embedding result. Context metadata
is separate from source text and cannot alter citation coordinates. No persistent
cross-publication or cross-tenant reuse is implemented or authorized.

## Provider interface, security and resource behavior

`embed({kind, inputs, signal, timeoutMs})` returns typed success/failure, ordered
vectors and a vector-space ID. Identity includes model/revision, tokenizer,
preprocessing, pooling, normalization, artifact and dimensions. Remote endpoint/
protocol/prefix identities are also bound. There is no implicit compatibility
between models, aliases, endpoints or preprocessing policies. Provider-managed
revisions remain an operator/vendor contract, not independently attested weights.

Disabled mode has no backend effects. The optional factory is lazy; local mode
fails with `unverified-model`, and API mode requires separate credentials plus
explicit authorization. No fallback sends source externally. No inputs, vectors,
keys or response bodies are logged. Redirects are refused for credentialed API
calls. Source and secrets cannot leak through provider error strings: failures
are fixed typed codes. Model setup downloads only artifacts, with no repository
content or credentials in those requests.

Defaults are concurrency one, pending four, batch four and 15 seconds including
queue wait/retries. Hard bounds cover dimensions, per-input bytes, aggregate
bytes, batch count, concurrency/queue size, response bytes and retries. Input
text is snapshotted before queueing. Pre-abort, queued cancellation, timeout,
active stream cancellation and shutdown are tested. A non-cooperative backend
retains its slot until it settles, avoiding accidental oversubscription; native
preemption requires the deferred isolated worker. Initialization failures are
not memoized as success; the shared contract permits a subsequent attempt.

API adapters implement OpenAI-compatible float/index responses and Voyage's
query/document mode with truncation disabled. Wrong/missing/duplicate indices,
partial results, mismatched reported model, wrong dimensions, non-finite/zero
vectors and incorrect declared L2 norm are rejected. Batch results are reordered.
429/5xx retry count/backoff are bounded; longer Retry-After values stop rather
than retry early. Gemini/Cloudflare-specific adapters are deliberately absent.

## Local model investigation — activation blocked

Upstream describes CodeRankEmbed as a 137M, 8,192-context NomicBERT bi-encoder
with a query instruction; documents are raw code. Its pinned config reports
768 dimensions. The pinned SentenceTransformers pooling config selects CLS,
and modules list Transformer/Pooling without a Normalize module. The community
INT8 card instead describes mean pooling plus L2 normalization. This discrepancy
blocks activation; hashes alone cannot resolve model equivalence.
[Upstream card](https://huggingface.co/nomic-ai/CodeRankEmbed),
[pooling config](https://huggingface.co/nomic-ai/CodeRankEmbed/raw/3c4b60807d71f79b43f3c4363786d9493691f8b1/1_Pooling/config.json),
[community card](https://huggingface.co/MisterTK/CodeRankEmbed-onnx-int8).

| Artifact | Pinned revision | Bytes from repository metadata |
|---|---|---:|
| Upstream FP32 `model.safetensors` | `3c4b60807d71f79b43f3c4363786d9493691f8b1` | 546,938,168 |
| Community `model_int8.onnx` | `517b14edd1db9c75b2c63b54d857d5055d675580` | 1,241,761 |
| Community external `model_int8.onnx.data` | same | 273,693,696 |
| Community tokenizer JSON | same | 711,649 |
| Community config / tokenizer config | same | 1,608 / 1,447 |

The candidate total is **275,650,161 bytes**, including all five listed files,
not a 1.2 MB standalone model. Large-file SHA-256 values come from published
LFS metadata; large weights were not downloaded or locally hashed. Small
configuration/tokenizer files were fetched at pinned revisions and locally
hashed. The metadata transcript is saved outside Git with validation logs.
[Pinned repository metadata](https://huggingface.co/api/models/MisterTK/CodeRankEmbed-onnx-int8?blobs=true).

Both model cards declare MIT. No native/tokenizer runtime was installed or
added to the lockfile. License notices and complete artifact/runtime attribution
must be incorporated before activation; the blocked manifest is an inventory,
not a claim that deployment license compliance is complete.

There is **no implemented or accepted native inference backend** in this patch.
Missing-model/initialization/vector failures have a shared typed contract and
mock coverage, but no ONNX session/worker/tokenizer lifecycle is claimed. The
configuration/setup rejection is intentional under the user's unverified-export
exception. No other model was silently substituted; Potion was unnecessary
without a live comparison. A dedicated worker is the chosen local hosting
direction, with conservative threads/batches/queue limits; it remains blocked
along with native runtime installation and platform acceptance.

## Reproducible conversion and evaluation path

An acceptable follow-up must pin upstream weights/config/tokenizer/custom model
sources, audit that custom code and pin exporter/runtime environments. Export
FP32 with explicit token IDs, attention mask (and token-type IDs if required),
dynamic batch/sequence axes and the upstream-selected pooling. Verify padded
versus unpadded, short/long, Unicode, empty/overlimit and heterogeneous batches
against SentenceTransformers. Confirm every ONNX external-data reference is a
listed, hash-verified artifact. Do not add normalization just because another
model uses it; any changed policy gets a distinct vector-space identity.

Only after FP32 parity should a pinned ONNX quantization recipe create INT8.
Inspect unsupported operators/attention behavior and compare absolute/numerical
errors, norms and ranks across realistic lengths. Then evaluate retrieval
metrics on design questions and the separate held-out set without tuning on
held-out answers. Cosine agreement alone is insufficient. Publish exact commands,
tool versions, hashes, license files, fixtures, output names/shapes and parity
thresholds in a new reviewed manifest. This path is evaluated/documented, not
executed or a promised reproducible export artifact.
[ONNX quantization guidance](https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html).

## Setup and deployment

See [contributor and Docker instructions](EMBEDDINGS_FOUNDATIONS.md). Setup is
optional, atomic and integrity-gated. Default images contain no weights; the
cache is excluded from Git/build context. Future local models use an explicit
persistent directory/volume and optional native-runtime image, with no ordinary
startup download. API contributors require no local model. Hosted local
inference runs on the server, not the visitor's computer.

## Measurements and verification

Host: Windows x64, Node 24.21.0, Intel i5-12450HX (12 logical CPUs), 15.71 GiB
reported RAM. No GPU/native inference was used. The following are real chunking
measurements and mock-Q&A comparisons, not live embedding inference timings.

### Chunk-generation benchmark

Fourteen existing parser fixtures, 65 files, 12,107 exact source bytes. Each run
asserts concatenated chunks equal the original raw file bytes. Snapshot validation
time is separate from chunk time; parser creation time is excluded from both.

| Estimated target | Chunks | Declaration fragments | Source windows | Snapshot ms | Chunk ms | CPU ms | Max process RSS |
|---|---:|---:|---:|---:|---:|---:|---:|
| 256 | 309 | 154 | 155 | 42.43 | 59.35 | 93 | 146.37 MiB |
| 384 | 309 | 154 | 155 | 45.56 | 52.87 | 109 | 146.14 MiB |
| 512 | 309 | 154 | 155 | 42.73 | 53.06 | 30 | 150.99 MiB |

The maximum chunk is 397 bytes, so these tiny fixtures do not distinguish target
sizes. Average payload is only 39.2 bytes: small declaration/gap fragments remain
common. Initial measurement exposed excessive parameter/local fragmentation
(463 chunks); keeping those facts in their enclosing structural units reduced
it to 309 without dropping bytes. This was source-structure policy evaluation,
not tuning against held-out answers. The default 384 is provisional: real larger
repositories and a verified tokenizer/quality evaluation are required before
production indexing. Oversized splitting is separately exercised by a large
Unicode declaration test. Reported RSS includes the parser/TypeScript process,
not incremental chunker memory or local-model idle/peak memory. Short CPU samples
are coarse and vary with GC/scheduling; no utilization/capacity claim is inferred.

### Existing Q&A routing benchmark — embeddings disabled

Five samples/version against the preserved full Stage 2B checkout. All evidence
path/coverage-pass assertions pass. Database counts and provider calls match.

| Workload | Before ms | After ms | DB operations | Provider calls |
|---|---:|---:|---:|---:|
| Symbol | 31.22 | 30.56 | 13 → 13 | 0 → 0 |
| File | 21.52 | 19.19 | 13 → 13 | 0 → 0 |
| Symbol repeat | 17.37 | 19.62 | 12 → 12 | 0 → 0 |
| Qualified symbol | 18.35 | 17.62 | 12 → 12 | 0 → 0 |
| Explanation | 127.73 | 129.94 | 54 → 54 | 1 → 1 |
| Ambiguous | 60.75 | 53.04 | 34 → 34 | 1 → 1 |
| Complex | 63.06 | 66.51 | 42 → 42 | 1 → 1 |

Total routing-workload provider calls remain 3 → 3. Four eligible factual cases
retain zero generation calls. Golden routing is 28/28 correct, 4/28 indexed,
zero incorrect routes; consumer fact cases are 8/8. Held-out routing remains
38 cases, 6 indexed, 32 general retrieval, zero incorrect fast paths. All 29
unrecognized questions retain retrieval access; no embeddings affect this result.

### Existing general-Q&A performance benchmark — embeddings disabled

| Workload | Before ms | After ms | DB operations |
|---|---:|---:|---:|
| Cold | 133.84 | 130.37 | 55 → 55 |
| Identical repeat | 17.67 | 17.04 | 12 → 12 |
| Warm distinct | 62.38 | 55.62 | 37 → 37 |
| Complex | 60.35 | 66.66 | 42 → 42 |

All served evidence paths/pass counts and per-table counts match. These are
small sequential synthetic runs; positive/negative millisecond variation is not
a live speedup claim. Preserve the separate Stage 2B caveat: its counterbalanced
cold median increased 181.43 → 199.31 ms, concentrated in mock generation, with
cause unresolved. This patch does not claim to fix it.

### Typecheck

`pnpm typecheck`: exit 0 after final implementation change.

### Lint

`pnpm lint`: exit 0, zero errors and the same 55 existing warnings.

### Main tests

`pnpm test`: exit 0, all 55 chained commands. New foundations: 25/25 tests
(10 chunk and 15 provider/setup); Stage 2B 8/8, routing 15/15, Stage 1B 15/15,
fixture integrity 14/14 and all existing suites pass. The first development
runs exposed invalid new fixtures (missing coverage reasons/counts, an unsupported
IR Unicode shape and an extra legacy field); fixtures were corrected to satisfy
existing contracts, without weakening those contracts. No final test failure.

Baseline checks additionally run the updated routing/hardening/performance
scripts against Stage 2B: 15/15, 8/8, 15/15. An independent Node loader guard
observed 119 implementation modules and rejected any current-checkout or
embedding-module import; the baseline routing run passes. This verifies the
evaluation-maintenance fix rather than merely assuming root arguments work.
The same guard detects the old routing evaluator importing from its script's
checkout despite a different selected root, reproducing the pre-fix defect
without editing either implementation.
Historical held-out grammar SHA remains in the dataset; the ordinary test no
longer asserts the entire planner file hash. The current planner was independently
compared byte-for-byte to Stage 2B and its LF hash remains
`35117081d006bc3e232c95befa09dfbaa135eb93151d60f0835067f009475ac5`.

### Budget tests

`pnpm test:budget`: exit 0, 330/330 (87 + 51 + 97 + 95).

### Build and packaging

`pnpm build`: exit 0, three existing parser dynamic-filesystem tracing warnings.
Eleven page/route traces were inspected. Two broad existing traces list the new
small TypeScript source files because they trace the whole project; this is
packaging inclusion, not an executable import. Generated server JavaScript has
no embedding implementation markers. No native runtime, weights or embedding
initialization is bundled. Live planner/retrieval/coverage/service/cache files,
lockfile, Dockerfile and Compose are byte-unchanged. No extra DB/provider work
appears in the controlled Q&A runs. No live startup memory benchmark is claimed.

### Local/API acceptance, integrity and deployment limits

`node scripts/setup-embeddings.mjs` exits 1 as expected with `unverified-model`,
before download. `node scripts/bench-embeddings-live.mjs` exits 1 without explicit
live opt-in. Both guards were exercised. Setup integrity/interruption/reuse tests
use tiny synthetic artifacts, not real model weights. Provider HTTP tests use
injected deterministic transports; no remote credentials or paid API were used.

Weights installed: 0 bytes. Native runtime installation: none. Actual inference
initialization/idle memory/peak memory/CPU/query latency/code throughput and
FP32-versus-INT8 numerical/retrieval quality are **not measured**. No native
Windows/Linux/macOS/container compatibility claim follows from mock tests.
No design or held-out semantic retrieval-quality comparison was performed;
existing routing evaluations are not embedding-quality evidence.

## Verdict and commit readiness

The implemented standalone chunk/provider/API/integrity foundations pass local
validation and can be reviewed/committed as a **gated foundation checkpoint**.
Stage 3A's working local-inference and live-quality objectives remain blocked;
this is not full Hybrid Graph RAG readiness or completed local embedding support.
The blocker is concrete pooling/export ambiguity, unresolved tokenizer/mask/
normalization parity, runtime/deployment acceptance and required license material.
No automatic commit/push occurred. Detailed contributor steps explain the
blocked local workflow rather than presenting it as functional.

VERDICT: PASS

## Stage 3B proposal — not implemented

Persist publication-owned chunk occurrences separately from model-specific
embedding rows, with explicit organization ownership, RLS, sealed publication
membership and retention/cleanup. Bind vector dimensions and complete space ID
to each index; no cross-model queries or automatic migration. Build only from
verified eligible publication source, expose indexing coverage/failure state and
leave lexical/graph answers available while embeddings are unavailable.

Later candidate retrieval should enter the existing `TargetWindow` seed
collection before rank fusion/graph expansion, with current source/hash/eligibility
and final caller/publication/citation checks. No competing answer pipeline,
semantic answer cache or deterministic grammar change is needed. Persistence,
pgvector/indexes, ingestion integration, fusion and production semantic retrieval
require separate approval and evaluation. Local model approval remains a
prerequisite for claiming a functioning CPU-only local embedding workflow.
