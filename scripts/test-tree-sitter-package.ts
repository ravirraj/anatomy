// Run after pnpm build. Inspect actual Next page/route traces, then execute a
// relocated worker made only from files present in that production trace.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { filesBelow, runChild, smokeCode } from "./tree-sitter-support.ts";

const require = createRequire(import.meta.url);
const runtime = path.dirname(require.resolve("web-tree-sitter/web-tree-sitter.wasm"));
const foundation = await filesBelow("lib/parser/tree-sitter");
const runtimeFiles = ["package.json", "LICENSE", "web-tree-sitter.js", "web-tree-sitter.cjs", "web-tree-sitter.wasm"].map(name => path.join(runtime, name));
const required = [...foundation, "lib/parser/package.json", ...runtimeFiles];
const traces = (await filesBelow(".next/server/app")).filter(file => /(?:page|route)\.js\.nft\.json$/.test(file));
assert(traces.length, "No production page/route traces; run pnpm build first");
for (const trace of traces) {
  const data: { files: string[] } = JSON.parse(await readFile(trace, "utf8"));
  const traced = new Set(await Promise.all(data.files.map(file => realpath(path.resolve(path.dirname(trace), file)))));
  for (const file of required) assert(traced.has(await realpath(file)), `${trace} does not include ${file}`);
}
const dir = await mkdtemp(path.join(os.tmpdir(), "anatomy-tree-sitter-package-"));
try {
  await writeFile(path.join(dir, "package.json"), '{"type":"module"}\n');
  for (const file of [...foundation, "lib/parser/package.json"]) {
    const target = path.join(dir, file); await mkdir(path.dirname(target), { recursive: true }); await cp(file, target);
  }
  const moduleDir = path.join(dir, "node_modules/web-tree-sitter"); await mkdir(moduleDir, { recursive: true });
  for (const file of runtimeFiles) await cp(file, path.join(moduleDir, path.basename(file)));
  console.log(runChild(smokeCode(dir)).trim());
  // A missing deployment asset must fail, rather than silently substitute.
  await rm(path.join(dir, "lib/parser/tree-sitter/assets/python.wasm"));
  const code = smokeCode(dir).replace("await r.prepare(Object.keys(samples));", "await assert.rejects(r.prepare(['python']), e => e.code === 'asset-missing'); r.close(); process.exit(0);");
  runChild(code);
  console.log(`PASS ${traces.length} actual Next page/route traces include ${required.length} required files; relocated worker and missing-asset failure verified`);
} finally { await rm(dir, { recursive: true, force: true }); }
