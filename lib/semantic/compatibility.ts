import { validateIr } from "../ir/contract.ts";
import { project } from "../ir/convert.ts";
import { IR_VERSION, type Ir } from "../ir/types.ts";
import { SCHEMA_VERSION, type ParseResult } from "../parser/types.ts";
import { validateAnalysisEnvelope, type ValidationOptions } from "./contract.ts";
import { createLegacyEnvelope } from "./envelope.ts";
import { assertAnalysisJson, canonicalEnvelope, canonicalJson, limits } from "./safety.ts";
import { parseAnalysisInputJson } from "./serialize.ts";
import type { AnalysisEnvelopeV1, SemanticSection } from "./types.ts";

export class AnalysisReadError extends Error {
  readonly code: "unsupported-version" | "invalid-data";
  constructor(code: AnalysisReadError["code"], message: string) {
    super(message.slice(0, 512)); this.name = "AnalysisReadError"; this.code = code;
  }
}
export class CompatibilityProjectionError extends Error {
  readonly code = "projection-unavailable";
  constructor() { super("IR v1 is available only for an IR v1 input; conversion must be explicit"); this.name = "CompatibilityProjectionError"; }
}
type PresentEnvelope = AnalysisEnvelopeV1 & { semantics: Extract<SemanticSection, { status: "present" }> };
type AbsentEnvelope<R extends "not-requested" | "legacy-unrecorded"> = AnalysisEnvelopeV1 & { semantics: { status: "absent"; reason: R } };
export type ReadAnalysisSuccess =
  | { state: "semantic-present"; kind: "analysis-envelope-v1"; value: PresentEnvelope }
  | { state: "not-requested"; kind: "analysis-envelope-v1"; value: AbsentEnvelope<"not-requested"> }
  | { state: "legacy-unrecorded"; kind: "analysis-envelope-v1"; value: AbsentEnvelope<"legacy-unrecorded"> }
  | { state: "legacy-unrecorded"; kind: "parse-result-v7"; value: ParseResult }
  | { state: "legacy-unrecorded"; kind: "ir-v1"; value: Ir };
export type ReadAnalysisResult = ReadAnalysisSuccess |
  { state: "unsupported-version" | "invalid-data"; error: AnalysisReadError };

const record = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
function version(value: unknown, expected: number, label: string): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new AnalysisReadError("invalid-data", `${label} version must be a nonnegative integer`);
  if (value !== expected) throw new AnalysisReadError("unsupported-version", `Unsupported ${label} version; expected ${expected}`);
}
function errorResult(error: unknown): Extract<ReadAnalysisResult, { error: AnalysisReadError }> {
  const typed = error instanceof AnalysisReadError ? error : new AnalysisReadError("invalid-data", error instanceof Error ? error.message : "Invalid analysis data");
  return { state: typed.code, error: typed };
}
function envelopeResult(value: AnalysisEnvelopeV1): ReadAnalysisSuccess {
  if (value.semantics.status === "present") return { state: "semantic-present", kind: "analysis-envelope-v1", value: value as PresentEnvelope };
  if (value.semantics.reason === "not-requested") return { state: "not-requested", kind: "analysis-envelope-v1", value: value as AbsentEnvelope<"not-requested"> };
  return { state: "legacy-unrecorded", kind: "analysis-envelope-v1", value: value as AbsentEnvelope<"legacy-unrecorded"> };
}

/** Bare v7 is a historical read. New producers choose createV7OnlyEnvelope.
 * IR v1 currently serves in-process/tests, not DB storage. Keep it intact;
 * never turn its coverage/scopes/extensions into SemanticFacts or an envelope.
 */
export function readAnalysis(value: unknown, options: ValidationOptions = {}): ReadAnalysisResult {
  try {
    const budget = limits(options.limits); assertAnalysisJson(value, budget);
    const o = record(value);
    if (!o) throw new AnalysisReadError("invalid-data", "Expected an analysis record");
    const envelope = Object.hasOwn(o, "format") || Object.hasOwn(o, "formatVersion");
    const bare = Object.hasOwn(o, "schemaVersion"), ir = Object.hasOwn(o, "irVersion");
    if (Number(envelope) + Number(bare) + Number(ir) !== 1) throw new AnalysisReadError("invalid-data", "Missing or conflicting analysis format discriminators");
    if (envelope) {
      if (typeof o.format !== "string") throw new AnalysisReadError("invalid-data", "Missing/invalid analysis format");
      if (o.format !== "anatomy-analysis") throw new AnalysisReadError("unsupported-version", "Unsupported analysis format");
      version(o.formatVersion, 1, "envelope");
      const base = record(o.base); if (base) version(base.schemaVersion, SCHEMA_VERSION, "ParseResult");
      const section = record(o.semantics);
      if (section?.status === "present") {
        const facts = record(section.facts); if (facts) version(facts.semanticVersion, 1, "semantic");
      }
      const checked = validateAnalysisEnvelope(value, options);
      if (canonicalEnvelope(value, budget) !== canonicalEnvelope(checked, budget)) throw new AnalysisReadError("invalid-data", "Envelope validation would change its input");
      return envelopeResult(structuredClone(value) as AnalysisEnvelopeV1);
    }
    if (bare) {
      version(o.schemaVersion, SCHEMA_VERSION, "ParseResult");
      const checked = createLegacyEnvelope(value, options);
      return { state: "legacy-unrecorded", kind: "parse-result-v7", value: checked.base };
    }
    version(o.irVersion, IR_VERSION, "IR");
    const derived = record(record(o.source)?.derivedFrom);
    if (derived) version(derived.parserSchema, SCHEMA_VERSION, "IR source parser");
    const checked = validateIr(value);
    // Legacy validators reconstruct records. Reject fields they would drop,
    // while retaining valid IR-only extensions and their null/absent shape.
    if (canonicalJson(value, budget) !== canonicalJson(checked, budget)) throw new AnalysisReadError("invalid-data", "IR validation would change or discard fields");
    return { state: "legacy-unrecorded", kind: "ir-v1", value: structuredClone(value) as Ir };
  } catch (error) { return errorResult(error); }
}

export function readAnalysisJson(text: string, options: ValidationOptions = {}): ReadAnalysisResult {
  try { return readAnalysis(parseAnalysisInputJson(text, options), options); } catch (error) { return errorResult(error); }
}

function success(result: ReadAnalysisResult): ReadAnalysisSuccess {
  if ("error" in result) throw result.error; return result;
}
/** Explicitly lossy for IR-only structure, just like the existing project().
 * The reader's original IR remains intact and can be obtained via getIrV1(). */
export function getParseResultProjection(result: ReadAnalysisResult): ParseResult {
  const r = success(result);
  return structuredClone(r.kind === "ir-v1" ? project(r.value) : r.kind === "analysis-envelope-v1" ? r.value.base : r.value);
}
export function getIrV1(result: ReadAnalysisResult): Ir {
  const r = success(result); if (r.kind !== "ir-v1") throw new CompatibilityProjectionError();
  return structuredClone(r.value);
}
export function getSemanticSection(result: ReadAnalysisResult): SemanticSection {
  const r = success(result);
  return r.kind === "analysis-envelope-v1" ? structuredClone(r.value.semantics) : { status: "absent", reason: "legacy-unrecorded" };
}
