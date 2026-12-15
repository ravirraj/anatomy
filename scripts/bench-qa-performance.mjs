import assert from "node:assert/strict";
import { qaHarness } from "./qa-performance-harness.mjs";

const h = await qaHarness(process.argv[2] ?? process.cwd());
try {
  const cases = [
    ["cold", "How does AuthService revoke authentication?"],
    ["identical-repeat", "How does AuthService revoke authentication?"],
    ["warm-distinct", "Where does UserService call UserRepo?"],
    ["complex", "Trace authentication and users through controllers, services, repositories and their dependencies"],
  ];
  for (const [name, question] of cases) {
    const run = await h.ask(question, { onDelta: () => {} });
    assert.equal(run.result.ok, true, JSON.stringify(run.result));
    h.log(JSON.stringify({ case: name, ms: +run.ms.toFixed(2), queries: run.queries, byTable: run.counts,
      providerCalls: run.providerCalls, files: run.result.retrieval.files.map(f => f.path),
      passes: run.result.retrieval.passes, stages: run.stages }));
  }
} finally { h.close(); }
