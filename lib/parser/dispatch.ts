// The per-language parser dispatch (Phase 6, P8.1; neutral seam P8.3).
//
// The walker admits a candidate only when the language registry both
// recognizes its extension and names a supported parser for that language
// (lib/ir/languages.ts — recognition is not support). Dispatch finishes the
// seam: admitted candidates are grouped by the stage that parses their
// language, and each stage receives its language's whole candidate list in
// one call. Adding a language means registering a stage here and setting the
// registry's `adapter` — never editing the walker, the validator, the store
// or the retrieval engine.
//
// The seam is language-neutral: what crosses it is normalized facts (paths,
// source text, exports, symbols, edges, coverage) plus, for a stage that
// powers the framework adapters, the finished per-project FrameworkViews —
// the neutral v1 records from lib/parser/adapters/types.ts. No parse handle,
// no syntax tree and no parser-specific type crosses the seam; each stage
// owns its parser, its resolver and — when it has one — its view builder.
//
// The dispatch introduces no second persistence path and no second result
// contract: every stage answers into the same ParseResult sections, and the
// assembly (lib/parser/index.ts) is the only consumer of what stages return.
//
// The stage table and the registry must agree about which languages parse;
// `validateDispatch` checks both directions, and the dispatch tests run it.

import { detectLanguage, isLanguageSupported, LANGUAGE_REGISTRY, type LanguageId } from "../ir/languages.ts";
import { withinProject, type CandidateFile } from "./walk.ts";
import { FRAMEWORK_VIEW_VERSION, type FrameworkView } from "./adapters/types.ts";
import type { ConfigReport, Coverage, Edge, ExcludedDirectory, ParsedSymbol, SkippedFile } from "./types.ts";
import type { SemanticFactsV1 } from "../semantic/types.ts";
import { emptyCounts, jsTsStage } from "./js-ts.ts";

/**
 * The walk facts every stage shares: everything the walk collected that a
 * stage's parse needs, independent of language. Each stage builds its own
 * resolver over its own parsed nodes and answers for every project listed.
 */
export type LanguageStageShared = {
  root: string;
  /** Files the walk skipped before parsing (declaration files, symlinks, unreadable, …). */
  walkSkipped: readonly SkippedFile[];
  /** The walk's own collections, handed to the stage's resolver unchanged. */
  excludedDirectories: ExcludedDirectory[];
  workspacePackages: Set<string>;
  /** Every project the walk produced, in walk order — the projects adapters answer for. */
  projects: readonly string[];
  /** The project of every file the walk found, parsed or skipped. */
  projectOf: ReadonlyMap<string, string>;
  /**
   * Opt-in semantic facts request (Phase 6, Batch 1). Presence asks every
   * stage to also produce its language's SemanticFacts v1 snapshot; absence
   * means none is produced and no stage pays for one. The identity is the
   * analysis-input half, computed once by the assembly from the walk's own
   * records; each stage adds only what is its own to say (language,
   * analyzer, toolchain) when it builds its AnalysisContext.
   */
  semantics?: SemanticsIdentity;
};

/**
 * The analysis-input identity of a semantics-requesting run. Everything here
 * is either caller-supplied or derived from the walk's own records — never a
 * host path, never fabricated resolution or environment claims (the sentinels
 * name what the run did not do instead of pretending it did).
 */
export type SemanticsIdentity = {
  /** Portable repository identity; "local" when the caller names nothing. */
  repositoryKey: string;
  /** Caller-supplied revision, or the walk's snapshot digest. */
  revision: string;
  /** Digest over the manifests the walk read. */
  inputManifestHash: string;
  /** Sentinel digest: no dependency resolution happens inside a parse run. */
  dependencyResolutionHash: string;
  /** Digest over the workspace packages the walk selected. */
  workspaceSelectionHash: string;
  /** Sentinel digest: the run records nothing about its environment yet. */
  environmentFingerprint: string;
};

/** What one language's parse needs: the shared walk facts plus its own candidates. */
export type LanguageStageInput = LanguageStageShared & {
  candidates: readonly CandidateFile[];
};

/**
 * One successfully parsed file, in language-neutral terms: the walk's own
 * candidate record and the file's source text. No syntax tree crosses the
 * seam — a stage that needs one keeps it private (the JS/TS stage's parse
 * handle never leaves lib/parser/js-ts.ts).
 */
export type LanguageParsedFile = { candidate: CandidateFile; sourceText: string };

/** What one language's parse contributes to the ParseResult assembly. All maps are keyed by repository-relative path. */
export type LanguageStageOutput = {
  parsed: readonly LanguageParsedFile[];
  /** Files this stage's own gate refused (today: syntax errors). The walk's own skips stay the caller's. */
  syntaxSkipped: readonly SkippedFile[];
  /** Finished configuration reports. Discovery and resolution stay private to the stage. */
  configs: ConfigReport[];
  exportsByFile: ReadonlyMap<string, string[]>;
  symbolsByFile: ReadonlyMap<string, readonly Omit<ParsedSymbol, "file">[]>;
  /** Un-deduplicated edges; the assembly dedupes across stages. */
  edges: readonly Edge[];
  imports: Coverage["imports"];
  calls: Coverage["calls"];
  /** Bare package specifiers each parsed file imports, for dependency reachability. */
  barePackagesByFile: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * Per-project FrameworkViews from a stage that powers the framework
   * adapters: the neutral v1 records, built inside the stage over its own
   * parse handles, the walk's shared skips and the stage's own resolver. A
   * view-capable stage answers for every project in the input — including
   * projects where it parsed nothing, whose views carry only the walk's
   * skipped files, so a route reader's withhold logic over unparsed files is
   * unchanged. A stage with no framework-view capability omits the field;
   * its language never receives a view, and none is manufactured for it.
   */
  views?: ReadonlyMap<string, FrameworkView>;
  /**
   * This stage's SemanticFacts v1 snapshot, produced only when the run opted
   * in (the shared input carries a SemanticsIdentity) and validated against
   * the semantic contract before it is set. Each stage speaks for its own
   * language: one analysis context, its sources, containers, declarations
   * and relations. Absent when not requested.
   */
  semantics?: (fileLimit?: number) => SemanticFactsV1;
};

/** One language's parser. `languages` lists the registry ids it handles; several ids may share one stage. */
export type LanguageStage = {
  languages: readonly LanguageId[];
  parse(input: LanguageStageInput): LanguageStageOutput;
};

const LANGUAGE_STAGES: readonly LanguageStage[] = [jsTsStage];

/** The stage that parses this language, or null while the language is recognized but unsupported. */
export function stageFor(language: LanguageId): LanguageStage | null {
  return LANGUAGE_STAGES.find((stage) => stage.languages.includes(language)) ?? null;
}

/**
 * The output of parsing zero files — what a run with no admitted candidates
 * reassembles into. No stage discovered configuration, so reports are empty.
 * The per-project views are what a
 * view-capable stage would answer with over no files of its own: empty
 * `files`, the project's walk-skipped files carried as the view's `skipped`.
 * That last part is load-bearing: a route reader withholds over unparsed
 * files even when nothing parsed, so the zero-stage run must still hand the
 * adapters a view per project. The records are built as the neutral literal —
 * no stage ran, so no parse handle or syntax exists to read — and the
 * dispatch tests pin them deep-equal to what the view builder produces for
 * the same inputs.
 */
export function emptyStageOutput(shared: LanguageStageShared): LanguageStageOutput {
  const views = new Map<string, FrameworkView>();
  for (const project of shared.projects) {
    views.set(project, {
      viewVersion: FRAMEWORK_VIEW_VERSION,
      project,
      files: [],
      skipped: shared.walkSkipped
        .filter((file) => shared.projectOf.get(file.path) === project)
        .map((file) => ({ path: withinProject(project, file.path), reason: file.reason }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    });
  }
  return {
    parsed: [],
    syntaxSkipped: [],
    configs: [],
    exportsByFile: new Map(),
    symbolsByFile: new Map(),
    barePackagesByFile: new Map(),
    edges: [],
    imports: {
      total: emptyCounts(),
      byKind: {
        import: emptyCounts(),
        "re-export": emptyCounts(),
        "dynamic-import": emptyCounts(),
        require: emptyCounts(),
        call: emptyCounts(),
      },
      external: { package: 0, builtin: 0, "outside-root": 0 },
      excluded: {},
      unresolvedByReason: {},
      unresolved: [],
    },
    calls: { total: 0, resolved: 0, unresolved: 0, unresolvedCalls: [] },
    views,
    // A run with no admitted candidates has no language and no stage, so no
    // analysis context is manufactured: when semantics were requested the
    // snapshot is the contract's own all-empty shape, which validates.
    semantics: shared.semantics
      ? () => ({
          semanticVersion: 1,
          sources: [],
          contexts: [],
          containers: [],
          memberships: [],
          declarations: [],
          occurrences: [],
          relations: [],
          assessments: [],
          diagnostics: [],
        })
      : undefined,
  };
}

/**
 * Groups admitted candidates by the stage that parses them. Grouping is by
 * stage, not by language id, so a stage always parses its whole candidate
 * list in one invocation — the JS/TS stage builds one project per call, and
 * splitting it per language id would change cross-file behavior.
 *
 * An admitted candidate whose language has no stage is a walker/dispatch
 * disagreement (or an unclassified extension that slipped through) and fails
 * loudly here: a file is never silently dropped and never fabricated.
 */
export function groupByStage(candidates: readonly CandidateFile[]): Map<LanguageStage, CandidateFile[]> {
  const groups = new Map<LanguageStage, CandidateFile[]>();
  for (const candidate of candidates) {
    const language = detectLanguage(candidate.path);
    if (language === null) {
      throw new Error(`dispatch: admitted file ${candidate.path} is not classified by the language registry`);
    }
    const stage = stageFor(language);
    if (stage === null) {
      throw new Error(`dispatch: no parser stage for ${language} (${candidate.path}) — the walker admitted a file no stage parses`);
    }
    const group = groups.get(stage);
    if (group) group.push(candidate);
    else groups.set(stage, [candidate]);
  }
  return groups;
}

/**
 * Merges per-language stage outputs into one for the assembly. Keys never
 * collide — a file is parsed by exactly one stage — and a collision fails
 * loudly instead of letting one language's artifacts overwrite another's.
 * Coverage counts sum and their lists concatenate; edges concatenate (the
 * assembly dedupes across stages); views merge per project, where a second
 * view-capable stage claiming the same project is the same kind of
 * disagreement and fails loudly the same way.
 */
export function mergeStageOutputs(outputs: readonly LanguageStageOutput[]): LanguageStageOutput {
  const first = outputs[0];
  if (!first) throw new Error("dispatch: parse produced no stage outputs");
  const configs = mergeConfigReports(outputs.map((o) => o.configs));
  if (outputs.length === 1) return { ...first, configs };
  return {
    parsed: outputs.flatMap((o) => [...o.parsed]),
    syntaxSkipped: outputs.flatMap((o) => [...o.syntaxSkipped]),
    configs,
    // FrameworkView is owned by the stage that builds it; a second
    // view-capable stage for one repository is a disagreement, not a merge.
    views: mergeMaps(outputs.map((o) => o.views ?? new Map<string, FrameworkView>())),
    exportsByFile: mergeMaps(outputs.map((o) => o.exportsByFile)),
    symbolsByFile: mergeMaps(outputs.map((o) => o.symbolsByFile)),
    barePackagesByFile: mergeMaps(outputs.map((o) => o.barePackagesByFile)),
    edges: outputs.flatMap((o) => [...o.edges]),
    imports: mergeImports(outputs.map((o) => o.imports)),
    calls: mergeCalls(outputs.map((o) => o.calls)),
    semantics: outputs.some((output) => output.semantics) ? (limit) =>
      mergeSemanticsFacts(outputs.map((o) => o.semantics?.(limit)))! : undefined,
  };
}

/**
 * Semantic facts concatenate across stages: each part is one language's own
 * context-scoped snapshot, each already validated against the contract, and
 * sources never collide because a file parses exactly once. Only one stage
 * exists today; when a second language produces facts, the envelope entry
 * point re-validates the merged whole with the contract's validator.
 */
function mergeSemanticsFacts(parts: readonly (SemanticFactsV1 | undefined)[]): SemanticFactsV1 | undefined {
  const present = parts.filter((part): part is SemanticFactsV1 => part !== undefined);
  if (present.length === 0) return undefined;
  if (present.length === 1) return present[0];
  return {
    semanticVersion: 1,
    sources: present.flatMap((part) => part.sources),
    contexts: present.flatMap((part) => part.contexts),
    containers: present.flatMap((part) => part.containers),
    memberships: present.flatMap((part) => part.memberships),
    declarations: present.flatMap((part) => part.declarations),
    occurrences: present.flatMap((part) => part.occurrences),
    relations: present.flatMap((part) => part.relations),
    assessments: present.flatMap((part) => part.assessments),
    diagnostics: present.flatMap((part) => part.diagnostics),
  };
}

/** Same path means the same report; conflicting diagnostics must never be hidden. */
function mergeConfigReports(parts: readonly ConfigReport[][]): ConfigReport[] {
  const byPath = new Map<string, ConfigReport>();
  for (const reports of parts) {
    for (const report of reports) {
      const existing = byPath.get(report.path);
      if (existing) {
        if (existing.errors.length !== report.errors.length || existing.errors.some((error, i) => error !== report.errors[i])) {
          throw new Error(`dispatch: conflicting config reports for ${report.path}`);
        }
      } else {
        byPath.set(report.path, { path: report.path, errors: [...report.errors] });
      }
    }
  }
  return [...byPath.values()].sort((a, b) =>
    a.path.localeCompare(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
}

function mergeMaps<V>(parts: readonly ReadonlyMap<string, V>[]): Map<string, V> {
  const out = new Map<string, V>();
  for (const part of parts) {
    for (const [key, value] of part) {
      if (out.has(key)) throw new Error(`dispatch: two stages produced artifacts for ${key}`);
      out.set(key, value);
    }
  }
  return out;
}

function mergeImports(parts: readonly Coverage["imports"][]): Coverage["imports"] {
  const total = emptyCounts();
  const byKind = Object.fromEntries(
    Object.keys(parts[0]!.byKind).map((kind) => [kind, emptyCounts()]),
  ) as Coverage["imports"]["byKind"];
  const external = { package: 0, builtin: 0, "outside-root": 0 };
  const excluded: Coverage["imports"]["excluded"] = {};
  const unresolvedByReason: Coverage["imports"]["unresolvedByReason"] = {};
  const unresolved: Coverage["imports"]["unresolved"] = [];
  for (const part of parts) {
    for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += part.total[key];
    for (const kind of Object.keys(byKind) as (keyof typeof byKind)[]) {
      const counts = byKind[kind];
      const source = part.byKind[kind];
      for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] += source[key];
    }
    for (const key of Object.keys(external) as (keyof typeof external)[]) external[key] += part.external[key];
    for (const [key, count] of Object.entries(part.excluded)) {
      excluded[key as keyof typeof excluded] = (excluded[key as keyof typeof excluded] ?? 0) + count;
    }
    for (const [key, count] of Object.entries(part.unresolvedByReason)) {
      unresolvedByReason[key as keyof typeof unresolvedByReason] =
        (unresolvedByReason[key as keyof typeof unresolvedByReason] ?? 0) + count;
    }
    unresolved.push(...part.unresolved);
  }
  return { total, byKind, external, excluded, unresolvedByReason, unresolved };
}

function mergeCalls(parts: readonly Coverage["calls"][]): Coverage["calls"] {
  const calls: Coverage["calls"] = { total: 0, resolved: 0, unresolved: 0, unresolvedCalls: [] };
  for (const part of parts) {
    calls.total += part.total;
    calls.resolved += part.resolved;
    calls.unresolved += part.unresolved;
    calls.unresolvedCalls.push(...part.unresolvedCalls);
  }
  return calls;
}

/**
 * Self-check that the stage table and the registry agree about which
 * languages parse, in both directions. Checked in tests rather than trusted.
 */
export function validateDispatch(): void {
  for (const stage of LANGUAGE_STAGES) {
    for (const language of stage.languages) {
      if (!isLanguageSupported(language)) {
        throw new Error(`dispatch: a stage handles ${language}, but the registry marks it unsupported`);
      }
    }
  }
  for (const entry of LANGUAGE_REGISTRY) {
    if (entry.adapter !== null && stageFor(entry.id) === null) {
      throw new Error(`dispatch: the registry marks ${entry.id} supported, but no stage parses it`);
    }
  }
}
