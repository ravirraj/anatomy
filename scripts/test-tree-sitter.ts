import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { Parser, Language } from "web-tree-sitter";
import * as runtime from "../lib/parser/tree-sitter/runtime.ts";
import { GRAMMAR_ASSETS } from "../lib/parser/tree-sitter/manifest.ts";
import { strictSyntaxIssue } from "../lib/parser/tree-sitter/syntax.ts";
import { MAX_FILE_BYTES } from "../lib/parser/walk.ts";
import { copyFoundation, emptyFacts, readFile, rm, runChild, samples, smokeCode, writeFile } from "./tree-sitter-support.ts";

const code = (expected: string) => (error: unknown) => error instanceof runtime.TreeSitterError && error.code === expected;
let checks = 0;
async function test(name: string, run: () => unknown | Promise<unknown>) {
  await run(); checks++; console.log(`PASS ${name}`);
}
if (!isMainThread) {
  await runtime.prepare(["python"]);
  await runtime.withAnalysis(() => assert.equal(runtime.withParser("python", samples.python, emptyFacts).status, "parsed"));
  const stats = runtime.runtimeStats(); runtime.close(); parentPort!.postMessage(stats);
} else {
  await test("lease required; parsing does not hide asynchronous preparation", async () => {
    assert.throws(() => runtime.withParser("python", samples.python, emptyFacts), code("analysis-required"));
    await runtime.withAnalysis(() => assert.throws(() => runtime.withParser("python", samples.python, emptyFacts), code("not-prepared")));
    assert.equal(runtime.runtimeStats().initializationCount, 0);
  });
  await test("coalesced runtime and all nine grammar preparations", async () => {
    const ids = GRAMMAR_ASSETS.map(a => a.id);
    await Promise.all([runtime.prepare(ids), runtime.prepare(ids), runtime.prepare(["python", "python"])]);
    assert.equal(runtime.runtimeStats().initializationCount, 1);
    assert.deepEqual(Object.values(runtime.runtimeStats().grammarLoads), Array(9).fill(1));
  });
  await test("all reviewed grammars accept real valid samples; one sequential parser, no live trees", async () => {
    await runtime.withAnalysis(() => {
      for (const a of GRAMMAR_ASSETS) {
        const result = runtime.withParser(a.id, samples[a.id], root => {
          assert.equal(root.type, a.rootType); assert.equal(runtime.runtimeStats().liveTrees, 1);
          assert.equal("tree" in root, false); return emptyFacts();
        });
        assert.equal(result.status, "parsed"); assert.equal(runtime.runtimeStats().liveTrees, 0);
      }
    });
    assert.equal(runtime.runtimeStats().parserCreations, 1);
  });
  await test("root/nested ERROR and missing anonymous nodes reject whole files with zero extraction", async () => {
    const malformed = ["@@@", "def f():\n    x = (\n", "def f():\n    return (1\n"];
    let extractions = 0;
    await runtime.withAnalysis(() => {
      for (const source of malformed) {
        const result = runtime.withParser("python", source, () => { extractions++; return emptyFacts(); });
        assert.equal(result.status, "syntax-error"); assert.equal(runtime.runtimeStats().liveTrees, 0);
      }
    });
    assert.equal(extractions, 0);
    await runtime.withAnalysis(() => assert.equal(runtime.withParser("javascript", "function f() { return 1;", () => { extractions++; return emptyFacts(); }).status, "syntax-error"));
    assert.equal(extractions, 0);
    const p = new Parser();
    try {
      for (const [id, source, missing, root] of [["python", "@@@", false, "module"], ["javascript", "function f() { return 1;", true, "program"]] as const) {
        p.setLanguage(await Language.load(path.join(runtime.grammarAssetDirectory, `${id}.wasm`)));
        const tree = p.parse(source)!;
        try {
          const all = (node: typeof tree.rootNode): (typeof tree.rootNode)[] => [node, ...node.children.flatMap(all)];
          const nodes = all(tree.rootNode);
          if (missing) assert(nodes.some(n => n.isMissing && !n.isNamed), "real anonymous missing token required");
          else assert(nodes.some(n => n.type === "ERROR"));
          assert(strictSyntaxIssue(tree, root));
          assert(strictSyntaxIssue(tree, "incorrect-root"));
        } finally { tree.delete(); }
      }
      assert(strictSyntaxIssue(null, "module"));
    } finally { p.delete(); }
  });
  await test("callback exception, forbidden async extraction and reentry clean up and recover", async () => {
    await runtime.withAnalysis(async () => {
      assert.throws(() => runtime.withParser("python", samples.python, () => { throw new Error("extract"); }), code("extraction-failed"));
      assert.equal(runtime.runtimeStats().liveTrees, 0);
      assert.throws(() => runtime.withParser("python", samples.python, (() => Promise.resolve(emptyFacts())) as unknown as typeof emptyFacts), code("extraction-failed"));
      const result = runtime.withParser("python", samples.python, () => {
        assert.throws(() => runtime.withParser("python", samples.python, emptyFacts), code("busy")); return emptyFacts();
      });
      assert.equal(result.status, "parsed");
      await assert.rejects(runtime.withAnalysis(emptyFacts), code("busy"));
    });
    assert.equal(runtime.runtimeStats().parserCreations, 1);
  });
  await test("borrowed syntax expires after extraction; UTF-16 ranges survive as scalar facts", async () => {
    let borrowed: runtime.SyntaxNode | undefined;
    await runtime.withAnalysis(() => runtime.withParser("python", 'x = "😀"\n', root => {
      borrowed = root; assert.equal(root.endIndex, 'x = "😀"\n'.length);
      assert.deepEqual(root.endPosition, { row: 1, column: 0 }); return emptyFacts();
    }));
    assert.throws(() => borrowed!.type, code("extraction-failed"));
  });
  await test("bounded FIFO analyses, cancelled queued lease, and ownership isolation", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const order: number[] = [];
    const first = runtime.withAnalysis(async () => { order.push(1); await gate; });
    assert.throws(() => runtime.withParser("python", samples.python, emptyFacts), code("analysis-required"));
    const abort = new AbortController();
    const second = runtime.withAnalysis(() => { order.push(2); }, abort.signal);
    const secondRejected = assert.rejects(second, code("cancelled"));
    const third = runtime.withAnalysis(() => { order.push(3); });
    await assert.rejects(runtime.withAnalysis(emptyFacts), code("queue-full"));
    assert.throws(runtime.close, code("busy"));
    abort.abort(); release(); await Promise.all([first, secondRejected, third]);
    assert.deepEqual(order, [1, 3]); assert.equal(runtime.runtimeStats().queued, 0);
  });
  await test("real deadline cancellation resets parser; pre-abort and 1 MiB byte ceiling", async () => {
    assert.equal(runtime.MAX_SOURCE_BYTES, MAX_FILE_BYTES);
    await runtime.withAnalysis(() => {
      const abort = new AbortController(); abort.abort();
      assert.throws(() => runtime.withParser("python", samples.python, emptyFacts, { signal: abort.signal }), code("cancelled"));
      assert.throws(() => runtime.withParser("python", "é".repeat(MAX_FILE_BYTES), emptyFacts), code("source-too-large"));
      assert.throws(() => runtime.withParser("python", "x = 1\n".repeat(150_000), emptyFacts, { deadline: Date.now() + 2 }), code("cancelled"));
      assert.equal(runtime.runtimeStats().liveTrees, 0);
      assert.equal(runtime.withParser("python", samples.python, emptyFacts).status, "parsed");
    });
    assert.equal(runtime.runtimeStats().parserCreations, 1);
  });
  await test("separate real worker isolates initialize and own separate parsers", async () => {
    const workerRun = () => new Promise<ReturnType<typeof runtime.runtimeStats>>((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url));
      worker.once("message", resolve); worker.once("error", reject);
      worker.once("exit", status => { if (status) reject(new Error(`worker exit ${status}`)); });
    });
    for (const s of await Promise.all([workerRun(), workerRun()])) {
      assert.equal(s.initializationCount, 1); assert.equal(s.parserCreations, 1); assert.equal(s.liveTrees, 0);
      assert.deepEqual(s.grammarLoads, { python: 1 });
    }
    assert.equal(Object.keys(runtime.runtimeStats().grammarLoads).length, 9);
  });
  await test("isolated deployment: missing/corrupt grammar, ABI mismatch and runtime failure are operational", async () => {
    for (const mode of ["missing", "corrupt", "abi", "runtime"] as const) {
      const dir = await copyFoundation();
      try {
        const asset = path.join(dir, "lib/parser/tree-sitter/assets/python.wasm");
        if (mode === "missing") await rm(asset);
        if (mode === "corrupt") await writeFile(asset, "not wasm");
        if (mode === "abi") {
          const filename = path.join(dir, "lib/parser/tree-sitter/manifest.ts");
          await writeFile(filename, (await readFile(filename, "utf8")).replace(/(id: "python"[^\n]*abi: )15/, (_match, prefix: string) => `${prefix}14`));
        }
        if (mode === "runtime") await writeFile(path.join(dir, "node_modules/web-tree-sitter/web-tree-sitter.wasm"), "bad runtime");
        const url = pathToFileURL(path.join(dir, "lib/parser/tree-sitter/runtime.ts")).href;
        const expected = mode === "missing" ? "asset-missing" : mode === "abi" ? "abi-mismatch" : "asset-integrity";
        runChild(`import assert from 'node:assert/strict'; const r = await import(${JSON.stringify(url)});
          for (let i=0;i<2;i++) await assert.rejects(r.prepare(['python']), e => e.code === '${expected}');
          assert.equal(r.runtimeStats().initializationCount,1); assert.equal(r.runtimeStats().liveTrees,0); r.close();`);
      } finally { await rm(dir, { recursive: true, force: true }); }
    }
  });
  await test("relocated source worker works from an unrelated cwd", async () => {
    const dir = await copyFoundation();
    try { runChild(smokeCode(dir)); } finally { await rm(dir, { recursive: true, force: true }); }
  });
  await test("injected WASM trap is operational; poisoned parser is discarded before recovery", async () => {
    const dir = await copyFoundation();
    try {
      const filename = path.join(dir, "lib/parser/tree-sitter/runtime.ts");
      const source = await readFile(filename, "utf8");
      const injection = 'if (!globalThis.__injectedTrap) { globalThis.__injectedTrap = true; throw new WebAssembly.RuntimeError("injected trap"); } ';
      assert(source.includes("try { tree = parser.parse("));
      await writeFile(filename, source.replace("try { tree = parser.parse(", `try { ${injection}tree = parser.parse(`));
      const url = pathToFileURL(filename).href;
      const child = `import assert from 'node:assert/strict'; const r = await import(${JSON.stringify(url)});
        await r.prepare(['python']); await r.withAnalysis(() => {
          assert.throws(() => r.withParser('python', 'x = 1', () => ({})), e => e.code === 'parse-failed' && e.cause instanceof WebAssembly.RuntimeError);
          assert.equal(r.runtimeStats().parserAllocated,false); assert.equal(r.runtimeStats().busy,false);
          assert.equal(r.withParser('python', 'x = 1', () => ({})).status,'parsed');
        }); assert.equal(r.runtimeStats().parserCreations,2); assert.equal(r.runtimeStats().liveTrees,0); r.close();`;
      runChild(child);
      // Negative control: the same regression must fail without the trap
      // discard guard. Only this disposable copy is changed.
      const injected = await readFile(filename, "utf8");
      const withoutGuard = injected.replace('discardParser = true; throw new TreeSitterError("parse-failed", "Tree-sitter parsing failed"', 'discardParser = false; throw new TreeSitterError("parse-failed", "Tree-sitter parsing failed"');
      assert.notEqual(withoutGuard, injected); await writeFile(filename, withoutGuard);
      assert.throws(() => runChild(child), /true !== false/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  await test("cleanup trap is operational and makes the owner terminal", async () => {
    const dir = await copyFoundation();
    try {
      const filename = path.join(dir, "lib/parser/tree-sitter/runtime.ts");
      const source = await readFile(filename, "utf8");
      const faulty = source.replace("tree.delete(); treeCount--;", 'throw new WebAssembly.RuntimeError("injected cleanup trap");');
      assert.notEqual(faulty, source); await writeFile(filename, faulty);
      const url = pathToFileURL(filename).href;
      runChild(`import assert from 'node:assert/strict'; const r = await import(${JSON.stringify(url)});
        await r.prepare(['python']); await assert.rejects(r.withAnalysis(() => r.withParser('python', 'x=1', () => ({}))), e => e.code === 'parse-failed');
        assert.equal(r.runtimeStats().liveTrees,1); // deletion unconfirmed: do not claim memory was freed
        assert.equal(r.runtimeStats().busy,false); assert.equal(r.runtimeStats().parserAllocated,false);
        await assert.rejects(r.prepare(['python']),e=>e.code==='closed');
        await assert.rejects(r.withAnalysis(()=>{}),e=>e.code==='closed');`);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  await test("explicit terminal close deletes parser and refuses new work", async () => {
    runtime.close(); assert.equal(runtime.runtimeStats().parserAllocated, false);
    await assert.rejects(runtime.prepare(["python"]), code("closed"));
    await assert.rejects(runtime.withAnalysis(emptyFacts), code("closed"));
  });
  console.log(`Tree-sitter foundation: ${checks} checks passed`);
}
