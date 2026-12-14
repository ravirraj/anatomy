import { createHash } from "node:crypto";
import { serialize, deserialize } from "node:v8";
import { MODELS, resolveBaseUrl } from "../ai/client.ts";
import { PROMPT_VERSION, QUESTION_SYSTEM } from "../ai/prompts.ts";
import { resolveModelProfile } from "../ai/budget.ts";
import { questionEvidenceIdentity } from "../ai/retrieval-model.ts";
import type { QuestionPublication } from "./question-publication.ts";

// Bump for changes to ranking, expansion, packing or citation policy.
export const RETRIEVAL_VERSION = "verified-executable-evidence-7";
// Bump for router grammar, fact selection or deterministic answer wording.
export const ANSWER_ALGORITHM_VERSION = "structured-facts-2b-1";
export const digestQaInput = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function qaConfiguration(question = "", answerSource = "model") {
  const evidence = answerSource.startsWith("indexed:") ? undefined : questionEvidenceIdentity(MODELS.question, question.trim());
  return { model: MODELS.question,
    provider: resolveBaseUrl(), profile: resolveModelProfile(MODELS.question, resolveBaseUrl()),
    prompt: [PROMPT_VERSION, QUESTION_SYSTEM], retrieval: RETRIEVAL_VERSION, answerAlgorithm: ANSWER_ALGORITHM_VERSION,
    // Credentials are hashed with the rest of the identity and never logged.
    providerAccount: process.env.AI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY,
    referer: process.env.OPENROUTER_HTTP_REFERER,
    ...(evidence ? { evidence } : {}) };
}
export function earlyAnswerKey(userId: string, publication: QuestionPublication, question: string, inputs: unknown, configuration: ReturnType<typeof qaConfiguration> | undefined = undefined, answerSource = "model") {
  if (publication.publicationId === null) return undefined;
  return digestQaInput({ userId, publication, question, inputs, configuration: configuration ?? qaConfiguration(question, answerSource), answerSource });
}

/** Process-local LRU. Serialized DTOs prevent one caller mutating later hits. */
export class QaAnswerCache<T> {
  private entries = new Map<string, { bytes: Buffer; expires: number }>();
  private bytes = 0;
  private limits: { maxEntries: number; maxBytes: number; ttlMs: number };
  private now: () => number;
  constructor(limits = { maxEntries: 32, maxBytes: 4 * 1024 * 1024, ttlMs: 60_000 }, now = Date.now) {
    this.limits = limits; this.now = now;
  }
  delete(key: string) {
    const entry = this.entries.get(key);
    if (entry) { this.bytes -= entry.bytes.byteLength; this.entries.delete(key); }
  }
  get(key: string): T | undefined {
    this.prune();
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key); this.entries.set(key, entry);
    return deserialize(entry.bytes) as T;
  }
  set(key: string, value: T) {
    this.prune();
    this.delete(key);
    const bytes = serialize(value);
    if (bytes.byteLength > this.limits.maxBytes || this.limits.maxEntries < 1) return;
    while (this.entries.size && (this.entries.size >= this.limits.maxEntries || this.bytes + bytes.byteLength > this.limits.maxBytes)) {
      this.delete(this.entries.keys().next().value!);
    }
    this.entries.set(key, { bytes, expires: this.now() + this.limits.ttlMs });
    this.bytes += bytes.byteLength;
  }
  private prune() { for (const [key, entry] of this.entries) if (entry.expires <= this.now()) this.delete(key); }
}
