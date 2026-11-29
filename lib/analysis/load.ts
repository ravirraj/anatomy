import type { SupabaseClient } from "@supabase/supabase-js";
import { validateParseResult } from "../parser/contract.ts";
import { SCHEMA_VERSION, type ParseResult } from "../parser/types.ts";
import { isCodeFile } from "../parser/walk.ts";
import { isModelRole, type ModelRole } from "../roles.ts";
import { AnalysisLoadError, loadServingAnalysis, resolveAnalysisPointer, servingPublicationCache } from "./serving.ts";
import type { Database } from "../supabase/database.types.ts";
import { WRITER_LIMITS } from "../semantic/writer-plan.ts";

type Db = SupabaseClient<Database>;

// PostgREST returns at most this many rows per request, so larger analyses
// are read in pages. Bounded by the analysis itself, never open-ended.
const PAGE = 1000;

type AnalysisInput = { id: string; label: string; coverage: unknown; projects: unknown };

export async function loadStoredAnalysis(
  db: Db,
  analysis: AnalysisInput & { expectedPublicationId?: string | null },
  options?: { reuseValidatedPublication?: boolean; batchPages?: boolean },
): Promise<{ result: ParseResult; modelRoles: Record<string, ModelRole> }> {
  const pointer = await resolveAnalysisPointer(db, analysis.id);
  if (analysis.expectedPublicationId !== undefined && analysis.expectedPublicationId !== pointer.publicationId) {
    throw new AnalysisLoadError("publication-turnover");
  }
  if (pointer.kind === "managed") {
    try {
      return await loadServingAnalysis(db, pointer, {
        ...(options?.reuseValidatedPublication ? { cache: servingPublicationCache } : {}), batchPages: options?.batchPages,
      });
    } catch (error) {
      if (error instanceof AnalysisLoadError) throw error;
      throw new AnalysisLoadError("rpc-failure");
    }
  }
  const legacy = await loadLegacyAnalysis(db, analysis);
  const final = await resolveAnalysisPointer(db, analysis.id);
  if (final.kind !== "legacy-unmanaged" || final.organizationId !== pointer.organizationId) {
    throw new AnalysisLoadError("publication-turnover");
  }
  return legacy;
}

// Rebuilds a complete analysis from its rows and puts it back through the
// parser's contract, so what the map draws is checked the same way a parser
// output file was: an edge to a file that isn't there, or counts that don't
// add up, fail by field instead of drawing. Reads with the caller's client,
// so the policies decide whether any of it comes back.
//
// A file's role in the parse result is convention's alone. Roles the model
// gave come back separately, so nothing downstream can mistake a label for a
// fact the parser established.
async function loadLegacyAnalysis(
  db: Db,
  analysis: AnalysisInput,
): Promise<{ result: ParseResult; modelRoles: Record<string, ModelRole> }> {
  const files = await readAll((from, to) =>
    db
      .from("files")
      .select("id, path, module, lines, bytes, hash, fan_in, fan_out, reached_by, exports, skip_reason, skip_detail, file_roles(role, source)")
      .eq("analysis_id", analysis.id)
      .order("id")
      .range(from, to),
  );
  const edges = await readAll((from, to) =>
    db
      .from("edges")
      .select("source_file_id, target_file_id, kind, type_only, specifier, line")
      .eq("analysis_id", analysis.id)
      .order("id")
      .range(from, to),
  );

  const routes = await readAll((from, to) =>
    db.from("routes").select("file_id, method, path, line").eq("analysis_id", analysis.id).order("id").range(from, to),
  );

  const symbols = await readAll((from, to) =>
    db.from("symbols").select("file_id, name, kind, line, exported, end_line, export_kind, parameters, return_type, signature, documentation").eq("analysis_id", analysis.id).order("id").range(from, to),
  );

  // Phase 4. Manifests and entry points are standalone; dependencies and
  // configuration references resolve their file by path here, the same way
  // they were stored.
  const manifests = await readAll((from, to) =>
    db
      .from("manifests")
      .select("path, dir, project, ecosystem, name, workspaces, scripts, problems")
      .eq("analysis_id", analysis.id)
      .order("path")
      .range(from, to),
  );
  const dependencies = await readAll((from, to) =>
    db
      .from("dependencies")
      .select("manifest_path, dir, name, version, kind, imported_by")
      .eq("analysis_id", analysis.id)
      .order("id")
      .range(from, to),
  );
  const configReferences = await readAll((from, to) =>
    db
      .from("config_references")
      .select("file_path, variable, line, kind, detail")
      .eq("analysis_id", analysis.id)
      .order("id")
      .range(from, to),
  );
  const entryPoints = await readAll((from, to) =>
    db
      .from("entry_points")
      .select("path, kind, source, manifest_path, detail, resolved, unresolved_reason, via")
      .eq("analysis_id", analysis.id)
      .order("id")
      .range(from, to),
  );
  const envDeclarations = await readAll((from, to) =>
    db
      .from("config_references")
      .select("file_path, variable")
      .eq("analysis_id", analysis.id)
      .eq("kind", "env-example")
      .order("id")
      .range(from, to),
  );

  const pathOf = new Map(files.map((f) => [f.id, f.path]));
  const parsed = files.filter((f) => f.skip_reason === null && isCodeFile(f.path));
  const skipped = files.filter((f) => f.skip_reason !== null);
  const coverage = typeof analysis.coverage === "object" && analysis.coverage !== null ? analysis.coverage : {};
  const coverageFiles: unknown = Reflect.get(coverage, "files");

  const modelRoles: Record<string, ModelRole> = {};
  for (const f of parsed) {
    const role = f.file_roles[0];
    if (role?.source !== "model") continue;
    if (!isModelRole(role.role)) throw new Error(`Stored model role "${role.role}" on ${f.path} isn't one a model may give`);
    modelRoles[f.path] = role.role;
  }

  const result = validateParseResult({
    schemaVersion: SCHEMA_VERSION,
    root: analysis.label,
    projects: analysis.projects,
    files: parsed
      .map((f) => ({
        path: f.path,
        module: f.module,
        lines: f.lines,
        bytes: f.bytes,
        hash: f.hash,
        fanIn: f.fan_in,
        fanOut: f.fan_out,
        reachedBy: f.reached_by,
        // One row at most: file_id is unique in file_roles.
        role: f.file_roles[0]?.source === "convention" ? f.file_roles[0].role : null,
        exports: f.exports,
      }))
      .sort((a, b) => a.path.localeCompare(b.path)),
    edges: edges.map((e) => ({
      source: pathOf.get(e.source_file_id),
      target: pathOf.get(e.target_file_id),
      kind: e.kind,
      typeOnly: e.type_only,
      specifier: e.specifier,
      line: e.line,
    })),
    routes: routes
      .map((r) => ({ file: pathOf.get(r.file_id), method: r.method, pattern: r.path, line: r.line }))
      .sort((a, b) => a.pattern.localeCompare(b.pattern) || a.method.localeCompare(b.method) || (a.file ?? "").localeCompare(b.file ?? "")),
    symbols: symbols
      .map((s) => ({
        file: pathOf.get(s.file_id), name: s.name, kind: s.kind, line: s.line, exported: s.exported,
        // SQL null is an absent optional parser field; empty values are data.
        ...(s.end_line === null ? {} : { endLine: s.end_line }),
        ...(s.export_kind === null ? {} : { exportKind: s.export_kind }),
        ...(s.parameters === null ? {} : { parameters: s.parameters }),
        ...(s.return_type === null ? {} : { returnType: s.return_type }),
        ...(s.signature === null ? {} : { signature: s.signature }),
        ...(s.documentation === null ? {} : { documentation: s.documentation }),
      }))
      .sort((a, b) => (a.file ?? "").localeCompare(b.file ?? "") || a.line - b.line),
    manifests: manifests.map((m) => ({
      path: m.path,
      dir: m.dir,
      project: m.project,
      ecosystem: m.ecosystem,
      name: m.name,
      workspaces: m.workspaces,
      scripts: m.scripts,
      problems: m.problems,
    })),
    dependencies: dependencies.map((d) => ({
      name: d.name,
      version: d.version,
      kind: d.kind,
      manifest: d.manifest_path,
      dir: d.dir,
      project: manifests.find((m) => m.path === d.manifest_path)?.project ?? ".",
      importedBy: d.imported_by,
    })),
    configReferences: configReferences.map((r) => ({
      file: r.file_path,
      variable: r.variable,
      line: r.line,
      kind: r.kind,
      ...(r.detail === null ? {} : { detail: r.detail }),
    })),
    envDeclarations: [...new Set(envDeclarations.map((r) => r.file_path))].sort().map((path) => ({
      path,
      keys: envDeclarations.filter((r) => r.file_path === path).map((r) => r.variable).sort(),
    })),
    entryPoints: entryPoints.map((e) => ({
      path: e.path,
      kind: e.kind,
      source: e.source,
      manifest: e.manifest_path,
      ...(e.detail === null ? {} : { detail: e.detail }),
      resolved: e.resolved,
      ...(e.unresolved_reason === null ? {} : { unresolvedReason: e.unresolved_reason }),
      ...(Array.isArray(e.via) && e.via.length > 0 ? { via: e.via } : {}),
    })),
    coverage: {
      ...coverage,
      files: {
        ...(typeof coverageFiles === "object" && coverageFiles !== null ? coverageFiles : {}),
        skippedFiles: skipped
          .map((f) => ({ path: f.path, reason: f.skip_reason, detail: f.skip_detail }))
          .sort((a, b) => a.path.localeCompare(b.path)),
      },
    },
    // Config problems aren't stored; nothing on the map reads them.
    configs: [],
  });
  return { result, modelRoles };
}

export async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, expectedCount?: number): Promise<T[]> {
  const rows: T[] = [];
  let bytes = 0;
  for (let from = 0; ;) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`Reading the stored analysis failed: ${error.message}`);
    if (!data?.length) break;
    bytes += Buffer.byteLength(JSON.stringify(data));
    if (rows.length + data.length > WRITER_LIMITS.planRows || bytes > WRITER_LIMITS.planBytes) throw new Error("Stored analysis pagination budget exceeded");
    rows.push(...data);
    if (data.length < PAGE && (expectedCount === undefined || rows.length >= expectedCount)) break;
    // A deployment may cap responses below the requested range size.
    from += data.length;
  }
  return rows;
}

/** Reuse the existing pager only when the counted first response is incomplete.
 * Small historical/adapted reads retain their original row order. Production
 * callers request exact counts; missing counts retain the old 1000-row guard.
 */
export async function readComplete<T>(first: PromiseLike<{ data: T[] | null; error: { message: string } | null; count?: number | null }>,
  page: Parameters<typeof readAll<T>>[0]): Promise<T[]> {
  const { data, error, count } = await first;
  if (error) throw new Error(`Reading the stored analysis failed: ${error.message}`);
  const rows = data ?? [];
  if (typeof count === "number" && (!Number.isSafeInteger(count) || count < rows.length || count > WRITER_LIMITS.planRows)) throw new Error("Invalid stored analysis row count");
  if (Buffer.byteLength(JSON.stringify(rows)) > WRITER_LIMITS.planBytes) throw new Error("Stored analysis pagination budget exceeded");
  if (count === rows.length || (count == null && rows.length < PAGE)) return rows;
  const complete = await readAll(page, count ?? undefined);
  if (typeof count === "number" && complete.length !== count) throw new Error("Stored analysis changed during pagination");
  return complete;
}
