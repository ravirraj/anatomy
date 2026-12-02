// Reviewed P9.1 artifacts. Changes require an explicit provenance/hash review;
// grammar availability here does not admit a language or register an adapter.
export const TREE_SITTER_RUNTIME = {
  package: "web-tree-sitter",
  version: "0.27.2",
  integrity: "sha512-ZRo86GKI4aOSBAqOrPmCtriExI3xIzu1sNw/V6v3b4QGxrEmO19FGwbMNdyhw3MJLAZIw0xAV0oSpqX361eAyQ==",
  wasmSha256: "488beeff7adb7fd7e21e97cc29a43dc6d031977755eda892d6d96c7f456cfdec",
  minimumABI: 13,
  maximumABI: 15,
  license: "MIT",
} as const;

const REVIEWED_GRAMMARS = [
  { id: "javascript", repository: "tree-sitter-javascript", version: "0.25.0", filename: "javascript.wasm", upstreamFilename: "tree-sitter-javascript.wasm", sha256: "5fb488d0cabb4775a594bab85682de5ad6ce83c0d6ac997a9f82dd084d571240", abi: 15, rootType: "program", sourceCommit: "44c892e0be055ac465d5eeddae6d3e194424e7de" },
  { id: "typescript", repository: "tree-sitter-typescript", version: "0.23.2", filename: "typescript.wasm", upstreamFilename: "tree-sitter-typescript.wasm", sha256: "778025db5a8be0e70f8ccc3671e486dfeddd048c25d9e8a70c26de2e1bf6f97d", abi: 14, rootType: "program", sourceCommit: "f975a621f4e7f532fe322e13c4f79495e0a7b2e7" },
  { id: "tsx", repository: "tree-sitter-typescript", version: "0.23.2", filename: "tsx.wasm", upstreamFilename: "tree-sitter-tsx.wasm", sha256: "79e5da75ea62855a0cd67177685f0164eac87d5f630b3cbe1e0a099751ad30f8", abi: 14, rootType: "program", sourceCommit: "f975a621f4e7f532fe322e13c4f79495e0a7b2e7" },
  { id: "python", repository: "tree-sitter-python", version: "0.25.0", filename: "python.wasm", upstreamFilename: "tree-sitter-python.wasm", sha256: "16108b50df4ee9a30168794252ab55e7c93bfc5765d7fa0aa3e335752c515f47", abi: 15, rootType: "module", sourceCommit: "293fdc02038ee2bf0e2e206711b69c90ac0d413f" },
  { id: "go", repository: "tree-sitter-go", version: "0.25.0", filename: "go.wasm", upstreamFilename: "tree-sitter-go.wasm", sha256: "9504573f352b20be7f2f1911754d710622aedc15afff16d5ed8fb5645681aee7", abi: 15, rootType: "source_file", sourceCommit: "1547678a9da59885853f5f5cc8a99cc203fa2e2c" },
  // The npm 0.24.0 WASM is ABI 14. This pin is the reviewed tagged ABI 15 release.
  { id: "rust", repository: "tree-sitter-rust", version: "0.24.0", filename: "rust.wasm", upstreamFilename: "tree-sitter-rust.wasm", sha256: "44b8d1a2e307ee8933d7c0bcb6b0f30d56bc999999fd1d2d9608a7dcf6e8ce56", abi: 15, rootType: "source_file", sourceCommit: "18b0515fca567f5a10aee9978c6d2640e878671a" },
  { id: "java", repository: "tree-sitter-java", version: "0.23.5", filename: "java.wasm", upstreamFilename: "tree-sitter-java.wasm", sha256: "4fdeac4ca6ca089f06c6f7e562abcac1733cd465728cc7031ebb73c2019122c4", abi: 14, rootType: "program", sourceCommit: "94703d5a6bed02b98e438d7cad1136c01a60ba2c" },
  { id: "c", repository: "tree-sitter-c", version: "0.24.1", filename: "c.wasm", upstreamFilename: "tree-sitter-c.wasm", sha256: "c852c2a85ebf2beb636aa3b0ef7f7e70458684d74f6741b20dcb296885bed9f9", abi: 15, rootType: "translation_unit", sourceCommit: "7fa1be1b694b6e763686793d97da01f36a0e5c12" },
  { id: "cpp", repository: "tree-sitter-cpp", version: "0.23.4", filename: "cpp.wasm", upstreamFilename: "tree-sitter-cpp.wasm", sha256: "174eb0deb75b2ec7881bcacda9f995648d8e683956e5c2267e69ab6dc503fcbf", abi: 14, rootType: "translation_unit", sourceCommit: "f41e1a044c8a84ea9fa8577fdd2eab92ec96de02" },
] as const;

export const GRAMMAR_ASSETS = REVIEWED_GRAMMARS.map((asset) => ({
  ...asset, license: "MIT" as const,
  source: `https://github.com/tree-sitter/${asset.repository}/releases/download/v${asset.version}/${asset.upstreamFilename}`,
}));

export type GrammarId = (typeof GRAMMAR_ASSETS)[number]["id"];
export type GrammarAsset = (typeof GRAMMAR_ASSETS)[number];

export function grammarSource(asset: GrammarAsset): string {
  return asset.source;
}

export function grammarAsset(id: GrammarId): GrammarAsset {
  const asset = GRAMMAR_ASSETS.find((entry) => entry.id === id);
  if (!asset) throw new Error(`Unknown reviewed grammar: ${id}`);
  return asset;
}
