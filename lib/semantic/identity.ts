import { createHash } from "node:crypto";
import { canonicalJson, fail, hash, portableIdentity, repositoryPath, safeInteger } from "./safety.ts";
import type { AnalysisContext, Container, Declaration, Id, OccurrenceBase, SemanticDiagnostic, SemanticRelation, Signature, SourceId } from "./types.ts";

export const ID_DOMAINS = ["source", "context", "container", "declaration", "signature", "occurrence", "relation", "diagnostic"] as const;
export type IdentityDomain = (typeof ID_DOMAINS)[number];
export function validateId<K extends IdentityDomain>(value: unknown, kind: K, at = "$id"): Id<K> {
  if (typeof value !== "string" || !new RegExp(`^${kind}_[a-f0-9]{64}$`).test(value)) fail(at, `expected ${kind} identity`);
  return value as Id<K>;
}
// Identical canonical inputs/context reproduce IDs. Edits/revisions need not retain them.
// This primitive provides domain separation, not an analyzer identity encoder.
export function semanticId<K extends IdentityDomain>(domain: K, inputs: unknown): Id<K> {
  if (!ID_DOMAINS.includes(domain)) fail("$domain", "unknown identity domain");
  return `${domain}_${createHash("sha256").update(canonicalJson(["anatomy-semantic", 1, domain, inputs]), "utf8").digest("hex")}` as Id<K>;
}
export function sourceId(repositoryKey: string, path: string, sha256: string): SourceId {
  portableIdentity(repositoryKey, "$repositoryKey"); repositoryPath(path); hash(sha256, "$sha256");
  return semanticId("source", { repositoryKey, path, sha256 });
}
export function contextId(context: Omit<AnalysisContext, "id">) {
  portableIdentity(context.repositoryKey, "$repositoryKey");
  for (const h of [context.inputManifestHash, context.dependencyResolutionHash, context.workspaceSelectionHash, context.environmentFingerprint]) hash(h, "$fingerprint");
  return semanticId("context", {
    repositoryKey: context.repositoryKey, revision: context.revision, language: context.language,
    analyzer: { name: context.analyzer.name, version: context.analyzer.version, factRulesVersion: context.analyzer.factRulesVersion },
    toolchain: context.toolchain === null ? null : { name: context.toolchain.name, version: context.toolchain.version },
    languageVersion: context.languageVersion, target: { os: context.target.os, architecture: context.target.architecture },
    inputManifestHash: context.inputManifestHash, dependencyResolutionHash: context.dependencyResolutionHash,
    workspaceSelectionHash: context.workspaceSelectionHash, environmentFingerprint: context.environmentFingerprint,
    tests: context.tests, generatedPolicy: context.generatedPolicy, options: context.options,
  });
}
export function containerId(c: Pick<Container, "context" | "kind" | "nativeKey" | "parent" | "origin">) {
  validateId(c.context, "context"); portableIdentity(c.nativeKey, "$nativeKey");
  const origin = c.origin.kind === "repository" ? { kind: c.origin.kind, roots: [...c.origin.roots].map(p => repositoryPath(p, "$roots", true)).sort() } :
    { kind: c.origin.kind, coordinate: c.origin.coordinate, version: c.origin.version, fingerprint: c.origin.fingerprint };
  return semanticId("container", { context: c.context, kind: c.kind, nativeKey: c.nativeKey, parent: c.parent, origin });
}
export function declarationId(d: Pick<Declaration, "context" | "container" | "kind" | "origin" | "owner">) {
  validateId(d.context, "context"); validateId(d.container, "container");
  let origin: unknown = d.origin;
  if (d.origin.kind === "repository") {
    if (!d.origin.sites.length) fail("$sites", "repository declaration needs a source anchor");
    origin = { kind: "repository", anchors: d.origin.sites.map(s => {
      validateId(s.extent.source, "source"); safeInteger(s.extent.startByte, "$startByte"); safeInteger(s.extent.endByte, "$endByte");
      if (s.extent.endByte < s.extent.startByte) fail("$extent", "reversed anchor");
      return [s.extent.source, s.extent.startByte, s.extent.endByte, s.role];
    }).sort((a, b) => { const x = canonicalJson(a), y = canonicalJson(b); return x < y ? -1 : x > y ? 1 : 0; }) };
  } else if (d.origin.kind === "external") portableIdentity(d.origin.nativeKey, "$nativeKey");
  else origin = { ...d.origin, basedOn: [...d.origin.basedOn].sort() };
  return semanticId("declaration", { context: d.context, container: d.container, kind: d.kind, owner: d.owner, origin });
}
export function signatureId(declaration: Declaration["id"], site: Signature["span"], discriminator: string | null = null) {
  validateId(declaration, "declaration");
  if (!site && !discriminator) fail("$signature", "signature needs a physical anchor or native discriminator");
  return semanticId("signature", { declaration, site, discriminator });
}
export function occurrenceId(o: Pick<OccurrenceBase, "context" | "span"> & { kind: "reference" | "call"; discriminator?: string }) {
  validateId(o.context, "context"); validateId(o.span.source, "source");
  return semanticId("occurrence", { context: o.context, span: o.span, kind: o.kind, ...(Object.hasOwn(o, "discriminator") ? { discriminator: o.discriminator } : {}) });
}
export function relationId(r: Pick<SemanticRelation, "context" | "kind" | "from" | "to">, qualification: unknown) {
  validateId(r.context, "context");
  return semanticId("relation", { context: r.context, kind: r.kind, from: r.from, to: r.to, qualification });
}
export function diagnosticId(d: Omit<SemanticDiagnostic, "id">) { validateId(d.context, "context"); return semanticId("diagnostic", d); }
