// Test/packaging support only; never imported by production parsing.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import type { LanguageStageOutput } from "../lib/parser/dispatch.ts";
import type { GrammarId } from "../lib/parser/tree-sitter/manifest.ts";

export const samples: Record<GrammarId, string> = {
  javascript: "export function f() { return 1; }", typescript: "export const x: number = 1;",
  tsx: "const x = <div />;", python: "def f():\n    return 1\n", go: "package main\nfunc main() {}\n",
  rust: "fn main() {}", java: "class Main { void f() {} }", c: "int main(void) { return 0; }", cpp: "namespace A { int x = 1; }",
};
export function emptyFacts(): LanguageStageOutput {
  const counts = () => ({ seen: 0, internal: 0, external: 0, excluded: 0, unresolved: 0 });
  return { parsed: [], syntaxSkipped: [], configs: [], exportsByFile: new Map(), symbolsByFile: new Map(), edges: [],
    imports: { total: counts(), byKind: {
      import: counts(), "re-export": counts(), "dynamic-import": counts(), require: counts(), call: counts(),
    }, external: { package: 0, builtin: 0, "outside-root": 0 }, excluded: {}, unresolvedByReason: {}, unresolved: [] },
    calls: { total: 0, resolved: 0, unresolved: 0, unresolvedCalls: [] }, barePackagesByFile: new Map() };
}
export async function copyFoundation(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anatomy-tree-sitter-"));
  await writeFile(path.join(dir, "package.json"), '{"type":"module"}\n');
  await cp("lib/parser/tree-sitter", path.join(dir, "lib/parser/tree-sitter"), { recursive: true });
  const require = createRequire(import.meta.url);
  const runtime = path.dirname(require.resolve("web-tree-sitter/web-tree-sitter.wasm"));
  await mkdir(path.join(dir, "node_modules"), { recursive: true });
  await cp(runtime, path.join(dir, "node_modules/web-tree-sitter"), { recursive: true });
  return dir;
}
export function smokeCode(dir: string): string {
  const url = pathToFileURL(path.join(dir, "lib/parser/tree-sitter/runtime.ts")).href;
  return `import assert from 'node:assert/strict';
    const r = await import(${JSON.stringify(url)});
    const samples = ${JSON.stringify(samples)};
    await r.prepare(Object.keys(samples));
    await r.withAnalysis(() => { for (const [id, source] of Object.entries(samples)) {
      const result = r.withParser(id, source, root => ({ rootType: root.type }));
      assert.equal(result.status, 'parsed');
    }});
    assert.equal(r.runtimeStats().liveTrees, 0);
    assert.equal(r.runtimeStats().parserCreations, 1);
    r.close(); console.log('9 packaged grammars parsed; parser reused and closed');`;
}
export function runChild(code: string, cwd = os.tmpdir()): string {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd, encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, `${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
export async function filesBelow(dir: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const filename = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...await filesBelow(filename)); else result.push(filename);
  }
  return result.sort();
}
export { readFile, rm, writeFile };
