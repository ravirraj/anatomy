import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { qaHarness } from "./qa-performance-harness.mjs";

const h = await qaHarness(process.argv[2] ?? process.cwd());
const { planQuestion } = await h.importModule("lib/ai/planner.ts");
const { answerIndexedQuestion } = await h.importModule("lib/ai/deterministic.ts");
const { verifySavedQuestionAnswer } = await h.importModule("lib/ai/tasks.ts");
const { earlyAnswerKey, qaConfiguration, digestQaInput } = await h.importModule("lib/analysis/qa-cache.ts");
const { pinQuestionPublication } = await h.importModule("lib/analysis/question-publication.ts");
const { questionResponse } = await h.importModule("lib/qa/transport.ts");
const { consumeQAStream } = await h.importModule("lib/qa/progress.ts");
let passed = 0;
const check = async (name, test) => { await test(); passed++; h.log("PASS " + name); };
const golden = JSON.parse(readFileSync(new URL("./fixtures/qa-routing-golden.json", import.meta.url), "utf8"));
try {
  await check("golden questions route precisely through the existing planner", async () => {
    for (const item of golden) assert.equal(planQuestion(item.question).structured?.kind ?? null, item.route, item.question);
  });
  await check("golden service answers are grounded and use zero provider calls when eligible", async () => {
    let correct = 0, indexed = 0, incorrect = 0;
    for (const item of golden) {
      const run = await h.ask(item.question, { onDelta: () => {} });
      assert.equal(run.result.ok, true, JSON.stringify(run.result));
      const factual = run.result.answerSource === "indexed";
      if (factual !== item.indexed) incorrect++;
      assert.equal(factual, item.indexed, item.question);
      if (factual) {
        indexed++; assert.equal(run.providerCalls, 0); assert.equal(run.stages.providerCalls, 0);
        assert.equal(run.counts.symbols, undefined); assert.equal(run.result.retrieval.passes, 0);
        assert.ok(run.result.citations.length > 0); assert.ok(run.result.body.includes(item.answer));
      }
      correct++;
    }
    h.log(JSON.stringify({ goldenQuestions: golden.length, correct, deterministic: indexed,
      incorrectRouting: incorrect, deterministicCoverage: indexed / golden.length, finiteFixtureOnly: true }));
  });
  // Language-independent consumer fixture, not a parser/admission claim.
  const source = (path, text) => ({ fileId: path, path, text, totalLines: text.trimEnd().split("\n").length,
    contentHash: createHash("sha256").update(text).digest("hex") });
  const sources = new Map([
    ["worker.py", source("worker.py", "def compute():\n    return 1\n")],
    ["main.go", source("main.go", "package main\nimport worker\nfunc main() {}\n")],
    ["api.rs", source("api.rs", '#[get("/items")]\nfn handler() {}\n')],
    ["Cargo.toml", source("Cargo.toml", '[dependencies]\nserde = "^1.0"\n[[bin]]\npath = "main.go"\n')],
  ]);
  const facts = { files: [...sources.values()].filter(f => f.path !== "Cargo.toml").map(f => ({ path: f.path, hash: f.contentHash, lines: f.totalLines })),
    symbols: [{ name: "compute", file: "worker.py", line: 1 }],
    relationships: [{ source: "main.go", target: "worker.py", line: 2, kind: "import", typeOnly: false, specifier: "worker" }],
    routes: [{ file: "api.rs", line: 1, method: "GET", pattern: "/items" }],
    dependencies: [{ name: "serde", version: "^1.0", kind: "runtime", manifest: "Cargo.toml" }],
    manifests: [{ path: "Cargo.toml", problems: [] }],
    entryPoints: [{ path: "main.go", kind: "declared", manifest: "Cargo.toml", resolved: true }],
    coverage: structuredClone(h.state.parsed.coverage) };
  facts.coverage.files.skipped = 0; facts.coverage.imports.unresolved = []; facts.coverage.imports.total.excluded = 0;
  const read = async path => sources.get(path) ?? null;
  const askFact = async (q, data = facts, reader = read) => answerIndexedQuestion(planQuestion(q).structured, data, reader);
  await check("IR-shaped Python/Go/Rust source facts need no language checks", async () => {
    for (const q of ["Where is compute defined?", "Where is file main.go?", "What files does main.go directly import?", "Which files import worker.py?"]) {
      const answer = await askFact(q); assert.equal(answer.ok, true, q);
      assert.ok(verifySavedQuestionAnswer(answer.body, answer.files, {}).length > 0);
    }
  });
  await check("all supported fact categories integrate with the service and zero provider calls", async () => {
    const original = { parsed: h.state.parsed, tables: h.state.tables };
    const owned = { organization_id: h.state.orgId, analysis_id: "analysis-a", publication_id: h.state.publication };
    const files = [...sources.values()].map(s => ({ ...original.parsed.files[0], id: s.fileId, path: s.path,
      hash: s.contentHash, lines: s.totalLines, ...owned, skip_reason: null, content_status: "stored", file_roles: [],
      analysis: { commit_sha: "revision-a", project: { repo_owner: "mock", repo_name: "ir-fixture" } } }));
    h.state.parsed = { ...original.parsed, ...facts, files: files.filter(f => f.path !== "Cargo.toml"), edges: facts.relationships };
    h.state.tables = { files, file_contents: [...sources.values()].map(s => ({ organization_id: h.state.orgId,
      content_hash: s.contentHash, payload: Buffer.from(s.text), size: Buffer.byteLength(s.text) })) };
    try {
      const questions = ["Where is compute defined?", "Where is file main.go?", "What files does main.go directly import?",
        "Which files import worker.py?", "What is the declared version of dependency serde?", "List API routes",
        "Which file handles GET /items?", "List indexed entry points"];
      for (const q of questions) {
        const run = await h.ask(q);
        assert.equal(run.result.answerSource, "indexed", JSON.stringify({ q, result: run.result, metrics: run.stages }));
        assert.equal(run.providerCalls, 0); assert.equal(run.stages.providerCalls, 0); assert.ok(run.result.citations.length > 0);
      }
      h.log(JSON.stringify({ consumerFactQuestions: questions.length, correct: questions.length, providerCalls: 0 }));
    } finally { h.state.parsed = original.parsed; h.state.tables = original.tables; }
  });
  await check("multiple and missing definitions fall back rather than choosing a leaf name", async () => {
    const duplicate = { ...facts, symbols: [...facts.symbols, { name: "compute", file: "main.go", line: 3 }] };
    assert.equal((await askFact("Where is compute defined?", duplicate)).ok, false);
    assert.equal((await askFact("Where is missing defined?")).ok, false);
    const qualifiedSource = source("worker.py", "class Worker:\n    def compute(self):\n        return 1\n");
    const qualified = { ...duplicate, files: facts.files.map(f => f.path === "worker.py" ? { ...f, hash: qualifiedSource.contentHash, lines: 3 } : f),
      symbols: [{ name: "Worker", leafName: "Worker", scope: [], file: "worker.py", line: 1, endLine: 3 },
        { name: "Worker.compute", leafName: "compute", scope: [{ name: "Worker", container: { declaration: "class", compatKind: "class" } }], file: "worker.py", line: 2, endLine: 3 }] };
    assert.equal((await askFact("Where is compute defined?", qualified)).ok, false);
    assert.equal((await askFact("Where is Worker.compute defined?", qualified,
      async path => path === "worker.py" ? qualifiedSource : read(path))).ok, true);
    assert.equal((await askFact("Where is compute defined in worker.py?", duplicate)).ok, true);
  });
  await check("direct/reverse lists never traverse transitively or relabel calls", async () => {
    const data = { ...facts, relationships: [...facts.relationships, { source: "worker.py", target: "api.rs", line: 1, kind: "call" }] };
    const direct = await askFact("What files does main.go directly import?", data);
    assert.equal(direct.ok, true); assert.doesNotMatch(direct.body, /api.rs/);
    assert.equal((await askFact("Which files import api.rs?", data)).ok, false);
    const incomplete = structuredClone(data); incomplete.coverage.imports.unresolved.push({ from: "main.go" });
    assert.equal((await askFact("What files does main.go directly import?", incomplete)).reason, "incomplete-index");
  });
  await check("declared ranges require matching manifest bytes; resolved versions stay unsupported", async () => {
    const answer = await askFact("What is the declared version of dependency serde?");
    assert.equal(answer.ok, true); assert.match(answer.body, /\^1\.0/); assert.match(answer.body, /not a resolved/);
    verifySavedQuestionAnswer(answer.body, answer.files, {});
    assert.equal((await askFact("What is the resolved version of dependency serde?")).reason, "unsupported-resolved-version");
    const contradictory = { ...facts, dependencies: [{ ...facts.dependencies[0], version: "^2.0" }] };
    assert.equal((await askFact("What is the declared version of dependency serde?", contradictory)).ok, false);
    const dup = { ...facts, dependencies: [...facts.dependencies, { ...facts.dependencies[0], manifest: "other.toml" }] };
    assert.equal((await askFact("What is the declared version of dependency serde?", dup)).ok, false);
  });
  await check("route enumeration and lookup reject omitted or contradictory indexes", async () => {
    for (const q of ["List API routes", "Which file handles GET /items?"]) {
      const answer = await askFact(q); assert.equal(answer.ok, true); assert.match(answer.body, /GET \/items/);
      verifySavedQuestionAnswer(answer.body, answer.files, {});
    }
    const partial = structuredClone(facts); partial.coverage.routes.withheld.push({ project: ".", reason: "dynamic" });
    assert.equal((await askFact("List API routes", partial)).ok, false);
    assert.equal((await askFact("List API routes", { ...facts, routes: [...facts.routes, { ...facts.routes[0], file: "main.go" }] })).ok, false);
  });
  await check("indexed entry points preserve declared/inferred identity and reject unresolved targets", async () => {
    const answer = await askFact("List indexed entry points"); assert.equal(answer.ok, true);
    assert.match(answer.body, /declared entry point/); verifySavedQuestionAnswer(answer.body, answer.files, {});
    const inferred = { ...facts, entryPoints: [{ path: "api.rs", kind: "inferred", manifest: null, resolved: true }] };
    assert.match((await askFact("List indexed entry points", inferred)).body, /inferred entry point/);
    assert.equal((await askFact("List indexed entry points", { ...facts, entryPoints: [{ ...facts.entryPoints[0], resolved: false }] })).ok, false);
  });
  await check("source hashes, bounds, missing bytes and malicious facts fail closed", async () => {
    assert.equal((await askFact("Where is compute defined?", facts, async p => ({ ...sources.get(p), contentHash: "0".repeat(64) }))).ok, false);
    assert.equal((await askFact("Where is compute defined?", { ...facts, symbols: [{ name: "compute", file: "worker.py", line: 99 }] })).ok, false);
    assert.equal((await askFact("Where is compute defined?", facts, async () => null)).ok, false);
    const poisoned = { ...facts, symbols: [{ name: "compute", file: "worker.py", line: 1 }] };
    const result = await askFact("Where is compute defined?", poisoned);
    assert.throws(() => verifySavedQuestionAnswer(result.body.replace("worker.py:1", "worker.py:99"), result.files, {}));
    assert.equal((await askFact("List API routes", { ...facts, routes: [{ ...facts.routes[0], pattern: "/bad`forged.ts:1`" }] })).ok, false);
  });
  await check("oversized factual lists and manifest previews fall back without truncation", async () => {
    const tooMany = { ...facts, routes: Array.from({ length: 17 }, (_, i) => ({ ...facts.routes[0], pattern: `/item/${i}` })) };
    assert.equal((await askFact("List API routes", tooMany)).reason, "lookup-too-large");
    const large = source("Cargo.toml", 'serde = "^1.0"\n' + "# comment\n".repeat(250));
    assert.equal((await askFact("What is the declared version of dependency serde?", facts,
      async path => path === "Cargo.toml" ? large : read(path))).reason, "lookup-too-large");
  });
  await check("algorithm and answer-source identity cannot collide", async () => {
    const pin = await pinQuestionPublication(h.state.db, "analysis-a"), config = qaConfiguration();
    const key = earlyAnswerKey("u", pin, "q", "facts", config);
    assert.notEqual(key, earlyAnswerKey("u", pin, "q", "facts", config, "indexed:symbol"));
    assert.notEqual(key, earlyAnswerKey("u", pin, "q", "facts", { ...config, answerAlgorithm: "other" }));
  });
  await check("cached indexed answers still reject tenant, publication and eligibility changes", async () => {
    const q = "Where is file src/user-repo.ts?";
    assert.equal((await h.ask(q)).result.answerSource, "indexed");
    assert.equal((await h.ask(q)).result.cached, true);
    const pin = await pinQuestionPublication(h.state.db, "analysis-a");
    const id = earlyAnswerKey(h.state.userId, pin, q, digestQaInput([h.state.parsed, h.state.roles]), undefined, "indexed:file");
    const entry = h.service.earlyQuestionAnswers.get(id); entry.result.body = "See `forged.ts:1`.";
    h.service.earlyQuestionAnswers.set(id, entry);
    const healed = await h.ask(q);
    assert.equal(healed.result.answerSource, "indexed"); assert.equal(healed.result.cached, false);
    assert.doesNotMatch(healed.result.body, /forged/); assert.equal(healed.providerCalls, 0);
    h.state.userId = "another-user";
    assert.equal((await h.ask(q)).result.cached, false);
    h.state.userId = "user-a";
    assert.equal((await h.ask(q)).result.cached, true);
    h.state.orgId = "org-other";
    assert.notEqual((await h.ask(q)).result.answerSource, "indexed");
    h.state.orgId = "org-a"; h.state.publication = "other-pub";
    assert.notEqual((await h.ask(q)).result.answerSource, "indexed");
    h.state.publication = "pub-a";
    const f = h.state.tables.files.find(f => f.path === "src/user-repo.ts"); f.content_status = "excluded";
    assert.notEqual((await h.ask(q)).result.answerSource, "indexed");
    f.content_status = "stored";
  });
  await check("NDJSON delivers verified deterministic completion with no provisional deltas", async () => {
    const events = [], abort = new AbortController();
    const request = new Request("http://local/api/analyses/analysis-a/question", { method: "POST", headers: { origin: "http://local", host: "local", "content-type": "application/json" }, body: JSON.stringify({ question: "Where is file src/auth-service.ts?", publicationId: "pub-a" }) });
    const response = await questionResponse(request, "analysis-a", async () => true, h.service.answerRepositoryQuestion);
    await consumeQAStream(response, event => events.push(event), abort.signal);
    assert.equal(events.at(-1).type, "complete"); assert.equal(events.at(-1).result.answerSource, "indexed");
    assert.equal(events.some(e => e.type === "delta"), false);
  });
  await check("cancellation during structured source reads never returns or admits a result", async () => {
    const abort = new AbortController();
    const run = await h.ask("Find definition of AuthService", { signal: abort.signal, onActivity: event => { if (event.type === "reading") abort.abort(); } });
    assert.equal(run.result.ok, false); assert.equal(run.providerCalls, 0);
    assert.equal((await h.ask("Find definition of AuthService")).result.cached, false);
    const stop = new AbortController(); stop.abort();
    await assert.rejects(answerIndexedQuestion({ kind: "symbol", name: "compute" }, facts, read, stop.signal));
  });
  await check("structured fallback keeps its existing final-only note and cached event behavior", async () => {
    const question = "What is the resolved version of dependency AuthService?";
    const deltas = [];
    const fresh = await h.ask(question, { onDelta: text => deltas.push(text) });
    assert.equal(fresh.result.ok, true);
    assert.equal(fresh.result.cached, false);
    assert.equal(fresh.providerCalls, 1);
    assert.ok(deltas.length > 0);
    const note = "Resolved dependency versions are not indexed. Declared ranges do not establish locked or installed versions.";
    assert.equal(fresh.result.body, `${note}\n\n${deltas.join("")}`);
    const cachedDeltas = [];
    const cached = await h.ask(question, { onDelta: text => cachedDeltas.push(text) });
    assert.equal(cached.result.cached, true);
    assert.equal(cached.result.body, fresh.result.body);
    assert.equal(cached.providerCalls, 0);
    assert.deepEqual(cachedDeltas, []);
  });
  h.log(`Stage 2 routing: ${passed} checks passed`);
} finally { h.close(); }
