# Embedding foundations — Stage 3A

This page describes the original standalone foundations. Stage 3B subsequently
adds optional durable indexing and Stage 3C adds explicit default-disabled semantic
query candidates to existing retrieval. Deterministic grammar and source/citation/
authorization contracts remain. Enabled general answers bypass caches; disabled
behavior and factual caches remain unchanged. [Current Stage 3C activation and
acceptance](STAGE3C_IMPLEMENTATION.md). [Original evidence](STAGE3A_IMPLEMENTATION.md)
is historical.

Stage 3A.2 supersedes the original local-inference blocker for the official FP32
model. Use the [current setup/export guide](EMBEDDINGS_LOCAL.md) and
[acceptance report](STAGE3A2_IMPLEMENTATION.md). Community INT8 remains blocked.

## Ordinary contributor

Install and run Anatomy as before. `EMBEDDING_MODE=disabled` is the default.
No embedding key, native runtime, weights, inference worker or additional
container is required. Tests use deterministic mocks. Installation, application
startup, build and tests do not download weights. Root dependencies are unchanged;
local contributors explicitly install the separately locked optional runtime.

## Local semantic contributor — official FP32

Install the optional CPU runtime with `pnpm embeddings:runtime`. Reproduce or
obtain the exact reviewed FP32 bundle, then run `pnpm embeddings:setup --from
<export-directory>`. The conversion is not externally published; setup does not
pretend it can download an unpublished graph. Later setup calls hash/reuse it.
No Python is required for Node inference.

Set `EMBEDDING_MODE=local` and `EMBEDDING_MODEL=coderankembed-fp32`. The backend
lazily verifies artifacts and loads one CPU session in a child process. Defaults
are two threads, batch two (maximum four), one active request and a bounded queue. Cancellation
terminates the child; failed initialization can recover on a later call. Native
process isolation contains the Windows crash observed when terminating an active
ONNX worker thread. Local failures never activate remote processing.

The operational cap is 1,024 exact model tokens, including special tokens and
query instruction; oversized inputs fail without truncation. Output is raw
768-dimensional CLS without normalization. See the current guide for actual
resource measurements, platform acceptance and contributor distribution limits.

## API semantic contributor

Use the standalone `configuredEmbeddingProvider()` API from
[config.ts](../lib/embeddings/config.ts), or the explicit live smoke command.
Copy the commented embedding section in [.env.example](../.env.example) and
supply every required model-identity field. The endpoint is the **full HTTPS
embeddings URL**. `EMBEDDING_REMOTE_AUTHORIZED=true` explicitly permits sending
the supplied inputs to that endpoint. An answer-generation key never enables
embeddings. Review the provider's processing terms before granting permission.
This setting does not activate ingestion or Q&A embedding processing in Stage 3A.

Supported protocols are `openai` and `voyage`; neither is automatically enabled.
Voyage uses `input_type=query|document`, float output, explicit dimensions and
`truncation=false`. OpenAI-compatible mode sends float output/dimensions and
optional explicit query/document prefixes. Endpoint and actual preprocessing
participate in vector-space identity. Arbitrary endpoints must implement this
contract; compatibility with a named vendor is not presumed from its URL.

Voyage's current catalogue recommends `voyage-code-4` for new code retrieval;
`voyage-code-3` remains documented. Neither was called in this iteration.
[Provider catalogue](https://www.mongodb.com/docs/voyageai/models/text-embeddings/),
[request contract](https://docs.voyageai.com/reference/embeddings-api).

The default conservative input ceiling is 4,096 UTF-8 bytes per input and four
inputs per batch. Prefix bytes count against the limit. This is not an exact
token count: no tokenizer is installed. The configured ceiling must be safe for
the selected model; provider-side no-truncation/error behavior is also required.
In particular, do not configure an OpenAI-compatible service that silently
truncates. Queue/concurrency/retry limits cannot compensate for an incompatible
tokenizer or undocumented model limit. Oversized inputs are rejected, not split
or truncated by the provider. Chunks can be regenerated with a smaller policy.

Provider calls support a caller signal and an overall deadline including queue
wait and retries. Defaults: one active request, four pending, 15-second deadline,
one HTTP retry (at most two retries allowed); backoff is bounded to two seconds.
A larger Retry-After is returned as a failure instead of retried early. Vectors
must be finite/nonzero, correctly dimensioned and complete with unique indices;
an `l2` identity additionally requires a unit norm. Returned indices are reordered
into input order. Failure codes distinguish configuration, unavailable/blocked
models, queue exhaustion, cancellation, timeout, malformed output and API errors.
These are availability failures, never evidence that repository source is absent.

```sh
# Explicitly supply environment variables using your shell or an env-file.
# The smoke sends two built-in public code snippets, not repository files.
EMBEDDING_LIVE_ACCEPTANCE=true pnpm bench:embeddings:live
```

On PowerShell set `$env:EMBEDDING_LIVE_ACCEPTANCE = 'true'` before the command.
The script reports live query/batch timing and process memory only on success;
it is a smoke, not a retrieval-quality benchmark. It never prints vectors,
inputs, endpoints or keys. No live acceptance or paid call ran for this patch.

## Model distribution and integrity

[The versioned manifest](../lib/embeddings/model-manifest.ts) records pinned
repositories/revisions, required artifacts, sizes/hashes, identity and the
explicit blocker. Metadata integrity and numerical export correctness are
different claims. A matching hash does not make a community export correct.

The setup primitive accepts only reviewed, compatibility-verified manifests;
the CLI selects the FP32 manifest. Until publication it requires an explicit
local export bundle, while reviewed downloadable manifests use pinned URLs.
It stages exact listed files in
a private staging folder, verifies size/SHA-256 and atomically activates the
directory only after all checks pass. Interrupted/corrupt attempts do not
activate incomplete files. Verified existing artifacts are hashed and reused;
corrupt active directories are rejected for explicit operator repair. Concurrent
attempts cannot replace an active directory. Known staging files are cleaned on
ordinary errors; process termination may leave an inactive `.setup-*` directory
for manual removal. No remote Python or model code is executed.

The default cache is `.cache/anatomy-embeddings`, ignored by Git and Docker.
`EMBEDDING_MODEL_DIR` may specify an operator-controlled persistent directory.
Do not configure it inside repository source, check weights into Git, add Git
LFS or package models into the normal application image. Before approving a
future manifest, include required license text/attribution, tokenizer configuration,
all external-data shards and reviewed export/runtime compatibility metadata.

## Docker and supported environments

The current [Dockerfile](../Dockerfile) uses Node 24.21 Bookworm slim;
[Compose](../compose.yaml) has the existing bootstrap/application services and
runtime volume. They remain unchanged. No mandatory native dependency, model
download, GPU or inference service is introduced. Docker's build context excludes
the default model cache, preventing accidental image inclusion.

For the optional local backend, install the pinned ONNX/tokenizer
runtime in an opt-in image and mount a writable named model volume at a fixed
path, for example `/models/anatomy`, with `EMBEDDING_MODEL_DIR` set to that path.
Run setup explicitly against that volume once; startup must only verify/load,
never download. Keep the volume across container recreation. Limit the container
to two CPUs initially, one inference worker/session, two intra-op threads and
batch four; measure actual RAM before choosing production limits. The optional
acceptance image passed Linux x64 inference at two CPUs and 3 GiB, including
parity/cancellation/recovery. That is not a universal minimum RAM guarantee.
Local means inference on the Anatomy **server**, not on a website visitor's CPU.

ONNX Runtime documents CPU Node binaries for Windows/Linux/macOS on x64/arm64.
That is upstream availability, not verified Anatomy compatibility. Windows
Node inference was verified on Windows x64 and Linux/glibc x64 in Docker.
macOS, ARM and musl remain unverified/unsupported by the current backend.
[Runtime platform table](https://onnxruntime.ai/docs/get-started/with-javascript/node.html).

## Commands

`pnpm test:embeddings` runs normal mock/unit regressions without network or model
files. `pnpm bench:chunks` reports source coverage and standalone chunk CPU/time/
process RSS over the existing fixtures; pass 256 or 512 to vary the target.
`pnpm embeddings:setup` reuses a verified installed FP32 bundle, or requires
`--from <export-directory>` until an approved artifact is published.
`pnpm bench:embeddings:live` requires explicit opt-in and provider configuration.
No ordinary command starts inference, even if embedding variables are present:
the standalone factory is not called by the application.
