import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

assert.ok(process.argv[2], "Pass the isolated Stage 1B checkout");
const samples = Number(process.argv[3] ?? 5);
assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 20);
const groups = {};
for (const [version, root] of [["before", process.argv[2]], ["after", process.cwd()]]) {
  for (let i = 0; i < samples; i++) {
    const output = execFileSync(process.execPath, [fileURLToPath(new URL("./bench-qa-routing.mjs", import.meta.url)), root, process.argv[4] ?? "mixed"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    for (const row of output.trim().split(/\r?\n/).map(JSON.parse)) {
      ((groups[row.case] ??= {})[version] ??= []).push(row);
    }
  }
}
let beforeCalls = 0, afterCalls = 0;
for (const [name, runs] of Object.entries(groups)) {
  const median = rows => rows.map(r => r.ms).sort((a,b) => a-b)[Math.floor(rows.length / 2)];
  for (const after of runs.after) {
    assert.equal(after.answerSource === "indexed", after.eligible, name);
    if (after.eligible) assert.equal(after.providerCalls, 0, name);
    else {
      assert.deepEqual(runs.before[0].files, after.files, `${name}: fallback evidence changed`);
      assert.equal(runs.before[0].passes, after.passes, `${name}: fallback passes changed`);
    }
  }
  beforeCalls += runs.before[0].providerCalls; afterCalls += runs.after[0].providerCalls;
  console.log(JSON.stringify({ case: name, samples, beforeMs: median(runs.before), afterMs: median(runs.after),
    beforeQueries: runs.before[0].queries, afterQueries: runs.after[0].queries,
    beforeProviderCalls: runs.before[0].providerCalls, afterProviderCalls: runs.after[0].providerCalls,
    deterministic: runs.after[0].eligible, afterStages: runs.after[0].stages }));
}
console.log(JSON.stringify({ workloadQuestions: Object.keys(groups).length, beforeProviderCalls: beforeCalls, afterProviderCalls: afterCalls }));
