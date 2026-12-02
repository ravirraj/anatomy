import { LANGUAGE_IDS } from "../ir/languages.ts";
import { validateId } from "./identity.ts";
import { canonicalJson, fail, hash, portableIdentity, repositoryPath, safeInteger, type SafetyLimits } from "./safety.ts";
import { CAPABILITIES, type SemanticFactsV1, type SemanticSection } from "./types.ts";

export type Decoder<T = unknown> = (value: unknown, at: string) => T;
export const text: Decoder<string> = (v, p) => typeof v === "string" ? v : fail(p, "expected string");
const nonempty: Decoder<string> = (v, p) => { const s = text(v, p); return s.length ? s : fail(p, "expected nonempty string"); };
const portable: Decoder<string> = (v, p) => portableIdentity(nonempty(v, p), p);
const bool: Decoder<boolean> = (v, p) => typeof v === "boolean" ? v : fail(p, "expected boolean");
const integer: Decoder<number> = (v, p) => safeInteger(v, p);
const one = (...values: readonly (string | number)[]): Decoder => (v, p) => values.includes(v as string | number) ? v : fail(p, "unknown vocabulary/version");
const nullable = (decode: Decoder): Decoder => (v, p) => v === null ? null : decode(v, p);
export const array = (decode: Decoder): Decoder => (v, p) => Array.isArray(v) ? v.map((item, i) => decode(item, `${p}[${i}]`)) : fail(p, "expected array");
export function shape<T = unknown>(fields: Record<string, Decoder>, optional: readonly string[] = []): Decoder<T> {
  return (v, p) => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) fail(p, "expected record");
    const o = v as Record<string, unknown>, out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) if (!Object.hasOwn(fields, k)) fail(`${p}.${k}`, "unknown field");
    for (const [k, decode] of Object.entries(fields)) {
      if (!Object.hasOwn(o, k)) { if (optional.includes(k)) continue; fail(`${p}.${k}`, "missing field"); }
      out[k] = decode(o[k], `${p}.${k}`);
    }
    return out as T;
  };
}
const tagged = (key: string, cases: Record<string, Decoder>): Decoder => (v, p) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail(p, "expected tagged record");
  const tag = (v as Record<string, unknown>)[key];
  if (typeof tag !== "string" || !Object.hasOwn(cases, tag)) fail(`${p}.${key}`, "unknown discriminator");
  return cases[tag](v, p);
};
const id = (kind: Parameters<typeof validateId>[1]): Decoder => (v, p) => validateId(v, kind, p);
const sourceId = id("source"), contextId = id("context"), containerId = id("container"), declarationId = id("declaration"), signatureId = id("signature"), occurrenceId = id("occurrence");
const factId: Decoder = (v, p) => {
  for (const kind of ["container", "declaration", "occurrence", "relation"] as const) if (typeof v === "string" && v.startsWith(`${kind}_`)) return validateId(v, kind, p);
  return fail(p, "expected fact identity");
};
const position = shape({ line: (v, p) => safeInteger(v, p, 1), column: integer });
const span = shape({ source: sourceId, startByte: integer, endByte: integer, start: position, end: position });
const reason = one("not-found", "insufficient-information", "dependency-unavailable", "invalid-input", "unsupported", "not-indexed", "budget", "not-requested");
const resolution = tagged("status", {
  resolved: shape({ status: one("resolved"), target: declarationId }),
  ambiguous: shape({ status: one("ambiguous"), candidates: array(declarationId), candidatesComplete: bool }),
  dynamic: shape({ status: one("dynamic"), reason: nonempty }),
  unresolved: shape({ status: one("unresolved"), reason }), unavailable: shape({ status: one("unavailable"), reason }),
});
const evidence = shape({ kind: one("syntax", "binding", "type-check", "derived"), rule: nonempty, spans: array(span), premises: array(factId) });

export function metadataDecoder(budget: SafetyLimits): Decoder {
  return (v, p) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) fail(p, "expected namespaced metadata");
    for (const [namespace, fields] of Object.entries(v)) {
      if (!/^[a-z][a-z0-9-]*$/.test(namespace) || !fields || typeof fields !== "object" || Array.isArray(fields)) fail(p, "invalid metadata namespace/record");
    }
    return JSON.parse(canonicalJson(v, { ...budget, maxDepth: budget.metadataDepth, maxBytes: budget.metadataBytes }));
  };
}
export function factsDecoder(budget: SafetyLimits): Decoder<SemanticFactsV1> {
  const details = metadataDecoder(budget);
  const typeUse = shape({ text, origin: one("written", "inferred"), span: nullable(span), key: nullable(nonempty), names: array(shape({ spelling: text, resolution })), details }, ["key", "details"]);
  const signature = shape({
    id: signatureId, span: nullable(span), typeParameters: array(declarationId), parameters: array(declarationId),
    receiver: nullable(shape({ parameter: nullable(declarationId), type: typeUse, mode: one("explicit", "implicit") })),
    returns: array(shape({ declaration: nullable(declarationId), type: typeUse })),
  });
  const declaration = shape({
    id: declarationId, context: contextId, container: containerId, owner: nullable(declarationId),
    kind: one("function", "method", "constructor", "class", "record", "interface", "type-alias", "type-definition", "field", "property", "constant", "variable", "parameter", "type-parameter", "enum", "enum-member", "namespace", "module"),
    name: nullable(text), exported: nullable(bool), visibility: one("public", "protected", "private", "package", "unspecified"),
    origin: tagged("kind", {
      repository: shape({ kind: one("repository"), sites: array(shape({ extent: span, name: nullable(span), role: one("declaration", "definition") })) }),
      external: shape({ kind: one("external"), nativeKey: portable }),
      synthetic: shape({ kind: one("synthetic"), rule: nonempty, basedOn: array(declarationId) }),
    }), type: nullable(typeUse), signatures: array(signature), documentation: nullable(text), details,
  }, ["details"]);
  const occurrence = { id: occurrenceId, context: contextId, span, enclosingDeclaration: nullable(declarationId), evidence };
  const runtime = tagged("status", {
    "not-analyzed": shape({ status: one("not-analyzed") }), unknown: shape({ status: one("unknown"), reason: nonempty }),
    set: shape({ status: one("set"), targets: array(declarationId), exhaustive: bool, evidence }),
  });
  const relation = { id: id("relation"), context: contextId, evidence, details };
  const relations = tagged("kind", Object.fromEntries([
    ["imports", shape({ ...relation, kind: one("imports"), from: containerId, to: containerId, span }, ["details"])],
    ...["embeds", "extends", "overrides", "type-alias-of"].map(k => [k, shape({ ...relation, kind: one(k), from: declarationId, to: declarationId }, ["details"])]),
    ["implements", shape({ ...relation, kind: one("implements"), from: declarationId, to: declarationId, subjectType: typeUse, mode: one("runtime-contract", "type-constraint") }, ["details"])],
  ]));
  const capability = shape({ status: one("complete", "partial", "unavailable", "not-requested"), emitted: integer, omitted: nullable(integer), reasons: array(nonempty) });
  return shape<SemanticFactsV1>({
    semanticVersion: one(1),
    sources: array(shape({ id: sourceId, path: (v, p) => repositoryPath(text(v, p), p), sha256: hash, bytes: integer, generated: bool })),
    contexts: array(shape({
      id: contextId, repositoryKey: portable, revision: portable, language: one(...LANGUAGE_IDS),
      analyzer: shape({ name: portable, version: portable, factRulesVersion: portable }),
      toolchain: nullable(shape({ name: portable, version: portable })), languageVersion: nullable(portable),
      target: shape({ os: nullable(portable), architecture: nullable(portable) }), inputManifestHash: hash,
      dependencyResolutionHash: hash, workspaceSelectionHash: hash, environmentFingerprint: hash,
      tests: one("excluded", "included"), generatedPolicy: one("include-existing", "exclude"), options: details,
    })),
    containers: array(shape({
      id: containerId, context: contextId, kind: one("distribution", "package", "module", "namespace", "translation-unit", "builtin"), name: text, nativeKey: portable,
      parent: nullable(containerId), declaration: nullable(declarationId), details,
      origin: tagged("kind", {
        repository: shape({ kind: one("repository"), roots: array((v, p) => repositoryPath(text(v, p), p, true)) }),
        external: shape({ kind: one("external"), coordinate: portable, version: nullable(portable), fingerprint: nullable(hash) }),
      }),
    }, ["details"])),
    memberships: array(shape({ context: contextId, source: sourceId, container: containerId, role: one("source", "included-source") })),
    declarations: array(declaration),
    occurrences: array(tagged("kind", {
      reference: shape({ ...occurrence, kind: one("reference"), role: one("read", "write", "read-write", "type", "name"), spelling: text, resolution }),
      call: shape({ ...occurrence, kind: one("call"), calleeSpan: span, calleeReference: nullable(occurrenceId), form: one("function", "method", "constructor", "unknown"),
        dispatch: one("direct", "virtual", "interface", "function-value", "dynamic", "unknown"), staticTarget: resolution,
        selectedSignature: nullable(signatureId), runtimeTargets: runtime, typeArguments: array(typeUse) }),
    })),
    relations: array(relations),
    assessments: array(shape({ context: contextId, container: nullable(containerId),
      files: array(shape({ source: sourceId, selection: one("included", "excluded-build", "excluded-policy"), syntax: one("parsed", "syntax-error", "unavailable", "not-requested"), reason: nullable(text) })),
      semantics: one("complete", "complete-with-errors", "partial", "unavailable", "not-requested"),
      capabilities: shape(Object.fromEntries(CAPABILITIES.map(k => [k, capability]))), diagnostics: array(id("diagnostic")),
    })),
    diagnostics: array(shape({ id: id("diagnostic"), context: contextId, phase: one("configuration", "loading", "syntax", "types", "extraction"), severity: one("info", "warning", "error"), code: nonempty, message: text, span: nullable(span) })),
  });
}
export function sectionDecoder(budget: SafetyLimits): Decoder<SemanticSection> {
  return tagged("status", {
    absent: shape({ status: one("absent"), reason: one("not-requested", "legacy-unrecorded") }),
    present: shape({ status: one("present"), facts: factsDecoder(budget) }),
  }) as Decoder<SemanticSection>;
}
