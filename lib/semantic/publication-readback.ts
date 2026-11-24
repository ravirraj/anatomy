import { decodeJ, decodeM, decodeNumericFields } from "./storage-codec.ts";
import { COMPATIBILITY_NUMBERS, SEMANTIC_NUMBERS, restoreLayout } from "./storage-profile.ts";
import { parseAnalysisJson } from "./serialize.ts";
import { canonicalJson } from "./safety.ts";
import { CAPABILITIES } from "./types.ts";
import type { SqlRow } from "./writer-rows.ts";
import { restoreMetadata, METADATA_FRAGMENT_TABLE } from "./metadata-fragments.ts";

export type PhysicalTables = Readonly<Record<string, readonly SqlRow[]>>;
type Row = Readonly<SqlRow>;
type Mapper<T> = (row: Row) => T;
const nullableJ = (value: unknown) => value === null ? null : decodeJ(value);
const details = (row: Row) => row.details_m === null ? {} : { details: decodeM(row.details_m) };
const tuple = (values: readonly unknown[]) => JSON.stringify(values);
function ordered<T>(rows: readonly Row[], ordinal: string, decode: Mapper<T>): T[] {
  return [...rows].sort((a, b) => Number(a[ordinal]) - Number(b[ordinal])).map((row, index) => {
    if (row[ordinal] !== index) throw Error("non-contiguous physical ordinal");
    return decode(row);
  });
}
class Rows {
  private readonly indexes = new Map<string, Map<string, Row[]>>();
  private readonly embedded = new Set<Row>();
  private readonly tables: PhysicalTables;
  private readonly reserveIndex: (bytes: number) => void;
  constructor(tables: PhysicalTables, reserveIndex: (bytes: number) => void) {
    this.tables = tables;
    this.reserveIndex = reserveIndex;
  }
  all(table: string): readonly Row[] {
    const rows = this.tables[table];
    if (!rows) throw Error("missing physical table");
    return rows;
  }
  group(table: string, columns: string[], values: unknown[]): readonly Row[] {
    const cacheKey = tuple([table, ...columns]);
    let index = this.indexes.get(cacheKey);
    if (!index) {
      this.reserveIndex(512 + cacheKey.length * 2);
      index = new Map();
      for (const row of this.all(table)) {
        const key = tuple(columns.map(column => row[column]));
        const group = index.get(key);
        this.reserveIndex(32);
        if (group) group.push(row);
        else {
          this.reserveIndex(512 + key.length * 2);
          index.set(key, [row]);
        }
      }
      this.indexes.set(cacheKey, index);
    }
    return index.get(tuple(values)) ?? [];
  }
  one(rows: readonly Row[]): Row {
    if (rows.length !== 1) throw Error("missing or duplicate physical association");
    return rows[0];
  }
  use(rows: readonly Row[]): Row {
    const row = this.one(rows);
    if (this.embedded.has(row)) throw Error("reused embedded physical row");
    this.reserveIndex(64);
    this.embedded.add(row);
    return row;
  }
}
function semanticFacts(rows: Rows) {
  const table = (name: string) => rows.all("semantic_" + name);
  const input = <T>(name: string, decode: Mapper<T>) => ordered(table(name), "input_ordinal", decode);
  const children = <T>(name: string, columns: string[], values: unknown[], decode: Mapper<T>) =>
    ordered(rows.group("semantic_" + name, columns, values), "ordinal", decode);
  const ctx = (name: string, column: string, context: unknown, value: unknown) =>
    rows.group("semantic_" + name, ["context_id", column], [context, value]);
  const span = (number: unknown) => {
    if (number === null) return null;
    const s = rows.use(rows.group("semantic_spans", ["span_no"], [number]));
    return {
      source: s.source_id,
      ...decodeNumericFields({ values: { startByte: s.start_byte, endByte: s.end_byte }, negative_zero_fields: s.negative_zero_fields }, SEMANTIC_NUMBERS),
      start: decodeNumericFields({ values: { line: s.start_line, column: s.start_column }, negative_zero_fields: s.start_negative_zero_fields }, SEMANTIC_NUMBERS),
      end: decodeNumericFields({ values: { line: s.end_line, column: s.end_column }, negative_zero_fields: s.end_negative_zero_fields }, SEMANTIC_NUMBERS),
    };
  };
  const resolution = (context: unknown, number: unknown) => {
    const r = rows.use(ctx("resolutions", "resolution_no", context, number));
    const targets = children("resolution_targets", ["context_id", "resolution_no"], [context, number], t => t.declaration_id);
    if (r.status === "resolved") {
      if (targets.length !== 1) throw Error("invalid resolved target count");
      return { status: r.status, target: targets[0] };
    }
    if (r.status === "ambiguous") return { status: r.status, candidates: targets, candidatesComplete: r.candidates_complete };
    return { status: r.status, reason: decodeJ(r.reason_j) };
  };
  const typeUse = (context: unknown, number: unknown) => {
    if (number === null) return null;
    const t = rows.use(ctx("type_uses", "type_use_no", context, number));
    return { text: decodeJ(t.text_j), origin: t.origin, span: span(t.span_no),
      ...(t.key_present ? { key: nullableJ(t.key_j) } : {}), ...details(t),
      names: children("type_names", ["context_id", "type_use_no"], [context, number], n =>
        ({ spelling: decodeJ(n.spelling_j), resolution: resolution(context, n.resolution_no) })) };
  };
  const evidence = (context: unknown, number: unknown) => {
    const e = rows.use(ctx("evidence", "evidence_no", context, number));
    const key = ["context_id", "evidence_no"], values = [context, number];
    return { kind: e.kind, rule: decodeJ(e.rule_j),
      spans: children("evidence_spans", key, values, s => span(s.span_no)),
      premises: children("evidence_premises", key, values, p => {
        const ids = [p.container_id, p.declaration_id, p.occurrence_id, p.relation_id].filter(id => id !== null);
        if (ids.length !== 1) throw Error("invalid evidence premise");
        return ids[0];
      }) };
  };
  return {
    semanticVersion: 1,
    sources: input("sources", s => ({ id: s.id, path: s.path, sha256: s.sha256, generated: s.generated,
      ...decodeNumericFields({ values: { bytes: s.bytes }, negative_zero_fields: s.negative_zero_fields }, SEMANTIC_NUMBERS) })),
    contexts: input("contexts", c => ({
      id: c.id, repositoryKey: decodeJ(c.repository_key_j), revision: decodeJ(c.revision_j), language: c.language,
      analyzer: { name: decodeJ(c.analyzer_name_j), version: decodeJ(c.analyzer_version_j), factRulesVersion: decodeJ(c.fact_rules_version_j) },
      toolchain: c.toolchain_name_j === null ? null : { name: decodeJ(c.toolchain_name_j), version: decodeJ(c.toolchain_version_j) },
      languageVersion: nullableJ(c.language_version_j), target: { os: nullableJ(c.target_os_j), architecture: nullableJ(c.target_architecture_j) },
      inputManifestHash: c.input_manifest_hash, dependencyResolutionHash: c.dependency_resolution_hash,
      workspaceSelectionHash: c.workspace_selection_hash, environmentFingerprint: c.environment_fingerprint,
      tests: c.tests, generatedPolicy: c.generated_policy, options: decodeM(c.options_m),
    })),
    containers: input("containers", c => ({
      id: c.id, context: c.context_id, kind: c.kind, name: decodeJ(c.name_j), nativeKey: decodeJ(c.native_key_j),
      parent: c.parent_id, declaration: c.declaration_id, ...details(c),
      origin: c.origin_kind === "repository" ? { kind: c.origin_kind,
        roots: children("container_roots", ["context_id", "container_id"], [c.context_id, c.id], r => r.path) }
        : { kind: c.origin_kind, coordinate: decodeJ(c.coordinate_j), version: nullableJ(c.version_j), fingerprint: c.fingerprint },
    })),
    memberships: input("memberships", m => ({ context: m.context_id, source: m.source_id, container: m.container_id, role: m.role })),
    declarations: input("declarations", d => {
      const context = d.context_id, id = d.id, key = ["context_id", "declaration_id"], values = [context, id];
      const origin = d.origin_kind === "repository" ? { kind: d.origin_kind, sites: children("declaration_sites", key, values, s =>
        ({ extent: span(s.extent_span_no), name: span(s.name_span_no), role: s.role })) }
        : d.origin_kind === "external" ? { kind: d.origin_kind, nativeKey: decodeJ(d.external_native_key_j) }
        : { kind: d.origin_kind, rule: decodeJ(d.synthetic_rule_j), basedOn: children("synthetic_bases", key, values, b => b.basis_id) };
      return { id, context, container: d.container_id, owner: d.owner_id, kind: d.kind, name: nullableJ(d.name_j),
        exported: d.exported, visibility: d.visibility, origin, type: typeUse(context, d.type_use_no), documentation: nullableJ(d.documentation_j), ...details(d),
        signatures: children("signatures", key, values, s => {
          const parameters = (kind: string) => children("signature_parameters", ["context_id", "signature_id", "list_kind"],
            [context, s.id, kind], p => p.declaration_id);
          return { id: s.id, span: span(s.span_no), parameters: parameters("parameter"), typeParameters: parameters("type-parameter"),
            receiver: s.receiver_mode === null ? null : { parameter: s.receiver_parameter_id, type: typeUse(context, s.receiver_type_use_no), mode: s.receiver_mode },
            returns: children("signature_returns", ["context_id", "signature_id"], [context, s.id], r =>
              ({ declaration: r.declaration_id, type: typeUse(context, r.type_use_no) })) };
        }) };
    }),
    occurrences: input("occurrences", o => {
      const context = o.context_id, key = ["context_id", "occurrence_id"], values = [context, o.id];
      const common = { id: o.id, context, kind: o.kind, span: span(o.span_no), enclosingDeclaration: o.enclosing_declaration_id, evidence: evidence(context, o.evidence_no) };
      if (o.kind === "reference") return { ...common, role: o.role, spelling: decodeJ(o.spelling_j), resolution: resolution(context, o.resolution_no) };
      const runtimeTargets = o.runtime_status === "set" ? { status: o.runtime_status, exhaustive: o.runtime_exhaustive,
        evidence: evidence(context, o.runtime_evidence_no), targets: children("occurrence_targets", key, values, t => t.declaration_id) }
        : o.runtime_status === "unknown" ? { status: o.runtime_status, reason: decodeJ(o.runtime_reason_j) } : { status: o.runtime_status };
      return { ...common, calleeSpan: span(o.callee_span_no), calleeReference: o.callee_reference_id, form: o.form, dispatch: o.dispatch,
        staticTarget: resolution(context, o.static_resolution_no), selectedSignature: o.selected_signature_id, runtimeTargets,
        typeArguments: children("occurrence_type_arguments", key, values, t => typeUse(context, t.type_use_no)) };
    }),
    relations: input("relations", r => ({
      id: r.id, context: r.context_id, kind: r.kind, evidence: evidence(r.context_id, r.evidence_no), ...details(r),
      ...(r.kind === "imports" ? { from: r.from_container_id, to: r.to_container_id, span: span(r.span_no) } : { from: r.from_declaration_id, to: r.to_declaration_id }),
      ...(r.kind === "implements" ? { subjectType: typeUse(r.context_id, r.subject_type_use_no), mode: r.mode } : {}),
    })),
    assessments: input("assessments", a => {
      const key = ["context_id", "unit_key"], values = [a.context_id, a.unit_key];
      return { context: a.context_id, container: a.container_id, semantics: a.semantics,
        files: children("assessment_files", key, values, f => ({ source: f.source_id, selection: f.selection, syntax: f.syntax, reason: nullableJ(f.reason_j) })),
        capabilities: Object.fromEntries(CAPABILITIES.map(capability => {
          const c = rows.one(rows.group("semantic_assessment_capabilities", [...key, "capability"], [...values, capability]));
          return [capability, { status: c.status, omitted: c.omitted,
            ...decodeNumericFields({ values: { emitted: c.emitted, ...(c.omitted === null ? {} : { omitted: c.omitted }) }, negative_zero_fields: c.negative_zero_fields }, SEMANTIC_NUMBERS),
            reasons: children("capability_reasons", [...key, "capability"], [...values, capability], r => decodeJ(r.reason_j)) }];
        })),
        diagnostics: children("assessment_diagnostics", key, values, d => d.diagnostic_id),
      };
    }),
    diagnostics: input("diagnostics", d => ({ id: d.id, context: d.context_id, phase: d.phase, severity: d.severity,
      code: decodeJ(d.code_j), message: decodeJ(d.message_j), span: span(d.span_no) })),
  };
}

function jsonText(value: unknown) {
  if (typeof value !== "string") throw Error("missing encoded header");
  const parsed = parseAnalysisJson(value, {});
  if (canonicalJson(parsed) !== value) throw Error("noncanonical encoded header");
  return parsed;
}
function compatibilityBase(rows: Rows, reserveBytes: (bytes: number) => void) {
  const header = restoreMetadata(rows.one(rows.all("analysis_compatibility_metadata")), rows.all(METADATA_FRAGMENT_TABLE), reserveBytes);
  const file = (id: unknown) => rows.one(rows.group("files", ["id"], [id])).path;
  const numeric = (s: Row, fields: SqlRow) =>
    decodeNumericFields({ values: fields, negative_zero_fields: s.negative_zero_fields }, COMPATIBILITY_NUMBERS);
  const optional = (r: Row, names: Record<string, string>) => Object.fromEntries(
    Object.entries(names).filter(([field]) => Array.isArray(r.present_fields) && r.present_fields.includes(field)).map(([field, column]) => [field, r[column]]));
  const collect = (table: string, decode: Mapper<SqlRow>, records = rows.all(table), collection = table) =>
    ordered(records, "input_ordinal", row => {
      const decoded = structuredClone(decode(row));
      for (const override of rows.group("analysis_compatibility_text_overrides", ["collection", "input_ordinal"], [collection, row.input_ordinal])) {
        if (typeof override.field_path !== "string") throw Error("invalid override path");
        const path = override.field_path.split("/");
        let target = decoded;
        for (const segment of path.slice(0, -1)) {
          if (!Object.hasOwn(target, segment)) throw Error("orphan override");
          const child = target[segment];
          if (!child || typeof child !== "object") throw Error("orphan override");
          target = child as SqlRow;
        }
        const key = path.at(-1)!;
        if (!Object.hasOwn(target, key) || target[key] !== "") throw Error("invalid override placeholder");
        target[key] = decodeJ(override.value_j);
      }
      return decoded;
    });
  const coverage = jsonText(header.coverage_json);
  jsonText(header.coverage_zero_markers_json);
  const base = {
    schemaVersion: 7, root: decodeJ(header.root_j), projects: jsonText(header.projects_json), coverage,
    configs: jsonText(header.configs_json), envDeclarations: jsonText(header.env_declarations_json),
    files: collect("files", f => {
      const roles = rows.group("file_roles", ["file_id"], [f.id]);
      return { path: f.path, module: f.module, hash: f.hash, reachedBy: f.reached_by, exports: f.exports,
        role: roles.length ? rows.one(roles).role : null,
        ...numeric(f, { lines: f.lines, bytes: f.bytes, fanIn: f.fan_in, fanOut: f.fan_out }) };
    }, rows.all("files").filter(f => f.skip_reason === null)),
    edges: collect("edges", e => ({ source: file(e.source_file_id), target: file(e.target_file_id), kind: e.kind,
      specifier: e.specifier, typeOnly: e.type_only, ...numeric(e, { line: e.line }) })),
    routes: collect("routes", r => ({ file: file(r.file_id), pattern: r.path, method: r.method, ...numeric(r, { line: r.line }) })),
    symbols: collect("symbols", s => {
      const extra = rows.one(rows.group("analysis_compatibility_symbol_extras", ["input_ordinal"], [s.input_ordinal]));
      return { file: file(s.file_id), name: s.name, kind: s.kind, exported: s.exported,
        ...optional(s, { exportKind: "export_kind", parameters: "parameters", returnType: "return_type", signature: "signature", documentation: "documentation" }),
        ...numeric(s, { line: s.line, ...(s.end_line === null ? {} : { endLine: s.end_line }) }),
        ...(extra.is_public_api_present ? { isPublicApi: extra.is_public_api } : {}) };
    }),
    manifests: collect("manifests", m => ({ path: m.path, dir: m.dir, project: m.project, ecosystem: m.ecosystem, name: m.name,
      workspaces: m.workspaces, scripts: m.scripts, problems: m.problems })),
    dependencies: collect("dependencies", d => ({ manifest: d.manifest_path, dir: d.dir, name: d.name, version: d.version, kind: d.kind,
      ...numeric(d, { importedBy: d.imported_by }),
      project: decodeJ(rows.one(rows.group("analysis_compatibility_dependency_extras", ["input_ordinal"], [d.input_ordinal])).project_j) })),
    configReferences: collect("config_references", c => ({ file: c.file_path, variable: c.variable, kind: c.kind,
      ...numeric(c, { line: c.line }), ...(c.detail_present ? { detail: c.detail } : {}) }), undefined, "configReferences"),
    entryPoints: collect("entry_points", e => ({ path: e.path, kind: e.kind, source: e.source, manifest: e.manifest_path,
      resolved: e.resolved, ...optional(e, { detail: "detail", unresolvedReason: "unresolved_reason", via: "via" }) }), undefined, "entryPoints"),
  };
  const layout = jsonText(header.layout_json);
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) throw Error("invalid compatibility layout");
  return restoreLayout(base, layout as Record<string, string[]>);
}

/** Derived rows, defaults and unused auxiliaries are checked by exact re-lowering. */
export function reconstructPhysicalEnvelope(tables: PhysicalTables, semantics: { status: "present" } | { status: "absent"; reason: string }, reserveBytes: (bytes: number) => void = () => {}, reserveIndex: (bytes: number) => void = () => {}) {
  const rows = new Rows(tables, reserveIndex);
  return { format: "anatomy-analysis", formatVersion: 1, base: compatibilityBase(rows, reserveBytes),
    semantics: semantics.status === "present" ? { status: "present", facts: semanticFacts(rows) } : semantics };
}
