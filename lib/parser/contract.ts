import { ROLE_IDS } from "../roles.ts";
import {
  CONFIG_REFERENCE_KINDS,
  DEPENDENCY_KINDS,
  EDGE_KINDS,
  MANIFEST_ECOSYSTEMS,
  SCHEMA_VERSION,
  SYMBOL_KINDS,
  type ConfigReference,
  type ConfigReport,
  type Coverage,
  type Dependency,
  type Edge,
  type EdgeKind,
  type EntryPoint,
  type EnvDeclaration,
  type ExcludedDirectory,
  type ExcludedReason,
  type Manifest,
  type OmittedRoute,
  type ParseResult,
  type ParsedFile,
  type ParsedSymbol,
  type Project,
  type Route,
  type SkippedFile,
  type SkipReason,
  type StatusCounts,
  type UnresolvedImport,
  type UnresolvedReason,
  type WithheldRoutes,
} from "./types.ts";

// Reading the output file back goes through here, so a file written by an older
// parser or edited by hand fails loudly with the field that's wrong, instead of
// becoming a ParseResult by assertion.

const SKIP_REASONS: readonly SkipReason[] = ["declaration-file", "too-large", "binary", "symlink", "syntax-error", "unreadable"];
const EXCLUDED_REASONS: readonly ExcludedReason[] = ["non-code-file", "declaration-file", "target-skipped", "in-excluded-directory"];
const UNRESOLVED_REASONS: readonly UnresolvedReason[] = [
  "non-literal-dynamic-import",
  "non-literal-require",
  "file-not-found",
  "directory-without-index",
  "alias-target-not-found",
  "workspace-package-not-linked",
  "subpath-import-not-found",
];

export function serializeParseResult(result: ParseResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}

export function deserializeParseResult(text: string): ParseResult {
  return validateParseResult(JSON.parse(text));
}

export function validateParseResult(value: unknown): ParseResult {
  const o = object(value, "$");
  const schemaVersion = o.schemaVersion;
  if (schemaVersion !== SCHEMA_VERSION) {
    throw new ContractError("$.schemaVersion", `expected ${SCHEMA_VERSION}, got ${JSON.stringify(schemaVersion)}`);
  }
  const result: ParseResult = {
    schemaVersion,
    root: string(o.root, "$.root"),
    projects: array(o.projects, "$.projects", project),
    files: array(o.files, "$.files", parsedFile),
    edges: array(o.edges, "$.edges", edge),
    routes: array(o.routes, "$.routes", route),
    symbols: array(o.symbols, "$.symbols", symbol),
    manifests: array(o.manifests, "$.manifests", manifest),
    dependencies: array(o.dependencies, "$.dependencies", dependency),
    configReferences: array(o.configReferences, "$.configReferences", configReference),
    envDeclarations: array(o.envDeclarations, "$.envDeclarations", envDeclaration),
    entryPoints: array(o.entryPoints, "$.entryPoints", entryPoint),
    coverage: coverage(o.coverage, "$.coverage"),
    configs: array(o.configs, "$.configs", configReport),
    ...(Array.isArray(o.nonCodeCandidates) ? { nonCodeCandidates: o.nonCodeCandidates as ParseResult["nonCodeCandidates"] } : {}),
  };

  // Structural guarantees the rest of the app relies on, checked rather than trusted.
  const paths = new Set(result.files.map((f) => f.path));
  result.edges.forEach((e, i) => {
    if (!paths.has(e.source)) throw new ContractError(`$.edges[${i}].source`, `${e.source} is not a file in the output`);
    if (!paths.has(e.target)) throw new ContractError(`$.edges[${i}].target`, `${e.target} is not a file in the output`);
  });
  result.routes.forEach((r, i) => {
    if (!paths.has(r.file)) throw new ContractError(`$.routes[${i}].file`, `${r.file} is not a file in the output`);
  });
  result.symbols.forEach((s, i) => {
    if (!paths.has(s.file)) throw new ContractError(`$.symbols[${i}].file`, `${s.file} is not a file in the output`);
  });
  // An entry point marked resolved must name a file that is actually here; one
  // marked unresolved must not. The flag is the whole distinction between a
  // declaration that landed and one that did not, so it is verified.
  result.entryPoints.forEach((e, i) => {
    if (e.resolved && !paths.has(e.path)) {
      throw new ContractError(`$.entryPoints[${i}].resolved`, `${e.path} is marked resolved but is not a file in the output`);
    }
    if (!e.resolved && paths.has(e.path)) {
      throw new ContractError(`$.entryPoints[${i}].resolved`, `${e.path} is marked unresolved but is a file in the output`);
    }
    for (const via of e.via ?? []) {
      if (!paths.has(via)) throw new ContractError(`$.entryPoints[${i}].via`, `${via} is not a file in the output`);
    }
  });
  // A dependency's manifest must be one of the manifests listed, and a
  // configuration reference must sit in a file that exists — either an indexed
  // file or an environment template the parser recorded.
  const manifestPaths = new Set<string>();
  result.manifests.forEach((m, i) => {
    if (manifestPaths.has(m.path)) throw new ContractError(`$.manifests[${i}].path`, `duplicate manifest path: ${m.path}`);
    manifestPaths.add(m.path);
  });
  result.dependencies.forEach((d, i) => {
    if (!manifestPaths.has(d.manifest)) {
      throw new ContractError(`$.dependencies[${i}].manifest`, `${d.manifest} is not a manifest in the output`);
    }
  });
  const envPaths = new Set(result.envDeclarations.map((e) => e.path));
  result.configReferences.forEach((r, i) => {
    if (r.kind !== "env-example" && !paths.has(r.file)) {
      throw new ContractError(`$.configReferences[${i}].file`, `${r.file} is not a file in the output`);
    }
    if (r.kind === "env-example" && !envPaths.has(r.file)) {
      throw new ContractError(`$.configReferences[${i}].file`, `${r.file} is not an environment template in the output`);
    }
  });
  if (result.projects[0]?.path !== ".") throw new ContractError("$.projects[0].path", "the root must be the first project");
  const { found, parsed, skipped } = result.coverage.files;
  if (parsed !== result.files.length) throw new ContractError("$.coverage.files.parsed", `${parsed} but ${result.files.length} files listed`);
  if (found !== parsed + skipped) throw new ContractError("$.coverage.files.found", `${found} ≠ ${parsed} parsed + ${skipped} skipped`);
  return result;
}

export class ContractError extends Error {
  constructor(at: string, problem: string) {
    super(`Invalid parse output at ${at}: ${problem}`);
    this.name = "ContractError";
  }
}

function parsedFile(value: unknown, at: string): ParsedFile {
  const o = object(value, at);
  return {
    path: string(o.path, `${at}.path`),
    module: string(o.module, `${at}.module`),
    lines: count(o.lines, `${at}.lines`),
    bytes: count(o.bytes, `${at}.bytes`),
    hash: string(o.hash, `${at}.hash`),
    fanIn: count(o.fanIn, `${at}.fanIn`),
    fanOut: count(o.fanOut, `${at}.fanOut`),
    reachedBy: o.reachedBy === null ? null : string(o.reachedBy, `${at}.reachedBy`),
    role: o.role === null ? null : oneOf(o.role, `${at}.role`, ROLE_IDS),
    exports: array(o.exports, `${at}.exports`, string),
  };
}

function route(value: unknown, at: string): Route {
  const o = object(value, at);
  const method = string(o.method, `${at}.method`);
  if (!/^[A-Z]+$/.test(method)) throw new ContractError(`${at}.method`, `expected an upper-case method, got ${JSON.stringify(method)}`);
  const pattern = string(o.pattern, `${at}.pattern`);
  if (!pattern.startsWith("/")) throw new ContractError(`${at}.pattern`, `expected a pattern starting with /, got ${JSON.stringify(pattern)}`);
  return { file: string(o.file, `${at}.file`), method, pattern, line: count(o.line, `${at}.line`) };
}

function omittedRoute(value: unknown, at: string): OmittedRoute {
  const o = object(value, at);
  return { file: string(o.file, `${at}.file`), line: count(o.line, `${at}.line`), reason: string(o.reason, `${at}.reason`) };
}

function symbol(value: unknown, at: string): ParsedSymbol {
  const o = object(value, at);
  const declaration = {
    name: string(o.name, `${at}.name`),
    kind: oneOf(o.kind, `${at}.kind`, SYMBOL_KINDS),
    line: count(o.line, `${at}.line`),
    // Every optional field the declared ParsedSymbol type carries (types.ts),
    // preserved when present and validated when read. Nothing the parser
    // writes may be silently discarded on the way back in: serialize →
    // deserialize → serialize must be byte-stable (pinned by the contract
    // round-trip tests in the language-admission suite).
    ...(o.endLine === undefined ? {} : { endLine: count(o.endLine, `${at}.endLine`) }),
    exported: boolean(o.exported, `${at}.exported`),
    ...(o.exportKind === undefined
      ? {}
      : { exportKind: oneOf(o.exportKind, `${at}.exportKind`, ["named", "default", "none"] as const) }),
    ...(o.documentation === undefined ? {} : { documentation: string(o.documentation, `${at}.documentation`) }),
    ...(o.parameters === undefined
      ? {}
      : {
          parameters: array(o.parameters, `${at}.parameters`, (v, p) => {
            const parameter = object(v, p);
            return { name: string(parameter.name, `${p}.name`), type: string(parameter.type, `${p}.type`) };
          }),
        }),
    ...(o.returnType === undefined ? {} : { returnType: string(o.returnType, `${at}.returnType`) }),
    ...(o.signature === undefined ? {} : { signature: string(o.signature, `${at}.signature`) }),
    // The parser never emits `isPublicApi` (it is added after the parse, and
    // the IR conversion reads it off the symbol), so it never disturbs the
    // parser's key order above — but a serialized form that carries it must
    // keep it, not drop it on the way back in.
    ...(o.isPublicApi === undefined ? {} : { isPublicApi: boolean(o.isPublicApi, `${at}.isPublicApi`) }),
  };
  // Key order is part of the serialized contract (JSON.stringify writes object
  // keys in insertion order, and the frozen fixture files pin the parser's
  // order): the parser attaches `file` last, after the declaration it builds.
  return { ...declaration, file: string(o.file, `${at}.file`) };
}

function withheldRoutes(value: unknown, at: string): WithheldRoutes {
  const o = object(value, at);
  return { project: string(o.project, `${at}.project`), reason: string(o.reason, `${at}.reason`) };
}

function project(value: unknown, at: string): Project {
  const o = object(value, at);
  return { path: string(o.path, `${at}.path`), adapter: string(o.adapter, `${at}.adapter`) };
}

function edge(value: unknown, at: string): Edge {
  const o = object(value, at);
  return {
    source: string(o.source, `${at}.source`),
    target: string(o.target, `${at}.target`),
    kind: oneOf(o.kind, `${at}.kind`, EDGE_KINDS),
    typeOnly: boolean(o.typeOnly, `${at}.typeOnly`),
    specifier: string(o.specifier, `${at}.specifier`),
    line: count(o.line, `${at}.line`),
  };
}

function coverage(value: unknown, at: string): Coverage {
  const o = object(value, at);
  const files = object(o.files, `${at}.files`);
  const imports = object(o.imports, `${at}.imports`);
  const byKind = object(imports.byKind, `${at}.imports.byKind`);
  const external = object(imports.external, `${at}.imports.external`);
  const routes = object(o.routes, `${at}.routes`);
  const calls = object(o.calls, `${at}.calls`);
  return {
    files: {
      found: count(files.found, `${at}.files.found`),
      parsed: count(files.parsed, `${at}.files.parsed`),
      skipped: count(files.skipped, `${at}.files.skipped`),
      skippedFiles: array(files.skippedFiles, `${at}.files.skippedFiles`, skippedFile),
      excludedDirectories: array(files.excludedDirectories, `${at}.files.excludedDirectories`, excludedDirectory),
    },
    imports: {
      total: statusCounts(imports.total, `${at}.imports.total`),
      byKind: {
        import: statusCounts(byKind.import, `${at}.imports.byKind.import`),
        "re-export": statusCounts(byKind["re-export"], `${at}.imports.byKind.re-export`),
        "dynamic-import": statusCounts(byKind["dynamic-import"], `${at}.imports.byKind.dynamic-import`),
        require: statusCounts(byKind.require, `${at}.imports.byKind.require`),
        call: statusCounts(byKind.call, `${at}.imports.byKind.call`),
      },
      external: {
        package: count(external.package, `${at}.imports.external.package`),
        builtin: count(external.builtin, `${at}.imports.external.builtin`),
        "outside-root": count(external["outside-root"], `${at}.imports.external.outside-root`),
      },
      excluded: countsKeyedBy(imports.excluded, `${at}.imports.excluded`, EXCLUDED_REASONS),
      unresolvedByReason: countsKeyedBy(imports.unresolvedByReason, `${at}.imports.unresolvedByReason`, UNRESOLVED_REASONS),
      unresolved: array(imports.unresolved, `${at}.imports.unresolved`, unresolvedImport),
    },
    routes: {
      omitted: array(routes.omitted, `${at}.routes.omitted`, omittedRoute),
      withheld: array(routes.withheld, `${at}.routes.withheld`, withheldRoutes),
    },
    calls: {
      total: count(calls.total, `${at}.calls.total`),
      resolved: count(calls.resolved, `${at}.calls.resolved`),
      unresolved: count(calls.unresolved, `${at}.calls.unresolved`),
      unresolvedCalls: array(calls.unresolvedCalls, `${at}.calls.unresolvedCalls`, (v, p) => {
        const o = object(v, p);
        const from = string(o.from, `${p}.from`);
        const callee = string(o.callee, `${p}.callee`);
        const line = count(o.line, `${p}.line`);
        const reason = string(o.reason, `${p}.reason`);
        return { from, callee, line, reason };
      }),
    },
  };
}

function statusCounts(value: unknown, at: string): StatusCounts {
  const o = object(value, at);
  return {
    seen: count(o.seen, `${at}.seen`),
    internal: count(o.internal, `${at}.internal`),
    external: count(o.external, `${at}.external`),
    excluded: count(o.excluded, `${at}.excluded`),
    unresolved: count(o.unresolved, `${at}.unresolved`),
  };
}

function skippedFile(value: unknown, at: string): SkippedFile {
  const o = object(value, at);
  return {
    path: string(o.path, `${at}.path`),
    reason: oneOf(o.reason, `${at}.reason`, SKIP_REASONS),
    detail: string(o.detail, `${at}.detail`),
  };
}

function excludedDirectory(value: unknown, at: string): ExcludedDirectory {
  const o = object(value, at);
  return { path: string(o.path, `${at}.path`), reason: string(o.reason, `${at}.reason`) };
}

function unresolvedImport(value: unknown, at: string): UnresolvedImport {
  const o = object(value, at);
  return {
    from: string(o.from, `${at}.from`),
    specifier: string(o.specifier, `${at}.specifier`),
    kind: oneOf<EdgeKind>(o.kind, `${at}.kind`, EDGE_KINDS),
    line: count(o.line, `${at}.line`),
    reason: oneOf(o.reason, `${at}.reason`, UNRESOLVED_REASONS),
    detail: string(o.detail, `${at}.detail`),
  };
}

function configReport(value: unknown, at: string): ConfigReport {
  const o = object(value, at);
  return { path: string(o.path, `${at}.path`), errors: array(o.errors, `${at}.errors`, string) };
}

function manifest(value: unknown, at: string): Manifest {
  const o = object(value, at);
  return {
    path: string(o.path, `${at}.path`),
    dir: string(o.dir, `${at}.dir`),
    project: string(o.project, `${at}.project`),
    ecosystem: oneOf(o.ecosystem, `${at}.ecosystem`, MANIFEST_ECOSYSTEMS),
    name: o.name === null ? null : string(o.name, `${at}.name`),
    workspaces: array(o.workspaces, `${at}.workspaces`, string),
    scripts: array(o.scripts, `${at}.scripts`, (v, p) => {
      const s = object(v, p);
      return { name: string(s.name, `${p}.name`), command: string(s.command, `${p}.command`) };
    }),
    problems: array(o.problems, `${at}.problems`, string),
  };
}

function dependency(value: unknown, at: string): Dependency {
  const o = object(value, at);
  return {
    name: string(o.name, `${at}.name`),
    version: o.version === null ? null : string(o.version, `${at}.version`),
    kind: oneOf(o.kind, `${at}.kind`, DEPENDENCY_KINDS),
    manifest: string(o.manifest, `${at}.manifest`),
    dir: string(o.dir, `${at}.dir`),
    project: string(o.project, `${at}.project`),
    importedBy: count(o.importedBy, `${at}.importedBy`),
  };
}

function configReference(value: unknown, at: string): ConfigReference {
  const o = object(value, at);
  return {
    file: string(o.file, `${at}.file`),
    variable: string(o.variable, `${at}.variable`),
    line: count(o.line, `${at}.line`),
    kind: oneOf(o.kind, `${at}.kind`, CONFIG_REFERENCE_KINDS),
    ...(o.detail === undefined ? {} : { detail: string(o.detail, `${at}.detail`) }),
  };
}

function envDeclaration(value: unknown, at: string): EnvDeclaration {
  const o = object(value, at);
  return { path: string(o.path, `${at}.path`), keys: array(o.keys, `${at}.keys`, string) };
}

function entryPoint(value: unknown, at: string): EntryPoint {
  const o = object(value, at);
  const resolved = boolean(o.resolved, `${at}.resolved`);
  const reason = o.unresolvedReason === undefined ? undefined : oneOf(o.unresolvedReason, `${at}.unresolvedReason`, ["not-indexed", "not-found"] as const);
  // The reason exists only to explain an unresolved entry; carrying one on a
  // resolved entry would be a contradiction the rest of the app could act on.
  if (resolved && reason !== undefined) {
    throw new ContractError(`${at}.unresolvedReason`, "a resolved entry point cannot carry an unresolved reason");
  }
  if (!resolved && reason === undefined) {
    throw new ContractError(`${at}.unresolvedReason`, "an unresolved entry point must carry an unresolved reason");
  }
  return {
    path: string(o.path, `${at}.path`),
    kind: oneOf(o.kind, `${at}.kind`, ["declared", "inferred"] as const),
    source: string(o.source, `${at}.source`),
    manifest: o.manifest === null ? null : string(o.manifest, `${at}.manifest`),
    ...(o.detail === undefined ? {} : { detail: string(o.detail, `${at}.detail`) }),
    resolved,
    ...(reason === undefined ? {} : { unresolvedReason: reason }),
    ...(o.via === undefined ? {} : { via: array(o.via, `${at}.via`, string) }),
  };
}

function countsKeyedBy<K extends string>(value: unknown, at: string, keys: readonly K[]): Partial<Record<K, number>> {
  const o = object(value, at);
  const out: Partial<Record<K, number>> = {};
  for (const [key, n] of Object.entries(o)) {
    out[oneOf(key, `${at} key`, keys)] = count(n, `${at}.${key}`);
  }
  return out;
}

function object(value: unknown, at: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(at, "expected an object");
  return Object.fromEntries(Object.entries(value));
}

function array<T>(value: unknown, at: string, item: (value: unknown, at: string) => T): T[] {
  if (!Array.isArray(value)) throw new ContractError(at, "expected an array");
  return value.map((v, i) => item(v, `${at}[${i}]`));
}

function string(value: unknown, at: string): string {
  if (typeof value !== "string") throw new ContractError(at, "expected a string");
  return value;
}

function boolean(value: unknown, at: string): boolean {
  if (typeof value !== "boolean") throw new ContractError(at, "expected a boolean");
  return value;
}

function count(value: unknown, at: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new ContractError(at, "expected a non-negative integer");
  return value;
}

function oneOf<T extends string>(value: unknown, at: string, allowed: readonly T[]): T {
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) throw new ContractError(at, `expected one of ${allowed.join(", ")}, got ${JSON.stringify(value)}`);
  return match;
}
