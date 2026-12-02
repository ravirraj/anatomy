import { validateAnalysisEnvelope, type ValidationOptions } from "./contract.ts";
import { canonicalJson, fail, limits } from "./safety.ts";
import type { AnalysisEnvelopeV1 } from "./types.ts";

export { validateAnalysisEnvelope } from "./contract.ts";
export { serializeAnalysisEnvelope, deserializeAnalysisEnvelope } from "./serialize.ts";

export function createAnalysisEnvelope(base: unknown, semantics: unknown, options: ValidationOptions = {}): AnalysisEnvelopeV1 {
  const checked = validateAnalysisEnvelope({ format: "anatomy-analysis", formatVersion: 1, base, semantics }, options);
  if (canonicalJson(base, limits(options.limits)) !== canonicalJson(checked.base, limits(options.limits))) {
    fail("$.base", "legacy validation would change the compatibility projection");
  }
  // Preserve the caller's valid v7 data and property presence/order, detached
  // from the caller. No second definition of the ParseResult contract.
  return { ...checked, base: structuredClone(base) as AnalysisEnvelopeV1["base"] };
}

/** Provenance comes from this caller choice, never from payload heuristics. */
export function createV7OnlyEnvelope(base: unknown, options: ValidationOptions = {}): AnalysisEnvelopeV1 {
  return createAnalysisEnvelope(base, { status: "absent", reason: "not-requested" }, options);
}

export function createLegacyEnvelope(base: unknown, options: ValidationOptions = {}): AnalysisEnvelopeV1 {
  return createAnalysisEnvelope(base, { status: "absent", reason: "legacy-unrecorded" }, options);
}
