import { validateParseResult } from "../parser/contract.ts";
import { validateIntegrity, type IntegrityOptions } from "./integrity.ts";
import { assertAnalysisJson, assertJson, fail, hash, limits, repositoryPath, safeInteger, type SafetyLimits } from "./safety.ts";
import { array, factsDecoder, sectionDecoder, shape, text } from "./shape.ts";
import type { AnalysisEnvelopeV1, SemanticFactsV1, SemanticSection } from "./types.ts";

export { SemanticContractError } from "./safety.ts";
export type { IntegrityOptions, AnalysisOptionRule } from "./integrity.ts";
export type ValidationOptions = IntegrityOptions & { limits?: Partial<SafetyLimits> };
export function validateSemanticFacts(value: unknown, options: ValidationOptions = {}): SemanticFactsV1 {
  const budget = limits(options.limits); assertJson(value, budget);
  const result = factsDecoder(budget)(value, "$"); validateIntegrity(result, options); return result;
}
export function validateSemanticSection(value: unknown, options: ValidationOptions = {}): SemanticSection {
  const budget = limits(options.limits); assertJson(value, budget);
  const result = sectionDecoder(budget)(value, "$"); if (result.status === "present") validateIntegrity(result.facts, options); return result;
}
function preserved(input: unknown, output: unknown, at: string): void {
  if (input !== null && typeof input === "object") {
    if (output === null || typeof output !== "object" || Array.isArray(input) !== Array.isArray(output)) fail(at, "v7 validator changed input shape");
    if (Array.isArray(input) && input.length !== (output as unknown[]).length) fail(at, "v7 validator changed array length");
    for (const key of Object.keys(input)) {
      if (!Object.hasOwn(output, key)) fail(`${at}.${key}`, "field would be silently dropped by v7 validator");
      preserved(Reflect.get(input, key), Reflect.get(output, key), `${at}.${key}`);
    }
  } else if (!Object.is(input, output)) fail(at, "v7 validator changed input value");
}
export function validateAnalysisEnvelope(value: unknown, options: ValidationOptions = {}): AnalysisEnvelopeV1 {
  const budget = limits(options.limits); assertAnalysisJson(value, budget);
  const exact = (expected: string | number) => (v: unknown, p: string) => v === expected ? v : fail(p, "unsupported envelope format/version");
  const result = shape<AnalysisEnvelopeV1>({
    format: exact("anatomy-analysis"), formatVersion: exact(1),
    base: (v, p) => {
      const base = validateParseResult(v); preserved(v, base, p);
      // v7 carries this optional section verbatim; the new envelope still
      // rejects unknown candidate fields rather than accepting opaque payloads.
      if (base.nonCodeCandidates !== undefined) array(shape({
        path: (x, q) => repositoryPath(text(x, q), q), absolutePath: text,
        module: (x, q) => repositoryPath(text(x, q), q, true), content: text,
        bytes: safeInteger, lines: safeInteger, hash,
        project: (x, q) => repositoryPath(text(x, q), q, true),
        category: (x, q) => x === "primary_manifest" ? x : fail(q, "unknown non-code category"),
      }))(base.nonCodeCandidates, `${p}.nonCodeCandidates`);
      return base;
    },
    semantics: sectionDecoder(budget),
  })(value, "$");
  if (result.semantics.status === "present") {
    validateIntegrity(result.semantics.facts, options);
    const files = new Map(result.base.files.map(f => [f.path, f]));
    for (const s of result.semantics.facts.sources) {
      const file = files.get(s.path);
      if (file && (file.hash !== s.sha256 || file.bytes !== s.bytes)) fail("$.semantics.sources", "semantic source disagrees with compatibility file identity");
    }
  }
  return result;
}
