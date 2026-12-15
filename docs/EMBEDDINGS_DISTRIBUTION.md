# Manual FP32 publication checklist

No artifact is published by Stage 3A.3. Ordinary contributors still install
Anatomy without any embedding model/runtime. The accepted reference is official
CodeRankEmbed FP32; experimental INT8 is not a replacement.

## Build the distributable locally

Use the exact [reference/export instructions](EMBEDDINGS_LOCAL.md), including
the reviewed upstream revision, Python lock and numerical checks. Then:

```sh
pnpm embeddings:package /absolute/path/to/verified-export /absolute/path/to/new-package
```

The command verifies six required runtime files before copying them. Inventory:
`model.onnx`, `config.json`, `tokenizer.json`, `tokenizer_config.json`,
`MODEL_CARD.md`, `NOTICE.md`. They total **548,599,343 bytes**. The package also
contains the artifact manifest, SHA256SUMS, parity summary, reference dependency
lock and README. No upstream safetensors, Python/runtime binaries, source corpus,
reference-vector payloads or generated repository embeddings belong in it.

Review the exact output file list. Verify SHA256SUMS independently, retain MIT
attribution, distinguish this derived ONNX release from the official upstream
weights, and retain the runtime license notes. The complete file hashes are
authoritative in [model-manifest.ts](../lib/embeddings/model-manifest.ts).

## Publish manually, only with explicit authorization

1. Choose an authorized public Hugging Face artifact repository. Review its
   license/README. Upload only the reviewed package contents using the host's
   web interface or an already approved publishing tool. Do not upload the
   export directory or this workspace wholesale.
2. Record the host's **immutable 40-character commit SHA** after uploading.
   Download the six files from that revision into a clean directory; verify
   byte counts and SHA-256 against the accepted manifest.
3. Prepare a separately reviewed source change: change the FP32 manifest's
   outer `repository` to the artifact host repository and outer `revision` to
   its immutable commit. Remove the `distribution: {kind: 'local-build', ...}`
   field so setup can use its existing pinned HTTPS download path. Keep
   `identity.revision`, `upstream`, evidence provenance and all artifact hashes
   unchanged: those identify the official source weights and accepted graph.
   Do not replace the upstream model's revision with a host revision inside
   vector-space identity.
4. After that manifest change is approved, test `pnpm embeddings:setup` with a
   fresh cache parent, then test reuse, corruption rejection and real local
   acceptance. An ordinary consumer needs only this reviewed ONNX bundle and
   the opt-in Node runtime, never duplicate upstream weights or Python.
5. Record the artifact URL, immutable revision, full verification output and
   supported Windows x64 / Linux glibc x64 runtime versions in the setup guide.
   Announce downloadable onboarding only after the clean install passes.

No account, upload, release or host-manifest change is automated here. Private
model hosting/authenticated downloads are not implemented by the setup tool.

## Optimization candidates

The reproducible local dynamic-INT8 experiment has a separate graph and vector
space. It remains experimental until numerical/batch behavior, independent
retrieval, CPU portability, distribution notices and lifecycle acceptance justify
promotion. Do not package it as FP32, reuse FP32 vectors with it or remove the
blocked community-conversion guard. The FP32 package stays independently usable.
