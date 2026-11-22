import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { GRAMMAR_ASSETS, TREE_SITTER_RUNTIME } from "../lib/parser/tree-sitter/manifest.ts";

const root = new URL("../lib/parser/tree-sitter/assets/", import.meta.url);
assert.deepEqual((await readdir(root)).filter(name => name.endsWith(".wasm")).sort(), GRAMMAR_ASSETS.map(a => a.filename).sort());
let total = 0;
for (const a of GRAMMAR_ASSETS) {
  const bytes = await readFile(new URL(a.filename, root));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), a.sha256);
  assert.equal(a.license, "MIT"); total += bytes.length;
  console.log(`${a.id}: ${bytes.length} bytes, SHA-256 verified, expected ABI ${a.abi}`);
}
const require = createRequire(import.meta.url);
const runtime = path.dirname(require.resolve("web-tree-sitter/web-tree-sitter.wasm"));
const wasm = await readFile(path.join(runtime, "web-tree-sitter.wasm"));
assert.equal(createHash("sha256").update(wasm).digest("hex"), TREE_SITTER_RUNTIME.wasmSha256);
const pkg = JSON.parse(await readFile(path.join(runtime, "package.json"), "utf8"));
assert.equal(pkg.version, TREE_SITTER_RUNTIME.version); assert.equal(pkg.license, "MIT");
assert((await readFile("pnpm-lock.yaml", "utf8")).includes(`integrity: ${TREE_SITTER_RUNTIME.integrity}`));
assert((await readFile(new URL("LICENSES.md", root), "utf8")).includes("Permission is hereby granted"));
let packageBytes = 0;
async function count(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await count(file); else packageBytes += (await stat(file)).size;
  }
}
await count(runtime);
console.log(`PASS 9 grammar hashes + runtime hash/version/lock integrity/license; grammars ${total} bytes; installed runtime package ${packageBytes} bytes; combined ${total + packageBytes} bytes`);
