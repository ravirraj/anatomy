import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const baseline = process.argv[2];
assert.ok(baseline, "Pass the isolated Stage 1A checkout path");
const samples = Number(process.argv[3] ?? 5);
assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 20);
const groups = {};
for (const [version, root] of [["before", baseline], ["after", process.cwd()]]) {
  for (let i = 0; i < samples; i++) {
    const output = execFileSync(process.execPath, [fileURLToPath(new URL("./bench-qa-performance.mjs", import.meta.url)), root], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    for (const row of output.trim().split(/\r?\n/).map(line => JSON.parse(line))) {
      const key = row.case;
      (groups[key] ??= {})[version] ??= [];
      groups[key][version].push(row);
    }
  }
}
for (const [name, runs] of Object.entries(groups)) {
  const median = values => [...values].sort((a,b) => a-b)[Math.floor(values.length / 2)];
  assert.deepEqual(runs.before[0].files, runs.after[0].files, `${name}: evidence selection changed`);
  assert.equal(runs.before[0].passes, runs.after[0].passes, `${name}: targeted passes changed`);
  console.log(JSON.stringify({ case: name, samples,
    beforeMs: median(runs.before.map(r => r.ms)), afterMs: median(runs.after.map(r => r.ms)),
    beforeQueries: runs.before[0].queries, afterQueries: runs.after[0].queries,
    beforeByTable: runs.before[0].byTable, afterByTable: runs.after[0].byTable,
    afterStages: runs.after[0].stages, sameEvidencePathsAndPasses: true }));
}
