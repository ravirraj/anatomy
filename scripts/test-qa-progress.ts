import assert from "node:assert/strict";
import { test } from "node:test";
import { questionResponse } from "../lib/qa/transport.ts";
import { consumeQAStream, EMPTY_OVERLAY, type QAEvent } from "../lib/qa/progress.ts";
import { projectQAOverlay } from "../lib/graph/qa-overlay.ts";
import { buildView } from "../lib/graph/view.ts";
import { foldDirectories } from "../lib/graph/fold.ts";
import type { ParsedFile, Edge } from "../lib/parser/types.ts";

const request = (body: unknown = { question: "What starts?", publicationId: null }, origin = "http://localhost:3000") => new Request("http://localhost:3000/api/analyses/a/question", {
  method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
});
const final = { type: "complete", result: { ok: false, error: "test failure" } } as const;
test("authenticated same-origin request delivers real events and a terminal payload", async () => {
  const received: QAEvent[] = [];
  const response = await questionResponse(request(), "a", async () => true, async (id, q, pub, observer) => {
    assert.equal(id, "a"); assert.equal(q, "What starts?"); assert.equal(pub, null);
    observer.onActivity?.({ type: "reading", path: "web/entry.ts" });
    observer.onDelta("Draft text");
    return final.result;
  });
  assert.equal(response.headers.get("cache-control"), "private, no-store, no-transform");
  await consumeQAStream(response, e => received.push(e), new AbortController().signal);
  assert.deepEqual(received, [{ type: "reading", path: "web/entry.ts" }, { type: "delta", text: "Draft text" }, final]);
});
test("unauthorized, cross-origin and invalid/oversized bodies never execute a question", async () => {
  let calls = 0;
  const ask = async () => { calls++; return final.result; };
  assert.equal((await questionResponse(request(), "a", async () => false, ask)).status, 401);
  assert.equal((await questionResponse(request(undefined, "https://foreign.example"), "a", async () => true, ask)).status, 403);
  for (const input of [{ question: "a".repeat(2001), publicationId: null }, { question: "test" }, { question: "", publicationId: null }, { padding: "x".repeat(17000) }]) {
    assert.equal((await questionResponse(request(input), "a", async () => true, ask)).status, 400);
  }
  assert.equal(calls, 0);
});
test("Docker bind address does not reject the real browser origin", async () => {
  const req = new Request("http://0.0.0.0:3000/api/analyses/a/question", {
    method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json" },
    body: JSON.stringify({ question: "Entry?", publicationId: null }),
  });
  const response = await questionResponse(req, "a", async () => true, async () => final.result);
  assert.equal(response.status, 200);
  await response.text();
});
test("network chunks can split UTF-8 and event boundaries", async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ type: "delta", text: "héllo" }) + "\n" + JSON.stringify(final) + "\n");
  const stream = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(new Uint8Array([byte])); c.close(); } });
  const received: QAEvent[] = [];
  await consumeQAStream(new Response(stream, { headers: { "content-type": "application/x-ndjson" } }), e => received.push(e), new AbortController().signal);
  assert.deepEqual(received, [{ type: "delta", text: "héllo" }, final]);
});
test("missing terminal, duplicate terminal, malformed events and excessive drafts fail closed", async () => {
  for (const lines of [[{ type: "delta", text: "unfinished" }], [final, final], [{ type: "reading", path: 7 }], [{ type: "delta", text: "a".repeat(65537) }]]) {
    await assert.rejects(consumeQAStream(new Response(lines.map(e => JSON.stringify(e)).join("\n") + "\n", { headers: { "content-type": "application/x-ndjson" } }), () => {}, new AbortController().signal));
  }
});
test("client stream cancellation aborts question work", async () => {
  let workSignal: AbortSignal | undefined;
  const response = await questionResponse(request(), "a", async () => true, async (_id, _q, _pub, observer) => {
    workSignal = observer.signal;
    await new Promise<void>(resolve => observer.signal?.addEventListener("abort", () => resolve(), { once: true }));
    return final.result;
  });
  await response.body!.cancel();
  assert.equal(workSignal?.aborted, true);
});
test("slow consumers cannot create an unbounded event queue", async () => {
  let writes = 0, aborted = false;
  const response = await questionResponse(request(), "a", async () => true, async (_id, _q, _pub, observer) => {
    try { for (; writes < 10000; writes++) observer.onDelta("a".repeat(1024)); }
    finally { aborted = observer.signal?.aborted ?? false; }
    return final.result;
  });
  await assert.rejects(response.text());
  assert(writes < 1200); assert(aborted);
});
test("only real directed edges glow; folded groups count exact matched files", () => {
  const files: ParsedFile[] = ["web/a.ts", "web/b.ts", "api/main.ts"].map(path => ({ path, module: path.split("/")[0], lines: 1, bytes: 1, hash: "a".repeat(64), fanIn: 0, fanOut: 0, role: null, reachedBy: null, exports: [] }));
  const edges: Edge[] = [{ source: "web/a.ts", target: "api/main.ts", kind: "import", typeOnly: false, specifier: "../api/main", line: 1 }];
  const view = buildView(files, edges, foldDirectories(files), new Map());
  const projected = projectQAOverlay(view, edges, { ...EMPTY_OVERLAY, paths: ["web/a.ts", "web/a.ts", "not-found.ts"], traversals: [{ source: "web/b.ts", target: "api/main.ts" }, { source: "api/main.ts", target: "web/a.ts" }] });
  assert.equal(projected.counts.get(view.endpointOf.get("web/a.ts")!.object), 1);
  assert.equal(projected.traversed.size, 0, "matching group endpoints cannot invent a file edge");
  const actual = projectQAOverlay(view, edges, { ...EMPTY_OVERLAY, paths: [], traversals: edges });
  assert.deepEqual([...actual.traversed], view.edges.map(e => e.id));
  assert.equal(projectQAOverlay(view, edges, EMPTY_OVERLAY).counts.size, 0);
});
test("origin validation covers direct HTTPS, trusted proxy, spoofed headers, malicious and malformed origins", async () => {
  const keys = ["ANATOMY_APP_ORIGIN", "APP_ORIGIN", "ANATOMY_TRUSTED_PROXY"];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const okAsk = async () => final.result;
  const makeReq = (url: string, headers: Record<string, string>) => new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ question: "What starts?", publicationId: null }),
  });
  try {
    for (const k of keys) delete process.env[k];

    // 1. Direct HTTPS succeeds.
    const directHttps = await questionResponse(makeReq("https://app.example.com/api/analyses/a/question", { host: "app.example.com", origin: "https://app.example.com" }), "a", async () => true, okAsk);
    assert.equal(directHttps.status, 200);
    await directHttps.text();

    // 2. Spoofed X-Forwarded-* headers are rejected when ANATOMY_TRUSTED_PROXY is not enabled.
    const spoofed = await questionResponse(makeReq("http://localhost:3000/api/analyses/a/question", {
      host: "localhost:3000", origin: "https://app.example.com", "x-forwarded-proto": "https", "x-forwarded-host": "app.example.com",
    }), "a", async () => true, okAsk);
    assert.equal(spoofed.status, 403);

    // 3. Missing, malformed, null, or malicious origins are rejected.
    for (const badOrigin of [undefined, "not-a-url", "null", "http://user:pass@localhost:3000", "http://localhost:3000.evil.example", "https://evil.example"]) {
      const h: Record<string, string> = { host: "localhost:3000" };
      if (badOrigin !== undefined) h.origin = badOrigin;
      const res = await questionResponse(makeReq("http://localhost:3000/api/analyses/a/question", h), "a", async () => true, okAsk);
      assert.equal(res.status, 403, `expected 403 for origin=${String(badOrigin)}`);
    }

    // 4. Explicit ANATOMY_APP_ORIGIN allows HTTPS behind a TLS-terminating proxy.
    process.env.ANATOMY_APP_ORIGIN = "https://app.example.com";
    const configuredProxy = await questionResponse(makeReq("http://127.0.0.1:3000/api/analyses/a/question", {
      host: "127.0.0.1:3000", origin: "https://app.example.com",
    }), "a", async () => true, okAsk);
    assert.equal(configuredProxy.status, 200);
    await configuredProxy.text();
    const wrongForConfigured = await questionResponse(makeReq("http://127.0.0.1:3000/api/analyses/a/question", {
      host: "127.0.0.1:3000", origin: "https://evil.example",
    }), "a", async () => true, okAsk);
    assert.equal(wrongForConfigured.status, 403);
    delete process.env.ANATOMY_APP_ORIGIN;

    // 5. Explicit ANATOMY_TRUSTED_PROXY=true allows matching X-Forwarded-Proto/Host while rejecting mismatched origins.
    process.env.ANATOMY_TRUSTED_PROXY = "true";
    const trustedProxy = await questionResponse(makeReq("http://0.0.0.0:3000/api/analyses/a/question", {
      host: "0.0.0.0:3000", origin: "https://proxy.example.com", "x-forwarded-proto": "https", "x-forwarded-host": "proxy.example.com",
    }), "a", async () => true, okAsk);
    assert.equal(trustedProxy.status, 200);
    await trustedProxy.text();
    const maliciousWithTrustedProxy = await questionResponse(makeReq("http://0.0.0.0:3000/api/analyses/a/question", {
      host: "0.0.0.0:3000", origin: "https://evil.example", "x-forwarded-proto": "https", "x-forwarded-host": "proxy.example.com",
    }), "a", async () => true, okAsk);
    assert.equal(maliciousWithTrustedProxy.status, 403);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
