import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { qaHarness } from "./qa-performance-harness.mjs";

const root = process.argv[2] ?? process.cwd();
const h = await qaHarness(root);
const { answerIndexedQuestion } = await import(pathToFileURL(path.join(root, "lib/ai/deterministic.ts")));
let passed = 0;
const check = async (name, test) => { if (process.argv[3] && !name.includes(process.argv[3])) return; await test(); passed++; h.log("PASS " + name); };
try {
  await check("temporary source-row failure does not suppress deterministic recovery", async () => {
    let fail = true;
    h.state.beforeRead = ({ table, single }) => {
      if (fail && table === "files" && single) { fail = false; return { data: null, error: { message: "temporary" } }; }
    };
    const first = await h.ask("Where is AuthService defined?");
    assert.equal(first.result.ok, true); assert.equal(first.result.answerSource, "model");
    assert.equal(first.providerCalls, 1);
    h.state.beforeRead = undefined;
    const recovered = await h.ask("Where is AuthService defined?");
    assert.equal(recovered.result.answerSource, "indexed", "must retry the shortcut rather than returning the early model hit");
    assert.equal(recovered.providerCalls, 0);
    assert.equal(first.stages.reason, "lookup-read-failure");
  });
  await check("a successful grounded fallback is not labeled incomplete by the shortcut", async () => {
    let fail = true;
    h.state.beforeRead = ({ table, single }) => {
      if (fail && table === "files" && single) { fail = false; return { data: null, error: { message: "temporary" } }; }
    };
    const run = await h.ask("Where is UserRepo.save defined?");
    assert.equal(run.result.ok, true); assert.equal(run.result.answerSource, "model");
    assert.doesNotMatch(run.result.body, /grounded answer below may be partial/i);
    h.state.beforeRead = undefined;
  });
  await check("fresh indexed completion rechecks the original caller identity", async () => {
    const run = await h.ask("Find definition of UserRepo.save", { onActivity: event => {
      if (event.type === "stage" && event.stage === "verifying") h.state.userId = "changed-user";
    } });
    assert.equal(run.result.ok, false, "caller turnover cannot return or admit an indexed answer");
    h.state.userId = "user-a";
    assert.equal((await h.ask("Find definition of UserRepo.save")).result.cached, false);
  });
  await check("valid citation coordinates alone do not prove a symbol, import or route", async () => {
    const text = "unrelated text\n", hash = createHash("sha256").update(text).digest("hex");
    const source = { fileId: "fact-file", path: "fact.py", text, contentHash: hash, totalLines: 1 };
    const base = { ...h.state.parsed, files: [{ path: source.path, hash, lines: 1 }],
      symbols: [{ name: "missing", file: source.path, line: 1 }],
      relationships: [{ source: source.path, target: source.path, kind: "import", line: 1, typeOnly: false, specifier: "not-present" }],
      routes: [{ method: "GET", pattern: "/not-present", file: source.path, line: 1 }] };
    const read = async () => source;
    for (const question of [{ kind: "symbol", name: "missing" }, { kind: "imports", file: source.path }, { kind: "routes" }]) {
      assert.equal((await answerIndexedQuestion(question, base, read)).ok, false, question.kind);
    }
  });
  await check("held-out questions preserve retrieval access without grammar tuning", async () => {
    const heldout = JSON.parse(readFileSync(new URL("./fixtures/qa-routing-heldout.json", import.meta.url), "utf8"));
    const grammar = readFileSync(path.join(root, "lib/ai/planner.ts"), "utf8").replace(/\r\n/g, "\n");
    assert.equal(createHash("sha256").update(grammar).digest("hex"), heldout.grammarSha256Lf);
    const original = { parsed: h.state.parsed, tables: h.state.tables };
    const templates = [
      ["Lib/Δοκιμή.py", "def Δοκιμή():\n    return 1\n"],
      ["Lib/Cafe.py", "def café():\n    return 1\n"],
      ["Engine/Start.go", 'package engine\nimport "engine/helper"\nfunc Start() {}\n'],
      ["Engine/Helper.go", "package engine\nfunc Assist() {}\n"],
      ["Logic/Κλάση.py", "class Κλάση:\n    def τρέχω(self):\n        return 1\n"],
    ];
    const owner = { organization_id: h.state.orgId, analysis_id: "analysis-a", publication_id: h.state.publication };
    const rows = templates.map(([file, text]) => ({ ...original.tables.files[0], id: file, path: file, ...owner,
      hash: createHash("sha256").update(text).digest("hex"), lines: text.trimEnd().split("\n").length, file_roles: [] }));
    const symbols = [{ name: "Δοκιμή", file: "Lib/Δοκιμή.py", kind: "function", line: 1, endLine: 2 },
      { name: "café", file: "Lib/Cafe.py", kind: "function", line: 1, endLine: 2 },
      { name: "Κλάση", file: "Logic/Κλάση.py", kind: "class", line: 1, endLine: 3 },
      { name: "Κλάση.τρέχω", file: "Logic/Κλάση.py", kind: "function", line: 2, endLine: 3 }];
    const edges = [{ source: "Engine/Start.go", target: "Engine/Helper.go", kind: "import", line: 2, specifier: "engine/helper", typeOnly: false }];
    let future = false, indexed = 0, incorrectFastPaths = 0, retrieval = 0, unknown = 0, unrelated = 0;
    const { structuredQuestion } = await import("../lib/ai/planner.ts");
    try {
      for (const item of heldout.questions) {
        if (item.fixture === "future" && !future) {
          future = true;
          const coverage = structuredClone(original.parsed.coverage);
          coverage.files.skipped = 0; coverage.imports.unresolved = []; coverage.imports.total.excluded = 0;
          h.state.parsed = { ...original.parsed, files: rows, symbols, edges, routes: [], entryPoints: [], coverage };
          h.state.tables = { files: rows,
            file_contents: templates.map(([file, text]) => ({ organization_id: owner.organization_id, content_hash: rows.find(r => r.path === file).hash,
              payload: Buffer.from(text), size: Buffer.byteLength(text) })),
            symbols: symbols.map(s => ({ ...s, ...owner, file_id: s.file, end_line: s.endLine })),
            edges: edges.map(e => ({ ...e, ...owner, source_file_id: e.source, target_file_id: e.target })) };
        }
        const events = [];
        const run = await h.ask(item.q, { onActivity: event => events.push(event), onDelta: () => {} });
        const factual = run.result.answerSource === "indexed";
        assert.equal(run.result.ok, true, JSON.stringify({ q: item.q, result: run.result }));
        if (factual && !item.indexed) incorrectFastPaths++;
        assert.equal(factual, item.indexed, item.q);
        if (factual) { indexed++; assert.equal(run.providerCalls, 0); }
        else {
          assert.ok(events.some(e => e.type === "stage" && e.stage === "searching"), item.q);
          assert.ok(["available", "insufficient"].includes(run.stages.evidenceOutcome));
          retrieval++;
        }
        if (!structuredQuestion(item.q)) { unknown++; assert.equal(factual, false); }
        if (item.scope === "unrelated") { unrelated++; assert.equal(factual, false); }
        assert.ok(!JSON.stringify(run.stages).includes(item.q), "telemetry cannot contain the raw question");
      }
    } finally { h.state.parsed = original.parsed; h.state.tables = original.tables; }
    h.log(JSON.stringify({ heldout: heldout.questions.length, indexed, incorrectFastPaths, retrieval, unrecognized: unknown,
      unrelatedLabels: unrelated, coverage: indexed / heldout.questions.length, grammarUnchanged: true }));
  });
  await check("missing retrieved evidence, read failures and provider failures are distinct", async () => {
    const rows = h.state.tables.files;
    h.state.tables.files = [];
    const empty = await h.ask("Help me inspect the empty evidence control for registry");
    assert.equal(empty.result.ok, true); assert.equal(empty.result.retrieval.insufficientEvidence, true);
    assert.equal(empty.stages.evidenceOutcome, "insufficient"); assert.equal(empty.providerCalls, 0);
    assert.doesNotMatch(empty.result.body, /unrelated/);
    h.state.tables.files = rows; h.state.failTable = "files";
    const failed = await h.ask("Help me inspect the unavailable evidence control for registry");
    assert.equal(failed.result.ok, false); assert.equal(failed.stages.failedAt, "retrieval");
    h.state.failTable = ""; h.state.failProvider = true;
    const provider = await h.ask("Explain AuthService in the provider failure control");
    assert.equal(provider.result.ok, false); assert.equal(provider.stages.failedAt, "provider");
    h.state.failProvider = false;
  });
  await check("global import completeness guards remain conservative without a scoped proof", async () => {
    const makeSource = (path, text) => ({ fileId: path, path, text, totalLines: 1,
      contentHash: createHash("sha256").update(text).digest("hex") });
    const source = makeSource("alpha.go", 'import "beta"\n'), target = makeSource("beta.go", "package beta\n");
    const data = { ...h.state.parsed, files: [source, target].map(s => ({ path: s.path, hash: s.contentHash, lines: 1 })),
      symbols: [], routes: [], relationships: [{ source: source.path, target: target.path, line: 1, kind: "import", typeOnly: false, specifier: "beta" }],
      coverage: structuredClone(h.state.parsed.coverage) };
    const read = async path => path === source.path ? source : target;
    assert.equal((await answerIndexedQuestion({ kind: "imports", file: source.path }, data, read)).ok, true);
    data.coverage.imports.unresolved.push({ from: "elsewhere.go" });
    assert.equal((await answerIndexedQuestion({ kind: "imports", file: source.path }, data, read)).reason, "incomplete-index");
  });
  await check("fresh model and indexed responses both reject caller or publication turnover", async () => {
    const model = await h.ask("Explain registry validation in the caller-turnover control", { onActivity: event => {
      if (event.type === "stage" && event.stage === "verifying") h.state.userId = "changed-caller";
    } });
    assert.equal(model.result.ok, false); h.state.userId = "user-a";
    const indexed = await h.ask("Where is file src/registry.ts?", { onActivity: event => {
      if (event.type === "stage" && event.stage === "verifying") h.state.publication = "changed-publication";
    } });
    assert.equal(indexed.result.ok, false); h.state.publication = "pub-a";
    assert.equal((await h.ask("Where is file src/registry.ts?")).result.cached, false);
  });
  assert.ok(passed > 0);
  h.log(`Stage 2B hardening: ${passed} checks passed`);
} finally { h.close(); }
