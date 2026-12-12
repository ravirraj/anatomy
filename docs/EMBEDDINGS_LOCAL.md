# Optional CodeRankEmbed FP32 — local setup and distribution

Stage 3A.2 setup, updated for [Stage 3B optional persistent indexing](STAGE3B_IMPLEMENTATION.md).
Standalone tools, the explicit durable worker and optional Stage 3C Q&A use this
model. Local means the machine hosting Anatomy. Disabled
remains the default; ordinary contributors need no model, Python, tokenizer or
native runtime. API mode remains separate and explicitly authorized.

## Explicit optional query setup (Stage 3C)

After model/runtime integrity setup and a ready Stage 3B index, apply the reviewed
query-authorization migration through normal deployment tooling. This session
applied it only to its isolated test database. For Node 24 self-hosted operation,
configure absolute server paths, for example:

```dotenv
EMBEDDING_MODE=local
EMBEDDING_QUERY_ENABLED=true
EMBEDDING_QUERY_TOPOLOGY=single-host-shared-lock
EMBEDDING_QUERY_MODULE=C:/Users/thorfinn/projects/cartograph/lib/embeddings/config.ts
EMBEDDING_RESOURCE_LOCK=C:/Users/thorfinn/projects/cartograph/.cache/anatomy-embeddings/inference.lock
```

Every app/indexing process must receive the same physical lock path. Existing
model/runtime directory settings still apply. Worker CLIs need that environment
explicitly (for example Node's existing `--env-file` convention). The separately
deployed configuration/source module and dependencies must be available to Node's
native TypeScript loader. Ordinary Next bundles deliberately exclude optional
runtime/weights; this does not automatically enable default Docker standalone or
serverless deployments. No UI or automatic model download is added.

The bounded owner closes after ten idle seconds; explicit hosts/tests can call
`closeQueryEmbeddingOwner()` during shutdown. Contention, unsupported topology,
missing setup/index or the five-second discovery deadline preserve lexical serving.
Verify a crashed owner/child stopped before removing lock residue. API mode uses
existing explicit remote settings plus fresh project authorization, with zero
interactive HTTP retries. [Acceptance and limits](STAGE3C_IMPLEMENTATION.md).
Anatomy span quality is not promoted; hosted/live Q&A remains unverified.

## Install only the optional Node runtime

```sh
pnpm embeddings:runtime
```

This installs the independently locked package in `tools/embeddings/runtime`,
using `--ignore-workspace --frozen-lockfile --ignore-scripts`. The root application
lockfile/dependencies are unchanged. Pins: `onnxruntime-node@1.23.2` (MIT),
`@huggingface/tokenizers@0.2.0` (Apache-2.0). The archive helper is overridden to
`adm-zip@0.6.1` after audit identified vulnerable older installer dependencies.
Lifecycle scripts are disabled, preventing optional CUDA/runtime downloads.
Bundled CPU binaries work in the tested Windows x64 and Debian/glibc Linux x64
environments. macOS, ARM and Alpine/musl are not accepted platforms here.

## Import an already verified export bundle

The ONNX conversion is **not published** at an external artifact URL. The setup
command does not pretend it can download an unpublished graph from the official
weights repository. A developer must first reproduce the conversion below or
obtain the exact reviewed bundle from a collaborator.

```sh
pnpm embeddings:setup --from /absolute/path/to/verified-export
# Later invocations hash/reuse the installed artifacts without re-copying:
pnpm embeddings:setup
```

The six required files and their exact sizes/hashes are in
[the FP32 manifest](../lib/embeddings/model-manifest.ts). Setup verifies every
file, stages atomically and activates only complete verified bundles. Corrupt
existing installations are rejected for explicit repair. Aborted setup does
not activate partial files; hard process termination can leave an inactive
`.setup-*` directory. Do not edit hashes merely to accept an unknown graph.

The cache defaults to `.cache/anatomy-embeddings`; both Git and Docker exclude
it. The actual installed bundle is beneath
`coderankembed-fp32-3c4b60807d71f79b43f3c4363786d9493691f8b1`.
`EMBEDDING_MODEL_DIR` names the **cache parent**, not the bundle directory.

```dotenv
EMBEDDING_MODE=local
EMBEDDING_MODEL=coderankembed-fp32
EMBEDDING_THREADS=2
EMBEDDING_BATCH_SIZE=2
# Optional overrides:
# EMBEDDING_MODEL_DIR=.cache/anatomy-embeddings
# EMBEDDING_RUNTIME_DIR=tools/embeddings/runtime
```

No API key is read or passed to the inference process. Local failure never
activates a remote provider. The model is loaded lazily, in one child process
per provider instance. Callers should retain one configured provider rather
than construct one per input. The existing provider bounds pending requests
and deadlines; closing it terminates its process and session. A process boundary
is intentional: terminating an active native ONNX worker thread crashed Node
on Windows during acceptance. Child-process termination contains native faults,
settles the active request and lets later requests initialize again.

The operational cap is **1,024 exact model tokens**, including special tokens
and the query instruction. The upstream architectural context limit is larger;
the exported rotary cache and tested host policy deliberately stop at 1,024.
No silent truncation occurs. Use smaller structural chunks or an explicitly
reviewed new export/policy for larger inputs. The query prefix is
`Represent this query for searching relevant code: `; documents receive raw
source. Output is the final hidden state's CLS vector, 768 dimensions, with
**no added L2 normalization**. Similarity evaluation normalizes only when computing
cosine; it does not redefine the embedding output or vector space.

## Reproduce the reference and ONNX conversion — developers only

This path downloads the approved official 546,938,168-byte safetensors weights
once, plus small pinned source/tokenizer/configuration files. Ordinary users of
a reviewed ONNX bundle do not need upstream weights or Python.

```sh
pnpm embeddings:reference:fetch /absolute/path/to/upstream
```

The source manifest pins revision `3c4b60807d71f79b43f3c4363786d9493691f8b1`
and every artifact SHA-256. Downloads use private partial files, verify before
rename and reuse existing verified files. This command executes no downloaded
code. The two custom Python files were reviewed; the exporter verifies their
hashes before importing them. It constructs the official classes directly,
strictly loads safetensors, disables Hub networking and does not use
`trust_remote_code`, AutoModel or pickle loading.

Use Python **3.11.14**, a fresh virtual environment and the exact resolved
[reference lock](../tools/embeddings/reference-requirements.lock). Install
CPU PyTorch from its official CPU index, then the remaining versions from PyPI:

```sh
python -m venv /absolute/path/to/reference-env
# Activate that environment, or use its explicit python executable.
python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.6.0+cpu
python -m pip install -r tools/embeddings/reference-requirements.lock
python tools/embeddings/reference_export.py --source /absolute/path/to/upstream --output /absolute/path/to/export
```

The complete lock includes `torch==2.6.0+cpu`; after the CPU install it is already
satisfied. `tools/embeddings/requirements.txt` records the primary development
pins. Python is never an application/container inference dependency.

The exporter uses PyTorch 2.6.0+cpu, Transformers 4.45.2, ONNX 1.17.0, opset 17,
and ONNX Runtime 1.23.2 for CPU reference parity. Inputs are int64 `input_ids`,
`attention_mask`, `token_type_ids`; output is float32 `embeddings[batch,768]`.
Batch and sequence axes are dynamic within the supported cap. Rotary tables
are warmed to 1,024 positions before tracing; trace warnings around cache/shape
branches are recorded and justify the hard cap. There are no external ONNX data
files in this export; all weights are in `model.onnx`. A different graph hash
requires review/parity and a new manifest, even when source weights are identical.

Reference parity thresholds were fixed before evaluation: maximum absolute error
0.002, mean absolute error 0.0002, cosine at least 0.99999, padding/batching max
difference 0.002; exact tokenizer IDs/masks. Current measured errors are much
smaller; see [acceptance evidence](STAGE3A2_IMPLEMENTATION.md). This is numerical
and retrieval evidence, not an assertion that loading any ONNX file is sufficient.

## Explicit acceptance and offline evaluation

Set `EMBEDDING_LOCAL_ACCEPTANCE=true` and `EMBEDDING_EXPORT_DIR` to the development
export containing `reference-parity.json`, then run:

```sh
pnpm test:embeddings:local
pnpm bench:embeddings:local
pnpm bench:chunks:repository /path/to/repository /path/to/offline-output
pnpm eval:embeddings /path/to/offline-output --prepare
```

For PowerShell use `$env:NAME = 'value'`. Reference vectors for the last command
are produced with `reference_export.py --skip-export --reference-inputs
/path/to/offline-output/reference-inputs.json`, followed by `pnpm eval:embeddings
/path/to/offline-output`. Offline source/vectors/results stay outside Git and
are not a production vector index. Stage 3A.2 used an explicit Anatomy runtime
profile (`lib/`, `app/`, `components/`, `hooks/`). Stage 3A.3 removes that implicit
assumption: the evaluator defaults to all parser-eligible source and permits an
explicit corpus profile. The legacy reference evaluator accepts
`--profile=/absolute/path/to/profile.json` with `includePrefixes` and `dataset`.
Use `pnpm eval:embeddings:generalization <config.json> <results.json>` for the
repository-independent source-span comparisons. Full-repository chunk statistics
remain separate from explicitly selected evaluation profiles.

Normal `pnpm test` uses deterministic mocks and does not download/load a model.
The explicit live acceptance verifies actual Node outputs/tokenization, norm
preservation, batching, corrupt/missing artifacts, missing runtime, cancellation,
recovery and deadlines. API live acceptance still requires separately authorized
embedding credentials; no paid calls or source transfer were made for this stage.

## Optional Linux container acceptance

The standard Dockerfile/Compose remain unchanged. The optional image installs
only the explicit CPU runtime and contains no model weights:

```sh
docker build -f tools/embeddings/Dockerfile -t anatomy-embedding-acceptance:stage3a2 .
docker run --rm --network none --read-only --tmpfs /tmp:rw,size=64m --cpus 2 --memory 3g -e EMBEDDING_LOCAL_ACCEPTANCE=true --mount type=bind,source=/absolute/export,target=/models,readonly anatomy-embedding-acceptance:stage3a2
```

This exact CPU/no-network/read-only model arrangement passed Linux x64 acceptance
on Docker Desktop. The model directory is external and survives container
recreation. A named volume can be populated once by explicit `embeddings:setup
--from` using a separately mounted import directory; normal startup never
downloads. No extra inference service or GPU is required. This is an acceptance
image, not a claim that production ingestion/Q&A is wired to semantic retrieval.
The 3 GiB test limit is a tested constraint for these inputs, not a universal
minimum RAM or older-laptop guarantee.

## Manual artifact publication — not performed

Run `pnpm embeddings:package <export-directory> <new-distribution-directory>`
to prepare the six runtime files, manifest, checksums, model card/notice, parity
summary, conversion README and reference environment lock. The command verifies
source/copied hashes and creates a new folder; it never uploads. Add the reviewed
exporter procedure/source hashes and retrieval evidence before publication.
Recheck graph SHA-256 `83c6af49fe1e5bbc1ea25a6897a7d6485e8af14b884510415318d721e81dfe9d`
and every manifest file locally. Exclude upstream duplicate safetensors, environment
directories, private source, repository embeddings, keys and local settings.

A publisher must manually create an approved artifact repository/account, upload
that package with their own credentials, record its immutable commit revision,
and request review of the manifest's artifact repository/revision/distribution
change. Only then can `pnpm embeddings:setup` legitimately download that graph.
Test a clean installation against the published pinned files before announcing
downloadable collaborator onboarding. No upload/release/account was created here.
Use the model's MIT attribution and preserve optional runtime package notices;
[license notes](../tools/embeddings/NOTICE.md) accompany the bundle.

Stage 3A.3 adds an [exact manual publication checklist](EMBEDDINGS_DISTRIBUTION.md)
and [provider ownership/reuse contract](EMBEDDINGS_OWNERSHIP.md). The official
FP32 artifact remains accepted; the new locally generated INT8 experiment is
not silently selectable through configuration or setup.

For reproducible corpus preparation, pass a stable identity explicitly:

```sh
pnpm bench:chunks:repository /repository /offline-output --repository-key=github:owner/repo --revision=IMMUTABLE_COMMIT
```

Without these options the legacy local defaults use the checkout name and a
source-snapshot label. The Stage 3A.3 [results](STAGE3A3_IMPLEMENTATION.md) explain
analysis coverage, grouping and reuse limits. Balanced local mode stays two
threads/batch two. Four threads/batch two is a measured offline indexing option;
INT8 is blocked and GPU support is not exposed as an application setting.
