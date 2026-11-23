// SQL lowering only. Analyzers never import this database-specific module.
import { createHash } from "node:crypto";
import { encodeJ, encodeM, encodeNumericFields } from "./storage-codec.ts";
import { COMPATIBILITY_NUMBERS, SEMANTIC_NUMBERS, compactLayout, compatibilityUniqueKey, requireDurableEnvelope } from "./storage-profile.ts";
import { canonicalJson } from "./safety.ts";
import { fragmentMetadata, METADATA_FRAGMENT_TABLE } from "./metadata-fragments.ts";
import type { ValidationOptions } from "./contract.ts";
import type { AnalysisEnvelopeV1, Span, TypeUse, Evidence, Resolution, DeclarationId, SemanticFactsV1 } from "./types.ts";

export type SqlRow = Record<string, unknown>;
export type WriteRow = { table: string; row: SqlRow };
export const digest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const j = (v: string | null | undefined) => v == null ? null : encodeJ(v);
const m = (v: unknown) => v === undefined ? null : encodeM(v);
function numbers(v: SqlRow, semantic = true): SqlRow {
  const n = encodeNumericFields(v, semantic ? SEMANTIC_NUMBERS : COMPATIBILITY_NUMBERS);
  return { ...n.values, negative_zero_fields: n.negative_zero_fields };
}
export function durableInput(input: unknown, options: ValidationOptions = {}, ownership: "detached" | "exclusive" = "detached"): AnalysisEnvelopeV1 {
  const e = requireDurableEnvelope(input, options, ownership);
  // Native text identity columns are never rewritten or used with a sentinel.
  // A 1024-byte ceiling also leaves room for ownership in composite indexes.
  const identityPath = (value: string | null) => {
    if (value !== null && (!value.isWellFormed() || value.includes("\0") || Buffer.byteLength(value) > 1024)) {
      throw Error("unsupported publication storage path");
    }
  };
  for (const f of [...e.base.files, ...e.base.coverage.files.skippedFiles]) identityPath(f.path);
  for (const m of e.base.manifests) { identityPath(m.path); identityPath(m.dir); identityPath(m.project); }
  for (const d of e.base.dependencies) identityPath(d.manifest);
  for (const c of e.base.configReferences) identityPath(c.file);
  for (const p of e.base.entryPoints) { identityPath(p.path); identityPath(p.manifest); }
  if (e.semantics.status === "present") {
    for (const s of e.semantics.facts.sources) identityPath(s.path);
    for (const c of e.semantics.facts.containers) if (c.origin.kind === "repository") c.origin.roots.forEach(identityPath);
  }
  return e;
}

export function* semanticRows(f: SemanticFactsV1): Generator<WriteRow> {
  let spanNo = 0, typeNo = 0, resolutionNo = 0, evidenceNo = 0;
  // One top-level DTO is lowered at a time. The planner owns the bounded
  // document graph; no second complete encoded envelope is accumulated.
  let pending: WriteRow[] = [];
  const add = (table: string, row: SqlRow) => { pending.push({ table: `semantic_${table}`, row }); };
  const span = (s: Span | null): number | null => {
    if (!s) return null; const n = spanNo++;
    add("spans", { span_no: n, source_id: s.source, start_byte: Object.is(s.startByte, -0) ? 0 : s.startByte, end_byte: Object.is(s.endByte, -0) ? 0 : s.endByte,
      start_line: s.start.line, start_column: s.start.column || 0, end_line: s.end.line, end_column: s.end.column || 0,
      negative_zero_fields: numbers({ startByte: s.startByte, endByte: s.endByte }).negative_zero_fields,
      start_negative_zero_fields: numbers({ column: s.start.column }).negative_zero_fields, end_negative_zero_fields: numbers({ column: s.end.column }).negative_zero_fields }); return n;
  };
  const resolution = (context_id: string, r: Resolution<DeclarationId>): number => {
    const n = resolutionNo++;
    add("resolutions", { context_id, resolution_no: n, status: r.status, reason_j: "reason" in r ? j(r.reason) : null, candidates_complete: r.status === "ambiguous" ? r.candidatesComplete : null });
    const targets = r.status === "resolved" ? [r.target] : r.status === "ambiguous" ? r.candidates : [];
    targets.forEach((declaration_id, ordinal) => add("resolution_targets", { context_id, resolution_no: n, declaration_id, ordinal })); return n;
  };
  const type = (context_id: string, t: TypeUse | null): number | null => {
    if (!t) return null; const n = typeNo++;
    add("type_uses", { context_id, type_use_no: n, text_j: j(t.text), origin: t.origin, span_no: span(t.span), key_present: Object.hasOwn(t, "key"), key_j: j(t.key), details_m: m(t.details) });
    t.names.forEach((x, ordinal) => add("type_names", { context_id, type_use_no: n, ordinal, spelling_j: j(x.spelling), resolution_no: resolution(context_id, x.resolution) })); return n;
  };
  const evidence = (context_id: string, e: Evidence): number => {
    const n = evidenceNo++; add("evidence", { context_id, evidence_no: n, kind: e.kind, rule_j: j(e.rule) });
    e.spans.forEach((s, ordinal) => add("evidence_spans", { context_id, evidence_no: n, ordinal, span_no: span(s) }));
    e.premises.forEach((id, ordinal) => { const kind = id.slice(0, id.indexOf("_")); add("evidence_premises", { context_id, evidence_no: n, ordinal, [`${kind}_id`]: id }); }); return n;
  };
  const flush = function* () { yield* pending; pending = []; };
  for (const [input_ordinal, s] of f.sources.entries()) {
    yield { table: "semantic_sources", row: { id: s.id, path: s.path, sha256: s.sha256, generated: s.generated, input_ordinal, ...numbers({ bytes: s.bytes }) } };
  }
  for (const [input_ordinal, c] of f.contexts.entries()) yield { table: "semantic_contexts", row: { id: c.id, repository_key_j: j(c.repositoryKey), revision_j: j(c.revision), language: c.language,
    analyzer_name_j: j(c.analyzer.name), analyzer_version_j: j(c.analyzer.version), fact_rules_version_j: j(c.analyzer.factRulesVersion), toolchain_name_j: j(c.toolchain?.name), toolchain_version_j: j(c.toolchain?.version),
    language_version_j: j(c.languageVersion), target_os_j: j(c.target.os), target_architecture_j: j(c.target.architecture), input_manifest_hash: c.inputManifestHash, dependency_resolution_hash: c.dependencyResolutionHash,
    workspace_selection_hash: c.workspaceSelectionHash, environment_fingerprint: c.environmentFingerprint, tests: c.tests, generated_policy: c.generatedPolicy, options_m: encodeM(c.options), input_ordinal } };
  for (const [input_ordinal, c] of f.containers.entries()) {
    const context_id = c.context;
    add("containers", { id: c.id, context_id, kind: c.kind, name_j: j(c.name), native_key_j: j(c.nativeKey), parent_id: c.parent, declaration_id: c.declaration, origin_kind: c.origin.kind,
      coordinate_j: c.origin.kind === "external" ? j(c.origin.coordinate) : null, version_j: c.origin.kind === "external" ? j(c.origin.version) : null, fingerprint: c.origin.kind === "external" ? c.origin.fingerprint : null, details_m: m(c.details), input_ordinal });
    if (c.origin.kind === "repository") c.origin.roots.forEach((path, ordinal) => add("container_roots", { context_id, container_id: c.id, ordinal, path })); yield* flush();
  }
  for (const [input_ordinal, x] of f.memberships.entries()) yield { table: "semantic_memberships", row: { context_id: x.context, source_id: x.source, container_id: x.container, role: x.role, input_ordinal } };
  const kinds = new Map(f.declarations.map(d => [d.id, d.kind]));
  for (const [input_ordinal, d] of f.declarations.entries()) {
    const context_id = d.context;
    add("declarations", { id: d.id, context_id, container_id: d.container, owner_id: d.owner, kind: d.kind, name_j: j(d.name), exported: d.exported, visibility: d.visibility, origin_kind: d.origin.kind,
      external_native_key_j: d.origin.kind === "external" ? j(d.origin.nativeKey) : null, synthetic_rule_j: d.origin.kind === "synthetic" ? j(d.origin.rule) : null,
      type_use_no: type(context_id, d.type), documentation_j: j(d.documentation), details_m: m(d.details), input_ordinal });
    if (d.origin.kind === "repository") d.origin.sites.forEach((s, ordinal) => add("declaration_sites", { context_id, declaration_id: d.id, ordinal, extent_span_no: span(s.extent), name_span_no: span(s.name), role: s.role }));
    if (d.origin.kind === "synthetic") d.origin.basedOn.forEach((basis_id, ordinal) => add("synthetic_bases", { context_id, declaration_id: d.id, basis_id, ordinal }));
    d.signatures.forEach((s, ordinal) => {
      add("signatures", { context_id, id: s.id, declaration_id: d.id, ordinal, span_no: span(s.span), receiver_mode: s.receiver?.mode ?? null, receiver_parameter_id: s.receiver?.parameter ?? null,
        receiver_type_use_no: type(context_id, s.receiver?.type ?? null) });
      for (const [list_kind, values] of [["parameter", s.parameters], ["type-parameter", s.typeParameters]] as const) values.forEach((declaration_id, ordinal) => add("signature_parameters", { context_id, signature_id: s.id, owner_declaration_id: d.id, list_kind, ordinal, declaration_id, declaration_kind: list_kind }));
      s.returns.forEach((r, ordinal) => add("signature_returns", { context_id, signature_id: s.id, ordinal, owner_declaration_id: d.id, declaration_id: r.declaration, declaration_kind: r.declaration ? kinds.get(r.declaration) : null, type_use_no: type(context_id, r.type) }));
    }); yield* flush();
  }
  for (const [input_ordinal, o] of f.occurrences.entries()) {
    const context_id = o.context, row: SqlRow = { id: o.id, context_id, kind: o.kind, span_no: span(o.span), enclosing_declaration_id: o.enclosingDeclaration, evidence_no: evidence(context_id, o.evidence), input_ordinal };
    if (o.kind === "reference") Object.assign(row, { role: o.role, spelling_j: j(o.spelling), resolution_no: resolution(context_id, o.resolution) });
    else {
      Object.assign(row, { callee_span_no: span(o.calleeSpan), callee_reference_id: o.calleeReference, form: o.form, dispatch: o.dispatch, static_resolution_no: resolution(context_id, o.staticTarget),
        static_target_id: o.staticTarget.status === "resolved" ? o.staticTarget.target : null, selected_signature_id: o.selectedSignature, runtime_status: o.runtimeTargets.status,
        runtime_reason_j: o.runtimeTargets.status === "unknown" ? j(o.runtimeTargets.reason) : null, runtime_exhaustive: o.runtimeTargets.status === "set" ? o.runtimeTargets.exhaustive : null,
        runtime_evidence_no: o.runtimeTargets.status === "set" ? evidence(context_id, o.runtimeTargets.evidence) : null });
      if (o.runtimeTargets.status === "set") {
        o.runtimeTargets.targets.forEach((declaration_id, ordinal) => add("occurrence_targets", { context_id, occurrence_id: o.id, declaration_id, ordinal }));
        if (!o.runtimeTargets.exhaustive) add("incomplete_targets", { context_id, occurrence_id: o.id });
      }
      o.typeArguments.forEach((t, ordinal) => add("occurrence_type_arguments", { context_id, occurrence_id: o.id, ordinal, type_use_no: type(context_id, t) }));
    }
    add("occurrences", row); yield* flush();
  }
  for (const [input_ordinal, r] of f.relations.entries()) {
    const context_id = r.context;
    add("relations", { id: r.id, context_id, kind: r.kind, evidence_no: evidence(context_id, r.evidence), details_m: m(r.details), input_ordinal,
      ...(r.kind === "imports" ? { from_container_id: r.from, to_container_id: r.to, span_no: span(r.span) } : { from_declaration_id: r.from, to_declaration_id: r.to, from_kind: kinds.get(r.from), to_kind: kinds.get(r.to) }),
      ...(r.kind === "implements" ? { subject_type_use_no: type(context_id, r.subjectType), mode: r.mode } : {}) }); yield* flush();
  }
  for (const [input_ordinal, a] of f.assessments.entries()) {
    const context_id = a.context, unit_key = digest(canonicalJson([a.context, a.container, a.files.map(x => x.source).sort()]));
    add("assessments", { context_id, unit_key, container_id: a.container, semantics: a.semantics, input_ordinal });
    a.files.forEach((x, ordinal) => add("assessment_files", { context_id, unit_key, source_id: x.source, ordinal, selection: x.selection, syntax: x.syntax, reason_j: j(x.reason) }));
    for (const [capability, c] of Object.entries(a.capabilities)) {
      add("assessment_capabilities", { context_id, unit_key, capability, status: c.status, ...numbers({ emitted: c.emitted, ...(c.omitted === null ? {} : { omitted: c.omitted }) }), ...(c.omitted === null ? { omitted: null } : {}) });
      c.reasons.forEach((r, ordinal) => add("capability_reasons", { context_id, unit_key, capability, ordinal, reason_j: j(r) }));
    }
    a.diagnostics.forEach((diagnostic_id, ordinal) => add("assessment_diagnostics", { context_id, unit_key, diagnostic_id, ordinal })); yield* flush();
  }
  for (const [input_ordinal, d] of f.diagnostics.entries()) {
    add("diagnostics", { id: d.id, context_id: d.context, phase: d.phase, severity: d.severity, code_j: j(d.code), message_j: j(d.message), span_no: span(d.span), input_ordinal }); yield* flush();
  }
}

// SQL text/JSONB cannot carry NUL or lone surrogates. Preserve those leaves
// through the approved typed residual table, with a harmless native placeholder.
export function* compatibilityRows(e: AnalysisEnvelopeV1, publicationId: string, encoding: "auto" | "legacy" = "auto"): Generator<WriteRow> {
  const b = e.base;
  // Apply the profile's SQL uniqueness discriminator without materializing a
  // second, wrapper-encoded copy of every compatibility record.
  const unique = (keys: string[][]) => { const seen = new Set<string>(); for (const values of keys) {
    const key = compatibilityUniqueKey("lowering", publicationId, values); if (seen.has(key)) throw Error("duplicate compatibility uniqueness key"); seen.add(key);
  } };
  unique(b.files.map(x => [x.path])); unique(b.manifests.map(x => [x.path]));
  unique(b.edges.map(x => [x.source, x.target, x.kind])); unique(b.routes.map(x => [x.file, x.method, x.pattern]));
  const uuid = (collection: string, ordinal: number) => { const h = digest(`${publicationId}/${collection}/${ordinal}`); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };
  const files = new Map(b.files.map((x, i) => [x.path, uuid("files", i)]));
  const tables = { files: "files", edges: "edges", routes: "routes", symbols: "symbols", manifests: "manifests", dependencies: "dependencies", configReferences: "config_references", entryPoints: "entry_points" };
  const pointer = (p: string, key: string) => `${p}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
  const layout: Record<string, string[]> = {}, zeros: Record<string, string[]> = {};
  const layoutVisit = (v: unknown, p: string) => { if (!v || typeof v !== "object") return; if (!Array.isArray(v)) layout[p] = Object.keys(v); for (const [k, x] of Object.entries(v)) layoutVisit(x, pointer(p, k)); };
  layoutVisit(b, "");
  const safeHeader = (v: unknown, p: string): unknown => {
    if (typeof v === "number" && Object.is(v, -0)) { zeros[p] = ["negative-zero"]; return 0; }
    if (Array.isArray(v)) return v.map((x, i) => safeHeader(x, pointer(p, String(i))));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, safeHeader(x, pointer(p, k))])); return v;
  };
  safeHeader(b.coverage, "");
  // Header fields are retained in the publication creation request, not a
  // duplicate full ParseResult. The supplement stores only its approved fields.
  const originalLayout = canonicalJson(layout);
  const layoutJson = encoding === "auto" && Buffer.byteLength(originalLayout) > 256 * 1024 ? canonicalJson(compactLayout(layout)) : originalLayout;
  const header = { root_j: encodeJ(b.root), projects_json: canonicalJson(b.projects), coverage_json: canonicalJson(b.coverage), configs_json: canonicalJson(b.configs), env_declarations_json: canonicalJson(b.envDeclarations), layout_json: layoutJson, coverage_zero_markers_json: canonicalJson(zeros) };
  const metadata = encoding === "legacy" ? { header, fragments: [] } : fragmentMetadata(header);
  yield { table: "analysis_compatibility_metadata", row: metadata.header };
  for (const row of metadata.fragments) yield { table: METADATA_FRAGMENT_TABLE, row };
  for (const collection of Object.keys(tables) as (keyof typeof tables)[]) {
    for (const [input_ordinal, original] of b[collection].entries()) {
      const overrides: WriteRow[] = [];
      const text = (value: string, field_path: string): string => {
        if (!value.includes("\0") && value.isWellFormed()) return value;
        const ordinalColumn = `${tables[collection]}_ordinal`;
        overrides.push({ table: "analysis_compatibility_text_overrides", row: { collection, input_ordinal, field_path, value_j: encodeJ(value), [ordinalColumn]: input_ordinal } }); return "";
      };
      const x = original as unknown as SqlRow;
      const row: SqlRow = { id: uuid(collection, input_ordinal), input_ordinal };
      const field = (name: string, native = name) => { if (Object.hasOwn(x, name)) row[native] = typeof x[name] === "string" ? text(x[name] as string, name) : x[name]; };
      if (collection === "files") {
        Object.assign(row, { path: x.path, module: text(x.module as string, "module"), lines: x.lines, bytes: x.bytes, hash: x.hash, fan_in: x.fanIn, fan_out: x.fanOut, reached_by: x.reachedBy === null ? null : text(x.reachedBy as string, "reachedBy"), exports: (x.exports as string[]).map((s, i) => text(s, `exports/${i}`)), content_status: "absent", skip_reason: null, skip_detail: null });
      } else if (collection === "edges") Object.assign(row, { source_file_id: files.get(x.source as string), target_file_id: files.get(x.target as string), kind: x.kind, specifier: text(x.specifier as string, "specifier"), type_only: x.typeOnly, line: x.line });
      else if (collection === "routes") Object.assign(row, { file_id: files.get(x.file as string), method: x.method, path: text(x.pattern as string, "pattern"), line: x.line });
      else if (collection === "symbols") {
        Object.assign(row, { file_id: files.get(x.file as string), name: text(x.name as string, "name"), kind: x.kind, line: x.line, exported: x.exported, present_fields: ["endLine", "exportKind", "parameters", "returnType", "signature", "documentation"].filter(k => Object.hasOwn(x, k)) });
        field("endLine", "end_line"); field("exportKind", "export_kind"); field("returnType", "return_type"); field("signature"); field("documentation");
        if (Object.hasOwn(x, "parameters")) row.parameters = (x.parameters as { name: string; type: string }[]).map((p, i) => ({ name: text(p.name, `parameters/${i}/name`), type: text(p.type, `parameters/${i}/type`) }));
      } else if (collection === "manifests") {
        Object.assign(row, { path: x.path, dir: x.dir, project: x.project, ecosystem: x.ecosystem, name: x.name === null ? null : text(x.name as string, "name"), workspaces: (x.workspaces as string[]).map((s, i) => text(s, `workspaces/${i}`)), problems: (x.problems as string[]).map((s, i) => text(s, `problems/${i}`)), scripts: (x.scripts as { name: string; command: string }[]).map((s, i) => ({ name: text(s.name, `scripts/${i}/name`), command: text(s.command, `scripts/${i}/command`) })) });
      } else if (collection === "dependencies") Object.assign(row, { name: text(x.name as string, "name"), version: x.version === null ? null : text(x.version as string, "version"), kind: x.kind, manifest_path: x.manifest, dir: text(x.dir as string, "dir"), imported_by: x.importedBy });
      else if (collection === "configReferences") {
        Object.assign(row, { file_path: x.file, file_reference_path: x.kind === "env-example" ? null : x.file, variable: text(x.variable as string, "variable"), line: x.line, kind: x.kind, detail_present: Object.hasOwn(x, "detail") }); field("detail");
      } else Object.assign(row, { path: x.path, kind: x.kind, source: text(x.source as string, "source"), manifest_path: x.manifest, managed_manifest_path: x.manifest, resolved: x.resolved, resolved_file_path: x.resolved ? x.path : null,
        detail: Object.hasOwn(x, "detail") ? text(x.detail as string, "detail") : null, unresolved_reason: x.unresolvedReason ?? null, via: ((x.via ?? []) as string[]).map((s, i) => text(s, `via/${i}`)), present_fields: ["detail", "unresolvedReason", "via"].filter(k => Object.hasOwn(x, k)) });
      const numeric: SqlRow = {};
      for (const key of ["lines", "bytes", "fanIn", "fanOut", "line", "endLine", "importedBy"]) if (typeof x[key] === "number") numeric[key] = x[key];
      row.negative_zero_fields = numbers(numeric, false).negative_zero_fields;
      for (const [key, value] of Object.entries(row)) if (typeof value === "number" && Object.is(value, -0)) row[key] = 0;
      yield { table: tables[collection], row };
      if (collection === "files" && x.role !== null) yield { table: "file_roles", row: { id: uuid("file_roles", input_ordinal), file_id: row.id, role: x.role, source: "convention" } };
      if (collection === "symbols") yield { table: "analysis_compatibility_symbol_extras", row: { input_ordinal, is_public_api_present: Object.hasOwn(x, "isPublicApi"), is_public_api: x.isPublicApi ?? null } };
      if (collection === "dependencies") yield { table: "analysis_compatibility_dependency_extras", row: { input_ordinal, project_j: encodeJ(x.project as string) } };
      yield* overrides;
    }
  }
  // Skipped files live in the same compatibility table after parsed ordinals.
  for (const [i, s] of b.coverage.files.skippedFiles.entries()) yield { table: "files", row: { id: uuid("files", b.files.length + i), input_ordinal: b.files.length + i, path: s.path, skip_reason: s.reason, skip_detail: s.detail.includes("\0") || !s.detail.isWellFormed() ? "" : s.detail, content_status: "absent" } };
}
