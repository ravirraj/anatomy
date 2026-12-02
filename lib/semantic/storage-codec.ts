import { assertJson, canonicalJson, fail, limits, type SafetyLimits } from "./safety.ts";
import { metadataDecoder } from "./shape.ts";
import { parseAnalysisJson } from "./serialize.ts";
import type { Json, Metadata } from "./types.ts";

export type CodecLimits = Partial<SafetyLimits>;
export function exactRecord(value: unknown, keys: readonly string[], at = "$storage"): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(at, "expected storage record");
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length || keys.some(k => !Object.hasOwn(record, k))) fail(at, "unknown or missing storage field");
  return record;
}
function canonicalText(value: unknown, budget: SafetyLimits): string {
  const result = canonicalJson(value, budget);
  if (Buffer.byteLength(result, "utf8") > budget.maxBytes) fail("$storage", "encoded size exceeded");
  return result;
}
export function encodeJ(value: unknown, overrides: CodecLimits = {}): string {
  if (typeof value !== "string") fail("$J", "expected string");
  return canonicalText(value, limits(overrides));
}
export function decodeJ(value: unknown, overrides: CodecLimits = {}): string {
  if (typeof value !== "string") fail("$J", "expected encoded string token");
  const decoded = parseAnalysisJson(value, { limits: overrides });
  if (typeof decoded !== "string" || encodeJ(decoded, overrides) !== value) fail("$J", "expected canonical JSON string token");
  return decoded;
}
export function encodeM(value: unknown, overrides: CodecLimits = {}): string {
  const budget = limits(overrides);
  const metadataBudget = { ...budget, maxDepth: budget.metadataDepth, maxBytes: budget.metadataBytes };
  assertJson(value, metadataBudget); metadataDecoder(budget)(value, "$M");
  return canonicalText(value, metadataBudget);
}
export function decodeM(value: unknown, overrides: CodecLimits = {}): Metadata {
  if (typeof value !== "string") fail("$M", "expected encoded metadata");
  const budget = limits(overrides);
  const decoded = parseAnalysisJson(value, { limits: { ...budget, maxDepth: budget.metadataDepth, maxBytes: budget.metadataBytes } });
  if (encodeM(decoded, overrides) !== value) fail("$M", "noncanonical metadata encoding");
  return decoded as Metadata;
}

export type NumericPolicy = Readonly<Record<string, "integer" | "finite">>;
export type NumericFields = { values: Record<string, number>; negative_zero_fields: string[] };
function numberValue(value: unknown, kind: NumericPolicy[string]): number {
  if (typeof value !== "number" || !Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)) || (kind === "integer" && !Number.isSafeInteger(value))) fail("$number", "unsupported numeric value");
  return value;
}
export function encodeNumericFields(value: unknown, policy: NumericPolicy): NumericFields {
  assertJson(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("$number", "expected numeric fields");
  const values: Record<string, number> = {}, negative_zero_fields: string[] = [];
  for (const [key, raw] of Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (!Object.hasOwn(policy, key)) fail("$number", "numeric column not allowlisted");
    const n = numberValue(raw, policy[key]);
    Object.defineProperty(values, key, { value: Object.is(n, -0) ? 0 : n, enumerable: true, writable: true, configurable: true });
    if (Object.is(n, -0)) negative_zero_fields.push(key);
  }
  return { values, negative_zero_fields };
}
export function decodeNumericFields(value: unknown, policy: NumericPolicy): Record<string, number> {
  assertJson(value);
  const row = exactRecord(value, ["values", "negative_zero_fields"]);
  const encoded = encodeNumericFields(row.values, policy);
  if (encoded.negative_zero_fields.length) fail("$number", "stored columns must contain positive zero");
  if (!Array.isArray(row.negative_zero_fields)) fail("$number", "expected marker array");
  const markers = row.negative_zero_fields;
  if (markers.some((key, i) => typeof key !== "string" || !Object.hasOwn(encoded.values, key) || encoded.values[key] !== 0 || (i > 0 && markers[i - 1] >= key))) fail("$number", "invalid, duplicate or unordered signed-zero marker");
  for (const key of markers) encoded.values[key] = -0;
  return encoded.values;
}

export type OptionalValue<T> = { present: false; value: null } | { present: true; value: T };
export function encodeOptional<T>(record: object, key: string, encode: (v: unknown) => T): OptionalValue<T> {
  assertJson(record);
  return Object.hasOwn(record, key) ? { present: true, value: encode(Reflect.get(record, key)) } : { present: false, value: null };
}
export function decodeOptional<T>(value: unknown, decode: (v: unknown) => T): { present: false } | { present: true; value: T } {
  assertJson(value);
  const row = exactRecord(value, ["present", "value"]);
  if (row.present === false && row.value === null) return { present: false };
  if (row.present !== true) fail("$optional", "invalid presence/value combination");
  return { present: true, value: decode(row.value) };
}

// A column-value codec, not a table schema or a persistence writer. Object
// structure is retained for pure round-trip proofs; the profile specifies the
// relational decomposition. No complete ParseResult is stored in a supplement.
export type StoredValue =
  | { kind: "literal"; value: null | boolean }
  | { kind: "string"; j: string }
  | { kind: "metadata"; m: string }
  | { kind: "number"; value: number }
  | { kind: "array"; items: StoredValue[] }
  | { kind: "record"; fields: Record<string, StoredValue>; negative_zero_fields: string[] };

export function encodeStorageValue(value: unknown, policy: NumericPolicy, overrides: CodecLimits = {}, metadataFields = false): StoredValue {
  const budget = limits(overrides); assertJson(value, budget);
  const visit = (v: Json): StoredValue => {
    if (v === null || typeof v === "boolean") return { kind: "literal", value: v };
    if (typeof v === "string") return { kind: "string", j: encodeJ(v, overrides) };
    if (typeof v === "number") return fail("$storage", "numeric values require an approved record column");
    if (Array.isArray(v)) return { kind: "array", items: v.map(visit) };
    const fields: Record<string, StoredValue> = {}, numeric: Record<string, number> = {};
    for (const key of Object.keys(v).sort()) {
      const x = (v as Record<string, Json>)[key];
      // Field names are JSON string tokens too: metadata/contract keys can
      // contain NUL or lone surrogates without entering PostgreSQL text raw.
      const column = encodeJ(key, overrides);
      const stored: StoredValue = typeof x === "number" ? { kind: "number", value: Object.is(x, -0) ? 0 : x } :
        metadataFields && (key === "details" || key === "options") ? { kind: "metadata", m: encodeM(x, overrides) } : visit(x);
      fields[column] = stored;
      if (typeof x === "number") numeric[key] = x;
    }
    const markers = encodeNumericFields(numeric, policy).negative_zero_fields.map(k => encodeJ(k, overrides));
    return { kind: "record", fields, negative_zero_fields: markers };
  };
  return visit(value);
}
export function decodeStorageValue(value: unknown, policy: NumericPolicy, overrides: CodecLimits = {}, metadataFields = false): Json {
  // The transport adds wrapper nodes. Keep an independently bounded wire
  // budget rather than silently multiplying the semantic document budget.
  assertJson(value, limits(overrides));
  const visit = (raw: unknown): Json => {
    const tag = raw && typeof raw === "object" ? Reflect.get(raw, "kind") : null;
    if (tag === "literal") {
      const r = exactRecord(raw, ["kind", "value"]); if (r.value !== null && typeof r.value !== "boolean") fail("$storage", "invalid literal"); return r.value;
    }
    if (tag === "string") return decodeJ(exactRecord(raw, ["kind", "j"]).j, overrides);
    if (tag === "metadata") return decodeM(exactRecord(raw, ["kind", "m"]).m, overrides);
    if (tag === "array") {
      const r = exactRecord(raw, ["kind", "items"]); if (!Array.isArray(r.items)) fail("$storage", "invalid array"); return r.items.map(visit);
    }
    if (tag !== "record") fail("$storage", "unknown value encoding");
    const r = exactRecord(raw, ["kind", "fields", "negative_zero_fields"]);
    if (!r.fields || typeof r.fields !== "object" || Array.isArray(r.fields) || !Array.isArray(r.negative_zero_fields)) fail("$storage", "invalid encoded record");
    const result: Record<string, Json> = {}, numeric: Record<string, number> = {};
    for (const [column, field] of Object.entries(r.fields)) {
      const key = decodeJ(column, overrides);
      let decoded: Json;
      if (field && typeof field === "object" && Reflect.get(field, "kind") === "number") {
        const n = exactRecord(field, ["kind", "value"]).value;
        if (typeof n !== "number") fail("$storage", "invalid numeric column");
        Object.defineProperty(numeric, key, { value: n, enumerable: true, writable: true }); decoded = n;
      } else decoded = visit(field);
      Object.defineProperty(result, key, { value: decoded, enumerable: true, writable: true, configurable: true });
    }
    const restored = decodeNumericFields({ values: numeric, negative_zero_fields: r.negative_zero_fields.map(k => decodeJ(k, overrides)) }, policy);
    for (const [key, n] of Object.entries(restored)) result[key] = n;
    return result;
  };
  const result = visit(value);
  // This rejects misplaced metadata tags and alternative encodings of a
  // column, as well as malformed signed-zero markers and unknown wire fields.
  if (canonicalJson(encodeStorageValue(result, policy, overrides, metadataFields), limits(overrides)) !== canonicalJson(value, limits(overrides))) fail("$storage", "noncanonical value encoding");
  return result;
}
