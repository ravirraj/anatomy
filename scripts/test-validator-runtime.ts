import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { PUBLICATION_VALIDATOR_NODE_OPTIONS, PUBLICATION_VALIDATOR_TIMEOUT_MS } from "../lib/db/publication-validator-client.ts";
import { READBACK_LIMITS } from "../lib/semantic/publication-validation.ts";

test("dedicated validator runtime collects garbage within the unchanged heap budget", () => {
  const output = execFileSync(process.execPath, [...PUBLICATION_VALIDATOR_NODE_OPTIONS, "--input-type=module", "-e", `
    import v8 from 'node:v8';
    const retained = Array.from({length: 60000}, (_,i) => ({id: i, value: 'source:' + i}));
    let peak = process.memoryUsage().heapUsed;
    for (let round = 0; round < 18; round++) {
      const temporary = Array.from({length: 140000}, (_,i) => ({id: i, value: String(round) + ':' + i}));
      if (temporary[500].id !== 500) throw Error('churn data lost');
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    }
    console.log(JSON.stringify({limit: v8.getHeapStatistics().heap_size_limit, peak,
      retained: retained[59999].value}));
  `], { encoding: "utf8", timeout: 20000, windowsHide: true,
    env: { NODE_ENV: "test", SystemRoot: process.env.SystemRoot } });
  const report = JSON.parse(output);
  assert(report.limit <= READBACK_LIMITS.memoryBytes);
  assert(report.peak <= READBACK_LIMITS.memoryBytes);
  assert.equal(report.retained, "source:59999");
  assert(PUBLICATION_VALIDATOR_TIMEOUT_MS >= 300_000);
});
