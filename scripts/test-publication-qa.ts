import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatRetrievedContext, retrieveGroundedContext, type Db } from "../lib/ai/retrieval.ts";
import { retrieveWithCoverageLoop } from "../lib/ai/retrieval-loop.ts";
import { answerQuestion, type Cache } from "../lib/ai/tasks.ts";
import { allowedAnalysisPaths } from "../lib/analysis/context.ts";
import { loadCitationSource } from "../lib/analysis/citation-source.ts";
import { createRequestTokenProvider } from "../lib/supabase/request-token.ts";
import { pinExplanationPublication } from "../lib/analysis/explanation-publication.ts";
import { checkQuestionFiles, checkQuestionPublication, pinQuestionPublication, pinQuestionScope } from "../lib/analysis/question-publication.ts";
import { AnalysisLoadError } from "../lib/analysis/serving.ts";
import { getFileContent } from "../lib/content/read.ts";
import { parseRepositoryEnvelope } from "../lib/parser/index.ts";

const org = "org-test", analysisId = "analysis-test";
const current = "10000000-0000-4000-8000-000000000001";
const previous = "10000000-0000-4000-8000-000000000002";
const revision = "test-revision";
const repo = fileURLToPath(new URL("../fixtures/class-methods/repo/", import.meta.url));
const envelope = parseRepositoryEnvelope(repo);
assert.equal(envelope.semantics.status, "present");
const semantics = envelope.semantics.facts;
const source = envelope.base.files.find(f => f.path === "src/auth-service.ts")!;
const body = readFileSync(path.join(repo, source.path));
type Row = Record<string, unknown>;
const identity: Row = {
  id: analysisId, organization_id: org, status: "complete", active_publication_id: current, commit_sha: revision,
  started_at: "start", finished_at: "finish", projects: { repo_name: "test" },
};
const file: Row = {
  id: "active-file", analysis_id: analysisId, organization_id: org, publication_id: current,
  path: source.path, hash: source.hash, lines: source.lines, content_status: "stored", skip_reason: null,
  analysis: { commit_sha: revision, project: { repo_owner: "test", repo_name: "test" } },
};
const tables: Record<string, Row[]> = {
  analyses: [identity],
  files: [
    file,
    { ...file, id: "old-file", publication_id: previous, path: "src/revoke.ts" },
    { ...file, id: "legacy-file", publication_id: null, path: "src/legacy.ts" },
    { ...file, id: "foreign-file", organization_id: "other", path: "src/foreign.ts" },
  ],
  file_contents: [{ organization_id: org, content_hash: source.hash, payload: body, size: body.length }],
  symbols: [
    { analysis_id: analysisId, file_id: "active-file", organization_id: org, publication_id: previous,
      name: "overwrittenEvidence", kind: "function", line: 1, exported: true },
  ],
};
let failReads = false;
const db = {
  rpc: async () => ({ data: {
    organizationId: org, analysisId, publicationId: identity.active_publication_id,
    attempt: 1, freezeToken: "f".repeat(64),
  }, error: null }),
  from(table: string) {
    return { select() {
      const predicates: ((row: Row) => boolean)[] = [];
      const read = (single = false) => {
        if (failReads && table === "analyses") return { data: null, error: { message: "unavailable" } };
        const rows = (tables[table] ?? []).filter(row => predicates.every(predicate => predicate(row)));
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      const query = {
        eq(key: string, value: unknown) { predicates.push(row => row[key] === value); return query; },
        is(key: string, value: unknown) { return query.eq(key, value); },
        in(key: string, values: unknown[]) { predicates.push(row => values.includes(row[key])); return query; },
        or() { return query; },
        maybeSingle: async () => read(true),
        single: async () => read(true),
        then(resolve: (value: unknown) => void) { resolve(read()); },
      };
      return query;
    } };
  },
} as unknown as Db;

let passed = 0;
async function check(name: string, test: () => Promise<void>) {
  await test();
  passed++;
  console.log("PASS " + name);
}
const turnover = (error: unknown) => error instanceof AnalysisLoadError && error.code === "publication-turnover";
const pin = await pinQuestionPublication(db, analysisId, current);
await check("citation source returns numbered context only for the pinned, eligible file", async () => {
  const target = {
    path: source.path, contentHash: source.hash, startLine: 3, endLine: 4,
    revision: pin.revision, startedAt: pin.startedAt, finishedAt: pin.finishedAt,
  };
  const excerpt = await loadCitationSource(db, analysisId, current, target);
  assert.deepEqual([excerpt.firstLine, excerpt.startLine, excerpt.endLine], [1, 3, 4]);
  assert.equal(excerpt.lines[2], body.toString("utf8").split("\n")[2].replace(/\r$/, ""));
  await assert.rejects(loadCitationSource(db, analysisId, current, { ...target, contentHash: "0".repeat(64) }), turnover);
  await assert.rejects(loadCitationSource(db, analysisId, previous, target), turnover);
  await assert.rejects(loadCitationSource(db, analysisId, current, { ...target, endLine: 999 }), /Invalid source citation/);
});
await check("stale expected publication is rejected even at the same revision", async () => {
  await assert.rejects(pinQuestionPublication(db, analysisId, previous), turnover);
});
await check("citation allowlist and source reads exclude stale, legacy and foreign file rows", async () => {
  // The unpinned path reproduces the prior Q&A behavior on the same reads.
  assert((await allowedAnalysisPaths(db, analysisId)).has("src/revoke.ts"));
  assert.deepEqual([...await allowedAnalysisPaths(db, analysisId, pin)], [source.path]);
  for (const id of ["legacy-file", "old-file", "foreign-file"]) {
    assert.equal(await getFileContent(db, id, { publication: pin }), null);
  }
  assert.equal(await getFileContent(db, "active-file", { publication: pin, expectedHash: "0".repeat(64) }), null);
  assert.equal(await getFileContent(db, "active-file", { publication: pin, expectedHash: source.hash }), body.toString("utf8"));
  file.content_status = "absent";
  assert.equal(await getFileContent(db, "active-file", { publication: pin, writer: db }), body.toString("utf8"));
  assert.equal(file.content_status, "absent");
  file.content_status = "stored";
});
const retrieved = await retrieveGroundedContext(db, analysisId, "revoke", {}, null, { publication: pin }, semantics);
await check("real producer declarations seed the existing retrieval and verified source window flow", async () => {
  assert(retrieved.windows.some(window => window.reason.includes('indexed declaration "revoke"')));
  assert(retrieved.files.every(item => item.fileId === "active-file"));
  assert.match(formatRetrievedContext(retrieved), /revoke\(/);
  const numbered = formatRetrievedContext(retrieved, { numberLines: true });
  for (const window of retrieved.windows) {
    assert(numbered.includes(`${window.startLine} | ${window.text.split("\n")[0]}`));
  }
  assert.doesNotMatch(formatRetrievedContext(retrieved), /overwrittenEvidence/);
  const noFacts = await retrieveGroundedContext(db, analysisId, "revoke", {}, null, { publication: pin });
  assert(!noFacts.windows.some(window => window.reason.includes("indexed declaration")));
  const badHash = { ...semantics, sources: semantics.sources.map(entry => ({ ...entry, sha256: "0".repeat(64) })) };
  const stale = await retrieveGroundedContext(db, analysisId, "revoke", {}, null, { publication: pin }, badHash);
  assert(!stale.windows.some(window => window.reason.includes("indexed declaration")));
  const loop = await retrieveWithCoverageLoop(db, analysisId, "revoke", {}, { publication: pin, semantics });
  assert(loop.result.files.every(item => item.fileId === "active-file"));
  assert(loop.result.files.length > 0);
});
await check("legacy pins use null ownership and detect generation turnover", async () => {
  identity.active_publication_id = null;
  const legacy = await pinQuestionPublication(db, analysisId, null);
  assert.deepEqual([...await allowedAnalysisPaths(db, analysisId, legacy)], ["src/legacy.ts"]);
  assert.equal(await getFileContent(db, "legacy-file", { publication: legacy }), body.toString("utf8"));
  await checkQuestionPublication(db, legacy);
  identity.finished_at = "later";
  await assert.rejects(checkQuestionPublication(db, legacy), turnover);
  identity.finished_at = "finish";
  identity.active_publication_id = current;
});
await check("quarantined or hash-changed source is rejected before an answer can leave", async () => {
  await checkQuestionFiles(db, pin, retrieved.files);
  file.content_status = "excluded";
  await assert.rejects(checkQuestionFiles(db, pin, retrieved.files), turnover);
  file.content_status = "stored";
});
const cacheRows = new Map<string, string>();
const cache: Cache = {
  read: async key => cacheRows.get(key) ?? null,
  write: async ({ key, body }) => { cacheRows.set(key, body); },
  delete: async key => { cacheRows.delete(key); },
};
const question = { question: "revoke", contextText: formatRetrievedContext(retrieved), files: retrieved.files };
let modelCalls = 0;
const complete = async () => {
  modelCalls++;
  const window = retrieved.windows[0];
  return `See \x60${window.path}#L${window.startLine}\x60.`;
};
await check("identical prompts and bytes cannot share cached answers across publications", async () => {
  assert.equal((await answerQuestion(question, { cache, complete, cacheScope: [current] })).cached, false);
  assert.equal((await answerQuestion(question, { cache, complete, cacheScope: [current] })).cached, true);
  assert.equal((await answerQuestion(question, { cache, complete, cacheScope: [previous] })).cached, false);
  assert.equal(modelCalls, 2);
  assert.equal(cacheRows.size, 2);
});
await check("turnover during a cache lookup cannot return the old hit", async () => {
  const rotatingCache = {
    ...cache, read: async (key: string) => {
      identity.active_publication_id = previous;
      return cache.read(key);
    },
  };
  await assert.rejects(answerQuestion(question, {
    cache: rotatingCache, complete, cacheScope: [current], recheck: () => checkQuestionPublication(db, pin),
  }), turnover);
  assert.equal(modelCalls, 2);
  identity.active_publication_id = current;
});
await check("turnover during generation cannot cache or return the answer", async () => {
  await assert.rejects(answerQuestion(question, {
    cache, cacheScope: ["fresh"], recheck: () => checkQuestionPublication(db, pin),
    complete: async () => {
      identity.active_publication_id = previous;
      return complete();
    },
  }), turnover);
  assert.equal(cacheRows.size, 2);
  identity.active_publication_id = current;
});
await check("a delayed answer renews the original request token and still rejects turnover", async () => {
  const jwt = (exp: number) => "hdr." + Buffer.from(JSON.stringify({ exp })).toString("base64url") + ".sig";
  let clock = 1_000;
  let renewals = 0;
  const initial = jwt(60);
  const renewed = jwt(125);
  const getToken = createRequestTokenProvider(async options => {
    if (!options) return initial;
    assert.equal(options.expiresInSeconds, 60);
    renewals++;
    return renewed;
  }, () => clock);
  const delay = () => { clock += 61_000; };
  const startedWith = await getToken();
  assert.equal(startedWith, initial);
  await assert.rejects(answerQuestion(question, {
    cache, cacheScope: ["delayed"], recheck: async () => {
      assert.equal(await getToken(), clock < 60_000 ? initial : renewed);
      await checkQuestionPublication(db, pin);
    },
    complete: async () => {
      delay();
      identity.active_publication_id = previous;
      return complete();
    },
  }), turnover);
  assert.equal(renewals, 1);
  assert.equal(cacheRows.size, 2);
  identity.active_publication_id = current;
});
await check("database failure stops Q&A before cache or provider access", async () => {
  const callsBefore = modelCalls;
  failReads = true;
  await assert.rejects(answerQuestion(question, {
    cache, complete, cacheScope: [current], recheck: () => checkQuestionPublication(db, pin),
  }), (error: unknown) => error instanceof AnalysisLoadError && error.code === "rpc-failure");
  assert.equal(modelCalls, callsBefore);
  failReads = false;
});
await check("missing or unsealed managed publication fails closed and never falls back to legacy", async () => {
  const prevStatus = identity.status;
  identity.status = "running";
  await assert.rejects(pinQuestionScope(db, analysisId, current),
    (error: unknown) => error instanceof AnalysisLoadError && error.code === "invalid-serving-pointer");
  identity.status = prevStatus;

  const prevPub = identity.active_publication_id;
  identity.active_publication_id = "";
  await assert.rejects(pinQuestionScope(db, analysisId, ""),
    (error: unknown) => error instanceof AnalysisLoadError && error.code === "invalid-serving-pointer");
  identity.active_publication_id = prevPub;

  await assert.rejects(pinExplanationPublication(db, analysisId, "foreign-org"),
    (error: unknown) => error instanceof AnalysisLoadError && error.code === "publication-turnover");
});
console.log("Publication-pinned Q&A: " + passed + " checks passed");
