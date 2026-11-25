import { types } from "node:util";
import type { Json } from "./types.ts";

export class SemanticContractError extends Error {
  constructor(at: string, detail: string) { super(`Invalid semantic contract at ${at.slice(0, 240)}: ${detail.slice(0, 240)}`); this.name = "SemanticContractError"; }
}
/** A valid producer may retry with less evidence only on size exhaustion. */
export class SemanticSizeError extends SemanticContractError {
  usage?: { nodes: number; bytes: number; sources?: number; declarations?: number };
}
export function fail(at: string, detail: string): never { throw new SemanticContractError(at, detail); }
export type SafetyLimits = { maxDepth: number; maxNodes: number; maxBytes: number; metadataDepth: number; metadataBytes: number };
// Configurable decoder safety budgets, NOT analyzer/repository capacity guarantees.
export const DEFAULT_SAFETY_LIMITS: Readonly<SafetyLimits> = Object.freeze({ maxDepth: 64, maxNodes: 500_000, maxBytes: 24 * 1024 * 1024, metadataDepth: 16, metadataBytes: 256 * 1024 });
export function limits(overrides: Partial<SafetyLimits> = {}): SafetyLimits {
  const result = { ...DEFAULT_SAFETY_LIMITS, ...overrides };
  for (const [key, value] of Object.entries(result)) if (!Number.isSafeInteger(value) || value < 1) fail("$limits", `invalid ${key}`);
  // Keep recursion bounded even when callers raise size budgets.
  if (result.maxDepth > 128 || result.metadataDepth > result.maxDepth) fail("$limits", "depth must remain bounded by 128 and metadata depth by document depth");
  return result;
}

/** Inspect descriptors before reading values: getters, proxies and class instances are not JSON. */
export function jsonSafetyUsage(value: unknown, budget: SafetyLimits = limits()): { nodes: number; bytes: number } {
  let nodes = 0, bytes = 0;
  const stringBytes = (s: string): number => {
    let size = Buffer.byteLength(s, "utf8") + 2;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 34 || c === 92) size++;
      else if (c < 32) size += [8, 9, 10, 12, 13].includes(c) ? 1 : 5;
      else if (c >= 0xd800 && c <= 0xdbff) {
        const next = s.charCodeAt(i + 1); if (next >= 0xdc00 && next <= 0xdfff) i++; else size += 3;
      } else if (c >= 0xdc00 && c <= 0xdfff) size += 3;
      if (size > budget.maxBytes) throw new SemanticSizeError("$", "byte safety budget exceeded");
    }
    return size;
  };
  const ancestors = new Set<object>();
  function visit(v: unknown, at: string, depth: number): void {
    if (++nodes > budget.maxNodes) throw new SemanticSizeError(at, "structural safety budget exceeded");
    if (depth > budget.maxDepth) fail(at, "structural safety budget exceeded");
    if (v === null || typeof v === "boolean") bytes += 5;
    else if (typeof v === "string") bytes += stringBytes(v);
    else if (typeof v === "number") {
      if (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v))) fail(at, "non-finite or unsafe integer number");
      bytes += 24;
    }
    else if (typeof v !== "object") fail(at, "expected plain JSON; undefined and executable values are not allowed");
    else {
      bytes += 2;
      if (types.isProxy(v)) fail(at, "proxy is not plain JSON");
      const proto = Object.getPrototypeOf(v);
      if (proto !== (Array.isArray(v) ? Array.prototype : Object.prototype) && !(proto === null && !Array.isArray(v))) fail(at, "non-plain object");
      if (ancestors.has(v)) fail(at, "cyclic JSON");
      if (Object.getOwnPropertySymbols(v).length) fail(at, "symbol properties are not JSON");
      ancestors.add(v);
      const names = Object.getOwnPropertyNames(v);
      if (names.length > budget.maxNodes - nodes + 1) throw new SemanticSizeError(at, "structural safety budget exceeded");
      if (Array.isArray(v) && names.length !== v.length + 1) fail(at, "sparse, extended or oversized array");
      if (Array.isArray(v) && v.length > budget.maxNodes - nodes) throw new SemanticSizeError(at, "sparse, extended or oversized array");
      for (const key of names) {
        if (Array.isArray(v) && key === "length") continue;
        const descriptor = Object.getOwnPropertyDescriptor(v, key)!;
        if (!("value" in descriptor) || !descriptor.enumerable) fail(at, "accessors/non-enumerable data are not JSON");
        if (Array.isArray(v) && !/^(0|[1-9][0-9]*)$/.test(key)) fail(at, "extended array");
        bytes += stringBytes(key) + 2;
        if (bytes > budget.maxBytes) throw new SemanticSizeError(at, "byte safety budget exceeded");
        visit(descriptor.value, `${at}.${key.slice(0, 100)}`, depth + 1);
      }
      ancestors.delete(v);
    }
    if (bytes > budget.maxBytes) throw new SemanticSizeError(at, "byte safety budget exceeded");
  }
  visit(value, "$", 0);
  return { nodes, bytes };
}

export function assertJson(value: unknown, budget: SafetyLimits = limits()): asserts value is Json {
  jsonSafetyUsage(value, budget);
}

/** Independent structural budgets for the two existing envelope components.
 * The shared byte/depth limits remain unchanged; neither component may borrow
 * nodes from the other. Unknown fields and executable descriptors fail closed.
 */
export function envelopeSafetyUsage(value: unknown, budget: SafetyLimits = limits()): { nodes: number; bytes: number } {
  if (!value || typeof value !== "object" || Array.isArray(value) || types.isProxy(value)) fail("$", "expected plain analysis envelope");
  if (Object.getOwnPropertySymbols(value).length) fail("$", "symbol properties are not JSON");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(descriptors).sort().join(",") !== "base,format,formatVersion,semantics") fail("$", "invalid envelope fields");
  const shell = Object.create(Object.getPrototypeOf(value), Object.fromEntries(Object.entries(descriptors).map(([key, descriptor]) =>
    [key, (key === "base" || key === "semantics") && "value" in descriptor ? { ...descriptor, value: null } : descriptor])));
  const header = jsonSafetyUsage(shell, budget);
  const childBudget = { ...budget, maxDepth: budget.maxDepth - 1 };
  const base = jsonSafetyUsage(descriptors.base.value, childBudget);
  const semantics = jsonSafetyUsage(descriptors.semantics.value, childBudget);
  const usage = { nodes: header.nodes - 2 + base.nodes + semantics.nodes, bytes: header.bytes - 10 + base.bytes + semantics.bytes };
  if (usage.bytes > budget.maxBytes) throw new SemanticSizeError("$", "combined envelope byte safety budget exceeded");
  return usage;
}

export function assertAnalysisJson(value: unknown, budget: SafetyLimits = limits()): asserts value is Json {
  const envelope = value !== null && typeof value === "object" && !types.isProxy(value) &&
    Object.getOwnPropertyDescriptor(value, "format")?.value === "anatomy-analysis";
  if (envelope) envelopeSafetyUsage(value, budget);
  else assertJson(value, budget);
}

function encodeCanonical(value: Json): string {
  if (value === null || typeof value !== "object") return Object.is(value, -0) ? "-0" : JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(encodeCanonical).join(",")}]`;
  const record = value as Record<string, Json>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${encodeCanonical(record[key])}`).join(",")}}`;
}

export function canonicalEnvelope(value: unknown, budget = limits()): string {
  envelopeSafetyUsage(value, budget);
  return encodeCanonical(value as Json);
}

/** Key-sorted, Unicode-preserving JSON. Ordered arrays remain ordered. */
export function canonicalJson(value: unknown, budget = limits()): string {
  assertJson(value, budget);
  return encodeCanonical(value);
}
export function repositoryPath(value: string, at = "$path", allowRoot = false): string {
  if (allowRoot && value === ".") return value;
  if (!value || !value.isWellFormed() || /[\\\x00-\x1f\x7f:]/.test(value) || value.startsWith("/") || /^~(?:\/|$)/.test(value) || value.split("/").some(p => !p || p === "." || p === "..")) fail(at, "expected canonical repository-relative path");
  return value;
}
export function hash(value: unknown, at: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail(at, "expected lowercase SHA-256");
  return value;
}
export function safeInteger(value: unknown, at: string, minimum = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) fail(at, "expected safe nonnegative integer");
  return value;
}
export function portableIdentity(value: string, at: string): string {
  if (!value || /^(?:[a-z]:[\\/]|[\\/]|~[\\/]|file:)/i.test(value) || /[?#\x00-\x1f]|https?:\/\/[^/]*@/i.test(value) || /(?:bearer\s|-----BEGIN)/i.test(value)) fail(at, "expected portable non-secret identity, not a host path/credential");
  return value;
}
