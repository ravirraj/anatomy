# Stage 3A.3 — offline indexing efficiency and generalization

2026-12-11. Baseline: `feat/hybrid-graph-rag` at committed Stage 3A.2 `b6fc0be`.
Scope: [spec](specs/embeddings-stage3a3.md). No commit, push, publication,
dependency installation, production semantic retrieval or persistent vector store.
`.claude/settings.local.json` is preserved. This is an offline performance and
correctness checkpoint; the 10–15 minute CPU target was not reached.

## Baseline and experimental controls

The actual baseline initially had only the unrelated local settings file
untracked. A complete committed-source snapshot was copied outside Git; the
working tree was not reset or stashed. Baseline `pnpm test` passed all 55 commands,
including 32 embedding checks. The first sandbox invocation failed to read the
installed Corepack directory; the authorized dependency-access run passed.

The accepted model remains official CodeRankEmbed FP32, source revision
`3c4b60807d71f79b43f3c4363786d9493691f8b1`, graph SHA-256
`83c6af49fe1e5bbc1ea25a6897a7d6485e8af14b884510415318d721e81dfe9d`.
CLS pooling, raw norms, exact BERT tokenization, query instruction, dimensions
768 and operational limit 1,024 are unchanged. Ordinary application mode remains
disabled; optional packages and model files remain outside the root install.

All timing experiments run sequentially on the existing i5-12450HX / 16 GB
Windows development host. Sessions are cold; the OS file cache is not flushed.
Single-run corpus timings and small configuration samples are observations,
not confidence intervals or a live application SLA. No external repository code
or installation scripts were executed. No paid model/API calls were made.

## Confirmed corrections

**Child startup arguments bypassed environment filtering.** The original
backend filtered environment variables but inherited parent Node arguments.
`--env-file` could reload credentials; `--import`/`--require` could execute parent
preloads in the native process. A harmless sentinel regression failed against
the original implementation (`sentinelPresent: true`) and passes after setting
the plain-MJS child's `execArgv` to an empty array. OS environment allowlisting,
hard cancellation, crash containment and initialization recovery remain.

**The evaluation mock ignored the graph edge-focus OR predicate.** This could
make lexical evaluation expand edges unrelated to its seed set. An opt-in strict
transport mode now implements the exact existing predicate, with stable digest
file IDs instead of comma-sensitive paths. Existing Q&A benchmark mode is kept
compatible. All four lexical comparisons were rerun using strict mode; earlier
mock results remain in `invalidatedLexical` rather than being hidden. Production
retrieval code is unchanged.

**Offline reuse validates its own input identity.** Supplied vectors cannot be
reused after mutating text while retaining a stale fingerprint. Tenant, model
space, policy, input identity, source occurrence text and vector validity are
checked; conflicting supplied vectors are rejected. Returned vectors and source
occurrences do not expose mutable previous records. This is a pure offline
operation, not an application cache.

**A sparse response could falsely succeed.** `Array#map` skipped missing outer
vector rows. A backend returning `Array(1)` reproduced `ok: true` with no row.
Materializing the outer array makes the existing validator reject it. The
regression also proves the next valid request succeeds. Dense responses, retries
and provider contracts are unchanged.

## Profiling and confirmed bottleneck

Worker diagnostics expose only allowlisted finite nonnegative numbers:
artifact verification, initialization, tokenization, tensor preparation, ONNX
execution, result collection, actual/padded tokens, CPU and RSS. Parent round-trip
timing separates IPC/event-loop residual from worker work; the remaining provider
residual includes request/vector validation and scheduling. These residuals are
not claimed to isolate OS transport from event-loop scheduling exactly.

The first 128-document diagnostic overlapped conversion setup, so it is not used
as a fair speed comparison. A final sequential/length-aware 128-document pair
was run without another heavy workload. Full corpus runs reuse one provider:
verification/session construction do not recur for every batch. Source preparation
separately measures reads, standalone SHA verification, structural chunking,
tokenization and collection. Chunker timing includes its existing verification;
the standalone SHA probe is additional diagnostic work.

Full-source preparation took 11.49 s parsing plus 10.79 s chunk preparation.
The latter includes reads .596 s, standalone SHA verification .010 s, structural
chunk calls 7.889 s and tokenization 1.135 s. Collection including tokenization
is 1.157 s; overlapping components must not be added twice. The final 128-input
pair takes 35.55 s sequential versus 25.80 s length-aware, with identical 18,690
real tokens; sorted batches process 19,242 padded tokens.

Fresh matched Anatomy runtime measurements show **921.74 seconds of ONNX
execution within 923.57 seconds of sequential indexing**. Tokenization is 0.77
seconds, tensor preparation 0.033 seconds and collection 0.121 seconds. Model
execution is the confirmed bottleneck; these measurements do not distinguish
arithmetic limits from memory bandwidth inside individual operators. Parser,
tokenizer, IPC and vector-validation replacements are not justified by this data.

## Source fragmentation and embedding units

Authoritative `createChunker` output is unchanged and retains exact byte coverage.
The source-only sidecar separates occurrence IDs from reusable input IDs.
Optional grouping requires contiguous bytes in one file/hash, tenant, analysis,
publication, revision, declaration and provenance. Inputs are never truncated or
rewritten; UTF-8 bytes and the 1,024-token / 32,768-byte ceilings remain bounded.
Synthetic path/symbol/enclosing prose is not added to source evidence.

On the earlier 8,074-chunk snapshot, 2,057 chunks were below 32 bytes:
580 whitespace, 479 complete declarations, 209 delimiters, 768 implementation
windows, 14 parent/declaration fragments, three imports and four comments.
These are disjoint diagnostic categories, with lexical comment/delimiter/import
classification; they are not new parsing/admission rules. Coverage remains
explicit, including partial SemanticFacts and bounded source windows.

Conservative 512-token grouping reduced non-whitespace units only from 7,494
to 7,302 (2.6%). A 768-token target reduced them to 6,194 but increased sequential
padded tokens from 1,523,782 to 1,599,948. Reducing vector count alone does not
establish lower compute cost. Broad sibling/file merging, enclosing context and
qualified-name templates were not adopted: they add complexity/tokens and need
separate evidence. The selected evaluator remains single exact source chunks;
the grouping candidate is an explicit offline experiment.

The committed baseline is **387 eligible files / 3,949,920 bytes / 9,162 source
chunks / 8,600 non-whitespace inputs**. It differs from the earlier mid-worktree
381-file measurement. Six additional files also shift the existing producer's
evenly spaced repository-size budget selection. For example, unchanged
`scripts/test-adapter-view.ts` (162,236 bytes) changes from 147 bounded windows
with no emitted declarations to 988 chunks, 483 declaration-associated. This
is observed in its included/excluded semantic assessment, not a new chunker
change or a CRLF explanation. The existing parser policy is preserved.

This coverage dependence matters for future incremental jobs: unchanged source
bytes do not guarantee unchanged structural partitions when the analysis's
coverage changes. Pin the complete analysis/coverage policy. The preparation
CLI now accepts explicit `--repository-key=...` and `--revision=...`; use them
for portable reproducible identities instead of ad-hoc checkout-name defaults.

## Batching and CPU execution

`documentBatches` buffers at most 64 inputs by default, sorts by exact token
length only within that window, drains the window, and carries original indices.
Tests cover stable scatter ordering, no lost/duplicated results, cancellation,
bounded iterator consumption and absence of long-input starvation. Input text
and model-space identity do not change with scheduling.

Matched two-thread / batch-two corpus runs:

| Explicit corpus profile | Inputs | Sequential FP32 | Length-aware FP32 | Rejected INT8 experiment |
|---|---:|---:|---:|---:|
| p-limit, all eligible source | 15 | 4.86 s | 4.30 s | 1.56 s |
| Express, `lib/` | 211 | 32.23 s | 29.20 s | 12.49 s |
| Got, `source/` | 390 | 110.04 s | 83.46 s | 28.57 s |
| Anatomy, explicit runtime profile | 2,569 | 923.57 s | 819.10 s | 297.76 s |

All **70/70 FP32 top-ten unit rankings are identical** after reordering.
INT8 top-ten unit order differs on all 70 questions. Better or unchanged aggregate
recall on this small set does not establish numerical compatibility.

One/two/four threads, batches one/two/four, disabled/basic/extended/all graph
optimization and sequential/parallel execution were measured. The sampled
ordinary batch-two throughput was 2.31 / 4.69 / 5.30 inputs/s for one/two/four
threads. Parallel mode did not beat the existing sequential/all configuration.
Batch four increases peak memory without a consistent throughput benefit.
Balanced defaults remain **two threads, batch two**; four threads/batch two is
an explicit optional offline indexing configuration, not an application change.

Fresh balanced resource measurement: cold request 1.507 s, initialization
1.424 s, idle child about 625.8 MiB, peak about 1.44 GiB at the 1,024-token
stress input, warm-query p50/p95 29.55/33.18 ms, about 1.92 CPU-core equivalents.
Batch-four peak is about 2.25 GiB. Parent RSS after shutdown stays around 64 MiB
in this short probe; this is not a long-term leak-free guarantee.

The actual full committed-source FP32 run completes in **21.51 minutes end to
end for embedding** (21.48 minutes warm indexing), using four threads/batch two:
9,162 source chunks, 8,600 inputs, 4,300 calls, 1,272,321 real tokens and 1,299,938
padded tokens (2.12% padding waste). Throughput is 6.67 inputs/s and 3,064 source
bytes/s. All 3,949,920 source bytes remain represented; 1,700 standalone whitespace
bytes need no vector. Child peak is 1.03 GiB, parent RSS at completion 87.9 MiB,
and child indexing CPU is about 5,012 CPU-seconds / 3.89 core equivalents.
The logical float32 vector payload would be 26,419,200 bytes, excluding metadata
and index overhead; no disk/vector index was created. Source preparation was
measured separately, not hidden inside a claimed continuous ingestion run.

The 10–15 minute CPU target is **not met**. Model execution still accounts for
1,283.7 of 1,289.1 indexing seconds. The earlier 44-minute number was an
extrapolation on a different snapshot/configuration and is not used to claim
a measured twofold full-corpus speedup.
The rejected INT8 candidate's full-corpus run is intentionally skipped after
the numerical gate failed, avoiding unnecessary inference.

## Model optimization and optional GPU

Pinned ONNX Runtime 1.23.2 / ONNX 1.17.0 tooling reproducibly derives dynamic
per-channel QInt8 constant-weight MatMul quantization, with reduced range.
There is no calibration set or change to official tokenization, prefix or CLS.
Sixty MatMul nodes become MatMulInteger; 24 attention products remain floating
point. Static quantization would need a separately justified calibration corpus;
it was not added merely to obtain a smaller artifact. See the
[ORT quantization guidance](https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html).

The actual graph is **209,085,589 bytes**, complete six-file bundle
**209,815,495 bytes**, SHA-256
`440c9b6ed06be322b2f33392f233adb924cc780a725fdf903e7e918a992875d5`.
It is not a 140 MB model. It has a distinct vector space and is not registered
in application configuration or setup.

**INT8 is rejected.** Six reference groups yield maximum absolute error 0.96968,
mean absolute error 0.17497, minimum cosine 0.94246, and batch/padding drift
0.81521. This is far from accepted FP32 parity and undermines stable reusable
representations. The experimental manifest is now blocked; the common native
integrity gate prevents execution, and the profiler records an explicit skip.
No optimized-model distribution package is accepted. The blocked community
conversion is neither used nor silently replaced.

The RTX 4050 has 6,141 MiB reported VRAM, driver 581.86. Installed Node runtime
exposes CPU, DirectML and WebGPU; CUDA is not a packaged Windows Node provider
([support matrix](https://onnxruntime.ai/docs/get-started/with-javascript/node.html)).
Initial default-adapter DML testing had unconfirmed adapter selection and failed
NVML telemetry. A first explicit-device probe used blocking telemetry. Both logs
are retained but are unsuitable for clean GPU latency conclusions. Non-secret
Windows installation variables enable NVML; the corrected monitor is asynchronous
with one bounded in-flight query. No credentials are added to its environment.

The corrected device-one probe records RTX-counter activity, **12.93 inputs/s**
over the same 32 sample documents, initialization 2.29 s, post-index query
p50/p95 94.25/147.35 ms, host peak 755 MiB and system-wide GPU peak 863 MiB
(including reference stress). All six reference groups pass: max error
0.00001049, mean error 0.0000008404, minimum cosine 0.999999999998 and padding
max 0.000004351. Sampling is coarse/system-wide, not an operator-placement trace.
The short query sample includes shape/setup effects, not a query SLA. GPU full-
corpus ranking, cancellation/recovery and broad resource acceptance are unverified;
no production GPU mode is promoted. No toolkit, dependency or GPU Docker
requirement is introduced. CPU remains the primary accepted portability target.

## Repository-independent retrieval evaluation

The old 22-question fixture is preserved. Corpus selection is explicit; the
evaluator defaults to all existing parser-eligible source and has no implicit
Anatomy directory list. The legacy reference evaluator also accepts an explicit
profile. All paths remain case-sensitive values; future language-neutral chunk
records work without syntax-specific routing.

Pinned public revisions:

| Repository | Revision | Evaluation profile |
|---|---|---|
| sindresorhus/p-limit v6.2.0 | `7d14b3f04aa990f621a853e24e2a4b796baf1ec9` | All eligible source |
| expressjs/express v5.1.0 | `cd7d4397c398a3f3ecadeaf9ef6ac1377bd414c4` | `lib/` |
| sindresorhus/got v14.4.6 | `383a3ff4ff88d4059519efe8b3d6b27e9a6a8066` | `source/` |
| Anatomy | `b6fc0be` | Explicit `lib/`, `app/`, `components/`, `hooks/` |

There are 70 agent-authored questions: 30 development positives, 32 held-out
positives and eight unknown-feature/unrelated cases. Questions/policies were
frozen before held-out scoring. This visible local fixture is **not a blind
external benchmark**. Express/Got were previously used for chunk statistics;
p-limit is new to this retrieval fixture, although previously used for MVP work.
The two tiny repositories make file Recall@10 easy; span metrics expose some
of that limitation. Source labels are nonexhaustive 12-line anchors, not human
judgments of every valid alternative implementation or full answer correctness.

The unchanged old 22-question fixture was also rescored on its original corpus
with strict edge focus. Held-out lexical file Recall@10 remains **0.30**; MRR is
.33095 under corrected transport/IDs, so older lexical rank details are not an
unchanged oracle. Historical reference/Node 22/22 agreement is retained evidence;
this stage freshly verifies numerical parity and 70/70 FP32 scheduling agreement
without repeating the old full PyTorch corpus run.

Source hashes, contiguous complete partitions, exact bytes and physical spans
are validated against the existing analysis contract. One corpus cannot combine
tenant/analysis/publication scopes. Expected labels enter only validation and
scoring, never preparation, model inputs, ranking, corpus eligibility or candidate
selection. Tests change relevance labels while preserving ranked/selected inputs.
No routing grammar, question-specific mapping or production path heuristic changes.

Declaration IDs are analysis-scoped. Frozen snapshots used local repository keys
`offline:baseline`, `offline:express-source`, `offline:got-source` and
`offline:p-limit-source`, revision `source-snapshot`, alongside recorded immutable
acquisition commits and exact source hashes. Reproducing with a different analysis
context requires explicit revalidation of declaration labels; stale IDs now fail
validation rather than silently depressing recall. Physical source labels remain
hash/span-pinned. Future datasets should use explicit portable preparation IDs.

The existing lexical/graph implementation is reused with mocked storage, not
reimplemented. Both comparisons use the same explicit source profile and final
cap of ten candidate windows / 8,192 raw source bytes. Lexical retrieval still
applies its existing internal budgets before that cap; internal candidate
generation budgets are not claimed identical. MRR below is reciprocal rank
within the served budget. Span recall means any overlap; complete coverage means
all labeled bytes are covered. Declaration recall is reported only when the
label has a recorded declaration. Precision is label-based, not an exhaustive
judgment that every unlabeled window is irrelevant.

Held-out positive results (FP32 sequential and length-aware agree):

| Corpus | Method | File R@1 | R@5 | R@10 | MRR | Span recall | Complete labeled spans |
|---|---|---:|---:|---:|---:|---:|---:|
| p-limit (6) | Existing lexical/graph | .333 | .333 | .333 | .333 | .333 | .167 |
| p-limit | FP32 | .333 | 1.000 | 1.000 | .611 | 1.000 | .833 |
| Express (8) | Existing lexical/graph | .125 | .500 | .500 | .292 | .000 | .000 |
| Express | FP32 | 1.000 | 1.000 | 1.000 | 1.000 | .875 | .875 |
| Got (10) | Existing lexical/graph | .000 | .300 | .300 | .120 | .200 | .100 |
| Got | FP32 | .200 | .800 | .800 | .412 | .800 | .300 |
| Anatomy (8) | Existing lexical/graph | .125 | .125 | .125 | .125 | .125 | .125 |
| Anatomy | FP32 | .375 | .625 | .750 | .521 | .250 | .125 |

Low complete-span coverage and nonexhaustive helper/wrapper alternatives limit
the conclusions. Retrieving the correct filename is not sufficient evidence of
a grounded answer. No final LLM answer quality is measured. Unknown cases are
reported separately: nearest-neighbor search returns candidates even for absent
features; it is not an abstention/unrelatedness classifier. Existing unknown
questions retain the original grounded pipeline; no new gate is introduced.

All eight unknown questions still receive semantic neighbors. Held-out FP32
label precision is .117 / .088 / .100 / .038 for p-limit / Express / Got /
Anatomy; declaration recall is 1.0 / unavailable / .7 / .5. Unlabeled windows
are not automatically proven irrelevant. File recall can conceal poor location
precision: on Anatomy, file R@10 .75 corresponds to span recall only .25.

Warm semantic query-plus-exact-ranking p50/p95 is 36.65/47.71 ms (p-limit),
34.07/39.49 (Express), 44.28/50.13 (Got), 39.63/44.16 (Anatomy). Existing lexical
retrieval with mocked DB transport is 7.07/40.37, 17.07/33.73, 46.34/66.33 and
134.67/275.14 ms respectively. These are small offline samples, not live DB SLAs.
Per-question development/held-out results, candidate ranks, failures and resource
metrics remain in the local evidence bundle; none are selected to hide failures.

## Offline incremental reuse and lifecycle

Actual supplied FP32 vectors, held only in memory, were reused over independently
parsed source variants of pinned p-limit:

| Scenario | Inputs | Reused | Inference required |
|---|---:|---:|---:|
| Identical snapshot | 15 | 15 | 0 |
| Small implementation edit | 15 | 14 | 1 |
| Declaration rename/edit | 15 | 12 | 3 |
| Added file | 16 | 15 | 1 |
| Deleted file | 10 | 10 | 0 |
| Renamed file, unchanged raw input | 15 | 15 | 0 |
| Changed model identity | 15 | 0 | 15 |
| Changed context-template identity | 15 | 0 | 15 |
| Changed chunk/preparation-policy identity | 15 | 0 | 15 |

Context/policy probes demonstrate identity invalidation; no new context template
or parser policy is implemented. Deletion removes current occurrences; old
records do not become ghost candidates. Renaming reuses only raw-source-only
inputs, retaining new source occurrence identities. A future path-context
template would correctly change the input.

A separate larger **potential identity** comparison finds 6,735 matching inputs
among 8,600 new inputs across the earlier/current Anatomy snapshots. Even among
8,138 inputs in byte-identical files, only 6,530 match old structural inputs,
because existing partial-coverage selection changes boundaries. This is not
an actual persisted cache or an actual large-corpus vector reuse run. The small
15-vector experiment must not be advertised as a general 100% incremental rate.

Every real evaluator/index run retains one initialized provider per variant,
with one owned child and bounded common queue. Initialization failures retry;
cancellation kills the child and waits for termination before recovery. Shutdown
settles queued requests. No global singleton, competing provider or worker pool
is added. [Ownership contract and Stage 3B boundaries](EMBEDDINGS_OWNERSHIP.md).

## Application responsiveness

A controlled localhost HTTP workload runs the actual lexical/graph/source
retriever with mocked DB transport. It is representative server-side code,
**not authenticated live Q&A or actual Next SSR**. Each phase has 30 requests:

| Configuration | Representative p95 before/during/after | Static p95 during | Interactive embedding query p95 during |
|---|---|---:|---:|
| 2 threads / batch 2 | 264.92 / 225.94 / 260.74 ms | .438 ms | 1,297.45 ms |
| 4 threads / batch 2 | 250.62 / 247.32 / 260.03 ms | .503 ms | 763.55 ms |

There is no clear representative HTTP degradation in this small controlled
sample; lower timings are not claimed as a speedup. Event-loop histogram p95 is
11.29 / 14.58 ms at 10 ms sampling resolution. Cancellation settles in about
26.2 / 27.8 ms and a subsequent query recovers. Indexing reuses one session.

The shared FIFO provider makes interactive embedding queries wait for an active
document batch. **Isolated 30 ms query latency is not preserved under indexing
contention.** This is an explicit future admission/scheduling SLO, not grounds
to add an unmeasured second session or speculative pool. Live Q&A currently has
no embedding connection, so existing answer latency paths remain unchanged.

Actual production Next static requests were measured separately. `/` again
failed readiness: 12 attempts, no HTTP response status, TimeoutError, and no
inference started. Root auth/proxy code is unchanged. No embedding attribution
or unrelated SSR/auth refactor is justified. Authenticated live Q&A remains
unmeasured without credentials and separate authorization.

Actual Next `/favicon.ico` p95 is 5.15 ms before, 5.63 ms during and 5.71 ms after
one batch-four / 1,024-token inference. This is static-route evidence only.

## Changed files and reasons

| Files | Purpose |
|---|---|
| `lib/embeddings/units.ts`, `batches.ts` | Exact-source sidecars, bounded scheduling, supplied-vector reuse |
| `local.ts`, `local-worker.mjs`, `provider.ts` | Safe child startup, numeric profiling, missing-row rejection |
| Generic evaluator, lexical adapter, label-pinning/rescoring scripts and fixtures | Repository-neutral source/span evaluation with isolated labels and faithful transport |
| Profiling/runtime/resource/application/reuse scripts | Explicit opt-in actual inference and controlled measurements |
| Focused embedding tests and `package.json` | Model-free provenance/order/isolation/response/lifecycle regressions; commands only |
| `tools/embeddings/quantize_reference.py` | Pinned, offline, rejected-variant reproduction; no application registration |
| Project/spec/report/ownership/distribution documentation | Actual results, decisions, reproducibility and Stage 3B boundaries |

No source fixture expectation, root dependency lock or unrelated local setting
was changed. The new generalization fixture is separate from the old regression
fixture. All model/source benchmark outputs and the stage diff stay outside Git.

## Distribution, validation and commit readiness

The accepted FP32 six-file bundle remains 548,599,343 bytes; optional installed
runtime about 260,043,373 bytes. No private source, repository vectors, keys,
duplicate upstream weights or native libraries belong in the model package.
The [manual publication instructions](EMBEDDINGS_DISTRIBUTION.md) specify exact
inventory/checksums, immutable hosting revision, license/attribution, parity
evidence and a clean consumer install. No account/upload/publication occurred.
Ordinary contributor setup is still model-free. Rejected INT8 has no accepted
manifest/distribution promotion.

Final post-change gates:

| Check | Result |
|---|---|
| `pnpm typecheck` | Exit 0 |
| `pnpm lint` | Exit 0; 0 errors / 55 existing warnings |
| `pnpm test` | Exit 0; all 55 commands, embedding checks 55/55 |
| `pnpm test:budget` | 330 passed / 0 failed |
| `pnpm build` | Exit 0; three existing filesystem tracing warnings |
| Independent routing / hardening | 15/15 and 8/8 |
| Windows FP32 acceptance | Six reference groups; tokenizer, bounds, cancel/recovery and missing/corrupt/runtime failures pass |
| Linux/glibc x64 acceptance | Current code, existing image, network disabled, read-only model, two CPUs / 3 GiB; six groups and child-env regression pass |
| Ordinary build traces | 13 inspected; zero model/cache/optional-native files |

The final GPU telemetry-only edit is verified by actual execution and fresh lint;
it does not enter the application or normal test/build path. CPU/repository
benchmarks were not repeated. No dependency, lock, schema, parser, IR, production
Q&A/retrieval/cache/transport or default deployment change exists.

Five-sample disabled-mode benchmarks preserve every evidence path, pass count,
per-table/total DB count and provider call. Factual lookups retain zero generation
calls. General cold median is 139.89 → 140.39 ms (55 DB calls), repeat
16.75 → 18.60 ms (12), warm distinct 60.37 → 63.00 ms (37), complex
64.06 → 61.02 ms (42). These are synthetic observations, not a live performance
guarantee. The earlier unresolved Stage 2B cold-latency issue remains unresolved.

**Ready for review/commit as an offline efficiency/correctness checkpoint.**
Accepted: bounded scheduling with unchanged FP32 rankings, exact-source identities,
safe offline reuse, generic evaluation, provider corrections and measured CPU
portability. Not accepted: INT8 promotion, production GPU integration, production
semantic retrieval or a claim that the 10–15 minute CPU target was achieved.
INT8 rejection, contaminated early GPU probes and pre-inference SSR readiness
failure are explicit outcomes. Broader human-labeled, multi-source evidence
judgments are needed before production retrieval-quality claims. Nothing was
committed, pushed or published.

Stage 3B owns durable jobs, resumability, RLS, deletion/retention, publication
coverage and vector storage. Reuse requires complete model/preprocessing/input
identity and current source occurrences. Semantic candidates must enter the
existing retrieval seed boundary, then existing graph/source/hash/evidence/
citation/final-caller/publication/abort checks. Keep lexical retrieval available
when semantic infrastructure is absent or fails. No new planner or competing
question-answering pipeline is needed.

## Baseline versus introduced failures

The committed baseline passes 55 main commands / 32 embedding checks; final code
passes 55 commands / 55 embedding checks and all required gates. The startup-
argument and sparse-response regressions demonstrate pre-existing defects and
their corrections. Strict edge focus corrects evaluation transport, not product
retrieval. SSR readiness already failed before inference in Stage 3A.2 and still
fails with unchanged application code. Rejected INT8 and invalid early GPU
timings are experimental outcomes. No ordinary test failure is introduced.
