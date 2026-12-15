import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { BudgetExhaustedError, evaluatePromptBudget, parseContextLimits, parseEvidenceTarget, providerModelLimits, resolveModelProfile } from "../lib/ai/budget.ts";
import { computeEvidenceLimits, DEFAULT_BUDGET, formatRetrievedContext, questionEvidenceIdentity, resolveQuestionEvidenceBudget, type TargetWindow } from "../lib/ai/retrieval-model.ts";
import { createInMemoryScopedAnalysisReader } from "./fixtures/in-memory-scoped-analysis-reader.ts";
import { selectEvidence } from "../lib/ai/retrieval-evidence.ts";
import { formatPackagingEvidence, loadPackagingEvidence } from "../lib/ai/packaging.ts";
import { planQuestion } from "../lib/ai/planner.ts";
import { answerQuestion, cacheKey, type Cache } from "../lib/ai/tasks.ts";
import { earlyAnswerKey } from "../lib/analysis/qa-cache.ts";
import type { QuestionPublication } from "../lib/analysis/question-publication.ts";
import { MODELS } from "../lib/ai/client.ts";

const compatible = { AI_CONTEXT_WINDOW_TOKENS: "32768", AI_MAX_OUTPUT_TOKENS: "1500", AI_EVIDENCE_TARGET_TOKENS: "2048" };
const local = "http://localhost:1234/v1";
const hash = "a".repeat(64);
const pin: QuestionPublication = { organizationId: "org", analysisId: "analysis", publicationId: "pub", attempt: 1, freezeToken: hash, revision: "rev", startedAt: null, finishedAt: null };
async function withConfig(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const keys = ["AI_CONTEXT_WINDOW_TOKENS", "AI_MAX_OUTPUT_TOKENS", "AI_EVIDENCE_TARGET_TOKENS", "AI_BASE_URL"];
  const before = keys.map(k => process.env[k]);
  try {
    for (const key of keys) { if (values[key] === undefined) delete process.env[key]; else process.env[key] = values[key]; }
    await run();
  } finally { keys.forEach((key, i) => { if (before[i] === undefined) delete process.env[key]; else process.env[key] = before[i]; }); }
}

test("legacy fallback and trusted provider profiles remain exact and separate from declared capacity", () => {
  const fallback = resolveModelProfile("unlisted", local, {});
  assert.deepEqual([fallback.contextWindowTokens, fallback.operationalInputTokens, fallback.maxOutputTokens, fallback.safetyHeadroomTokens, fallback.maxInputCharacters], [8192, 4500, 1500, 2192, 13500]);
  const old = computeEvidenceLimits({ profile: fallback }, "How does this work?");
  const actual = resolveQuestionEvidenceBudget("unlisted", "How does this work?", { AI_BASE_URL: local });
  assert.equal(actual.maxCharacters, Math.floor(old.maxCharacters * 0.8));
  assert.equal(actual.maxTokens, Math.floor(old.maxTokens * 0.75));
  assert.equal(resolveModelProfile("gpt-4o", undefined, {}).contextWindowTokens, 128000);
  assert.equal(resolveModelProfile("openai/gpt-4o-mini", "https://openrouter.ai/api/v1", {}).maxOutputTokens, 4000);
  for (const model of ["gpt-4o", "prefix-gpt-4o", "local-gpt-4o-128k"]) {
    assert.equal(providerModelLimits(model, local), null);
    assert.equal(resolveModelProfile(model, local, {}).isFallback, true);
  }
  assert.deepEqual(providerModelLimits("gpt-4o"), { contextWindowTokens: 128000, maxInputTokens: null, maxOutputTokens: 16384 });
  for (const name of ["__proto__", "toString", "constructor"]) assert.equal(providerModelLimits(name, "https://openrouter.ai/api/v1"), null);
  for (const url of [local, "https://hosted.example/v1"]) {
    const explicit = resolveModelProfile("unlisted", url, compatible);
    assert.equal(explicit.isFallback, false);
    assert.equal(explicit.operationalInputTokens, 26353);
    assert.equal(providerModelLimits("unlisted", url), null);
  }
});

test("configuration rejects malformed, excessive and inconsistent limits", () => {
  for (const value of ["0", "-1", "NaN", "Infinity", "1.5", "1e9", "0x8000", "999999999999999999999"]) {
    assert.throws(() => parseEvidenceTarget({ AI_EVIDENCE_TARGET_TOKENS: value }), /AI_EVIDENCE_TARGET_TOKENS/);
    assert.throws(() => parseContextLimits({ AI_CONTEXT_WINDOW_TOKENS: value }), /AI_CONTEXT_WINDOW_TOKENS|headroom/);
    assert.throws(() => parseContextLimits({ AI_MAX_OUTPUT_TOKENS: value }), /AI_MAX_OUTPUT_TOKENS/);
  }
  assert.throws(() => parseContextLimits({ AI_CONTEXT_WINDOW_TOKENS: "2097153" }), /AI_CONTEXT_WINDOW_TOKENS/);
  assert.throws(() => parseEvidenceTarget({ AI_EVIDENCE_TARGET_TOKENS: "131073" }), /AI_EVIDENCE_TARGET_TOKENS/);
  assert.throws(() => parseContextLimits({ AI_CONTEXT_WINDOW_TOKENS: "4096", AI_MAX_OUTPUT_TOKENS: "3000" }), /headroom/);
  assert.throws(() => resolveModelProfile("gpt-4", undefined, { AI_CONTEXT_WINDOW_TOKENS: "32768" }), /known limits/);
  assert.throws(() => resolveModelProfile("gpt-4-turbo", undefined, { AI_MAX_OUTPUT_TOKENS: "5000" }), /known limits/);
  assert.equal(parseEvidenceTarget({ AI_EVIDENCE_TARGET_TOKENS: " " }), undefined);
  assert.equal(parseEvidenceTarget({ AI_EVIDENCE_TARGET_TOKENS: " 02048 " }), 2048);
});

test("explicit evidence target is bounded independently of model capacity", () => {
  const large = resolveQuestionEvidenceBudget("unlisted", "How does this work?", { ...compatible, AI_BASE_URL: local });
  assert.equal(large.maxTokens, 2048); assert.equal(large.maxCharacters, 6144);
  const smaller = resolveQuestionEvidenceBudget("unlisted", "How does this work?", { ...compatible, AI_EVIDENCE_TARGET_TOKENS: "300" });
  assert.equal(smaller.maxTokens, 300); assert.equal(smaller.maxCharacters, 900);
  const huge = resolveQuestionEvidenceBudget("unlisted", "How does this work?", { ...compatible, AI_CONTEXT_WINDOW_TOKENS: "2097152" });
  assert.equal(huge.maxTokens, 2048); assert.equal(huge.maxCharacters, 6144);
  const capped = resolveQuestionEvidenceBudget("unlisted", "How does this work?", { ...compatible, AI_EVIDENCE_TARGET_TOKENS: "131072" });
  assert.equal(capped.maxCharacters, DEFAULT_BUDGET.maxCharacters);
  assert(capped.maxTokens <= Math.ceil(DEFAULT_BUDGET.maxCharacters / 3));
  const reduced = resolveQuestionEvidenceBudget("unlisted", "How does this work?", { ...compatible, AI_CONTEXT_WINDOW_TOKENS: "6144", AI_MAX_OUTPUT_TOKENS: "512" });
  assert(reduced.maxTokens > 0 && reduced.maxTokens < 2048);
  const tiny = resolveQuestionEvidenceBudget("unlisted", "How does this work?", { ...compatible, AI_CONTEXT_WINDOW_TOKENS: "2048", AI_MAX_OUTPUT_TOKENS: "256" });
  assert.equal(tiny.maxTokens, 0); assert.equal(tiny.maxCharacters, 0);
  const giantQuestion = resolveQuestionEvidenceBudget("unlisted", "q".repeat(100000), compatible);
  assert.equal(giantQuestion.maxTokens, 0); assert.equal(giantQuestion.maxCharacters, 0);
});

test("packaging belongs to the package ledger, not the prompt reservation", () => {
  const profile = resolveModelProfile("local-model", "http://localhost:1234/v1", {
    AI_CONTEXT_WINDOW_TOKENS: "32768", AI_MAX_OUTPUT_TOKENS: "1500",
  });
  const budget = { profile, maxCharacters: 6144, maxTokens: 2048 };
  const without = computeEvidenceLimits(budget, "How is the package configured?");
  const withPackaging = computeEvidenceLimits(budget, "How is the package configured?", "[Packaging]\n" + "declared fact\n".repeat(30));
  assert.deepEqual(withPackaging, without);
});

test("generation cache separates output allocations even for an identical payload", () => {
  const original = process.env.AI_MAX_OUTPUT_TOKENS;
  try {
    process.env.AI_MAX_OUTPUT_TOKENS = "1500";
    const before = cacheKey("answer-question", "unlisted", { body: "same" });
    process.env.AI_MAX_OUTPUT_TOKENS = "1000";
    assert.notEqual(cacheKey("answer-question", "unlisted", { body: "same" }), before);
  } finally {
    if (original === undefined) delete process.env.AI_MAX_OUTPUT_TOKENS;
    else process.env.AI_MAX_OUTPUT_TOKENS = original;
  }
});

// Only the database transport and verified source reader are synthetic. The
// production packaging formatter, selector, ledger and renderer run unchanged.
function selectionFixture(dependencyCount = 1, appendix = false) {
  const text = "export function helper() { return 42; }";
  const textHash = createHash("sha256").update(text, "utf8").digest("hex");
  const windows: TargetWindow[] = Array.from({ length: 32 }, (_, i) => ({ fileId: `f${i}`, path: `src/helper${i}.ts`, contentHash: textHash, totalLines: 1, startLine: 1, endLine: 1, score: 100 - i, reason: "symbol" }));
  const query = { analysisId: "analysis", rawQuery: "How does package helper work?", tokens: ["package", "helper"], plan: planQuestion("How does package helper work?") };
  const owner = { organizationId: "org", analysisId: "analysis", publicationId: "pub" };
  const reader = createInMemoryScopedAnalysisReader({
    analysisId: "analysis",
    publication: pin,
    files: windows.map(w => ({ ...owner, id: w.fileId, path: w.path, hash: textHash, lines: 1, content_status: "stored", content: text })),
    dependencies: Array.from({ length: dependencyCount }, (_, i) => ({ ...owner, name: `package-${i}`, version: "1.0", kind: "runtime", manifest_path: "package.json", dir: "", imported_by: 1 })),
    symbols: appendix ? [{ ...owner, file_id: "f0", name: "helper", kind: "function", line: 1, exported: true, signature: "function helper(" + "argument: string,".repeat(3000) + ")" }] : [],
  });
  return { text, windows, query, source: reader };
}

test("nonempty packaging is charged exactly once alongside complete windows", async () => {
  const f = selectionFixture();
  const packaging = formatPackagingEvidence(await loadPackagingEvidence(f.source, f.query.rawQuery));
  assert(packaging.length > 0);
  const budget = resolveQuestionEvidenceBudget("local", f.query.rawQuery, { ...compatible, AI_BASE_URL: local });
  const result = await selectEvidence(f.query, budget, f.source, { mergedWindows: f.windows, apiBlockByPath: new Map(), hasExplicitFileMatch: false }, () => {});
  assert.equal(result.packaging, packaging); assert(result.windows.length > 0);
  const rendered = formatRetrievedContext(result, { numberLines: true });
  assert(result.renderedCharacters! >= rendered.length);
  assert(result.renderedCharacters! - rendered.length <= 2);
  assert(result.renderedCharacters! <= budget.maxCharacters);
  assert(result.totalTokens! <= budget.maxTokens);
  assert(result.files.length <= 16);
  for (const w of result.windows) { assert.equal(w.startLine, 1); assert.equal(w.endLine, 1); assert.equal(w.text, f.text); }
});

test("large packaging and API appendix are omitted atomically when they cannot fit", async () => {
  const f = selectionFixture(40, true);
  const budget = resolveQuestionEvidenceBudget("local", f.query.rawQuery, { ...compatible, AI_BASE_URL: local, AI_CONTEXT_WINDOW_TOKENS: "8192", AI_MAX_OUTPUT_TOKENS: "1500" });
  const result = await selectEvidence(f.query, budget, f.source, { mergedWindows: f.windows, apiBlockByPath: new Map(), hasExplicitFileMatch: false }, () => {});
  assert.equal(result.packaging, undefined);
  assert(!result.windows.some(w => w.fileId === "f0"));
  assert(result.renderedCharacters! <= budget.maxCharacters && result.totalTokens! <= budget.maxTokens);
  const tiny = await selectEvidence(f.query, { ...budget, maxCharacters: 0, maxTokens: 0 }, f.source, { mergedWindows: f.windows, apiBlockByPath: new Map(), hasExplicitFileMatch: false }, () => {});
  assert.equal(tiny.insufficientEvidence, true); assert.equal(tiny.windows.length, 0);
});

test("actual numbered prompt is checked; overflow falls back intact or refuses dispatch", async () => {
  await withConfig({ ...compatible, AI_BASE_URL: local }, async () => {
    let calls = 0;
    const input = { question: "How does helper work?", contextText: "--- File: src/helper.ts (lines 1-1) [hash: " + hash + "] ---\nexport function helper() { return 42; }", files: [{ path: "src/helper.ts", contentHash: hash, totalLines: 1, windows: [{ startLine: 1, endLine: 1 }] }] };
    const cache: Cache = { read: async () => null, write: async () => {}, delete: async () => {} };
    const complete = async (model: string, system: string, user: string) => { calls++; assert(evaluatePromptBudget(resolveModelProfile(model, local), system, user).valid); return "It returns 42. `src/helper.ts#L1`."; };
    await answerQuestion(input, { cache, complete, numberedContext: input.contextText.replace("export function", "1 | export function") });
    await answerQuestion(input, { cache, complete, numberedContext: "N | ".repeat(50000) });
    assert.equal(calls, 2);
    await assert.rejects(answerQuestion({ ...input, question: "x".repeat(100000) }, { cache, complete }), BudgetExhaustedError);
    process.env.AI_CONTEXT_WINDOW_TOKENS = "2048"; process.env.AI_MAX_OUTPUT_TOKENS = "256";
    await assert.rejects(answerQuestion(input, { cache, complete }), BudgetExhaustedError);
    assert.equal(calls, 2);
  });
});

test("both answer caches isolate effective target/profile and canonicalize equivalent configuration", async () => {
  await withConfig({ ...compatible, AI_BASE_URL: local }, async () => {
    const keys = () => [earlyAnswerKey("u", pin, "q", "inputs"), cacheKey("answer-question", MODELS.question, { body: "same" }, "q")];
    const initial = keys();
    const indexed = earlyAnswerKey("u", pin, "q", "inputs", undefined, "indexed:file");
    process.env.AI_EVIDENCE_TARGET_TOKENS = " 02048 "; assert.deepEqual(keys(), initial);
    process.env.AI_EVIDENCE_TARGET_TOKENS = "1024"; keys().forEach((key, i) => assert.notEqual(key, initial[i]));
    assert.equal(earlyAnswerKey("u", pin, "q", "inputs", undefined, "indexed:file"), indexed);
    process.env.AI_EVIDENCE_TARGET_TOKENS = "131072"; const clamped = keys();
    process.env.AI_EVIDENCE_TARGET_TOKENS = "100000"; assert.deepEqual(keys(), clamped);
    process.env.AI_MAX_OUTPUT_TOKENS = "1000"; keys().forEach((key, i) => assert.notEqual(key, clamped[i]));
    assert.deepEqual(questionEvidenceIdentity("local", "q", { ...compatible, AI_EVIDENCE_TARGET_TOKENS: "02048" }), { maxCharacters: 6144, maxTokens: 2048 });
  });
});

test("explicit evidence configuration keeps deterministic factual answers generation-free", () => {
  const script = `import assert from 'node:assert/strict'; import {readFileSync} from 'node:fs'; import {qaHarness} from './scripts/qa-performance-harness.mjs'; const h=await qaHarness();try {const golden=JSON.parse(readFileSync('./scripts/fixtures/qa-routing-golden.json','utf8'));for(const q of golden.filter(q=>q.indexed)){const run=await h.ask(q.question);assert(run.result.ok);assert.equal(run.result.answerSource,'indexed');assert.equal(run.providerCalls,0);}}finally{h.close();}`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: process.cwd(), encoding: "utf8", windowsHide: true, env: { ...process.env, ...compatible, EMBEDDING_QUERY_ENABLED: "false" } });
  assert.equal(child.status, 0, child.stdout + child.stderr);
});

test("generation cache hits only under a compatible effective configuration", async () => {
  await withConfig({ ...compatible, AI_BASE_URL: local }, async () => {
    const entries = new Map<string, string>();
    const cache: Cache = { read: async key => entries.get(key) ?? null, write: async entry => { entries.set(entry.key, entry.body); }, delete: async key => { entries.delete(key); } };
    let calls = 0;
    const input = { question: "How does helper work?", contextText: `--- File: src/helper.ts (lines 1-1) [hash: ${hash}] ---\nreturn 42;`, files: [{ path: "src/helper.ts", contentHash: hash, totalLines: 1, windows: [{ startLine: 1, endLine: 1 }] }] };
    const complete = async () => { calls++; return "It returns 42. `src/helper.ts#L1`."; };
    const ask = () => answerQuestion(input, { cache, complete });
    assert.equal((await ask()).cached, false);
    process.env.AI_EVIDENCE_TARGET_TOKENS = "02048"; assert.equal((await ask()).cached, true);
    process.env.AI_EVIDENCE_TARGET_TOKENS = "1024"; assert.equal((await ask()).cached, false);
    process.env.AI_MAX_OUTPUT_TOKENS = "1000"; assert.equal((await ask()).cached, false);
    process.env.AI_CONTEXT_WINDOW_TOKENS = "16384"; assert.equal((await ask()).cached, false);
    assert.equal((await ask()).cached, true);
    assert.equal(calls, 4);
  });
});
