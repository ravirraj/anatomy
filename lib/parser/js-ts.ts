// The JavaScript/TypeScript parser stage (Phase 6, P8.1; view ownership P8.3).
//
// This is the parser's original ts-morph pipeline, moved verbatim behind the
// dispatch seam (lib/parser/dispatch.ts). Nothing about how JS/TS is parsed
// changed: one ts-morph project per invocation, the syntactic-diagnostics
// gate that skips a file whole rather than parse it approximately, import
// resolution through the shared resolver, and call resolution against every
// parsed file's exports. The stage answers into the same ParseResult
// sections the assembly (lib/parser/index.ts) has always consumed.
//
// Since P8.3 the seam is language-neutral: no parse handle crosses it. The
// ts-morph SourceFile is private to this stage, and the per-project
// FrameworkViews the framework adapters read are built here — the same
// candidates, skips, project grouping and resolver the assembly used to
// build them with (P8.3, relocated from `applyAdapters`) — and handed over
// as the neutral v1 records from lib/parser/adapters/types.ts. Parsed files
// cross as their source text; the views are the only place syntax still
// reaches, and only inside this stage.
//
// One stage handles both registry ids: JavaScript and TypeScript files parse
// together, exactly as they did before the seam existed, so cross-file
// resolution between `.ts` and `.js` is unchanged.

import { Project, ts, type SourceFile } from "ts-morph";
import { extractCalls, extractExports, extractImportBindings, extractImports, extractSymbols } from "./extract.ts";
import { createResolver, type Resolver } from "./resolve.ts";
import { buildFrameworkView, type ViewSourceEntry } from "./adapters/view.ts";
import type { FrameworkView } from "./adapters/types.ts";
import type { LanguageStage, LanguageStageInput, LanguageStageOutput } from "./dispatch.ts";
import { produceJsTsSemantics, type SemanticImportSite } from "./semantic-js-ts.ts";
import type { CandidateFile } from "./walk.ts";
import type { Coverage, Edge, ImportStatus, ParsedSymbol, SkippedFile, StatusCounts } from "./types.ts";

/**
 * The stage's private parse record: the walk's candidate plus the syntax
 * tree this stage built for it. Neither leaves this module — the dispatch
 * seam carries the neutral `LanguageParsedFile` instead.
 */
type ParsedCandidate = { candidate: CandidateFile; sourceFile: SourceFile };

/** The package a bare specifier names: "@scope/pkg/sub/path" -> "@scope/pkg", "pkg/sub" -> "pkg". A specifier that names no package (an empty string, a bare "@scope") yields null rather than a guess. */
export function packageNameOf(specifier: string): string | null {
  const clean = specifier.split("?")[0]!.trim();
  if (!clean || clean.startsWith(".") || clean.startsWith("/")) return null;
  const parts = clean.split("/");
  if (clean.startsWith("@")) {
    return parts.length >= 2 && parts[0] && parts[1] ? `${parts[0]}/${parts[1]}` : null;
  }
  return parts[0] || null;
}

/**
 * Bare package specifiers each parsed file imports, keyed by file path. Built
 * from the resolver's own classification so a specifier counts as a package
 * only when the resolver said it was one: a relative path, an alias, a
 * workspace link and a Node builtin are all excluded by construction.
 */
function bareSpecifiersByFile(
  parsed: readonly ParsedCandidate[],
  resolver: Resolver,
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { candidate, sourceFile } of parsed) {
    const packages = new Set<string>();
    for (const found of extractImports(sourceFile)) {
      if (!found.literal) continue;
      const outcome = resolver.resolve(candidate.absolutePath, found.specifier, found.kind);
      if (outcome.status !== "external" || outcome.external !== "package") continue;
      const name = packageNameOf(found.specifier);
      if (name) packages.add(name);
    }
    if (packages.size > 0) out.set(candidate.path, packages);
  }
  return out;
}

function emptyCounts(): StatusCounts {
  return { seen: 0, internal: 0, external: 0, excluded: 0, unresolved: 0 };
}
export { emptyCounts };

function parseJsTs(input: LanguageStageInput): LanguageStageOutput {
  const { root, candidates, walkSkipped, excludedDirectories, workspacePackages, projects, projectOf } = input;

  // Parsing only: no lib, no type resolution. Imports are resolved separately
  // so every outcome can be classified rather than left to the compiler.
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
    compilerOptions: { allowJs: true, noLib: true, noResolve: true, types: [] },
  });
  const sourceFiles: ParsedCandidate[] = candidates.map((candidate) => ({
    candidate,
    sourceFile: project.createSourceFile(candidate.absolutePath, candidate.content, { overwrite: true }),
  }));
  const program = project.getProgram();

  const syntaxSkipped: SkippedFile[] = [];
  const parsed: ParsedCandidate[] = [];
  for (const entry of sourceFiles) {
    const [first, ...rest] = program.getSyntacticDiagnostics(entry.sourceFile);
    if (!first) {
      parsed.push(entry);
      continue;
    }
    // A file that doesn't parse cleanly would give a partial import list. Absent beats approximate.
    const message = ts.flattenDiagnosticMessageText(first.compilerObject.messageText, " ");
    syntaxSkipped.push({
      path: entry.candidate.path,
      reason: "syntax-error",
      detail: `line ${first.getLineNumber() ?? "?"}: ${message}${rest.length ? ` (+${rest.length} more)` : ""}`,
    });
  }
  // The resolver sees the walk's skips plus this stage's own: a specifier
  // pointing at a file either walk or gate refused classifies against it.
  const skipped: SkippedFile[] = [...walkSkipped, ...syntaxSkipped].sort((a, b) => a.path.localeCompare(b.path));

  const resolver = createResolver({
    root,
    nodes: new Set(parsed.map((entry) => entry.candidate.path)),
    skipped: new Map(skipped.map((file) => [file.path, file])),
    excludedDirectories,
    workspacePackages,
  });

  const coverage: Coverage["imports"] = {
    total: emptyCounts(),
    byKind: { import: emptyCounts(), "re-export": emptyCounts(), "dynamic-import": emptyCounts(), require: emptyCounts(), call: emptyCounts() },
    external: { package: 0, builtin: 0, "outside-root": 0 },
    excluded: {},
    unresolvedByReason: {},
    unresolved: [],
  };
  const rawEdges: Edge[] = [];
  const exportsOf = new Map<string, string[]>();
  const symbolsOf = new Map<string, Omit<ParsedSymbol, "file">[]>();
  // local binding name -> { target file, imported name } for internal imports
  const importMaps = new Map<string, Map<string, { target: string; imported: string }>>();
  // Opt-in only: the semantic producer reuses these very sites and outcomes,
  // so collecting them costs nothing when no run asks for semantics.
  const importSites: Map<string, SemanticImportSite[]> | null = input.semantics ? new Map() : null;

  for (const { candidate, sourceFile } of parsed) {
    exportsOf.set(candidate.path, extractExports(sourceFile));
    symbolsOf.set(candidate.path, extractSymbols(sourceFile));

    // Resolve imported binding names to their target files (for call resolution).
    const imap = new Map<string, { target: string; imported: string }>();
    for (const b of extractImportBindings(sourceFile)) {
      const outcome = resolver.resolve(candidate.absolutePath, b.specifier, "import");
      if (outcome.status === "internal") {
        imap.set(b.local, { target: outcome.target, imported: b.imported });
      }
    }
    importMaps.set(candidate.path, imap);

    for (const found of extractImports(sourceFile)) {
      const specifier = found.literal ? found.specifier : found.expression;
      const outcome: ImportStatus = found.literal
        ? resolver.resolve(candidate.absolutePath, found.specifier, found.kind)
        : {
            status: "unresolved",
            reason: found.kind === "require" ? "non-literal-require" : "non-literal-dynamic-import",
            detail: "the path is computed at runtime",
          };

      coverage.total.seen++;
      coverage.byKind[found.kind].seen++;
      coverage.total[outcome.status]++;
      coverage.byKind[found.kind][outcome.status]++;
      if (importSites) {
        const sites = importSites.get(candidate.path);
        if (sites) sites.push({ found, outcome });
        else importSites.set(candidate.path, [{ found, outcome }]);
      }

      switch (outcome.status) {
        case "internal":
          rawEdges.push({
            source: candidate.path,
            target: outcome.target,
            kind: found.kind,
            typeOnly: found.typeOnly,
            specifier,
            line: found.line,
          });
          break;
        case "external":
          coverage.external[outcome.external]++;
          break;
        case "excluded":
          coverage.excluded[outcome.reason] = (coverage.excluded[outcome.reason] ?? 0) + 1;
          break;
        case "unresolved":
          coverage.unresolvedByReason[outcome.reason] = (coverage.unresolvedByReason[outcome.reason] ?? 0) + 1;
          coverage.unresolved.push({
            from: candidate.path,
            specifier,
            kind: found.kind,
            line: found.line,
            reason: outcome.reason,
            detail: outcome.detail,
          });
          break;
      }
    }
  }

  // ---- Call relationships (Phase 3) ----
  const callCoverage: Coverage["calls"] = {
    total: 0,
    resolved: 0,
    unresolved: 0,
    unresolvedCalls: [],
  };

  for (const { candidate, sourceFile } of parsed) {
    const callSites = extractCalls(sourceFile);
    const symbols = symbolsOf.get(candidate.path) ?? [];
    const imap = importMaps.get(candidate.path) ?? new Map();
    // Helper: find the enclosing symbol for a line.
    const enclosingSymbol = (line: number): (typeof symbols)[number] | undefined =>
      symbols.find((s) => s.line <= line && (s.endLine ?? s.line) >= line);

    for (const site of callSites) {
      callCoverage.total++;
      const callee = site.callee.trim();
      // Resolve callee to a target file.
      let targetFile: string | null = null;
      let resolvedSymbolName: string | null = null;

      // Constructor / simple identifier / member expression base.
      const isMember = callee.includes(".");
      const baseName = isMember ? callee.split(".")[0]! : callee;
      const memberName = isMember ? callee.split(".").slice(1).join(".") : null;

      // 1. Local symbol in the same file.
      if (!isMember && symbols.some((s) => s.name === baseName)) {
        targetFile = candidate.path;
        resolvedSymbolName = baseName;
      }

      // 2. Imported binding.
      if (!targetFile) {
        const imp = imap.get(baseName);
        if (imp) {
          targetFile = imp.target;
          // Determine the exported name in the target.
          const targetExports = exportsOf.get(targetFile as string) ?? [];
          if (memberName) {
            if (targetExports.includes(memberName)) resolvedSymbolName = memberName;
            else resolvedSymbolName = memberName; // best-effort
          } else {
            const importedName = imp.imported;
            resolvedSymbolName = importedName === "default" ? "default" : importedName;
            // If target doesn't export it, mark unresolved.
            if (importedName !== "*" && importedName !== "default" && !targetExports.includes(importedName)) {
              targetFile = null;
            }
          }
        }
      }

      // 3. Namespace import member: ns.method()
      if (!targetFile && isMember) {
        const imp = imap.get(baseName);
        if (imp && imp.imported === "*") {
          targetFile = imp.target;
          const targetExports = exportsOf.get(targetFile as string) ?? [];
          if (memberName && targetExports.includes(memberName)) {
            resolvedSymbolName = memberName;
          } else if (memberName) {
            resolvedSymbolName = memberName;
          } else {
            targetFile = null;
          }
        }
      }

      if (targetFile && targetFile !== candidate.path) {
        // cross-file: ensure target exists in parsed files
        if (!exportsOf.has(targetFile as string)) targetFile = null;
      }

      if (targetFile) {
        callCoverage.resolved++;
        // Only cross-file calls become graph edges; intra-file calls are
        // recorded in coverage but do not create a file-level edge.
        if (targetFile !== candidate.path) {
          rawEdges.push({
            source: candidate.path,
            target: targetFile,
            kind: "call",
            typeOnly: false,
            specifier: callee,
            line: site.line,
          });
        }
      } else {
        callCoverage.unresolved++;
        callCoverage.unresolvedCalls.push({
          from: candidate.path,
          callee,
          line: site.line,
          reason: "unresolved-call",
        });
      }
    }
  }

  // ---- FrameworkView construction (Batch 3.1; owned here since P8.3) ----
  // The views the framework adapters read are built inside the stage that
  // owns the syntax trees, over the same candidates, skip list, project
  // grouping and resolver the assembly used to build them with — the loop is
  // relocated from `applyAdapters` verbatim. Entries enter in this stage's
  // parsed order, which is the walker's own candidate order, so the rank each
  // project's files reach here is the original walk order, recorded on the
  // view entry; the view's files array itself is sorted by path. Skipped
  // files are grouped per project from the combined walk+syntax skip list.
  // A view-capable stage answers for every project in its input, including
  // ones where it parsed nothing — those views carry only the walk's skipped
  // files, so a route reader's withhold logic over unparsed files is
  // unchanged.
  const views = new Map<string, FrameworkView>();
  for (const project of projects) {
    const entries: ViewSourceEntry[] = [];
    for (const entry of parsed) {
      if (entry.candidate.project !== project) continue;
      entries.push({
        path: entry.candidate.path,
        absolutePath: entry.candidate.absolutePath,
        source: entry.sourceFile,
        walkOrder: entries.length,
      });
    }
    views.set(
      project,
      buildFrameworkView({
        project,
        files: entries,
        skipped: skipped.filter((file) => projectOf.get(file.path) === project),
        resolveSpecifier: resolver.resolve,
      }),
    );
  }

  // This final resolver consumer can discover configs too. Snapshot reports
  // only after imports, calls, views and dependency reachability are finished.
  const barePackagesByFile = bareSpecifiersByFile(parsed, resolver);

  // ---- Opt-in SemanticFacts production (Phase 6, Batch 1) ----
  // Only a run that requested semantics produces them: the same parsed
  // handles, the same resolver outcomes the coverage loop just collected,
  // and the walk's own candidates answer into the language-neutral semantic
  // contract, validated before anything else sees them. The ParseResult
  // sections above are identical either way.
  const identity = input.semantics;
  const semantics = identity
    ? (fileLimit?: number) => produceJsTsSemantics({
        identity,
        candidates,
        parsed,
        syntaxSkipped,
        importsByPath: importSites ?? new Map(),
        exportsByPath: exportsOf,
        fileLimit,
      })
    : undefined;

  return {
    // The neutral seam record: the walk's candidate plus the file's source
    // text — the original content the walk read, which is byte-for-byte what
    // the parse handle's getFullText() returned (pinned by the dispatch
    // tests). The syntax tree itself stays here.
    parsed: parsed.map(({ candidate }) => ({ candidate, sourceText: candidate.content })),
    syntaxSkipped,
    configs: resolver.configs(),
    exportsByFile: exportsOf,
    symbolsByFile: symbolsOf,
    edges: rawEdges,
    imports: coverage,
    calls: callCoverage,
    barePackagesByFile,
    views,
    semantics,
  };
}

export const jsTsStage: LanguageStage = {
  languages: ["javascript", "typescript"],
  parse: parseJsTs,
};
