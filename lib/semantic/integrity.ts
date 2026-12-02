import { createSourceIndex, validateSpanBounds } from "./coordinates.ts";
import { canonicalJson, fail } from "./safety.ts";
import { CAPABILITIES, type AnalysisContext, type Declaration, type DeclarationId, type Evidence, type OccurrenceId, type Resolution, type SemanticFactsV1, type SourceId, type Span, type TypeUse } from "./types.ts";

export type AnalysisOptionRule = { kind: "boolean" } | { kind: "integer"; minimum: number; maximum: number } | { kind: "enum"; values: readonly string[] };
export type IntegrityOptions = {
  sources?: ReadonlyMap<SourceId, Uint8Array>;
  analysisOptions?: Readonly<Record<string, Readonly<Record<string, AnalysisOptionRule>>>>;
  // Trusted caller policy boundary. No encoder is registered by this module;
  // accepting provenance does not prove native type equality.
  reviewedTypeIdentity?: (context: AnalysisContext, key: string) => boolean;
  // A producer that bounded a target search must disclose that fact here.
  incompleteTargetSets?: ReadonlySet<OccurrenceId>;
};
const typeKinds = new Set(["class", "record", "interface", "type-alias", "type-definition", "type-parameter", "enum"]);
export function validateIntegrity(f: SemanticFactsV1, options: IntegrityOptions): void {
  const at = "$semantics";
  const index = <T extends { id: string }>(rows: readonly T[], label: string): Map<string, T> => {
    const map = new Map<string, T>();
    for (const row of rows) { if (map.has(row.id)) fail(`${at}.${label}`, "duplicate identity (including conflicting payloads)"); map.set(row.id, row); }
    return map;
  };
  const contexts = index(f.contexts, "contexts"), sources = index(f.sources, "sources"), containers = index(f.containers, "containers"), declarations = index(f.declarations, "declarations"), occurrences = index(f.occurrences, "occurrences"), relations = index(f.relations, "relations"), diagnostics = index(f.diagnostics, "diagnostics");
  const paths = new Set<string>();
  const rawIndices = new Map<string, ReturnType<typeof createSourceIndex>>();
  for (const s of f.sources) {
    if (paths.has(s.path)) fail(at, "duplicate source path in snapshot"); paths.add(s.path);
    const raw = options.sources?.get(s.id); if (raw !== undefined) rawIndices.set(s.id, createSourceIndex(s, raw));
  }
  const context = (id: string) => contexts.get(id) ?? fail(at, "unknown context");
  const physicalPoints = new Map<string, string>();
  const physicalLines = new Map<string, number>();
  const inContext = <T extends { context: string }>(map: ReadonlyMap<string, T>, id: string, ctx: string): T => {
    const value = map.get(id) ?? fail(at, "dangling semantic reference");
    if (value.context !== ctx) fail(at, "cross-context semantic link"); return value;
  };
  const decl = (id: string, ctx: string) => inContext(declarations, id, ctx);
  const checkSpan = (s: Span): void => {
    const source = sources.get(s.source) ?? fail(at, "span names unknown source");
    validateSpanBounds(s, source); rawIndices.get(s.source)?.validate(s);
    for (const [offset, p] of [[s.startByte, s.start], [s.endByte, s.end]] as const) {
      const key = `${s.source}:${offset}`, point = `${p.line}:${p.column}`, line = `${s.source}:${p.line}`;
      if (physicalPoints.has(key) && physicalPoints.get(key) !== point) fail(at, "conflicting physical positions for one byte offset");
      if (physicalLines.has(line) && physicalLines.get(line) !== offset - p.column) fail(at, "conflicting physical line starts");
      physicalPoints.set(key, point); physicalLines.set(line, offset - p.column);
    }
  };
  const contains = (outer: Span, inner: Span) => outer.source === inner.source && outer.startByte <= inner.startByte && inner.endByte <= outer.endByte;
  const unique = (ids: readonly string[], label: string) => { if (new Set(ids).size !== ids.length) fail(at, `duplicate ${label}`); };
  const pinned = (d: Declaration) => {
    if (d.origin.kind !== "external") return;
    const c = inContext(containers, d.container, d.context);
    if (c.origin.kind !== "external" || c.origin.fingerprint === null) fail(at, "external declaration requires pinned external container");
  };
  const resolve = (r: Resolution<DeclarationId>, ctx: string) => {
    if (r.status === "resolved") pinned(decl(r.target, ctx));
    if (r.status === "ambiguous") {
      if (r.candidates.length < 2) fail(at, "ambiguous reference needs at least two candidates");
      unique(r.candidates, "candidate"); for (const id of r.candidates) pinned(decl(id, ctx));
    }
  };
  const typeUse = (t: TypeUse | null, ctx: string, sourceAllowed = true) => {
    if (!t) return;
    if (t.span) { if (!sourceAllowed) fail(at, "external/synthetic declaration cannot claim repository span"); checkSpan(t.span); }
    if (t.key != null && !options.reviewedTypeIdentity?.(context(ctx), t.key)) fail(at, "type identity key has no reviewed producer policy");
    for (const n of t.names) resolve(n.resolution, ctx);
  };
  const facts = new Map<string, { context: string }>([...containers, ...declarations, ...occurrences, ...relations]);
  const evidence = (e: Evidence, ctx: string, self: string) => {
    e.spans.forEach(checkSpan); unique(e.premises, "evidence premise");
    for (const id of e.premises) { if (id === self) fail(at, "self-supporting evidence"); inContext(facts, id, ctx); }
    if (e.kind === "derived" && !e.premises.length && !e.spans.length) fail(at, "derived evidence has no basis");
  };
  for (const c of f.contexts) {
    for (const [namespace, values] of Object.entries(c.options)) for (const [key, value] of Object.entries(values)) {
      if (/secret|token|password|credential|authorization|cookie|environment|path|home/i.test(key)) fail(at, "sensitive environment option is forbidden");
      const namespaceRules = options.analysisOptions && Object.hasOwn(options.analysisOptions, namespace) ? options.analysisOptions[namespace] : undefined;
      const rule = namespaceRules && Object.hasOwn(namespaceRules, key) ? namespaceRules[key] : undefined;
      if (!rule) fail(at, "analysis option is not allowlisted");
      const valid = rule.kind === "boolean" ? typeof value === "boolean" : rule.kind === "integer" ?
        typeof value === "number" && Number.isSafeInteger(value) && value >= rule.minimum && value <= rule.maximum :
        typeof value === "string" && rule.values.includes(value) && !/[\\/\x00-\x1f]|bearer\s|-----BEGIN/i.test(value);
      if (!valid) fail(at, "analysis option does not match non-secret rule");
    }
  }
  const memberships = new Set<string>();
  for (const m of f.memberships) {
    context(m.context); inContext(containers, m.container, m.context);
    if (!sources.has(m.source)) fail(at, "membership source missing");
    const key = canonicalJson(m); if (memberships.has(key)) fail(at, "duplicate membership"); memberships.add(key);
  }
  for (const c of f.containers) {
    context(c.context); if (c.parent) inContext(containers, c.parent, c.context);
    if (c.declaration) inContext(declarations, c.declaration, c.context);
    if (c.origin.kind === "repository") unique(c.origin.roots, "container root");
  }
  const signatures = new Map<string, { declaration: string; context: string }>();
  for (const d of f.declarations) {
    context(d.context); const container = inContext(containers, d.container, d.context);
    if (d.owner) decl(d.owner, d.context);
    if (d.origin.kind === "external") pinned(d);
    if (d.origin.kind === "repository") {
      if (container.origin.kind !== "repository" || !d.origin.sites.length) fail(at, "repository declaration requires repository container and sites");
      const sites = new Set<string>();
      for (const s of d.origin.sites) {
        checkSpan(s.extent); if (s.name) { checkSpan(s.name); if (!contains(s.extent, s.name)) fail(at, "name range outside declaration"); }
        const key = canonicalJson(s); if (sites.has(key)) fail(at, "duplicate declaration site"); sites.add(key);
      }
    } else if (d.origin.kind === "synthetic") {
      if (!d.origin.basedOn.length) fail(at, "synthetic declaration needs a basis"); unique(d.origin.basedOn, "synthetic basis");
      for (const id of d.origin.basedOn) { if (id === d.id) fail(at, "self-synthetic declaration"); decl(id, d.context); }
    }
    const local = d.origin.kind === "repository";
    typeUse(d.type, d.context, local);
    for (const s of d.signatures) {
      if (signatures.has(s.id)) fail(at, "duplicate signature identity"); signatures.set(s.id, { declaration: d.id, context: d.context });
      if (s.span) { if (!local) fail(at, "external/synthetic signature cannot claim repository span"); checkSpan(s.span); }
      const parameter = (id: string, kinds: readonly string[]) => {
        const p = decl(id, d.context); if (p.owner !== d.id || !kinds.includes(p.kind)) fail(at, "signature parameter/receiver has wrong owner or kind");
      };
      unique(s.parameters, "parameter"); unique(s.typeParameters, "type parameter");
      s.parameters.forEach(id => parameter(id, ["parameter"])); s.typeParameters.forEach(id => parameter(id, ["type-parameter"]));
      if (s.receiver) { if (s.receiver.parameter) parameter(s.receiver.parameter, ["parameter"]); typeUse(s.receiver.type, d.context, local); }
      for (const r of s.returns) { if (r.declaration) parameter(r.declaration, ["variable", "parameter"]); typeUse(r.type, d.context, local); }
    }
  }
  // Iterative functional-graph walk: legal reference recursion is not an ownership cycle.
  function acyclic<T extends { id: string }>(rows: readonly T[], parent: (r: T) => string | null, label: string) {
    const map = new Map(rows.map(r => [r.id, r])), done = new Set<string>();
    for (const row of rows) {
      const chain = new Set<string>(); let current: string | null = row.id;
      while (current !== null && !done.has(current)) {
        if (chain.has(current)) fail(at, `${label} cycle`);
        chain.add(current); current = parent(map.get(current)!);
      }
      for (const id of chain) done.add(id);
    }
  }
  acyclic(f.containers, c => c.parent, "container-parent"); acyclic(f.declarations, d => d.owner, "ownership");
  for (const o of f.occurrences) {
    context(o.context); checkSpan(o.span); if (o.enclosingDeclaration) decl(o.enclosingDeclaration, o.context); evidence(o.evidence, o.context, o.id);
    if (o.kind === "reference") {
      resolve(o.resolution, o.context);
      if (o.resolution.status === "ambiguous" && o.resolution.candidatesComplete && options.incompleteTargetSets?.has(o.id)) fail(at, "truncated candidate set cannot be complete");
    } else {
      checkSpan(o.calleeSpan); if (!contains(o.span, o.calleeSpan)) fail(at, "callee outside call");
      if (o.calleeReference) {
        const r = inContext(occurrences, o.calleeReference, o.context);
        if (r.kind !== "reference" || !contains(o.calleeSpan, r.span)) fail(at, "callee reference must be a contained reference occurrence");
      }
      resolve(o.staticTarget, o.context);
      if (o.staticTarget.status === "ambiguous" && o.staticTarget.candidatesComplete && options.incompleteTargetSets?.has(o.id)) fail(at, "truncated static target set cannot be complete");
      if (o.selectedSignature) {
        const sig = signatures.get(o.selectedSignature);
        if (!sig || sig.context !== o.context || o.staticTarget.status !== "resolved" || sig.declaration !== o.staticTarget.target) fail(at, "selected signature belongs to another declaration/context");
      }
      o.typeArguments.forEach(t => typeUse(t, o.context));
      if (o.runtimeTargets.status === "set") {
        unique(o.runtimeTargets.targets, "runtime target"); o.runtimeTargets.targets.forEach(id => pinned(decl(id, o.context)));
        evidence(o.runtimeTargets.evidence, o.context, o.id);
        if (o.runtimeTargets.exhaustive && options.incompleteTargetSets?.has(o.id)) fail(at, "truncated runtime target set cannot be exhaustive");
        const proof = o.runtimeTargets.evidence;
        if (proof.premises.length && proof.premises.every(id => relations.get(id)?.kind === "implements")) fail(at, "interface satisfaction alone cannot establish runtime invocation");
      }
    }
  }
  for (const r of f.relations) {
    context(r.context); evidence(r.evidence, r.context, r.id);
    if (r.kind === "imports") {
      inContext(containers, r.from, r.context); const to = inContext(containers, r.to, r.context); checkSpan(r.span);
      if (to.origin.kind === "external" && !to.origin.fingerprint) fail(at, "resolved external import is not pinned");
    } else {
      const from = decl(r.from, r.context), to = decl(r.to, r.context); pinned(from); pinned(to);
      if (r.kind === "overrides") { if (from.kind !== "method" || to.kind !== "method") fail(at, "overrides endpoints must be methods"); }
      else {
        if (!typeKinds.has(from.kind) || !typeKinds.has(to.kind)) fail(at, "type relationship endpoints must be type declarations");
        if (r.kind === "type-alias-of" && from.kind !== "type-alias") fail(at, "alias source is not a type alias");
        if (r.kind === "embeds" && !["record", "interface"].includes(from.kind)) fail(at, "embedding source is not a record/interface");
        if (r.kind === "extends" && ((from.kind === "interface") !== (to.kind === "interface"))) fail(at, "inheritance is distinct from interface implementation");
        if (r.kind === "implements") {
          typeUse(r.subjectType, r.context);
          if (!r.subjectType.key || to.kind !== "interface" || !r.subjectType.names.some(n => n.resolution.status === "resolved" && n.resolution.target === r.from)) fail(at, "implements requires a precise reviewed subject type referring to its source and an interface target");
        }
      }
    }
  }
  for (const d of f.diagnostics) { context(d.context); if (d.span) checkSpan(d.span); }
  const units = new Set<string>();
  for (const u of f.assessments) {
    context(u.context); if (u.container) inContext(containers, u.container, u.context);
    unique(u.files.map(x => x.source), "assessment file"); unique(u.diagnostics, "assessment diagnostic");
    const key = canonicalJson([u.context, u.container, u.files.map(x => x.source).sort()]);
    if (units.has(key)) fail(at, "duplicate assessment unit"); units.add(key);
    for (const s of u.files) {
      if (!sources.has(s.source)) fail(at, "assessment source missing");
      if (s.selection !== "included" && (!s.reason || s.syntax !== "not-requested")) fail(at, "excluded source needs a reason and no syntax attempt");
      if (["syntax-error", "unavailable"].includes(s.syntax) && !s.reason) fail(at, "failed/unavailable syntax needs a reason");
    }
    for (const id of u.diagnostics) inContext(diagnostics, id, u.context);
    for (const c of CAPABILITIES) {
      const state = u.capabilities[c]; unique(state.reasons, "capability reason");
      if (state.status === "complete" && state.omitted !== 0) fail(at, "complete capability requires zero omitted facts");
      if (["unavailable", "not-requested"].includes(state.status) && state.emitted !== 0) fail(at, "unavailable/not-requested capability cannot emit facts");
      if (["partial", "unavailable"].includes(state.status) && !state.reasons.length) fail(at, "incomplete capability needs a reason");
      if (u.semantics === "complete" && state.status !== "complete" && state.status !== "not-requested") fail(at, "complete unit has incomplete capabilities");
      if (u.semantics === "not-requested" && state.status !== "not-requested") fail(at, "not-requested unit has requested capabilities");
    }
    if (u.semantics === "complete" && u.files.some(s => s.syntax === "syntax-error")) fail(at, "syntax failure cannot imply complete semantics");
    if (u.semantics === "complete" && u.diagnostics.some(id => diagnostics.get(id)?.severity === "error")) fail(at, "complete unit has error diagnostics");
    if (u.semantics === "complete-with-errors" && !u.diagnostics.some(id => diagnostics.get(id)?.severity === "error")) fail(at, "complete-with-errors needs an error diagnostic");
  }
}
