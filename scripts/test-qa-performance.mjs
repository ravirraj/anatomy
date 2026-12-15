import assert from "node:assert/strict";
import { qaHarness } from "./qa-performance-harness.mjs";

const h = await qaHarness(process.argv[2] ?? process.cwd());
const { earlyAnswerKey, digestQaInput, QaAnswerCache, qaConfiguration } = await h.importModule("lib/analysis/qa-cache.ts");
const { pinQuestionPublication } = await h.importModule("lib/analysis/question-publication.ts");
const { buildConceptIndexForAnalysis } = await h.importModule("lib/ai/concepts/loader.ts");
const { createRetrievalSource } = await h.importModule("lib/ai/retrieval-source.ts");
let passed = 0;
const check = async (name, test) => { await test(); passed++; h.log("PASS " + name); };
const question = "How does AuthService revoke authentication?";
const key = async q => earlyAnswerKey(h.state.userId, await pinQuestionPublication(h.state.db, "analysis-a"), q,
  digestQaInput([h.state.parsed, h.state.roles]));
try {
  await check("exact repeats bypass concepts, retrieval and provider", async () => {
    const cold = await h.ask(question), warm = await h.ask(question);
    assert.equal(cold.result.ok, true); assert.equal(cold.providerCalls, 1);
    assert.equal(warm.result.cached, true); assert.equal(warm.providerCalls, 0);
    assert.equal(warm.counts.symbols, undefined); assert.ok(warm.queries < cold.queries);
    assert.equal(warm.stages.earlyHit, true); assert.deepEqual(warm.result.citations, cold.result.citations);
  });
  await check("distinct exact questions and casing never merge", async () => {
    const pin = await pinQuestionPublication(h.state.db, "analysis-a");
    assert.notEqual(earlyAnswerKey("u", pin, "Foo", "v"), earlyAnswerKey("u", pin, "foo", "v"));
    assert.notEqual(earlyAnswerKey("u", pin, " Foo", "v"), earlyAnswerKey("u", pin, "Foo", "v"));
    assert.equal((await h.ask(question.toLowerCase())).providerCalls, 1);
  });
  await check("caller isolation applies to early and evidence caches", async () => {
    h.state.userId = "user-b";
    assert.equal((await h.ask(question)).providerCalls, 1);
    h.state.userId = "user-a";
    assert.equal((await h.ask(question)).stages.earlyHit, true);
  });
  await check("denied and foreign-tenant requests cannot return a prior answer", async () => {
    h.state.allowed = false;
    assert.equal((await h.ask(question)).result.ok, false);
    h.state.allowed = true; h.state.orgId = "org-b";
    const foreign = await h.ask(question);
    assert.equal(foreign.stages?.earlyHit === true, false);
    assert.equal(foreign.providerCalls, 0);
    assert.equal(foreign.result.retrieval.insufficientEvidence, true);
    h.state.orgId = "org-a";
  });
  await check("fresh annotations invalidate early, concept and evidence reuse", async () => {
    h.state.roles = { "src/auth-service.ts": "util" };
    const changed = await h.ask(question);
    assert.equal(changed.providerCalls, 1); assert.equal(changed.stages.earlyHit, false);
    assert.ok(changed.counts.symbols >= 2);
    h.state.roles = {};
  });
  await check("annotation change during hit validation falls back", async () => {
    h.state.mutateServing = () => { if (h.state.servingLoads === 2) h.state.roles = { changed: "util" }; };
    const changed = await h.ask(question);
    assert.equal(changed.stages.earlyHit, false); assert.ok(changed.counts.symbols > 0);
    h.state.mutateServing = undefined; h.state.roles = {};
  });
  await check("model/provider/prompt/retrieval/budget identities invalidate", async () => {
    const pin = await pinQuestionPublication(h.state.db, "analysis-a"), config = qaConfiguration();
    const base = earlyAnswerKey("u", pin, "q", "inputs", config);
    for (const property of ["model", "provider", "prompt", "retrieval", "profile", "providerAccount"])
      assert.notEqual(base, earlyAnswerKey("u", pin, "q", "inputs", { ...config, [property]: "changed" }));
    process.env.AI_MAX_OUTPUT_TOKENS = "1200";
    assert.equal((await h.ask(question)).providerCalls, 1);
    delete process.env.AI_MAX_OUTPUT_TOKENS;
  });
  await check("invalid cached citations force normal retrieval", async () => {
    const id = await key(question), entry = h.service.earlyQuestionAnswers.get(id);
    assert.ok(entry); entry.result.body = "See `unknown.ts:1`.";
    h.service.earlyQuestionAnswers.set(id, entry);
    const run = await h.ask(question);
    assert.equal(run.result.ok, true); assert.ok(run.counts.symbols > 0);
    assert.doesNotMatch(run.result.body, /unknown/);
  });
  await check("publication identity and legacy mode cannot reuse managed entries", async () => {
    const pin = await pinQuestionPublication(h.state.db, "analysis-a");
    assert.notEqual(await key(question), earlyAnswerKey(h.state.userId, { ...pin, publicationId: "other" }, question, digestQaInput([h.state.parsed, {}])));
    assert.equal(earlyAnswerKey("u", { ...pin, publicationId: null }, "q", "v"), undefined);
    h.state.publication = "pub-b";
    const run = await h.ask(question);
    assert.notEqual(run.stages?.earlyHit, true); assert.equal(run.providerCalls, 0);
    h.state.publication = "pub-a";
  });
  await check("changed evidence hashes and quarantine cannot return an early answer", async () => {
    const run = await h.ask(question);
    const selected = h.state.tables.files.find(f => f.id === run.result.retrieval.files[0].fileId);
    const oldHash = selected.hash;
    selected.hash = "0".repeat(64);
    assert.notEqual((await h.ask(question)).stages?.earlyHit, true);
    selected.hash = oldHash;
    await h.ask(question);
    selected.content_status = "excluded";
    const excluded = await h.ask(question);
    assert.notEqual(excluded.stages?.earlyHit, true);
    if (excluded.result.ok) assert.ok(excluded.result.retrieval.files.every(f => f.fileId !== selected.id));
    selected.content_status = "stored";
  });
  await check("failed and incomplete provider responses never enter either cache", async () => {
    for (const mode of ["failed", "length", "missing"]) {
      h.state.failProvider = mode === "failed"; h.state.finish = mode === "missing" ? null : mode === "length" ? "length" : "stop";
      const q = question + " " + mode;
      for (let i = 0; i < 2; i++) {
        const run = await h.ask(q, { onDelta: () => {} });
        assert.equal(run.result.ok, false); assert.equal(run.providerCalls, 1);
        assert.equal(h.service.earlyQuestionAnswers.get(await key(q)), undefined);
        assert.equal(run.stages.failedAt, "provider");
      }
    }
    h.state.failProvider = false; h.state.finish = "stop";
  });
  await check("cancelled drafts and pre-aborted requests are never retained", async () => {
    const controller = new AbortController(), q = question + " cancellation";
    const run = await h.ask(q, { signal: controller.signal, onDelta: () => controller.abort() });
    assert.equal(run.result.ok, false); assert.equal(h.service.earlyQuestionAnswers.get(await key(q)), undefined);
    const pre = await h.ask(question, { signal: controller.signal });
    assert.equal(pre.queries, 0); assert.equal(pre.result.ok, false);
  });
  await check("concurrent managed concept construction is deduplicated", async () => {
    const pin = await pinQuestionPublication(h.state.db, "analysis-a"); h.state.counts = {};
    const [a, b] = await Promise.all([
      buildConceptIndexForAnalysis(createRetrievalSource(h.state.db, "analysis-a", { publication: pin }, {}), "concurrent"),
      buildConceptIndexForAnalysis(createRetrievalSource(h.state.db, "analysis-a", { publication: pin }, {}), "concurrent"),
    ]);
    assert.deepEqual(a, b); assert.equal(h.state.counts.symbols, 1);
    a.concepts.length = 0; assert.notDeepEqual(a, b, "callers must own detached indexes");
  });
  await check("failed concept flights are evicted and fresh roles change identity", async () => {
    const pin = await pinQuestionPublication(h.state.db, "analysis-a");
    h.state.failTable = "symbols";
    await assert.rejects(buildConceptIndexForAnalysis(createRetrievalSource(h.state.db, "analysis-a", { publication: pin }, {}), "retry"));
    h.state.failTable = "";
    assert.ok(await buildConceptIndexForAnalysis(createRetrievalSource(h.state.db, "analysis-a", { publication: pin }, {}), "retry"));
    h.state.counts = {}; h.state.tables.files[0].file_roles = [{ role: "util", source: "model" }];
    await buildConceptIndexForAnalysis(createRetrievalSource(h.state.db, "analysis-a", { publication: pin }, {}), "retry");
    assert.equal(h.state.counts.symbols, 1);
    h.state.tables.files[0].file_roles = [];
  });
  await check("early cache has LRU, TTL, byte bounds and detached values", async () => {
    let clock = 0; const cache = new QaAnswerCache({ maxEntries: 2, maxBytes: 256, ttlMs: 10 }, () => clock);
    cache.set("a", { value: 1 }); cache.set("b", { value: 2 });
    cache.get("a").value = 9; assert.equal(cache.get("a").value, 1);
    cache.set("c", { value: 3 }); assert.equal(cache.get("b"), undefined);
    cache.set("huge", "x".repeat(1000)); assert.equal(cache.get("huge"), undefined);
    clock = 10; assert.equal(cache.get("a"), undefined); assert.equal(cache.get("c"), undefined);
  });
  h.log(`Stage 1B Q&A performance: ${passed} checks passed`);
} finally { h.close(); }
