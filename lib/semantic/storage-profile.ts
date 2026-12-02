import { validateAnalysisEnvelope, validateSemanticFacts, type ValidationOptions } from "./contract.ts";
import { createAnalysisEnvelope } from "./envelope.ts";
import { canonicalJson, assertJson, fail, hash, limits } from "./safety.ts";
import { decodeJ, encodeJ, decodeOptional, decodeStorageValue, encodeOptional, encodeStorageValue, exactRecord, type NumericPolicy, type OptionalValue, type StoredValue } from "./storage-codec.ts";
import type { AnalysisEnvelopeV1, SemanticFactsV1, TypeUse, Span, Signature, Evidence, ReferenceOccurrence, CallOccurrence, SemanticRelation, CapabilityState, AnalysisContext } from "./types.ts";
import type { ParseResult, ParsedSymbol } from "../parser/types.ts";

export const STORAGE_PROFILE_VERSION = 1;
export type PublicationScope = Readonly<{ organizationId: string; analysisId: string; publicationId: string }>;
export const SEMANTIC_NUMBERS: NumericPolicy = Object.freeze(Object.fromEntries(
  ["bytes", "startByte", "endByte", "line", "column", "emitted", "omitted"].map(k => [k, "integer" as const]),
));
const compatibilityNumericNames = ["schemaVersion", "lines", "bytes", "fanIn", "fanOut", "line", "endLine", "importedBy", "found", "parsed", "skipped", "seen", "internal", "external", "excluded", "unresolved", "package", "builtin", "outside-root", "total", "resolved", "non-code-file", "declaration-file", "target-skipped", "in-excluded-directory", "non-literal-dynamic-import", "non-literal-require", "file-not-found", "directory-without-index", "alias-target-not-found", "workspace-package-not-linked", "subpath-import-not-found"];
export const COMPATIBILITY_NUMBERS: NumericPolicy = Object.freeze(Object.fromEntries(compatibilityNumericNames.map(k => [k, "integer" as const])));

export const SEMANTIC_COLLECTIONS = ["sources", "contexts", "containers", "memberships", "declarations", "occurrences", "relations", "assessments", "diagnostics"] as const;
export type SemanticCollection = typeof SEMANTIC_COLLECTIONS[number];
export type CollectionProfile = Readonly<{
  table: string; scope: "publication" | "context"; key: string; order: string;
  dependencies: readonly string[];
}>;
// Logical relational decomposition. Nested column-value proofs below are NOT
// SQL payloads: spans/types/resolutions/evidence are split by this catalog in
// the future writer. Keeping that lowering out of this batch avoids inventing
// a SQL schema before 4B.5.2. Ordinals are internal, never semantic identities.
export const RELATIONAL_PROFILE = {
  sources: { table: "semantic_sources", scope: "publication", key: "id", order: "input ordinal", dependencies: [] },
  contexts: { table: "semantic_contexts", scope: "publication", key: "id", order: "input ordinal", dependencies: [] },
  containers: { table: "semantic_containers", scope: "context", key: "id", order: "input ordinal", dependencies: ["contexts", "containers", "declarations"] },
  memberships: { table: "semantic_memberships", scope: "context", key: "context/source/container/role", order: "input ordinal", dependencies: ["contexts", "sources", "containers"] },
  declarations: { table: "semantic_declarations", scope: "context", key: "id", order: "input ordinal", dependencies: ["containers", "declarations", "typeUses"] },
  sites: { table: "semantic_declaration_sites", scope: "context", key: "declaration/ordinal", order: "site ordinal", dependencies: ["declarations", "spans"] },
  signatures: { table: "semantic_signatures", scope: "context", key: "id", order: "signature ordinal within declaration", dependencies: ["declarations", "spans", "typeUses"] },
  signatureParameters: { table: "semantic_signature_parameters", scope: "context", key: "signature/listKind/ordinal", order: "parameter and type-parameter order", dependencies: ["signatures", "declarations"] },
  signatureReturns: { table: "semantic_signature_returns", scope: "context", key: "signature/ordinal", order: "return order", dependencies: ["signatures", "declarations", "typeUses"] },
  typeUses: { table: "semantic_type_uses", scope: "context", key: "deterministic traversal ordinal", order: "embedded slot order", dependencies: ["contexts", "spans"] },
  typeNames: { table: "semantic_type_names", scope: "context", key: "typeUse/ordinal", order: "name order", dependencies: ["typeUses", "resolutions"] },
  resolutions: { table: "semantic_resolutions", scope: "context", key: "deterministic traversal ordinal", order: "owner slot", dependencies: ["contexts"] },
  resolutionTargets: { table: "semantic_resolution_targets", scope: "context", key: "resolution/declaration", order: "candidate ordinal retained for exact reconstruction", dependencies: ["resolutions", "declarations"] },
  spans: { table: "semantic_spans", scope: "publication", key: "deterministic traversal ordinal", order: "owner slot", dependencies: ["sources"] },
  occurrences: { table: "semantic_occurrences", scope: "context", key: "id", order: "input ordinal; do not collapse calls", dependencies: ["spans", "declarations", "occurrences", "signatures", "resolutions", "evidence"] },
  occurrenceTargets: { table: "semantic_occurrence_targets", scope: "context", key: "occurrence/declaration", order: "runtime-target ordinal retained", dependencies: ["occurrences", "declarations"] },
  typeArguments: { table: "semantic_occurrence_type_arguments", scope: "context", key: "occurrence/ordinal", order: "type-argument order", dependencies: ["occurrences", "typeUses"] },
  evidence: { table: "semantic_evidence", scope: "context", key: "deterministic traversal ordinal", order: "occurrence/relation/runtime slot", dependencies: ["contexts"] },
  evidenceSpans: { table: "semantic_evidence_spans", scope: "context", key: "evidence/ordinal", order: "span ordinal", dependencies: ["evidence", "spans"] },
  evidencePremises: { table: "semantic_evidence_premises", scope: "context", key: "evidence/ordinal", order: "premise ordinal", dependencies: ["evidence", "containers", "declarations", "occurrences", "relations"] },
  relations: { table: "semantic_relations", scope: "context", key: "id", order: "input ordinal", dependencies: ["containers", "declarations", "typeUses", "spans", "evidence"] },
  roots: { table: "semantic_container_roots", scope: "context", key: "container/ordinal", order: "root ordinal", dependencies: ["containers"] },
  syntheticBases: { table: "semantic_synthetic_bases", scope: "context", key: "declaration/basis", order: "basis ordinal retained", dependencies: ["declarations"] },
  assessments: { table: "semantic_assessments", scope: "context", key: "SHA-256 of canonical context/container/sorted source IDs in SQL; proof records retain the tuple", order: "input ordinal", dependencies: ["contexts", "containers"] },
  assessmentFiles: { table: "semantic_assessment_files", scope: "context", key: "unit/source", order: "file ordinal", dependencies: ["assessments", "sources"] },
  capabilities: { table: "semantic_assessment_capabilities", scope: "context", key: "unit/capability", order: "named capability", dependencies: ["assessments"] },
  capabilityReasons: { table: "semantic_capability_reasons", scope: "context", key: "unit/capability/reason", order: "reason ordinal retained", dependencies: ["capabilities"] },
  diagnostics: { table: "semantic_diagnostics", scope: "context", key: "id", order: "input ordinal", dependencies: ["contexts", "spans"] },
  assessmentDiagnostics: { table: "semantic_assessment_diagnostics", scope: "context", key: "unit/diagnostic", order: "diagnostic ordinal retained", dependencies: ["assessments", "diagnostics"] },
  incompleteTargets: { table: "semantic_incomplete_targets", scope: "context", key: "occurrence", order: "identity order", dependencies: ["occurrences"] },
} as const satisfies Record<string, CollectionProfile>;

// Every contract field has a treatment. "embedded" means recursively apply
// the named contract's fields; unions remain validated by the existing DTO
// validator, not a second vocabulary maintained by this storage layer.
type Treatment = "id" | "reference" | "J" | "M" | "number" | "literal" | "embedded" | "children" | "optional-J" | "optional-M" | "transient";
type Fields<T> = { readonly [K in keyof T]-?: Treatment };
export const FIELD_PROFILE = {
  envelope: { format: "literal", formatVersion: "literal", base: "embedded", semantics: "embedded" } satisfies Fields<AnalysisEnvelopeV1>,
  facts: { semanticVersion: "literal", sources: "children", contexts: "children", containers: "children", memberships: "children", declarations: "children", occurrences: "children", relations: "children", assessments: "children", diagnostics: "children" } satisfies Fields<SemanticFactsV1>,
  source: { id: "id", path: "J", sha256: "literal", bytes: "number", generated: "literal" } satisfies Fields<SemanticFactsV1["sources"][number]>,
  context: { id: "id", repositoryKey: "J", revision: "J", language: "literal", analyzer: "embedded", toolchain: "embedded", languageVersion: "J", target: "embedded", inputManifestHash: "literal", dependencyResolutionHash: "literal", workspaceSelectionHash: "literal", environmentFingerprint: "literal", tests: "literal", generatedPolicy: "literal", options: "M" } satisfies Fields<SemanticFactsV1["contexts"][number]>,
  container: { id: "id", context: "reference", kind: "literal", name: "J", nativeKey: "J", parent: "reference", declaration: "reference", origin: "embedded", details: "optional-M" } satisfies Fields<SemanticFactsV1["containers"][number]>,
  membership: { context: "reference", source: "reference", container: "reference", role: "literal" } satisfies Fields<SemanticFactsV1["memberships"][number]>,
  declaration: { id: "id", context: "reference", container: "reference", owner: "reference", kind: "literal", name: "J", exported: "literal", visibility: "literal", origin: "embedded", type: "embedded", signatures: "children", documentation: "J", details: "optional-M" } satisfies Fields<SemanticFactsV1["declarations"][number]>,
  assessment: { context: "reference", container: "reference", files: "children", semantics: "literal", capabilities: "children", diagnostics: "children" } satisfies Fields<SemanticFactsV1["assessments"][number]>,
  diagnostic: { id: "id", context: "reference", phase: "literal", severity: "literal", code: "J", message: "J", span: "embedded" } satisfies Fields<SemanticFactsV1["diagnostics"][number]>,
  span: { source: "reference", startByte: "number", endByte: "number", start: "embedded", end: "embedded" } satisfies Fields<Span>,
  position: { line: "number", column: "number" } satisfies Fields<Span["start"]>,
  analyzer: { name: "J", version: "J", factRulesVersion: "J" } satisfies Fields<AnalysisContext["analyzer"]>,
  toolchain: { name: "J", version: "J" } satisfies Fields<NonNullable<AnalysisContext["toolchain"]>>,
  target: { os: "J", architecture: "J" } satisfies Fields<AnalysisContext["target"]>,
  repositoryContainer: { kind: "literal", roots: "children" },
  externalContainer: { kind: "literal", coordinate: "J", version: "J", fingerprint: "literal" },
  repositoryDeclaration: { kind: "literal", sites: "children" },
  externalDeclaration: { kind: "literal", nativeKey: "J" },
  syntheticDeclaration: { kind: "literal", rule: "J", basedOn: "children" },
  site: { extent: "embedded", name: "embedded", role: "literal" },
  signature: { id: "id", span: "embedded", typeParameters: "children", parameters: "children", receiver: "embedded", returns: "children" } satisfies Fields<Signature>,
  receiver: { parameter: "reference", type: "embedded", mode: "literal" } satisfies Fields<NonNullable<Signature["receiver"]>>,
  returns: { declaration: "reference", type: "embedded" } satisfies Fields<Signature["returns"][number]>,
  typeUse: { text: "J", origin: "literal", span: "embedded", key: "optional-J", names: "children", details: "optional-M" } satisfies Fields<TypeUse>,
  typeName: { spelling: "J", resolution: "embedded" } satisfies Fields<TypeUse["names"][number]>,
  resolved: { status: "literal", target: "reference" },
  ambiguous: { status: "literal", candidates: "children", candidatesComplete: "literal" },
  unavailableOrDynamic: { status: "literal", reason: "J" },
  reference: { id: "id", context: "reference", span: "embedded", enclosingDeclaration: "reference", evidence: "embedded", kind: "literal", role: "literal", spelling: "J", resolution: "embedded" } satisfies Fields<ReferenceOccurrence>,
  call: { id: "id", context: "reference", span: "embedded", enclosingDeclaration: "reference", evidence: "embedded", kind: "literal", calleeSpan: "embedded", calleeReference: "reference", form: "literal", dispatch: "literal", staticTarget: "embedded", selectedSignature: "reference", runtimeTargets: "embedded", typeArguments: "children" } satisfies Fields<CallOccurrence>,
  runtimeNotAnalyzed: { status: "literal" }, runtimeUnknown: { status: "literal", reason: "J" },
  runtimeSet: { status: "literal", targets: "children", exhaustive: "literal", evidence: "embedded" },
  evidence: { kind: "literal", rule: "J", spans: "children", premises: "children" } satisfies Fields<Evidence>,
  importRelation: { id: "id", context: "reference", evidence: "embedded", details: "optional-M", kind: "literal", from: "reference", to: "reference", span: "embedded" } satisfies Fields<Extract<SemanticRelation, { kind: "imports" }>>,
  declarationRelation: { id: "id", context: "reference", evidence: "embedded", details: "optional-M", kind: "literal", from: "reference", to: "reference" },
  implementsRelation: { id: "id", context: "reference", evidence: "embedded", details: "optional-M", kind: "literal", from: "reference", to: "reference", subjectType: "embedded", mode: "literal" } satisfies Fields<Extract<SemanticRelation, { kind: "implements" }>>,
  assessmentFile: { source: "reference", selection: "literal", syntax: "literal", reason: "J" } satisfies Fields<SemanticFactsV1["assessments"][number]["files"][number]>,
  capability: { status: "literal", emitted: "number", omitted: "number", reasons: "children" } satisfies Fields<CapabilityState>,
  presentSemantics: { status: "literal", facts: "embedded" }, absentSemantics: { status: "literal", reason: "literal" },
  base: { schemaVersion: "literal", root: "J", projects: "children", files: "children", edges: "children", routes: "children", symbols: "children", manifests: "children", dependencies: "children", configReferences: "children", envDeclarations: "children", entryPoints: "children", coverage: "embedded", configs: "children", nonCodeCandidates: "transient" } satisfies Fields<ParseResult>,
  file: { path: "J", module: "J", lines: "number", bytes: "number", hash: "literal", fanIn: "number", fanOut: "number", reachedBy: "J", role: "literal", exports: "children" } satisfies Fields<ParseResult["files"][number]>,
  project: { path: "J", adapter: "J" } satisfies Fields<ParseResult["projects"][number]>,
  edge: { source: "reference", target: "reference", kind: "literal", typeOnly: "literal", specifier: "J", line: "number" } satisfies Fields<ParseResult["edges"][number]>,
  route: { file: "reference", method: "J", pattern: "J", line: "number" } satisfies Fields<ParseResult["routes"][number]>,
  symbol: { file: "reference", name: "J", kind: "literal", line: "number", endLine: "number", exported: "literal", exportKind: "literal", parameters: "children", returnType: "optional-J", signature: "optional-J", documentation: "optional-J", isPublicApi: "literal" } satisfies Fields<ParsedSymbol>,
  parameter: { name: "J", type: "J" },
  manifest: { path: "J", dir: "J", project: "J", ecosystem: "literal", name: "J", workspaces: "children", scripts: "children", problems: "children" } satisfies Fields<ParseResult["manifests"][number]>,
  script: { name: "J", command: "J" },
  dependency: { name: "J", version: "J", kind: "literal", manifest: "reference", dir: "J", project: "J", importedBy: "number" } satisfies Fields<ParseResult["dependencies"][number]>,
  configReference: { file: "J", variable: "J", line: "number", kind: "literal", detail: "optional-J" } satisfies Fields<ParseResult["configReferences"][number]>,
  entryPoint: { path: "J", kind: "literal", source: "J", manifest: "J", detail: "optional-J", resolved: "literal", unresolvedReason: "literal", via: "children" } satisfies Fields<ParseResult["entryPoints"][number]>,
  config: { path: "J", errors: "children" } satisfies Fields<ParseResult["configs"][number]>,
  envDeclaration: { path: "J", keys: "children" } satisfies Fields<ParseResult["envDeclarations"][number]>,
  coverage: { files: "embedded", imports: "embedded", routes: "embedded", calls: "embedded" } satisfies Fields<ParseResult["coverage"]>,
  fileCoverage: { found: "number", parsed: "number", skipped: "number", skippedFiles: "children", excludedDirectories: "children" } satisfies Fields<ParseResult["coverage"]["files"]>,
  importCoverage: { total: "embedded", byKind: "embedded", external: "embedded", excluded: "embedded", unresolvedByReason: "embedded", unresolved: "children" } satisfies Fields<ParseResult["coverage"]["imports"]>,
  statusCounts: { seen: "number", internal: "number", external: "number", excluded: "number", unresolved: "number" },
  routeCoverage: { omitted: "children", withheld: "children" } satisfies Fields<ParseResult["coverage"]["routes"]>,
  callCoverage: { total: "number", resolved: "number", unresolved: "number", unresolvedCalls: "children" } satisfies Fields<ParseResult["coverage"]["calls"]>,
  skippedFile: { path: "J", reason: "literal", detail: "J" }, excludedDirectory: { path: "J", reason: "J" },
  unresolvedImport: { from: "J", specifier: "J", kind: "literal", line: "number", reason: "literal", detail: "J" },
  unresolvedCall: { from: "J", callee: "J", line: "number", reason: "J" },
  omittedRoute: { file: "J", line: "number", reason: "J" }, withheldRoute: { project: "J", reason: "J" },
} as const;

// Current SQL provenance, not a claim that those columns already accept J/M.
// 4B.5.2 must preserve raw legacy reader columns and approve separate encoded
// storage/residuals where PostgreSQL text/JSONB cannot round-trip DTO values.
type SqlFields<T> = { readonly [K in keyof T]-?: string };
export const COMPATIBILITY_FIELD_MAP = {
  base: { schemaVersion: "analyses.schema_version", root: "supplement.root", projects: "analyses.detected_projects", files: "files + convention file_roles", edges: "edges + file paths", routes: "routes + file paths", symbols: "symbols + supplement.publicApi", manifests: "manifests", dependencies: "dependencies + supplement.dependencyProjects", configReferences: "config_references", envDeclarations: "supplement.envDeclarations", entryPoints: "entry_points", coverage: "analyses.coverage + skipped files", configs: "supplement.configs", nonCodeCandidates: "explicit rejection/projection only" } satisfies SqlFields<ParseResult>,
  file: { path: "path", module: "module", lines: "lines", bytes: "bytes", hash: "hash", fanIn: "fan_in", fanOut: "fan_out", reachedBy: "reached_by", role: "file_roles.role only when source=convention", exports: "exports" } satisfies SqlFields<ParseResult["files"][number]>,
  edge: { source: "source_file_id -> files.path", target: "target_file_id -> files.path", kind: "kind", typeOnly: "type_only", specifier: "specifier", line: "line" } satisfies SqlFields<ParseResult["edges"][number]>,
  route: { file: "file_id -> files.path", method: "method", pattern: "path", line: "line" } satisfies SqlFields<ParseResult["routes"][number]>,
  symbol: { file: "file_id -> files.path", name: "name", kind: "kind", line: "line", endLine: "end_line", exported: "exported", exportKind: "export_kind", parameters: "parameters", returnType: "return_type", signature: "signature", documentation: "documentation", isPublicApi: "supplement.publicApi by input ordinal" } satisfies SqlFields<ParsedSymbol>,
  manifest: { path: "path", dir: "dir", project: "project", ecosystem: "ecosystem", name: "name", workspaces: "workspaces", scripts: "scripts", problems: "problems" } satisfies SqlFields<ParseResult["manifests"][number]>,
  dependency: { name: "name", version: "version", kind: "kind", manifest: "manifest_path", dir: "dir", project: "supplement.dependencyProjects by input ordinal; never infer", importedBy: "imported_by" } satisfies SqlFields<ParseResult["dependencies"][number]>,
  configReference: { file: "file_path", variable: "variable", line: "line", kind: "kind", detail: "detail + optional presence" } satisfies SqlFields<ParseResult["configReferences"][number]>,
  entryPoint: { path: "path", kind: "kind", source: "source", manifest: "manifest_path", detail: "detail + optional presence", resolved: "resolved", unresolvedReason: "unresolved_reason + optional presence", via: "via + absent/empty presence" } satisfies SqlFields<ParseResult["entryPoints"][number]>,
  structure: "input_ordinal per collection; supplement.layout restores object keys/presence; numeric columns restore signed zero; model roles/content status are not ParseResult facts",
} as const;

export const COMPATIBILITY_PUBLICATION_PROFILE = Object.freeze({
  ownership: ["organizationId", "analysisId", "publicationId"] as const,
  concurrency: "multiple publication attempts may coexist per analysis; only the active sealed publication is readable",
  uniqueness: {
    files: ["analysis_id", "publication_key", "path"],
    edges: ["analysis_id", "publication_key", "source_file_id", "target_file_id", "kind"],
    routes: ["analysis_id", "publication_key", "file_id", "method", "path"],
    manifests: ["analysis_id", "publication_key", "path"],
    fileRoles: ["file_id"],
  },
  publicationKey: "publication_id or the reserved all-zero UUID for legacy NULL; checked equality, never a semantic identity",
  currentConstraints: ["files(analysis_id,path)", "edges(analysis_id,source_file_id,target_file_id,kind)", "routes(analysis_id,file_id,method,path)", "manifests(analysis_id,path)", "analyses(project_id)"],
  requiredLater: ["nullable publication_id and input_ordinal on compatibility rows", "same-analysis publication foreign keys", "publication-aware visibility and fenced write guards", "supplement storage and immutable sealed metadata", "additional ordinal columns for subordinate unordered sets when exact DTO order is retained"],
  transactionsRequired: ["claim/supersede/hide previous result", "chunk write and receipt", "freeze", "validate and atomically seal with analysis completion", "cancel/fail without exposing partial rows"],
  failure: "failed/cancelled/staging are not successful results; codecs enforce no lifecycle guarantees",
});

/** SQL uniqueness equivalence proof; publication_key makes NULL legacy scope
 * explicit for composite foreign keys, whose MATCH SIMPLE otherwise skips NULL. */
export function compatibilityUniqueKey(analysisId: string, publicationId: string | null, values: readonly string[]): string {
  if (publicationId === "00000000-0000-0000-0000-000000000000") fail("$publication", "reserved legacy publication key");
  return canonicalJson([analysisId, publicationId ?? "00000000-0000-0000-0000-000000000000", ...values]);
}

function scope(value: unknown): PublicationScope {
  assertJson(value); const r = exactRecord(value, ["organizationId", "analysisId", "publicationId"]);
  for (const k of ["organizationId", "analysisId", "publicationId"]) if (typeof r[k] !== "string" || !r[k].length || !r[k].isWellFormed() || /[\x00-\x1f]/.test(r[k])) fail("$scope", "invalid publication ownership");
  return { organizationId: r.organizationId as string, analysisId: r.analysisId as string, publicationId: r.publicationId as string };
}
function sameScope(actual: unknown, expected: PublicationScope) {
  if (canonicalJson(scope(actual)) !== canonicalJson(scope(expected))) fail("$scope", "publication ownership mismatch");
}
export type StorageRow = { key: string; ordinal: number; contextId: string | null; value: StoredValue };
export type SemanticStorage = { storageVersion: 1; owner: PublicationScope; collections: { name: SemanticCollection; rows: StorageRow[] }[] };
function rowKey(name: SemanticCollection, row: Record<string, unknown>): string {
  if (typeof row.id === "string") return row.id;
  if (name === "memberships") return canonicalJson([row.context, row.source, row.container, row.role]);
  if (!Array.isArray(row.files) || row.files.some(x => !x || typeof x !== "object" || typeof x.source !== "string")) fail("$row", "invalid assessment sources");
  return canonicalJson([row.context, row.container, row.files.map(x => x.source).sort()]);
}
function ordinal(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) fail("$ordinal", "invalid internal ordinal"); return value;
}
export function encodeSemanticStorage(input: unknown, owner: PublicationScope, options: ValidationOptions = {}): SemanticStorage {
  const facts = validateSemanticFacts(input, options);
  return { storageVersion: 1, owner: scope(owner), collections: SEMANTIC_COLLECTIONS.map(name => ({ name,
    rows: facts[name].map((value, i) => {
      const r = value as unknown as Record<string, unknown>;
      return { key: rowKey(name, r), ordinal: i, contextId: name === "contexts" ? String(r.id) : typeof r.context === "string" ? r.context : null,
        value: encodeStorageValue(value, SEMANTIC_NUMBERS, options.limits, true) };
    }).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  })) };
}
export function decodeSemanticStorage(input: unknown, owner: PublicationScope, options: ValidationOptions = {}): SemanticFactsV1 {
  assertJson(input, limits(options.limits)); const doc = exactRecord(input, ["storageVersion", "owner", "collections"]);
  if (doc.storageVersion !== STORAGE_PROFILE_VERSION) fail("$storageVersion", "unsupported storage version"); sameScope(doc.owner, owner);
  if (!Array.isArray(doc.collections)) fail("$collections", "expected collections");
  const facts: Record<string, unknown> = { semanticVersion: 1 }, seen = new Set<string>();
  for (const raw of doc.collections) {
    const c = exactRecord(raw, ["name", "rows"]);
    if (typeof c.name !== "string" || !SEMANTIC_COLLECTIONS.includes(c.name as SemanticCollection) || seen.has(c.name) || !Array.isArray(c.rows)) fail("$collections", "unknown or duplicate collection");
    seen.add(c.name); const keys = new Set<string>(), positions = new Set<number>();
    const rows = c.rows.map(rawRow => {
      const r = exactRecord(rawRow, ["key", "ordinal", "contextId", "value"]), pos = ordinal(r.ordinal);
      if (typeof r.key !== "string" || keys.has(r.key) || positions.has(pos)) fail("$rows", "duplicate collection key or ordinal"); keys.add(r.key); positions.add(pos);
      const value = decodeStorageValue(r.value, SEMANTIC_NUMBERS, options.limits, true);
      if (!value || typeof value !== "object" || Array.isArray(value)) fail("$row", "expected DTO record");
      const v = value as Record<string, unknown>;
      const context = c.name === "contexts" ? v.id : typeof v.context === "string" ? v.context : null;
      if (r.key !== rowKey(c.name as SemanticCollection, v) || r.contextId !== context) fail("$row", "identity or context mismatch");
      return { pos, value };
    }).sort((a, b) => a.pos - b.pos);
    if (rows.some((r, i) => r.pos !== i)) fail("$rows", "missing ordinal"); facts[c.name] = rows.map(r => r.value);
  }
  if (seen.size !== SEMANTIC_COLLECTIONS.length) fail("$collections", "missing collection");
  return validateSemanticFacts(facts, options);
}

export function requireDurableEnvelope(input: unknown, options: ValidationOptions = {}, ownership: "detached" | "exclusive" = "detached"): AnalysisEnvelopeV1 {
  if (ownership === "exclusive") {
    const checked = validateAnalysisEnvelope(input, options);
    const original = input as AnalysisEnvelopeV1;
    if (canonicalJson(original.base, limits(options.limits)) !== canonicalJson(checked.base, limits(options.limits))) fail("$.base", "legacy validation would change the compatibility projection");
    if (Object.hasOwn(original.base, "nonCodeCandidates")) fail("$.base.nonCodeCandidates", "transient candidates require explicit durable projection, including an empty list");
    // Only the independent read-back caller owns this freshly reconstructed
    // graph exclusively. Validation is identical; no detached copy is needed.
    return original;
  }
  validateAnalysisEnvelope(input, options);
  const original = input as AnalysisEnvelopeV1;
  const e = createAnalysisEnvelope(original.base, original.semantics, options);
  if (Object.hasOwn(e.base, "nonCodeCandidates")) fail("$.base.nonCodeCandidates", "transient candidates require explicit durable projection, including an empty list");
  return e;
}
export function projectDurableEnvelope(input: unknown, options: ValidationOptions = {}): {
  envelope: AnalysisEnvelopeV1; exclusions: { field: "base.nonCodeCandidates"; candidates: number; reason: "transient-content-and-absolute-paths" }[];
} {
  validateAnalysisEnvelope(input, options);
  const original = input as AnalysisEnvelopeV1;
  const e = createAnalysisEnvelope(original.base, original.semantics, options), present = Object.hasOwn(e.base, "nonCodeCandidates");
  const candidates = e.base.nonCodeCandidates?.length ?? 0; delete e.base.nonCodeCandidates;
  return { envelope: createAnalysisEnvelope(e.base, e.semantics, options), exclusions: present ? [{ field: "base.nonCodeCandidates", candidates, reason: "transient-content-and-absolute-paths" }] : [] };
}

export const COMPATIBILITY_COLLECTIONS = ["files", "edges", "routes", "symbols", "manifests", "dependencies", "configReferences", "entryPoints"] as const;
type CompatibilityCollection = typeof COMPATIBILITY_COLLECTIONS[number];
export type CompatibilitySupplement = {
  root: StoredValue; configs: StoredValue; envDeclarations: StoredValue;
  publicApi: OptionalValue<boolean>[];
  dependencyProjects: StoredValue[];
  // Object-key layout contains no fact values. Array order lives in ordinals.
  layout: Record<string, string[]>;
};
export type CompatibilityStorage = { owner: PublicationScope; header: StoredValue; collections: { name: CompatibilityCollection; rows: { ordinal: number; value: StoredValue }[] }[]; supplement: CompatibilitySupplement };
const pointer = (p: string, key: string) => `${p}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
function layoutOf(value: unknown): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const visit = (v: unknown, p: string) => {
    if (!v || typeof v !== "object") return;
    if (!Array.isArray(v)) result[p] = Object.keys(v);
    for (const [k, x] of Object.entries(v)) visit(x, pointer(p, k));
  }; visit(value, ""); return result;
}
type CompactLayout = {
  format: "anatomy.property-layout.v2";
  orders: string[][];
  overrides: Record<string, string[]>;
};
export function compactLayout(layout: Record<string, string[]>): CompactLayout {
  const defaults = new Map<string, string[]>();
  const overrides: Record<string, string[]> = {};
  for (const [path, order] of Object.entries(layout)) {
    const key = JSON.stringify([...order].sort());
    const current = defaults.get(key);
    if (!current) defaults.set(key, order);
    else if (JSON.stringify(current) !== JSON.stringify(order)) overrides[path] = order;
  }
  return { format: "anatomy.property-layout.v2", orders: [...defaults.values()], overrides };
}
export function restoreLayout(value: unknown, layout: Record<string, string[]> | CompactLayout): unknown {
  const seen = new Set<string>();
  const compact = Reflect.get(layout, "format") === "anatomy.property-layout.v2" ? layout as CompactLayout : null;
  const defaults = new Map<string, string[]>();
  if (compact) {
    if (Object.keys(compact).sort().join(",") !== "format,orders,overrides" ||
      !Array.isArray(compact.orders) || !compact.overrides || typeof compact.overrides !== "object" || Array.isArray(compact.overrides)) {
      fail("$layout", "invalid layout dictionary");
    }
    for (const order of compact.orders) {
      if (!Array.isArray(order) || order.some(key => typeof key !== "string") || new Set(order).size !== order.length) {
        fail("$layout", "invalid dictionary order");
      }
      const key = JSON.stringify([...order].sort());
      if (defaults.has(key)) fail("$layout", "duplicate dictionary order");
      defaults.set(key, order);
    }
  }
  const usedDefaults = new Set<string>();
  const visit = (v: unknown, p: string): unknown => {
    if (!v || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map((x, i) => visit(x, pointer(p, String(i))));
    const signature = JSON.stringify(Object.keys(v).sort());
    const override = compact && Object.hasOwn(compact.overrides, p);
    const keys = compact ? override ? compact.overrides[p] : defaults.get(signature) : (layout as Record<string, string[]>)[p];
    if (!Array.isArray(keys) || keys.some(k => typeof k !== "string") || new Set(keys).size !== keys.length || keys.length !== Object.keys(v).length || keys.some(k => !Object.hasOwn(v, k))) fail("$layout", "invalid property layout");
    if (!compact || override) seen.add(p);
    else usedDefaults.add(signature);
    const out: Record<string, unknown> = {};
    for (const k of keys) Object.defineProperty(out, k, { value: visit(Reflect.get(v, k), pointer(p, k)), enumerable: true, writable: true, configurable: true });
    return out;
  };
  const result = visit(value, "");
  if (Object.keys(compact ? compact.overrides : layout).length !== seen.size ||
    (compact && usedDefaults.size !== defaults.size)) fail("$layout", "unknown layout path or dictionary order");
  return result;
}
function uniqueCompatibility(base: ParseResult) {
  const check = (rows: readonly unknown[], key: (r: unknown) => unknown) => {
    const keys = rows.map(r => canonicalJson(key(r))); if (new Set(keys).size !== keys.length) fail("$compatibility", "duplicate current SQL uniqueness key");
  };
  check(base.files, r => (r as ParseResult["files"][number]).path);
  check(base.manifests, r => (r as ParseResult["manifests"][number]).path);
  check(base.edges, r => { const x = r as ParseResult["edges"][number]; return [x.source, x.target, x.kind]; });
  check(base.routes, r => { const x = r as ParseResult["routes"][number]; return [x.file, x.method, x.pattern]; });
}
export function encodeCompatibilityStorage(input: unknown, owner: PublicationScope, options: ValidationOptions = {}): CompatibilityStorage {
  const base = requireDurableEnvelope(input, options).base; uniqueCompatibility(base);
  const encode = (v: unknown) => encodeStorageValue(v, COMPATIBILITY_NUMBERS, options.limits);
  const header = { schemaVersion: base.schemaVersion, projects: base.projects, coverage: base.coverage };
  return { owner: scope(owner), header: encode(header), collections: COMPATIBILITY_COLLECTIONS.map(name => ({ name,
    rows: base[name].map((row, i) => {
      const value = structuredClone(row); if (name === "symbols") delete (value as ParsedSymbol).isPublicApi;
      if (name === "dependencies") Reflect.deleteProperty(value, "project");
      return { ordinal: i, value: encode(value) };
    }),
  })), supplement: { root: encode(base.root), configs: encode(base.configs), envDeclarations: encode(base.envDeclarations),
    publicApi: base.symbols.map(s => encodeOptional(s, "isPublicApi", value => {
      if (typeof value !== "boolean") fail("$isPublicApi", "expected boolean"); return value;
    })), dependencyProjects: base.dependencies.map(d => encode(d.project)), layout: layoutOf(base) } };
}
export function decodeCompatibilityStorage(input: unknown, owner: PublicationScope, options: ValidationOptions = {}): ParseResult {
  assertJson(input, limits(options.limits)); const doc = exactRecord(input, ["owner", "header", "collections", "supplement"]); sameScope(doc.owner, owner);
  const decode = (v: unknown) => decodeStorageValue(v, COMPATIBILITY_NUMBERS, options.limits);
  const header = exactRecord(decode(doc.header), ["schemaVersion", "projects", "coverage"]);
  const supplement = exactRecord(doc.supplement, ["root", "configs", "envDeclarations", "publicApi", "dependencyProjects", "layout"]);
  const base: Record<string, unknown> = { ...header, root: decode(supplement.root), configs: decode(supplement.configs), envDeclarations: decode(supplement.envDeclarations) };
  if (!Array.isArray(doc.collections)) fail("$compatibility", "expected collections"); const seen = new Set<string>();
  for (const raw of doc.collections) {
    const c = exactRecord(raw, ["name", "rows"]);
    if (typeof c.name !== "string" || !COMPATIBILITY_COLLECTIONS.includes(c.name as CompatibilityCollection) || seen.has(c.name) || !Array.isArray(c.rows)) fail("$compatibility", "unknown/duplicate collection"); seen.add(c.name);
    const rows = c.rows.map(rawRow => { const r = exactRecord(rawRow, ["ordinal", "value"]); return { ordinal: ordinal(r.ordinal), value: decode(r.value) }; }).sort((a, b) => a.ordinal - b.ordinal);
    if (rows.some((r, i) => r.ordinal !== i)) fail("$compatibility", "missing or duplicate ordinal"); base[c.name] = rows.map(r => r.value);
  }
  if (seen.size !== COMPATIBILITY_COLLECTIONS.length) fail("$compatibility", "missing collection");
  const symbols = base.symbols as Record<string, unknown>[];
  if (!Array.isArray(supplement.publicApi) || supplement.publicApi.length !== symbols.length) fail("$supplement", "symbol supplement cardinality mismatch");
  supplement.publicApi.forEach((v, i) => { const state = decodeOptional(v, x => { if (typeof x !== "boolean") fail("$isPublicApi", "expected boolean"); return x; });
    if (Object.hasOwn(symbols[i], "isPublicApi")) fail("$supplement", "public API field duplicated in compatibility rows");
    if (state.present) symbols[i].isPublicApi = state.value;
  });
  const dependencies = base.dependencies as Record<string, unknown>[];
  if (!Array.isArray(supplement.dependencyProjects) || supplement.dependencyProjects.length !== dependencies.length) fail("$supplement", "dependency supplement cardinality mismatch");
  supplement.dependencyProjects.forEach((v, i) => {
    if (Object.hasOwn(dependencies[i], "project")) fail("$supplement", "dependency project duplicated in compatibility rows");
    const project = decode(v); if (typeof project !== "string") fail("$supplement", "expected dependency project string"); dependencies[i].project = project;
  });
  if (!supplement.layout || typeof supplement.layout !== "object" || Array.isArray(supplement.layout)) fail("$layout", "expected layout");
  const result = restoreLayout(base, supplement.layout as Record<string, string[]>);
  const checked = requireDurableEnvelope(createAnalysisEnvelope(result, { status: "absent", reason: "not-requested" }, options), options).base;
  uniqueCompatibility(checked); return checked;
}

export type EnvelopeStorage = { storageVersion: 1; owner: PublicationScope; compatibility: CompatibilityStorage; semantics:
  { status: "absent"; reason: "not-requested" | "legacy-unrecorded" } | { status: "present"; records: SemanticStorage } };
export function encodeEnvelopeStorage(input: unknown, owner: PublicationScope, options: ValidationOptions = {}): EnvelopeStorage {
  const e = requireDurableEnvelope(input, options);
  return { storageVersion: 1, owner: scope(owner), compatibility: encodeCompatibilityStorage(e, owner, options), semantics: e.semantics.status === "absent" ? e.semantics : { status: "present", records: encodeSemanticStorage(e.semantics.facts, owner, options) } };
}
export function decodeEnvelopeStorage(input: unknown, owner: PublicationScope, options: ValidationOptions = {}): AnalysisEnvelopeV1 {
  assertJson(input, limits(options.limits)); const doc = exactRecord(input, ["storageVersion", "owner", "compatibility", "semantics"]);
  if (doc.storageVersion !== STORAGE_PROFILE_VERSION) fail("$storageVersion", "unsupported storage version"); sameScope(doc.owner, owner);
  const raw = doc.semantics;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("$semantics", "expected section");
  const section = Reflect.get(raw, "status") === "present" ? { status: "present" as const, facts: decodeSemanticStorage(exactRecord(raw, ["status", "records"]).records, owner, options) } : exactRecord(raw, ["status", "reason"]);
  return createAnalysisEnvelope(decodeCompatibilityStorage(doc.compatibility, owner, options), section, options);
}

export type SealedPublicationMetadata = {
  owner: PublicationScope; state: "sealed"; attempt: number; sealedAt: string; revision: string;
  formatVersion: 1; parserVersion: 7; semanticVersion: 1 | null;
  semantics: { status: "present" } | { status: "absent"; reason: "not-requested" | "legacy-unrecorded" };
  manifestDigest: string; baseDigest: string; envelopeDigest: string; semanticDigest: string | null;
  validationPolicy: { id: string; version: string }; counts: Record<string, number>;
};
export type StoredSealedMetadata = Omit<SealedPublicationMetadata, "attempt" | "counts" | "sealedAt" | "revision" | "validationPolicy"> & {
  storageVersion: 1; attempt: string; counts: Record<string, string>; sealedAt: string; revision: string;
  validationPolicy: { id: string; version: string };
};
const publicationCountNames = [...Object.keys(RELATIONAL_PROFILE), ...COMPATIBILITY_COLLECTIONS];
function checkedCounter(value: unknown, minimum = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || Object.is(value, -0)) fail("$publication", "invalid operational counter"); return value;
}
function checkedSealedMetadata(value: unknown): SealedPublicationMetadata {
  assertJson(value);
  const r = exactRecord(value, ["owner", "state", "attempt", "sealedAt", "revision", "formatVersion", "parserVersion", "semanticVersion", "semantics", "manifestDigest", "baseDigest", "envelopeDigest", "semanticDigest", "validationPolicy", "counts"]);
  scope(r.owner); checkedCounter(r.attempt, 1);
  if (r.state !== "sealed" || r.formatVersion !== 1 || r.parserVersion !== 7) fail("$publication", "unsupported publication state/version");
  if (typeof r.sealedAt !== "string" || !Number.isFinite(Date.parse(r.sealedAt)) || new Date(r.sealedAt).toISOString() !== r.sealedAt) fail("$publication", "expected canonical UTC seal timestamp");
  encodeJ(r.revision);
  const section = r.semantics && typeof r.semantics === "object" && Reflect.get(r.semantics, "status") === "present" ? exactRecord(r.semantics, ["status"]) : exactRecord(r.semantics, ["status", "reason"]);
  if (section.status === "present") {
    if (r.semanticVersion !== 1) fail("$publication", "unsupported semantic version"); hash(r.semanticDigest, "$semanticDigest");
  } else if (section.status !== "absent" || !["not-requested", "legacy-unrecorded"].includes(String(section.reason)) || r.semanticVersion !== null || r.semanticDigest !== null) fail("$publication", "inconsistent semantic absence");
  for (const key of ["manifestDigest", "baseDigest", "envelopeDigest"]) hash(r[key], `$${key}`);
  const policy = exactRecord(r.validationPolicy, ["id", "version"]); encodeJ(policy.id); encodeJ(policy.version);
  if (!policy.id || !policy.version) fail("$publication", "missing registered validation policy");
  const counts = exactRecord(r.counts, publicationCountNames);
  for (const key of publicationCountNames) {
    checkedCounter(counts[key]);
    if (section.status === "absent" && Object.hasOwn(RELATIONAL_PROFILE, key) && counts[key] !== 0) fail("$publication", "absent semantics has semantic rows");
  }
  return structuredClone(value) as SealedPublicationMetadata;
}
export function encodeSealedMetadata(value: unknown): StoredSealedMetadata {
  const r = checkedSealedMetadata(value);
  return { ...r, storageVersion: 1, attempt: String(r.attempt), sealedAt: encodeJ(r.sealedAt), revision: encodeJ(r.revision), validationPolicy: { id: encodeJ(r.validationPolicy.id), version: encodeJ(r.validationPolicy.version) }, counts: Object.fromEntries(publicationCountNames.map(k => [k, String(r.counts[k])])) };
}
export function decodeSealedMetadata(value: unknown, owner: PublicationScope): SealedPublicationMetadata {
  assertJson(value);
  const r = exactRecord(value, ["storageVersion", "owner", "state", "attempt", "sealedAt", "revision", "formatVersion", "parserVersion", "semanticVersion", "semantics", "manifestDigest", "baseDigest", "envelopeDigest", "semanticDigest", "validationPolicy", "counts"]);
  if (r.storageVersion !== 1) fail("$storageVersion", "unsupported storage version"); sameScope(r.owner, owner);
  const counter = (v: unknown) => {
    if (typeof v !== "string" || !/^(0|[1-9][0-9]*)$/.test(v)) fail("$publication", "invalid decimal counter"); return checkedCounter(Number(v));
  };
  const counts = exactRecord(r.counts, publicationCountNames), policy = exactRecord(r.validationPolicy, ["id", "version"]);
  const rest = { ...r }; delete rest.storageVersion;
  return checkedSealedMetadata({ ...rest, attempt: counter(r.attempt), sealedAt: decodeJ(r.sealedAt), revision: decodeJ(r.revision), validationPolicy: { id: decodeJ(policy.id), version: decodeJ(policy.version) }, counts: Object.fromEntries(publicationCountNames.map(k => [k, counter(counts[k])])) });
}
