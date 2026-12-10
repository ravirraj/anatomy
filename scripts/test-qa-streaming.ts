import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

let finish = "stop", text = "Read `index.ts:1`.";
let calls = 0;
let stall = false;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", chunk => body += chunk);
  req.on("end", () => {
    calls++;
    const input = JSON.parse(body);
    if (stall && !input.stream) return; // Connected, but no response headers.
    if (!input.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "mock", choices: [{ message: { role: "assistant", content: text }, finish_reason: finish }] }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const part of [text.slice(0, 5), text.slice(5)]) {
      res.write(`data: ${JSON.stringify({ id: "mock", choices: [{ index: 0, delta: { content: part, reasoning_content: "private" }, finish_reason: null }] })}\n\n`);
    }
    if (stall) return; // Headers/chunks arrived, but generation never finished.
    if (finish !== "missing") res.write(`data: ${JSON.stringify({ id: "mock", choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
process.env.AI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
process.env.AI_API_KEY = "local-test";
process.env.AI_MODEL_QUESTION = "local-mock";
process.env.LANGSMITH_TRACING = "false";
const { answerQuestion } = await import("../lib/ai/tasks.ts");
const entries = new Map<string, string>();
const cache = { read: async (key: string) => entries.get(key) ?? null, write: async (e: { key: string; body: string }) => { entries.set(e.key, e.body); }, delete: async (key: string) => { entries.delete(key); } };
const input = { question: "Where is the entry?", contextText: "index.ts:1 export const entry = 1;", files: [{ path: "index.ts", contentHash: "a".repeat(64), totalLines: 1, windows: [{ startLine: 1, endLine: 1 }] }] };
try {
  const deltas: string[] = [], stages: string[] = [];
  const result = await answerQuestion(input, { cache, onDelta: t => deltas.push(t), onStage: s => stages.push(s) });
  assert.equal(deltas.join(""), text, "real chunks must arrive before finalization");
  assert.equal(result.body, text);
  assert.deepEqual(stages, ["generating", "verifying"]);
  const count = calls;
  deltas.length = 0;
  assert.equal((await answerQuestion(input, { cache, onDelta: t => deltas.push(t) })).cached, true);
  assert.equal(calls, count);
  assert.equal(deltas.length, 0, "cache hits have no simulated typing");
  for (finish of ["length", "content_filter", "tool_calls", "missing"]) {
    entries.clear();
    await assert.rejects(answerQuestion(input, { cache, onDelta: () => {} }));
    assert.equal(entries.size, 0, `${finish} cannot be cached`);
  }
  finish = "stop"; text = "Read `unknown.ts:1`.";
  await assert.rejects(answerQuestion(input, { cache, onDelta: () => {} }));
  assert.equal(entries.size, 0, "invalid citations cannot be cached");
  text = "Read `index.ts:1`.";
  let verifying = false;
  await assert.rejects(answerQuestion(input, {
    cache, onDelta: () => {}, onStage: stage => { verifying = stage === "verifying"; },
    recheck: async () => { if (verifying) throw new Error("Publication changed"); },
  }));
  assert.equal(entries.size, 0, "publication turnover after streaming cannot be cached");
  const abort = new AbortController();
  await assert.rejects(answerQuestion(input, { cache, signal: abort.signal, onDelta: () => abort.abort() }));
  assert.equal(entries.size, 0, "cancelled draft cannot be cached");
  const stale = new AbortController(); stale.abort();
  const before = calls;
  await assert.rejects(answerQuestion(input, { cache, signal: stale.signal, onDelta: () => {} }));
  assert.equal(calls, before, "pre-aborted work must not contact provider");
  // Exercise the real SDK abort paths without waiting 45 seconds per case.
  const timeout = AbortSignal.timeout;
  try {
    AbortSignal.timeout = ms => { assert.equal(ms, 45_000); return timeout(100); };
    stall = true;
    for (const streaming of [false, true]) {
      entries.clear();
      const started = performance.now(), before = calls;
      await assert.rejects(answerQuestion(input, { cache, ...(streaming ? { onDelta: () => {} } : {}) }));
      assert.ok(performance.now() - started < 5_000, "deadline must interrupt stalled generation");
      assert.equal(calls - before, 1, "deadline must not cause a retry");
      assert.equal(entries.size, 0, "timed-out answers cannot be cached");
      const cancel = new AbortController();
      const timer = setTimeout(() => cancel.abort(), 20);
      try {
        await assert.rejects(answerQuestion(input, { cache, signal: cancel.signal, ...(streaming ? { onDelta: () => {} } : {}) }));
        assert.ok(cancel.signal.aborted, "caller cancellation must win before the deadline");
        assert.equal(entries.size, 0, "cancelled answers cannot be cached");
      } finally { clearTimeout(timer); }
    }
  } finally { AbortSignal.timeout = timeout; stall = false; }
  console.log("PASS: streaming and non-streaming deadlines, stalled responses, caller cancellation, no retries or cache writes");
  console.log("PASS: streamed chunks, verified final, cache hit, cutoff/filter/tools/missing finish, citations and cancellation");
} finally { server.closeAllConnections(); server.close(); }
