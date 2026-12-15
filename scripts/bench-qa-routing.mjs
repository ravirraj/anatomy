import assert from "node:assert/strict";
import { qaHarness } from "./qa-performance-harness.mjs";

const h = await qaHarness(process.argv[2] ?? process.cwd());
try {
  const cases = process.argv[3] === "control" ? [
    ["cold-explanation", "How does AuthService revoke authentication?", false],
    ["explanation-repeat", "How does AuthService revoke authentication?", false],
    ["warm-explanation", "Trace authentication and users through controllers, services, repositories and their dependencies", false],
  ] : [
    ["symbol", "Where is AuthService defined?", true],
    ["file", "Where is file src/user-repo.ts?", true],
    ["symbol-repeat", "Where is AuthService defined?", true],
    ["qualified-symbol", "Find definition of UserRepo.save", true],
    ["explanation", "How does AuthService revoke authentication?", false],
    ["ambiguous", "Where is Store.save defined?", false],
    ["complex", "Trace authentication and users through controllers, services, repositories and their dependencies", false],
  ];
  for (const [name, question, eligible] of cases) {
    const run = await h.ask(question, { onDelta: () => {} });
    assert.equal(run.result.ok, true, JSON.stringify(run.result));
    h.log(JSON.stringify({ case: name, eligible, ms: +run.ms.toFixed(2), queries: run.queries,
      providerCalls: run.providerCalls, answerSource: run.result.answerSource ?? "model", cached: run.result.cached,
      files: run.result.retrieval.files.map(f => f.path), passes: run.result.retrieval.passes, stages: run.stages }));
  }
} finally { h.close(); }
