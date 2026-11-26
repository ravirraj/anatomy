import assert from "node:assert/strict";
import { test } from "node:test";
import { readAll, readComplete } from "../lib/analysis/load.ts";
import { isCitationCandidate, pathTokens, verifyCitations } from "../lib/ai/citations.ts";

test("counted metadata reads reach files beyond the PostgREST cap using the existing pager", async () => {
  const records = Array.from({ length: 1204 }, (_, id) => ({ id, path: id === 1203 ? "components/auth/login-form.tsx" : `file-${id}.ts` }));
  const pages: number[] = [];
  const complete = await readComplete(Promise.resolve({ data: records.slice(0, 1000), count: 1204, error: null }),
    async (from, to) => { pages.push(from); return { data: records.slice(from, to + 1), error: null }; });
  assert.deepEqual(complete, records);
  assert.deepEqual(pages, [0, 1000]);
  assert(complete.some(row => row.path === "components/auth/login-form.tsx"));
});
test("pagination handles a lower server cap and rejects incomplete or failed reads", async () => {
  const records = Array.from({ length: 1204 }, (_, id) => ({ id }));
  const complete = await readComplete(Promise.resolve({ data: records.slice(0, 137), count: 1204, error: null }),
    async from => ({ data: records.slice(from, from + 137), error: null }));
  assert.deepEqual(complete, records);
  await assert.rejects(readComplete(Promise.resolve({ data: records.slice(0, 1000), count: 1204, error: null }),
    async () => ({ data: [], error: null })), /changed during pagination/);
  await assert.rejects(readAll(async from => from === 0 ? { data: records.slice(0, 1000), error: null }
    : { data: null, error: { message: "database unavailable" } }), /database unavailable/);
  await assert.rejects(readComplete(Promise.resolve({ data: [], count: 100001, error: null }),
    async () => ({ data: [], error: null })), /Invalid stored analysis row count/);
});
test("inline calls do not become file citations; real and line-bound references stay strict", () => {
  assert.deepEqual(pathTokens("Use `redirect('/login?error=Default')`; see `lib/actions/auth.ts:48-50`."), ["lib/actions/auth.ts:48-50"]);
  assert.equal(isCitationCandidate("fs.readFileSync('src/config.ts')", true), false);
  assert.deepEqual(pathTokens("Reject `!raw.startsWith('/')` and `!cb.startsWith('/')`; see `lib/auth/next-path.ts:4-8`."), ["lib/auth/next-path.ts:4-8"]);
  assert.equal(isCitationCandidate("!cb.startsWith('/'):10", true), true);
  assert.equal(isCitationCandidate("fs.readFileSync('src/config.ts'):10", true), true);
  assert.equal(isCitationCandidate("app/(workspace)/page.tsx:10", true), true);
  assert(verifyCitations("See `unretrieved/source.ts:10`", new Map()).paths.length > 0);
});
