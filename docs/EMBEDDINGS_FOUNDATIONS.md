# Embedding foundations — Stage 3A

These are standalone tools, not production semantic retrieval. Ingestion and
Q&A never import or invoke them. Existing lexical/graph retrieval, deterministic
grammar, authorization, publication checks, citations and answer caches remain
unchanged. [Implementation evidence and limitations](STAGE3A_IMPLEMENTATION.md)
are separate from these setup instructions.

## Ordinary contributor

Install and run Anatomy as before. `EMBEDDING_MODE=disabled` is the default.
No embedding key, native runtime, weights, inference worker or additional
container is required. Tests use deterministic mocks. Installation, application
startup, build and tests do not download weights. No dependencies were added.

## Local semantic contributor — currently blocked

`pnpm embeddings:setup` is explicit and optional. It currently exits nonzero
with the CodeRankEmbed compatibility blocker **before downloading anything**.
The bundled candidate manifest is not an approved inference model. Setting
`EMBEDDING_MODE=local` and `EMBEDDING_MODEL=coderankembed-int8` creates a lazy
provider whose calls return `unverified-model`; no ONNX session starts and no
remote fallback is possible. Repeated failures do not create cached successes.

The current stage does not provide working local inference. No optional runtime
installation is recommended yet: tokenizer/export/pooling parity must be
resolved first. `EMBEDDING_THREADS` defaults to 2 and batch size to 4; they are
validated future local constraints, not evidence that an inference worker is
implemented. Native execution must be hosted in a dedicated worker with one
active session, bounded pending requests and abort/shutdown termination before
local activation is enabled. A worker thread is preferable to main-thread ONNX
inference, but native execution may require worker termination to preempt a
non-cooperative run. This has not been implemented or benchmarked.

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
the CLI only selects the bundled manifest. It downloads exact listed files to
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

For a future approved local backend, install the pinned optional ONNX/tokenizer
runtime in an opt-in image and mount a writable named model volume at a fixed
path, for example `/models/anatomy`, with `EMBEDDING_MODEL_DIR` set to that path.
Run setup explicitly against that volume once; startup must only verify/load,
never download. Keep the volume across container recreation. Limit the container
to two CPUs initially, one inference worker/session, two intra-op threads and
batch four; measure actual RAM before imposing a memory limit. These are design
settings, not a tested runnable local-inference image or measured RAM guarantee.
Local means inference on the Anatomy **server**, not on a website visitor's CPU.

ONNX Runtime documents CPU Node binaries for Windows/Linux/macOS on x64/arm64.
That is upstream availability, not verified Anatomy compatibility. Windows
Node tests/build were exercised here; no native ONNX, Linux/macOS execution or
container inference acceptance was performed. Native runtime/tokenizer versions,
licenses, install size and glibc/architecture compatibility still need verification
before a local backend is approved.
[Runtime platform table](https://onnxruntime.ai/docs/get-started/with-javascript/node.html).

## Commands

`pnpm test:embeddings` runs normal mock/unit regressions without network or model
files. `pnpm bench:chunks` reports source coverage and standalone chunk CPU/time/
process RSS over the existing fixtures; pass 256 or 512 to vary the target.
`pnpm embeddings:setup` fails closed while the candidate is blocked.
`pnpm bench:embeddings:live` requires explicit opt-in and provider configuration.
No ordinary command starts inference, even if embedding variables are present:
the standalone factory is not called by the application.
