# Stage 3A.2 — official FP32 local inference and acceptance

2026-12-11. Baseline `b3cd801`, committed Stage 3A.1. The workspace initially
checked out older `main` at `17d49f4`; Git confirmed the committed foundations
on `feat/hybrid-graph-rag`, which was selected before implementation. Only
`.claude/settings.local.json` was initially untracked; it remains untouched.
The complete baseline is preserved outside Git. No commit, push, account creation
or artifact publication is authorized/performed. Contract:
[Stage 3A.2](specs/embeddings-stage3a2.md).

## Architecture reused and scope

The existing chunker, canonical IR/SemanticFacts source verification, occurrence/
input identities, embedding interface, queue/deadline/vector checks, configuration,
remote adapters and atomic model setup are reused. Local CPU inference implements
that same backend interface. No alternative Q&A/retrieval engine is introduced.
Ingestion, deterministic grammar, lexical/graph retrieval, database/security/
publication/citation/cache behavior are unchanged. Offline exact similarity is
evaluation-only; no persistent vector index, pgvector, fusion or live semantic
Q&A is implemented. Community INT8 remains blocked and is not a fallback.

## Files changed and why

| Files | Purpose |
|---|---|
| `lib/embeddings/local.ts`, `local-worker.mjs` | Lazy isolated CPU process, initialization/recovery, hard cancellation, resource controls |
| `lib/embeddings/config.ts`, `model-manifest.ts` | Explicit official FP32 mode, pinned graph/identity/evidence/platform metadata |
| `lib/embeddings/setup.ts`, `scripts/setup-embeddings.mjs` | Integrity-checked atomic import of unpublished local export bundles |
| `lib/embeddings/provider.ts`, `scripts/test-embeddings.mjs` | Typed platform/runtime failures and reject sparse invalid input arrays before backend calls |
| `tools/embeddings/runtime/package.json`, `pnpm-lock.yaml` | Separately installed, pinned optional native runtime/tokenizer; patched installer dependency |
| `tools/embeddings/reference_export.py`, requirements/lock, upstream manifest, NOTICE | Reviewed official reference, reproducible export/parity, provenance and licenses |
| `scripts/download-embedding-reference.mjs` | Explicit hash-pinned development artifact fetch/reuse; never executes downloads |
| Local unit/live tests and benchmark/evaluation scripts | Mock lifecycle regressions, real parity/resources, exact offline ranking and application-impact measurements |
| `scripts/fixtures/embedding-retrieval.json` | Frozen development/held-out evidence labels before semantic results |
| Optional `tools/embeddings/Dockerfile` | CPU/no-network/read-only-model container acceptance, separate from default deployment |
| `package.json`, `.env.example`, ignore files and docs | Explicit contributor commands, artifact exclusions, actual state and limitations |

The root application lockfile/dependencies, default Dockerfile and Compose are
unchanged. The optional runtime's nested lock is separate from the root lock.

## Official source and supply-chain review

Official source revision: `3c4b60807d71f79b43f3c4363786d9493691f8b1`.
Safetensors SHA-256:
`827529bcd58aef0d9082e66eeff7e7d53a02f62bd005f841a26b3d3e2fb17ebe`.
Actual header parameter count: **136,731,648** (the advertised rounded 137M).
Configuration: NomicBERT, 12 layers/12 heads, width 768, SWiGLU and rotary
positions. Upstream advertises 8,192 context; this export/host accepts at most
1,024 model tokens. Query instruction formatting, raw documents, CLS pooling,
masking and absence of an added normalization stage follow pinned artifacts.
[Official card](https://huggingface.co/nomic-ai/CodeRankEmbed),
[pinned source](https://huggingface.co/nomic-ai/CodeRankEmbed/tree/3c4b60807d71f79b43f3c4363786d9493691f8b1).

Reviewed custom files and SHA-256:

| Source | SHA-256 |
|---|---|
| `modeling_hf_nomic_bert.py` | `502ccfb9c2d5dac976109ac2f04dc3125d8540329e5d4af92bc587d6dc65edcd` |
| `configuration_hf_nomic_bert.py` | `8632792e922e62ab1a6feaab15baf406e223c0547a21de23ab4f520b2b36d674` |

The CPU attention/rotary/MLP/embedding/forward paths and load/import behavior were
reviewed before execution. The exporter hash-verifies custom code first, constructs
the official classes directly and strictly loads every safetensors parameter.
It does not call AutoModel, `trust_remote_code` or the upstream pickle/network
loading helpers. Hub networking is disabled during reference/export. The
published `use_flash_attn` configuration flag does not introduce a FlashAttention
dependency in this reviewed CPU implementation. No GPU was used.

The upstream pooling config selects CLS. The published module sequence contains
Transformer/Pooling, not Normalize. The model's dense/tanh pooler is disabled;
the exported output is exactly `last_hidden_state[:,0,:]`, not that separate
pooler. Attention masks include right-padding; token-type IDs are explicit
zeros for the supported single-text inputs. Tokenization adds CLS/SEP, preserves
the official lowercasing/normalization policy and never truncates.

## Export procedure, versions and artifact inventory

[Reproduction commands](EMBEDDINGS_LOCAL.md) use development-only Python 3.11.14,
PyTorch 2.6.0+cpu, Transformers 4.45.2, tokenizers 0.20.3, safetensors 0.5.3,
ONNX 1.17.0, NumPy 1.26.4 and ONNX Runtime 1.23.2. The full resolved environment
is pinned in `tools/embeddings/reference-requirements.lock`. Python is not a
Node/application dependency. The isolated development interpreter was acquired
with hash-verified uv 0.9.18; no global Python installation was changed.

The official FP32 graph was generated locally using legacy PyTorch ONNX export,
opset **17**, dynamic batch/sequence inputs and a fixed warmed 1,024-position
rotary cache. Recorded tracer warnings around cache/shape branches are addressed
by the hard operational cap and short/long/mixed-batch tests, not ignored as
proof of arbitrary-length support. Inputs: int64 `input_ids`, `attention_mask`,
`token_type_ids`; output: float32 `embeddings[batch,768]`. ONNX checker passes.
No external-data shards are referenced; all FP32 weights reside in one graph.

| Required runtime file | Bytes | SHA-256 |
|---|---:|---|
| `model.onnx` | 547,879,437 | `83c6af49fe1e5bbc1ea25a6897a7d6485e8af14b884510415318d721e81dfe9d` |
| `config.json` | 1,525 | `5ff856a41d0f53ef2d74520627d464bd75c2efd8f26f381bd528654895c29b6c` |
| `tokenizer.json` | 711,649 | `91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854` |
| `tokenizer_config.json` | 1,417 | `7809f768ee3614618b3f1b91dcbfab4f6a9d4b79fb1ad5d17feb65a7c1bb5b7a` |
| `MODEL_CARD.md` | 3,096 | `69a6d76a2b533dd0f293b5d1b33a5b433201af38cf48c887b8ec795b641849a0` |
| `NOTICE.md` | 2,219 | `58b0296e6420b97dd7cad24c32627179cc59bb971d7fe5fbabc80c2066ba4c42` |

Runtime bundle total: **548,599,343 bytes**. Official developer reference artifacts
total 547,943,494 bytes, including the 546,938,168-byte original weights. Ordinary
bundle users need only the ONNX package, not duplicate original weights. Native
runtime installation was measured at **260,043,373 logical bytes / 648 unique
files**, resolving symlinks and deduplicating hard-linked files; physical disk
allocation depends on the package store/filesystem. No weights are tracked or
included in the ordinary image.

## Numerical and tokenizer parity

Thresholds were written in the spec before evaluation: maximum absolute error
0.002, mean absolute error 0.0002, cosine >=0.99999 and padding/batching maximum
difference 0.002; exact tokenizer IDs/masks. No post-result threshold changes.

| Comparison | Max absolute error | Mean absolute error | Minimum cosine |
|---|---:|---:|---:|
| Official PyTorch vs Python ONNX Runtime | 0.0000107288361 | 0.00000111192082 | 0.999999880791 |
| Official reference vs isolated Node ONNX Runtime | 0.00000953674316 | 0.00000112973053 | 0.999999999997 |

Seven low-level reference groups cover natural-language query instructions,
JavaScript functions, Python/Go/Rust, Unicode, longer bodies, mixed-length padding,
the 1,024-token boundary and empty input. Six valid provider groups pass Node
comparison; empty/whitespace inputs are intentionally rejected by the public
contract. Oversized 1,025-token documents are rejected explicitly. Token IDs and
masks match. Node batch-versus-single maximum difference is zero on these cases.
Output norms range **23.8001–24.6318**, mean **24.3818**: vectors are deliberately
not normalized. Cosine alone is not the acceptance proof; dimensions, finite
values, elementwise errors, tokens, padding and ranking are checked separately.

## Runtime, cancellation and recovery

The optional backend verifies all manifest files before loading one CPU session.
The Node worker process imports only pinned optional runtime/tokenizer packages
after verification. Defaults: one active request, four pending, two intra-op CPU
threads, one inter-op thread, batch two (maximum four), 30-second local request deadline
(including queue/init). Explicit acceptance can request up to 120 seconds.
The shared provider validates vectors and preserves result ordering/model-space ID.

The first real cancellation run using a worker **thread** crashed the Node host
with Windows exit `0xC0000409`. This was a confirmed failure, not a passing
capability. A child-process boundary now contains native faults. Cancellation,
timeout and close terminate the owned child; initialization waits for termination
before a replacement, avoiding simultaneous old/new sessions. A failed init or
native exit evicts the failed flight and permits a later retry. Child environment
is restricted to basic OS paths plus production mode; answer/API credentials are
not inherited. Child stdout/stderr are suppressed; only typed failures and
allowlisted numeric resource measurements return over local IPC.

Actual Windows and Linux acceptance verifies initialization, tokenization,
inference, deadline, active native cancellation, subsequent successful recovery,
missing-artifact repair, corrupt artifact rejection and missing runtime errors.
Ordinary tests use deterministic fake worker ports with no native initialization.
Unsupported platform and unavailable runtime have distinct typed failure codes.

## API provider acceptance and privacy

OpenAI-compatible/Voyage adapters remain behind explicit remote authorization,
separate credentials and model-specific identity. The existing code and tests
verify prefixes or query/document modes, explicit dimensions, Voyage truncation
disabled, complete unique indices/reordering, numerical validity, 429/5xx bounded
retry/Retry-After, stream cancellation, deadlines and sanitized errors. A newly
confirmed sparse-array input hole could reach a backend; validation now rejects
it before any provider call. No extra vendor adapter was introduced.

No embedding API credential or explicit remote authorization was present; no
paid/live API call or repository source transmission occurred. Mock HTTP behavior
is not a live vendor-compatibility claim. Local/container inference is verified
without network access; model setup downloads only public model artifacts.

## Realistic chunk evaluation

The existing policy is unchanged. These are actual eligible JS/TS source snapshots,
not new language admission or claims about all repository files. Anatomy is a
working-tree snapshot during this iteration; every file has an exact verified
hash. Express `v5.1.0` is pinned at `cd7d4397c398a3f3ecadeaf9ef6ac1377bd414c4`;
Got `v14.4.6` at `383a3ff4ff88d4059519efe8b3d6b27e9a6a8066`. Existing safe archive
downloading was reused, and no public repository code/dependency scripts executed.

| Corpus | Eligible files | Source bytes | Chunks | Mean / median bytes | Token median / p95 / max | <32 bytes | Fallback source windows |
|---|---:|---:|---:|---|---|---:|---:|
| Anatomy | 381 | 3,921,912 | 8,074 | 485.7 / 241 | 77 / 401 / 582 | 2,057 | 4,856 |
| Express | 142 | 538,295 | 1,559 | 345.3 / 32 | 14 / 390 / 453 | 773 | 1,026 |
| Got | 68 | 467,271 | 1,058 | 441.7 / 146 | 49 / 432 / 494 | 284 | 575 |

All original source bytes are reproduced exactly by concatenated chunks. Every
corpus has minimum one-byte and maximum 1,152-byte chunks, byte p95 about 1,145–
1,147, and zero chunks above the model token cap. Declaration windows / whole
declarations: Anatomy 894/2,324; Express 10/523; Got 188/295. Dense source windows
include non-declaration implementation and partial-semantic regions; coverage is
not silently upgraded. Raw FP32 vector payload estimates: 24,803,328 / 4,789,248 /
3,250,176 bytes respectively, excluding provenance/index/DB overhead. These are
size calculations, not an implemented vector store.

Very small fragments remain a real trade-off, particularly Express. Whitespace
source chunks retain their extents but are excluded from embedding calls because
the provider rejects empty input. Context/path/scope metadata remains separate
from authoritative source; no context template is silently prepended. No policy
was tuned on held-out answers. Larger-corpus evidence warrants future bounded
neighbor/compatible-fragment evaluation, with versioned embedding input identity,
before production indexing; it does not justify changing source/citation extents.

## Offline retrieval quality

The frozen corpus is **165 production runtime files / 2,565 non-whitespace
chunks**, selected by `lib/`, `app/`, `components/`, `hooks/` before semantic
results. Its 410 whitespace-only source chunks retain provenance but are not
embedded. Full-source chunk measurements above also include scripts/tests;
those were excluded from both retrieval engines' evaluation universe. An initial
all-source reference run was stopped before scoring to establish this runtime
task scope, not to select favorable answers. No full 381-file semantic-indexing
claim is made. Express/Got have chunk statistics, not end-to-end embedding indexes.

Ten development and ten positive held-out questions plus two held-out unknowns
were labeled before semantic results. Labels identify relevant source files;
they are not exhaustive judgments of every defensible evidence file. Existing
lexical/graph retrieval and concept discovery execute unchanged over an in-memory
storage adapter and their ordinary evidence budgets. Semantic/reference search
uses exact cosine over all candidate chunks, aggregates each file's maximum
score and returns up to ten files. It bypasses the factual shortcut and LLM.
This is not a budget-matched production fusion/answer comparison. Reference
vectors are temporary offline verification artifacts outside Git, not a vector
database or application persistence feature.

| Split / engine | Recall@1 | Recall@5 | Recall@10 | MRR | Labeled precision@5 |
|---|---:|---:|---:|---:|---:|
| Development — existing lexical/graph | 0.300 | 0.450 | 0.450 | 0.4167 | 0.120 |
| Development — reference FP32 | 0.450 | 0.800 | 0.950 | 0.6575 | 0.200 |
| Development — Node ONNX FP32 | 0.450 | 0.800 | 0.950 | 0.6575 | 0.200 |
| Held-out positives — existing lexical/graph | 0.050 | 0.250 | 0.300 | 0.2644 | 0.100 |
| Held-out positives — reference FP32 | 0.300 | 0.500 | 0.550 | 0.6045 | 0.180 |
| Held-out positives — Node ONNX FP32 | 0.300 | 0.500 | 0.550 | 0.6045 | 0.180 |

Recall is the fraction of pre-labeled files found, averaged per positive question;
MRR uses the first labeled file over the available full ranking. Unknowns are
excluded from positive metrics. Precision is **label-based**, not a complete
relevance estimate: unlabeled useful evidence can be counted as a miss. The
small locally authored holdout is not an external blind benchmark. No chunk
policy or model was tuned after looking at held-out results.

**All 22 reference/Node top-10 file rankings match exactly.** Representative
successes: paraphrased grounding/citation failure reaches `lib/ai/citations.ts`
at rank 1; unfamiliar-question routing reaches `lib/ai/planner.ts` at rank 1;
repeated-metadata search reaches `lib/ai/retrieval.ts` at rank 1. Counterexamples:
source-publication turnover first reaches a labeled file at rank 28; incremental
draft verification at rank 17; exact `getFileContent` retrieval ranks the labeled
reader second behind the content store. Existing indexed factual routing is
still preferable for eligible exact facts. Unknown cryptocurrency/unimplemented
index questions still produce nearest neighbors: similarity is not an abstention
or repository-relevance classifier, nor proof a missing feature exists.

No final LLM answer quality was evaluated or improved by this stage. Graph fusion,
semantic production retrieval and source/citation admission remain future work.

## Actual CPU, memory, disk and latency

Host: Windows x64, Node 24.21.0, Intel i5-12450HX, 12 logical CPUs, 15.71 GiB
reported RAM. CPU only. Six independent process/session cycles, 20 warm query
samples per configuration, three document samples per length; no competing
reference/index workload during this resource matrix. Cold measurements include
process startup, artifact verification/session load and first query; OS file
cache was not forcibly cleared, so these are cold **sessions**, not cold disks.

| Threads / max batch | Cold request ms | Init ms | Query p50 / p95 ms | Post-query idle child MiB | Peak child GiB | CPU % of one core |
|---|---:|---:|---|---:|---:|---:|
| 1 / 1 | 1,489.2 | 1,393.0 | 49.75 / 52.25 | 624.31 | 1.013 | 102.1 |
| 1 / 2 | 1,466.0 | 1,365.6 | 49.79 / 53.68 | 623.80 | 1.421 | 99.3 |
| 1 / 4 | 1,495.4 | 1,369.6 | 50.47 / 54.39 | 624.45 | 2.245 | 98.7 |
| 2 / 1 | 1,492.4 | 1,379.2 | 28.34 / 29.80 | 624.27 | 1.024 | 189.6 |
| 2 / 2 | 1,427.4 | 1,344.6 | 28.23 / 29.56 | 624.58 | 1.426 | 193.9 |
| 2 / 4 | 1,442.5 | 1,352.1 | 28.56 / 29.84 | 624.46 | 2.247 | 195.7 |

Warm queries reuse one initialized session; none of those twenty queries
reinitializes/downloads. Peak child memory is the OS process high-water RSS,
including native allocations, measured across document lengths up to 1,024.
The parent remained about 60–62 MiB after shutdown across all six cycles, and
every child was confirmed closed. This is bounded-cycle evidence, not a leak-free
long-running service guarantee. Maximum parent event-loop timer excess was
2.50–6.11 ms. CPU accounting includes init/native/runtime work and is relative
to one core; 194% means roughly two cores, not 194% of the whole machine.

| Exact document tokens | 1 thread / batch 1 ms | 2 threads / batch 1 ms | 2 threads / batch 2 ms | 2 threads / batch 4 ms |
|---|---:|---:|---:|---:|
| 128 | 274.4 | 144.0 | 279.6 | 558.3 |
| 256 | 538.8 | 281.3 | 559.7 | 1,136.5 |
| 512 | 1,156.7 | 599.2 | 1,211.0 | 2,481.6 |
| 1,024 | 2,532.3 | 1,329.3 | 2,711.4 | 5,298.1 |

These are whole-batch medians. At two threads/batch two, throughput is
7.15 / 3.57 / 1.65 / 0.74 documents per second for those lengths. Batch four
offers 7.16 / 3.52 / 1.61 / 0.75, with substantially more peak memory. Therefore
the final **local default is two threads and batch two** (maximum four); API
defaults stay four. Interactive queries always use one input. One thread/batch
one is a measured same-machine constrained option, not testing an older laptop.

Real offline Node indexing of the 2,565-chunk runtime corpus at two threads/batch
four took **833,497 ms (13.89 minutes)**, about 3.08 chunks/s. The complete
evaluation, including question embeddings/ranking/lexical comparison, took
842,655 ms. The first evaluator output called that latter field
`totalInferenceMs`; its label was corrected to `totalEvaluationMs` afterward,
without rerunning/model-tuning the results. End-to-end indexing time for all
Anatomy source or the other repositories was not measured. FP32 indexing cost
is material; short query latency does not imply fast repository-wide ingestion.
Quantization could be a separately measured optimization, not an unverified
substitute for this accepted FP32 model.

Recommended deployment reference: this tested 16 GiB machine, two threads,
batch two, one active request and bounded queue. Standalone 8 GiB operation is
only an estimate contingent on OS/application headroom; no minimum older-laptop
compatibility claim is made. The optional runtime + model occupy about 809 MB
of logical installed files, excluding the existing app, package-store duplication
and development-only exporter/original-weight artifacts.

### Application responsiveness

A real owned Next production server was measured on reachable `/favicon.ico`:
30 requests per phase, p50/p95 before 2.54/4.29 ms, during inference 2.97/3.56,
after 2.05/4.51. One four-document 1,024-token native batch overlapped traffic.
No authenticated Q&A request or paid model call was used. These static-route
numbers and parent timer measurements are limited responsiveness evidence.

The attempted SSR `/` check timed out at two seconds **before inference began**,
while the static route returned 200. Its owned processes were stopped. The
cause is uninvestigated and is not attributed to embeddings; no application
route/auth fix was made. SSR/authenticated-Q&A impact acceptance remains
**unverified**, not passed. No live production latency/SLA is established.

## Contributor workflow, Docker and publication

The [local guide](EMBEDDINGS_LOCAL.md) contains exact installation/export/setup/
acceptance commands and manual publication steps. Ordinary install/test/build
remains model-free. Reference fetching is explicit and verified artifacts are
reused; setup imports/stages only required runtime files and rejects corrupt or
incomplete bundles. Default Dockerfile/Compose are unchanged. The optional image
passed Linux x64 CPU acceptance under `--network none --read-only`, a read-only
model mount, two CPUs and 3 GiB; its model directory survives recreation. No
mandatory GPU/service/Python runtime exists. Windows x64 and Linux/glibc x64 are
accepted; macOS, ARM and musl remain unsupported/unverified.

Official FP32 weights/source declare MIT; notices/model card accompany the bundle.
The optional runtime retains MIT/Apache/transitive package license files. Initial
optional-runtime audit reported eight advisories in `adm-zip@0.5.18`; a pinned
`0.6.1` override removes them. The final audit reports **zero vulnerabilities**.
Installer scripts are disabled in all documented optional installs. The deprecated
`boolean@3.2.0` installer dependency remains, with no reported advisory in that audit.

The verified ONNX artifact is locally generated and **not externally published**.
No claim is made that collaborators can download it from an unpublished URL.
Developer reproduction/import works; fully downloadable one-command distribution
awaits manual hosting/review of its pinned artifact revision. No upload/account/
release was performed. No automatic migration or incompatible model fallback exists.

## Full regression validation and commit readiness

### Typecheck

`pnpm typecheck`: exit 0 after final implementation changes.

### Lint

`pnpm lint`: exit 0, zero errors / 55 existing warnings.

### Main tests

`pnpm test`: exit 0, all 55 chained commands. Embedding foundations are now
32/32 (10 chunk, 6 local lifecycle, 16 provider/setup). No ordinary model download,
external network/native model initialization or paid call is required. Existing routing 15/15,
hardening 8/8, fixture integrity 14/14 and all other suites pass. The sparse-array
regression fails against the untouched Stage 3A.1 provider (`initialization`
instead of `invalid-input`) and passes after correction. Intermediate stdin-flag,
thread-cancellation and benchmark-readiness problems were diagnosed rather than
reported as successful capabilities; final acceptance limits are explicit.

### Budget tests

`pnpm test:budget`: exit 0, 330/330.

### Build

`pnpm build`: exit 0, three existing dynamic-parser filesystem tracing warnings.
Eleven standard traces were checked with local model/runtime files installed:
zero model-cache or optional-native-runtime files in those traces. No tracing
refactor/exclusion was necessary. The root workspace lists only the Anatomy
application; optional installation is independently scoped, never an ordinary
root dependency. Disabled mode requires no embedding credentials/artifacts.

### Explicit live/platform acceptance

Windows Node and Linux/glibc x64 container tests pass real numerical/tokenizer/
batching/limit/cancellation/recovery/corruption/missing-runtime checks. A second
export with the final reviewed-source loader reproduced the exact graph SHA-256
and numerical results. Source/header inspection found only standard ONNX ops
and no embedded source-path docstrings. Runtime audit is clean after the patch.
Model setup/import/reuse and publication-package verification pass. API live,
macOS/ARM/musl and SSR/authenticated-Q&A impact are not accepted by those tests.

### Disabled Q&A baseline comparison

Five samples/version against preserved committed Stage 3A.1 `b3cd801`. All
evidence-path/pass-count assertions pass. Routing workloads retain 3 → 3 total
provider calls; all eligible factual cases stay zero. Per-table DB counts match.

| Routing case | Baseline ms | Stage 3A.2 ms | DB operations |
|---|---:|---:|---:|
| Symbol | 31.12 | 31.29 | 13 → 13 |
| File | 19.85 | 23.54 | 13 → 13 |
| Symbol repeat | 16.94 | 19.35 | 12 → 12 |
| Qualified symbol | 17.59 | 19.34 | 12 → 12 |
| Explanation | 137.86 | 130.61 | 54 → 54 |
| Ambiguous | 60.78 | 55.74 | 34 → 34 |
| Complex | 68.73 | 63.47 | 42 → 42 |

| General case | Baseline ms | Stage 3A.2 ms | DB operations |
|---|---:|---:|---:|
| Cold | 141.27 | 141.74 | 55 → 55 |
| Identical repeat | 16.63 | 16.97 | 12 → 12 |
| Warm distinct | 63.64 | 63.96 | 37 → 37 |
| Complex | 66.90 | 63.58 | 42 → 42 |

These are synthetic mock-provider/DB timings, not live-model performance. Live
planner/retrieval/coverage/service/cache files, root lock and default deployments
are byte-unchanged; planner LF hash remains
`35117081d006bc3e232c95befa09dfbaa135eb93151d60f0835067f009475ac5`.
No extra startup/native/DB/provider work enters existing Q&A. The separate
Stage 2B cold caveat (181.43 → 199.31 ms in its earlier counterbalanced mock
control) remains unresolved; this stage does not claim to fix it.

### Acceptance status and commit readiness

| Capability | Status |
|---|---|
| Official FP32 source/artifacts/export/parity | Passed; repeat export hash matches |
| Working optional CPU local backend and lifecycle | Passed on tested platforms |
| Offline reference/Node ranking and resource evidence | Passed within the stated corpus/sample scope |
| Existing ordinary/API mock/disabled regression gates | Passed |
| Downloadable external artifact distribution | Pending manual publication; developer import/reproduction only |
| Live embedding API | Not run; no credentials/authorization |
| SSR/authenticated-Q&A impact | Unverified; pre-inference SSR readiness timed out |
| Production Hybrid Graph RAG/answer-quality improvement | Not implemented or claimed |

Ready for review/commit as a **working local FP32 developer checkpoint**. It is
not fully downloadable ordinary-contributor onboarding until the reviewed graph
is hosted, nor complete live API/SSR/application acceptance. No generic full-stage
PASS obscures those limits. No remaining ordinary test failure is introduced;
manual distribution and the explicit acceptance gaps remain open. Nothing was
committed, pushed or published.

## Stage 3B boundary

Future persistence must bind organization/analysis/publication, source hash/span,
chunk/input policy and full vector-space identity, with RLS/retention and explicit
index coverage. Candidate lookup enters the existing retrieval seed boundary,
then existing graph/coverage/source/citation/final authorization checks. Missing
semantic infrastructure must leave lexical/graph retrieval available. No query
embedding from an incompatible model may target another model's index. Persistent
storage, fusion, graph expansion changes, ingestion lifecycle and live semantic
Q&A remain a separate approved stage. No competing planner/endpoint is needed.
