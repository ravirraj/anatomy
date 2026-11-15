import { statSync } from "node:fs";
import path from "node:path";
import { dedupeEdges, fanCounts } from "./graph.ts";
import { dedupeConfigReferences, scanConfigObjects, scanEnvTemplates, scanSourceConfig } from "./config.ts";
import { discoverEntryPoints, resolveDeclaredEntries } from "./entries.ts";
import {
  SCHEMA_VERSION,
  type Coverage,
  type Dependency,
  type ParseResult,
  type ParsedFile,
  type Route,
  type SkippedFile,
} from "./types.ts";
import type { Role } from "../roles.ts";
import { NO_ROUTES, type FrameworkView } from "./adapters/types.ts";
import { walkRepository, withinProject, type WalkResult } from "./walk.ts";
import { emptyStageOutput, groupByStage, mergeStageOutputs, type LanguageParsedFile } from "./dispatch.ts";
import type { LanguageStageShared } from "./dispatch.ts";

export { packageNameOf } from "./js-ts.ts";

export type Selection = { root: string; walk: WalkResult };

export function parseRepository(directory: string): ParseResult {
  return parseSelection(selectFiles(directory));
}

// Selecting and parsing are separate calls so a caller can report which one
// it's in; together they are exactly parseRepository.
export function selectFiles(directory: string): Selection {
  const root = path.resolve(directory);
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Not a directory: ${root}`);
  }
  return { root, walk: walkRepository(root) };
}

export function parseSelection({ root, walk }: Selection): ParseResult {

  // Per-language dispatch (Phase 6, P8.1; neutral seam P8.3). The walker
  // admitted only extensions whose registry language has a supported parser,
  // so every candidate here belongs to a stage; an unsupported language never
  // reaches one and never becomes a parsed file. Grouping is by stage, so the
  // JS/TS stage still receives all of its candidates — both language ids — in
  // one invocation and parses them exactly as before. The stage input's
  // shared half is built once: every stage gets the same walk facts, and the
  // zero-stage run (no admitted candidates at all) reassembles from them.
  // What comes back is neutral — source text, exports, symbols, edges,
  // coverage, and the per-project FrameworkViews the stage that owns the
  // syntax trees has already built. The assembly never inspects a parse
  // handle and never builds a view.
  const shared: LanguageStageShared = {
    root,
    walkSkipped: walk.skipped,
    excludedDirectories: walk.excludedDirectories,
    workspacePackages: walk.workspacePackages,
    projects: [...walk.adapters.keys()],
    projectOf: walk.projectOf,
  };
  const stageOutputs = [...groupByStage(walk.candidates).entries()].map(([stage, candidates]) =>
    stage.parse({ ...shared, candidates }),
  );
  const merged = stageOutputs.length > 0 ? mergeStageOutputs(stageOutputs) : emptyStageOutput(shared);
  const parsed: readonly LanguageParsedFile[] = merged.parsed;
  const skipped: SkippedFile[] = [...walk.skipped, ...merged.syntaxSkipped].sort((a, b) => a.path.localeCompare(b.path));
  const coverage: Coverage["imports"] = merged.imports;
  const rawEdges = merged.edges;
  const exportsOf = merged.exportsByFile;
  const symbolsOf = merged.symbolsByFile;
  const callCoverage = merged.calls;
  // Views are optional per stage (a stage with no framework-view capability
  // omits the field; today every stage that runs is view-capable, so a
  // project's view is always present). The assembly is a pure consumer.
  const views = merged.views ?? new Map<string, FrameworkView>();

  const edges = dedupeEdges(rawEdges);
  const paths = parsed.map((entry) => entry.candidate.path);
  const fan = fanCounts(paths, edges);

  // ---- Phase 4: packaging, configuration and entry points ----
  // Everything below is read from what the walk already collected plus the
  // parsed text. No second filesystem pass, no question text, no model.
  const conventions = applyAdapters(walk, views, skipped);

  const manifests = walk.manifests.map((m) => m.manifest);
  const dependencies = countDependencyImports(
    walk.manifests.flatMap((m) => m.dependencies),
    merged.barePackagesByFile,
    walk.projectOf,
  );

  const declaredEntries = walk.manifests.flatMap((m) => resolveDeclaredEntries(m.manifest, m.declared));
  const textOf = new Map(parsed.map(({ candidate, sourceText }) => [candidate.path, sourceText]));
  const entryPoints = discoverEntryPoints({
    declared: declaredEntries,
    files: paths,
    otherFiles: walk.otherFiles,
    textOf,
    routes: conventions.routes,
    edges,
    packageDirs: walk.manifestDirs,
  });

  const configReferences = dedupeConfigReferences([
    ...parsed.flatMap(({ candidate, sourceText }) => {
      return [...scanSourceConfig(candidate.path, sourceText), ...scanConfigObjects(candidate.path, sourceText)];
    }),
    ...scanEnvTemplates(root).references,
  ]);
  const envDeclarations = scanEnvTemplates(root).declarations;

  const symbols = paths
    .flatMap((file) => (symbolsOf.get(file) ?? []).map((s) => ({ ...s, file })))
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const files: ParsedFile[] = parsed
    .map(({ candidate }) => ({
      path: candidate.path,
      module: candidate.module,
      lines: candidate.lines,
      bytes: candidate.bytes,
      hash: candidate.hash,
      fanIn: fan.get(candidate.path)?.fanIn ?? 0,
      fanOut: fan.get(candidate.path)?.fanOut ?? 0,
      reachedBy: candidate.reachedBy,
      role: conventions.roles.get(candidate.path) ?? null,
      exports: exportsOf.get(candidate.path) ?? [],
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  if (files.length + skipped.length !== walk.found) {
    throw new Error(`Coverage doesn't add up: found ${walk.found}, parsed ${files.length}, skipped ${skipped.length}`);
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    root,
    projects: walk.projects,
    files,
    edges,
    routes: conventions.routes,
    symbols,
    manifests,
    dependencies,
    configReferences,
    envDeclarations,
    entryPoints,
    coverage: {
      files: {
        found: walk.found,
        parsed: files.length,
        skipped: skipped.length,
        skippedFiles: skipped,
        excludedDirectories: walk.excludedDirectories,
      },
      imports: coverage,
      routes: { omitted: conventions.omitted, withheld: conventions.withheld },
      calls: callCoverage,
    },
    configs: merged.resolver.configs(),
    nonCodeCandidates: walk.nonCodeCandidates,
  };
}

/**
 * Records, for each declared dependency, how many parsed files import that
 * package by bare specifier. This is reachability from indexed source, not
 * usage proof: a dependency nothing imports may still be used by a config
 * file, a CLI, a script or a file the parser skipped.
 *
 * Counts are per project, so a monorepo's two packages never borrow each
 * other's imports: a dependency declared by packages/web is counted against
 * packages/web's files only.
 */
function countDependencyImports(
  dependencies: readonly Dependency[],
  importsByFile: ReadonlyMap<string, ReadonlySet<string>>,
  projectOfFile: ReadonlyMap<string, string>,
): Dependency[] {
  const byProject = new Map<string, Map<string, number>>();
  for (const [file, packages] of importsByFile) {
    const project = projectOfFile.get(file) ?? ".";
    const forProject = byProject.get(project) ?? new Map<string, number>();
    for (const pkg of packages) forProject.set(pkg, (forProject.get(pkg) ?? 0) + 1);
    byProject.set(project, forProject);
  }
  return dependencies.map((d) => ({
    ...d,
    importedBy: byProject.get(d.project)?.get(d.name) ?? 0,
  }));
}

// Each project's adapter is asked about its own files, by project-relative
// path, and what it answers is mapped back to repository paths. Roles and
// routes are both read off the project's FrameworkView — built inside the
// stage that owns the syntax trees (P8.3) and handed over as the neutral v1
// record — once per project and handed to roleOf and routesFromView alike;
// an adapter with no route logic contributes none (Batch 3.3d.1).
function applyAdapters(
  walk: WalkResult,
  views: ReadonlyMap<string, FrameworkView>,
  skipped: readonly SkippedFile[],
) {
  const roles = new Map<string, Role>();
  const routes: Route[] = [];
  const omitted: Coverage["routes"]["omitted"] = [];
  const withheld: Coverage["routes"]["withheld"] = [];

  for (const [project, adapter] of walk.adapters) {
    // Every project has a view when a view-capable stage ran (it answers for
    // all of them, file-less ones included) and in the zero-stage run the
    // dispatch synthesizes them. A missing view would mean no view-capable
    // stage ran over this repository at all — no syntax was parsed, so no
    // role and no route can be read from it.
    const view = views.get(project);
    if (!view) continue;
    const toRepo = (p: string) => (project === "." ? p : `${project}/${p}`);
    for (const file of view.files) {
      const role = adapter.roleOf(file);
      if (role) roles.set(toRepo(file.path), role);
    }
    // A declaration file has no runtime code, so it can't hold anything an adapter reads.
    const unparsed = skipped
      .filter((f) => f.reason !== "declaration-file" && walk.projectOf.get(f.path) === project)
      .map((f) => withinProject(project, f.path));

    // Production routes read the view only (Batch 3.3d.1): every adapter with
    // route logic answers over routesFromView on the same instance roleOf
    // read, and an adapter with none contributes none. The legacy routes()
    // spellings are compatibility oracles — the route migration tests call
    // them directly; the orchestration never does.
    const report = adapter.routesFromView?.(view, unparsed) ?? NO_ROUTES;
    if (report.withheld !== null) {
      withheld.push({ project, reason: report.withheld });
      continue;
    }
    for (const r of report.routes) routes.push({ file: toRepo(r.path), method: r.method, pattern: r.pattern, line: r.line });
    for (const o of report.omitted) omitted.push({ file: toRepo(o.path), line: o.line, reason: o.reason });
  }

  // An array of paths on a decorator can name the same one twice.
  const unique = new Map(routes.map((r) => [`${r.method} ${r.pattern} ${r.file}`, r]));
  return {
    roles,
    routes: [...unique.values()].sort(
      (a, b) => a.pattern.localeCompare(b.pattern) || a.method.localeCompare(b.method) || a.file.localeCompare(b.file),
    ),
    omitted: omitted.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    withheld,
  };
}

export type * from "./types.ts";
