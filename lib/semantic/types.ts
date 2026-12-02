import type { LanguageId } from "../ir/languages.ts";
import type { ParseResult } from "../parser/types.ts";

export type Id<K extends string> = string & { readonly __kind: K };
export type SourceId = Id<"source">;
export type ContextId = Id<"context">;
export type ContainerId = Id<"container">;
export type DeclarationId = Id<"declaration">;
export type SignatureId = Id<"signature">;
export type OccurrenceId = Id<"occurrence">;
export type RelationId = Id<"relation">;
export type DiagnosticId = Id<"diagnostic">;
export type FactId = ContainerId | DeclarationId | OccurrenceId | RelationId;
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type Metadata = { readonly [namespace: string]: Readonly<Record<string, Json>> };
export type Position = { line: number; column: number };
export type Span = { source: SourceId; startByte: number; endByte: number; start: Position; end: Position };
export type SourceFile = { id: SourceId; path: string; sha256: string; bytes: number; generated: boolean };
export type Analyzer = { name: string; version: string; factRulesVersion: string };
export type AnalysisContext = {
  id: ContextId; repositoryKey: string; revision: string; language: LanguageId; analyzer: Analyzer;
  toolchain: { name: string; version: string } | null;
  languageVersion: string | null; target: { os: string | null; architecture: string | null };
  inputManifestHash: string; dependencyResolutionHash: string; workspaceSelectionHash: string; environmentFingerprint: string;
  tests: "excluded" | "included"; generatedPolicy: "include-existing" | "exclude"; options: Metadata;
};
export type ContainerKind = "distribution" | "package" | "module" | "namespace" | "translation-unit" | "builtin";
export type Container = {
  id: ContainerId; context: ContextId; kind: ContainerKind; name: string; nativeKey: string;
  parent: ContainerId | null; declaration: DeclarationId | null;
  origin: { kind: "repository"; roots: readonly string[] } |
    { kind: "external"; coordinate: string; version: string | null; fingerprint: string | null };
  details?: Metadata;
};
export type Membership = { context: ContextId; source: SourceId; container: ContainerId; role: "source" | "included-source" };
export type ResolutionReason = "not-found" | "insufficient-information" | "dependency-unavailable" | "invalid-input" |
  "unsupported" | "not-indexed" | "budget" | "not-requested";
export type Resolution<T> =
  | { status: "resolved"; target: T }
  | { status: "ambiguous"; candidates: readonly T[]; candidatesComplete: boolean }
  | { status: "dynamic"; reason: string }
  | { status: "unresolved"; reason: ResolutionReason }
  | { status: "unavailable"; reason: ResolutionReason };
export type TypeUse = {
  text: string; origin: "written" | "inferred"; span: Span | null;
  // Presence is not authority: validation requires an explicitly reviewed producer policy.
  key?: string | null;
  names: readonly { spelling: string; resolution: Resolution<DeclarationId> }[]; details?: Metadata;
};
export type DeclarationKind = "function" | "method" | "constructor" | "class" | "record" | "interface" |
  "type-alias" | "type-definition" | "field" | "property" | "constant" | "variable" | "parameter" |
  "type-parameter" | "enum" | "enum-member" | "namespace" | "module";
export type DeclarationSite = { extent: Span; name: Span | null; role: "declaration" | "definition" };
export type Signature = {
  id: SignatureId; span: Span | null; typeParameters: readonly DeclarationId[]; parameters: readonly DeclarationId[];
  receiver: { parameter: DeclarationId | null; type: TypeUse; mode: "explicit" | "implicit" } | null;
  returns: readonly { declaration: DeclarationId | null; type: TypeUse }[];
};
export type Declaration = {
  id: DeclarationId; context: ContextId; container: ContainerId; owner: DeclarationId | null;
  kind: DeclarationKind; name: string | null; exported: boolean | null;
  visibility: "public" | "protected" | "private" | "package" | "unspecified";
  origin: { kind: "repository"; sites: readonly DeclarationSite[] } |
    { kind: "external"; nativeKey: string } | { kind: "synthetic"; rule: string; basedOn: readonly DeclarationId[] };
  type: TypeUse | null; signatures: readonly Signature[]; documentation: string | null; details?: Metadata;
};
export type Evidence = { kind: "syntax" | "binding" | "type-check" | "derived"; rule: string; spans: readonly Span[]; premises: readonly FactId[] };
export type OccurrenceBase = { id: OccurrenceId; context: ContextId; span: Span; enclosingDeclaration: DeclarationId | null; evidence: Evidence };
export type ReferenceOccurrence = OccurrenceBase & {
  kind: "reference"; role: "read" | "write" | "read-write" | "type" | "name"; spelling: string; resolution: Resolution<DeclarationId>;
};
export type RuntimeTargets = { status: "not-analyzed" } | { status: "unknown"; reason: string } |
  { status: "set"; targets: readonly DeclarationId[]; exhaustive: boolean; evidence: Evidence };
export type CallOccurrence = OccurrenceBase & {
  kind: "call"; calleeSpan: Span; calleeReference: OccurrenceId | null;
  form: "function" | "method" | "constructor" | "unknown";
  dispatch: "direct" | "virtual" | "interface" | "function-value" | "dynamic" | "unknown";
  staticTarget: Resolution<DeclarationId>; selectedSignature: SignatureId | null;
  runtimeTargets: RuntimeTargets; typeArguments: readonly TypeUse[];
};
type RelationBase = { id: RelationId; context: ContextId; evidence: Evidence; details?: Metadata };
export type SemanticRelation =
  | (RelationBase & { kind: "imports"; from: ContainerId; to: ContainerId; span: Span })
  | (RelationBase & { kind: "embeds" | "extends" | "overrides" | "type-alias-of"; from: DeclarationId; to: DeclarationId })
  | (RelationBase & { kind: "implements"; from: DeclarationId; to: DeclarationId; subjectType: TypeUse; mode: "runtime-contract" | "type-constraint" });
export const CAPABILITIES = ["declarations", "references", "calls", "imports", "type-relations"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export type CapabilityState = {
  status: "complete" | "partial" | "unavailable" | "not-requested";
  emitted: number; omitted: number | null; reasons: readonly string[];
};
export type UnitAssessment = {
  context: ContextId; container: ContainerId | null;
  files: readonly {
    source: SourceId; selection: "included" | "excluded-build" | "excluded-policy";
    syntax: "parsed" | "syntax-error" | "unavailable" | "not-requested"; reason: string | null;
  }[];
  semantics: "complete" | "complete-with-errors" | "partial" | "unavailable" | "not-requested";
  capabilities: Readonly<Record<Capability, CapabilityState>>; diagnostics: readonly DiagnosticId[];
};
export type SemanticDiagnostic = {
  id: DiagnosticId; context: ContextId; phase: "configuration" | "loading" | "syntax" | "types" | "extraction";
  severity: "info" | "warning" | "error"; code: string; message: string; span: Span | null;
};
export type SemanticFactsV1 = {
  semanticVersion: 1; sources: readonly SourceFile[]; contexts: readonly AnalysisContext[];
  containers: readonly Container[]; memberships: readonly Membership[]; declarations: readonly Declaration[];
  occurrences: readonly (ReferenceOccurrence | CallOccurrence)[]; relations: readonly SemanticRelation[];
  assessments: readonly UnitAssessment[]; diagnostics: readonly SemanticDiagnostic[];
};
export type SemanticSection = { status: "absent"; reason: "not-requested" | "legacy-unrecorded" } |
  { status: "present"; facts: SemanticFactsV1 };
export type AnalysisEnvelopeV1 = { format: "anatomy-analysis"; formatVersion: 1; base: ParseResult; semantics: SemanticSection };
