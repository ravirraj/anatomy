// The JS/TS SemanticFacts v1 producer (Phase 6, Batch 1 — the first slice).
//
// An opt-in producer: only when a run requests semantics (a SemanticsIdentity
// on the stage's shared input) does the JS/TS stage call into this module.
// It reuses everything the stage already accepted — the same ts-morph syntax
// trees, the same resolver outcomes the ParseResult coverage loop just
// collected, the same walk candidates and export lists — and answers into
// the language-neutral semantic contract (lib/semantic): sources, one
// analysis context, file-module containers, declarations with exact UTF-8
// byte spans and AST-ancestry ownership, and internal import relations
// backed by the resolver's own classification. Nothing here invents a second
// parser, identity system or coordinate system: identities come from
// lib/semantic/identity.ts, spans from lib/semantic/coordinates.ts, and the
// finished snapshot is validated with the contract's own validator before it
// leaves this module.
//
// Honesty rules for this slice:
//  - Only facts the existing evidence substantiates are emitted. References,
//    calls and type relations stay explicitly "unavailable" until reliable
//    occurrence-level binding evidence exists; no runtime targets, overload
//    selections, overrides, implementations or dynamic dispatch are ever
//    fabricated.
//  - TypeScript reports offsets in UTF-16 code units; the contract wants
//    UTF-8 bytes. Every file gets a code-unit→byte map built from the walk's
//    own content, and every span is built and validated against the file's
//    raw bytes through createSourceIndex. A file whose bytes are not the
//    UTF-8 encoding of its walked content is disclosed as "unavailable" with
//    a diagnostic, never adjusted.
//  - What the mapping cannot yet represent is counted and disclosed through
//    the capability assessments and diagnostics, not silently dropped. One
//    context covers both registry ids: the TypeScript compiler and resolver
//    analyze JavaScript and TypeScript as one module graph, so cross-file
//    edges between `.ts` and `.js` files are links inside a single context,
//    which is what the contract's integrity rules require.

import { createHash } from "node:crypto";
import { Node, SyntaxKind, ts, type SourceFile as TsSourceFile } from "ts-morph";
import { validateSemanticFacts } from "../semantic/contract.ts";
import { jsonSafetyUsage, limits, SemanticSizeError } from "../semantic/safety.ts";
import { createSourceIndex, type SourceIndex } from "../semantic/coordinates.ts";
import { containerId, contextId, declarationId, diagnosticId, relationId, sourceId } from "../semantic/identity.ts";
import type {
  AnalysisContext,
  Analyzer,
  CapabilityState,
  Container,
  ContainerId,
  Declaration,
  DeclarationId,
  DeclarationKind,
  DeclarationSite,
  Membership,
  SemanticDiagnostic,
  SemanticFactsV1,
  SemanticRelation,
  SourceFile as SemanticSource,
  SourceId,
  Span,
  UnitAssessment,
} from "../semantic/types.ts";
import type { SemanticsIdentity } from "./dispatch.ts";
import {
  analyzePropertyDefinerHelpers,
  collectShadowedNames,
  matchExecutableAssignment,
  matchPropertyDefinitionCall,
  type PropertyDefinerHelper,
  type RawImport,
} from "./extract.ts";
import type { ImportStatus, SkippedFile } from "./types.ts";
import type { CandidateFile } from "./walk.ts";

/**
 * One import site as the coverage loop saw it, with the resolver's outcome
 * attached verbatim. The producer adds no resolution of its own: whatever
 * ParseResult's coverage says about a site, semantics says the same thing.
 */
export type SemanticImportSite = { found: RawImport; outcome: ImportStatus };

export type JsTsSemanticsInput = {
  /** The analysis-input identity computed once by the assembly for this run. */
  identity: SemanticsIdentity;
  /** Every admitted candidate — parsed and syntax-refused alike. */
  candidates: readonly CandidateFile[];
  /** The stage's own parse records for the files its gate accepted. */
  parsed: readonly { candidate: CandidateFile; sourceFile: TsSourceFile }[];
  /** Files the stage's syntax gate refused whole. */
  syntaxSkipped: readonly SkippedFile[];
  /** Import sites and their resolver outcomes, keyed by file path. */
  importsByPath: ReadonlyMap<string, readonly SemanticImportSite[]>;
  /** The names each parsed file exports, as the stage's extractExports read them. */
  exportsByPath: ReadonlyMap<string, readonly string[]>;
  fileLimit?: number;
};

const ANALYZER: Analyzer = { name: "anatomy-js-ts", version: "1", factRulesVersion: "1" };
/** The one binding rule semantics cites for internal import relations: the stage's shared resolver classified the site. */
const RESOLVER_RULE = "anatomy.js-ts-resolver@1";

/** Declaration-shaped nodes this producer version maps but does not emit. Each bucket is disclosed in the assessment. */
const OMISSIONS = {
  expression: "unassigned named function and class expressions are not emitted by this producer version",
  signature: "index, call and construct signatures are not emitted by this producer version",
} as const;

type Visibility = Declaration["visibility"];
type OwnerRef = { id: DeclarationId; kind: DeclarationKind } | null;

/** One file's coordinate system: the validated source index plus the UTF-16 code-unit → UTF-8 byte offset map. */
type FileCoordinates = { index: SourceIndex; map: Uint32Array };

/**
 * Produces the JS/TS language's SemanticFacts v1 snapshot and validates it
 * (with the raw source bytes attached, so every emitted span is checked
 * against the original file bytes) before returning it. A contract failure
 * here is a producer bug and fails the run loudly — never an approximate
 * snapshot.
 */
export function produceJsTsSemantics(input: JsTsSemanticsInput): SemanticFactsV1 {
  const context = analysisContext(input.identity);

  // ---- sources: every admitted candidate, parsed or refused by the gate.
  // The walk's own record (hash, byte length) is the source's identity; the
  // raw bytes are reconstructed from the walked content and re-verified
  // against that record before any coordinate is built from them.
  const parsedByPath = new Map(input.parsed.map((entry) => [entry.candidate.path, entry]));
  const skippedByPath = new Map(input.syntaxSkipped.map((skip) => [skip.path, skip]));
  const sources: SemanticSource[] = [];
  const sourceRows: { source: SemanticSource; syntax: "parsed" | "syntax-error" | "unavailable" | "not-requested"; reason: string | null }[] = [];
  const budgetExcluded = new Set<string>();
  const rankedPaths = [...parsedByPath.keys()].sort();
  const fileLimit = input.fileLimit ?? rankedPaths.length;
  const selected = fileLimit < rankedPaths.length
    ? new Set(Array.from({ length: fileLimit }, (_, i) => rankedPaths[Math.floor(i * rankedPaths.length / fileLimit)]))
    : null;
  const usable = new Map<string, FileCoordinates>();
  const sourceOf = new Map<string, SourceId>();
  const bytesBySource = new Map<SourceId, Uint8Array>();
  const diagnostics: SemanticDiagnostic[] = [];

  for (const candidate of [...input.candidates].sort((a, b) => a.path.localeCompare(b.path))) {
    const source: SemanticSource = {
      id: sourceId(context.repositoryKey, candidate.path, candidate.hash),
      path: candidate.path,
      sha256: candidate.hash,
      bytes: candidate.bytes,
      generated: false,
    };
    sources.push(source);
    if (selected && parsedByPath.has(candidate.path) && !selected.has(candidate.path)) {
      budgetExcluded.add(candidate.path);
      sourceRows.push({ source, syntax: "not-requested", reason: "Semantic evidence omitted by the repository size budget" });
      continue;
    }
    const refused = skippedByPath.get(candidate.path);
    if (refused) {
      sourceRows.push({ source, syntax: "syntax-error", reason: refused.detail });
      diagnostics.push(
        diagnosticOf(context, "syntax", "error", "js-ts.syntax-error", `${candidate.path}: ${refused.detail}`, null),
      );
      continue;
    }
    // The walk hashed the file's raw bytes and handed us their UTF-8 decode.
    // Re-encoding must reproduce the hashed bytes exactly; if it does not,
    // the file is not valid UTF-8 and no byte coordinate for it can be
    // trusted — disclose, never adjust.
    const raw = new TextEncoder().encode(candidate.content);
    if (raw.length !== candidate.bytes || createHash("sha256").update(raw).digest("hex") !== candidate.hash) {
      sourceRows.push({
        source,
        syntax: "unavailable",
        reason: "the walked content is not the UTF-8 encoding of the file's hashed bytes; no byte coordinate for this file can be verified",
      });
      diagnostics.push(
        diagnosticOf(
          context,
          "loading",
          "error",
          "js-ts.unverifiable-bytes",
          `${candidate.path}: source bytes cannot be verified against the walk record`,
          null,
        ),
      );
      continue;
    }
    usable.set(candidate.path, { index: createSourceIndex(source, raw), map: byteMapOf(candidate.content) });
    sourceOf.set(candidate.path, source.id);
    bytesBySource.set(source.id, raw);
    sourceRows.push({ source, syntax: "parsed", reason: null });
  }

  // ---- containers: one file-module per coordinate-verified parsed file.
  // No root package container is manufactured: grouping files into packages
  // beyond what the walk already grouped needs evidence this slice does not
  // gather, so every module container stands alone with its project
  // directory as its origin root.
  const containers: Container[] = [];
  const memberships: Membership[] = [];
  const containerOf = new Map<string, ContainerId>();
  for (const path of usable.keys()) {
    const candidate = parsedByPath.get(path)?.candidate;
    if (!candidate) continue;
    const container: Container = {
      id: containerId({
        context: context.id,
        kind: "module",
        nativeKey: path,
        parent: null,
        origin: { kind: "repository", roots: [candidate.project] },
      }),
      context: context.id,
      kind: "module",
      name: path,
      nativeKey: path,
      parent: null,
      declaration: null,
      origin: { kind: "repository", roots: [candidate.project] },
    };
    containers.push(container);
    memberships.push({ context: context.id, source: sourceOf.get(path)!, container: container.id, role: "source" });
    containerOf.set(path, container.id);
  }

  // ---- declarations: an ancestry walk over each usable file's own syntax
  // tree. Every emitted declaration carries its exact byte extent, its name
  // span, and the enclosing emitted declaration as its owner.
  const declarations: Declaration[] = [];
  const omissionCounts = new Map<string, number>();
  const omit = (reason: string) => omissionCounts.set(reason, (omissionCounts.get(reason) ?? 0) + 1);

  for (const { candidate, sourceFile } of input.parsed) {
    const coordinates = usable.get(candidate.path);
    const container = containerOf.get(candidate.path);
    if (!coordinates || !container) continue; // already disclosed as unavailable
    walkFileDeclarations({
      context,
      container,
      sourceFile,
      exportsOf: input.exportsByPath.get(candidate.path) ?? [],
      coordinates,
      declarations,
      omit,
    });
    // Each emitted declaration occupies ~42 JSON nodes (origin, sites, two spans);
    // aborting once declarations alone exceed 1.1x maxNodes avoids building
    // doomed full-repo snapshots during parseSelectionEnvelope halving retries.
    if (declarations.length * 38 > limits().maxNodes * 1.1) {
      throw new SemanticSizeError("$.facts.declarations", "structural safety budget exceeded");
    }
  }

  // ---- imports: relations for exactly the sites the resolver classified as
  // internal; everything else is counted for the assessment, and unresolved
  // sites are additionally reported as diagnostics. The resolver outcome is
  // reused verbatim — semantics never re-resolves or second-guesses it.
  const relations: SemanticRelation[] = [];
  const importOmissions = { external: 0, excluded: 0, unresolved: 0, unverifiable: 0 };
  for (const [path, sites] of input.importsByPath) {
    const coordinates = usable.get(path);
    const from = containerOf.get(path);
    for (const { found, outcome } of sites) {
      if (!coordinates || !from || !found.site) {
        importOmissions.unverifiable++;
        continue;
      }
      if (outcome.status === "internal") {
        const to = containerOf.get(outcome.target);
        if (!to) {
          // The resolver resolved to an internal node, but that node's file
          // could not be coordinate-verified, so it has no container. The
          // site is disclosed as an omission rather than linked to nothing.
          importOmissions.unverifiable++;
          continue;
        }
        const span = spanOf(coordinates, found.site);
        const relation: SemanticRelation = {
          id: relationId({ context: context.id, kind: "imports", from, to }, [span.source, span.startByte, span.endByte]),
          context: context.id,
          kind: "imports",
          from,
          to,
          span,
          evidence: { kind: "binding", rule: RESOLVER_RULE, spans: [span], premises: [] },
          details: { anatomy: { importForm: found.kind } },
        };
        relations.push(relation);
      } else if (outcome.status === "external") {
        importOmissions.external++;
      } else if (outcome.status === "excluded") {
        importOmissions.excluded++;
      } else {
        importOmissions.unresolved++;
        const specifier = found.literal ? found.specifier : found.expression;
        const span = found.site ? spanOf(coordinates, found.site) : null;
        diagnostics.push(
          diagnosticOf(
            context,
            "extraction",
            "warning",
            "js-ts.import-unresolved",
            `${path}:${found.line}: ${found.kind} of ${JSON.stringify(specifier)} is unresolved (${outcome.reason}): ${outcome.detail}`,
            span,
          ),
        );
      }
    }
  }

  // ---- assessment: one context-level unit over every admitted file. The
  // unsupported capabilities are stated, not implied: this producer version
  // establishes no occurrence-level binding and no type-checked evidence,
  // so references, calls and type relations are unavailable — and the unit's
  // semantics can never claim to be complete while that is true.
  const unavailableFiles = input.parsed.filter(({ candidate }) => !usable.has(candidate.path) && !budgetExcluded.has(candidate.path));
  const declarationReasons: string[] = [];
  if (budgetExcluded.size) {
    declarationReasons.push(`${budgetExcluded.size} parsed file(s) omitted from SemanticFacts by the repository size budget`);
  }
  if (usable.size === 0 && input.parsed.length > 0) {
    declarationReasons.push("no parsed file could be coordinate-verified against its bytes; no declarations were extracted");
  } else if (unavailableFiles.length > 0) {
    declarationReasons.push(
      `${unavailableFiles.length} parsed file(s) could not be coordinate-verified; their declarations are not emitted`,
    );
  }
  declarationReasons.push(...[...omissionCounts.keys()].sort());
  const declarationsCapability: CapabilityState = {
    status:
      input.parsed.length > 0 && usable.size === 0
        ? "unavailable"
        : unavailableFiles.length + omissionCounts.size + budgetExcluded.size > 0
          ? "partial"
          : "complete",
    emitted: declarations.length,
    omitted: budgetExcluded.size ? null : [...omissionCounts.values()].reduce((sum, count) => sum + count, 0),
    reasons: declarationReasons,
  };

  const omittedImports =
    importOmissions.external + importOmissions.excluded + importOmissions.unresolved + importOmissions.unverifiable;
  const importReasons: string[] = [];
  if (usable.size === 0 && input.parsed.length > 0) {
    importReasons.push("no parsed file could be coordinate-verified against its bytes; no import site could be spanned");
  } else {
    if (importOmissions.unverifiable > 0) {
      importReasons.push(
        budgetExcluded.size
          ? `${importOmissions.unverifiable} import site(s) lack selected and coordinate-verified source or target evidence`
          : `${importOmissions.unverifiable} import site(s) sit in files that could not be coordinate-verified and are not related`,
      );
    }
    if (importOmissions.external > 0) {
      importReasons.push(
        `${importOmissions.external} external-module import(s) are disclosed only in the ParseResult coverage; external containers are not pinned by this producer version`,
      );
    }
    if (importOmissions.excluded > 0) {
      importReasons.push(
        `${importOmissions.excluded} import(s) target excluded or refused files and are disclosed only in the ParseResult coverage`,
      );
    }
    if (importOmissions.unresolved > 0) {
      importReasons.push(`${importOmissions.unresolved} import(s) could not be resolved and are reported as diagnostics`);
    }
  }
  const importsCapability: CapabilityState = {
    status: importReasons.length === 0 ? "complete" : input.parsed.length > 0 && usable.size === 0 ? "unavailable" : "partial",
    emitted: relations.length,
    omitted: omittedImports,
    reasons: importReasons,
  };

  const unavailable = (reason: string): CapabilityState => ({ status: "unavailable", emitted: 0, omitted: null, reasons: [reason] });
  const assessment: UnitAssessment = {
    context: context.id,
    container: null,
    files: sourceRows.map((row) => ({ source: row.source.id, selection: budgetExcluded.has(row.source.path) ? "excluded-policy" : "included", syntax: row.syntax, reason: row.reason })),
    semantics: "partial",
    capabilities: {
      declarations: declarationsCapability,
      imports: importsCapability,
      references: unavailable("reference occurrences need occurrence-level binding evidence, which this producer version does not establish"),
      calls: unavailable("call occurrences need binding or type-checked evidence, which this producer version does not establish"),
      "type-relations": unavailable("extends/implements/overrides need type-checked evidence, which this producer version does not establish"),
    },
    diagnostics: diagnostics.map((entry) => entry.id),
  };

  const facts: SemanticFactsV1 = {
    semanticVersion: 1,
    sources: sources, // already in walk-sorted candidate order
    contexts: [context],
    containers: [...containers].sort((a, b) => a.nativeKey.localeCompare(b.nativeKey)),
    memberships: [...memberships].sort((a, b) => a.source.localeCompare(b.source) || a.container.localeCompare(b.container)),
    declarations: [...declarations].sort(
      (a, b) =>
        a.container.localeCompare(b.container) ||
        (a.origin.kind === "repository" && b.origin.kind === "repository"
          ? a.origin.sites[0]!.extent.startByte - b.origin.sites[0]!.extent.startByte ||
            a.origin.sites[0]!.extent.endByte - b.origin.sites[0]!.extent.endByte
          : 0) ||
        a.id.localeCompare(b.id),
    ),
    occurrences: [],
    relations: [...relations].sort(
      (a, b) =>
        (a.kind === "imports" && b.kind === "imports"
          ? a.span.startByte - b.span.startByte || a.span.endByte - b.span.endByte
          : 0) || a.id.localeCompare(b.id),
    ),
    assessments: [assessment],
    diagnostics: [...diagnostics].sort(
      (a, b) => a.code.localeCompare(b.code) || a.message.localeCompare(b.message) || a.id.localeCompare(b.id),
    ),
  };

  // Self-check before anything leaves this module: the contract validator,
  // with the raw bytes attached, re-verifies every emitted span against the
  // original file bytes.
  try {
    validateSemanticFacts(facts, { sources: bytesBySource });
  } catch (error) {
    if (error instanceof SemanticSizeError) {
      // Measure a rejected producer result for capacity diagnostics only.
      // It is still rejected under the standard validation caps.
      try {
        error.usage = { ...jsonSafetyUsage(facts, limits({ maxNodes: 2_000_000, maxBytes: 64 * 1024 * 1024 })),
          sources: facts.sources.length, declarations: facts.declarations.length };
      } catch {
        // Larger rejected graphs remain rejected without a complete measurement.
      }
    }
    throw error;
  }
  return facts;
}

/** The one analysis context for a JS/TS run: the assembly's identity plus what only this stage can say. */
function analysisContext(identity: SemanticsIdentity): AnalysisContext {
  const withoutId: Omit<AnalysisContext, "id"> = {
    repositoryKey: identity.repositoryKey,
    revision: identity.revision,
    // One context for both registry ids: the TypeScript compiler and its
    // resolver analyze JavaScript and TypeScript as one module graph, and
    // the contract forbids cross-context links — a `.ts` importing `.js`
    // must be a link inside a single context.
    language: "typescript",
    analyzer: { ...ANALYZER },
    toolchain: { name: "typescript", version: ts.version },
    languageVersion: ts.version,
    target: { os: null, architecture: null },
    inputManifestHash: identity.inputManifestHash,
    dependencyResolutionHash: identity.dependencyResolutionHash,
    workspaceSelectionHash: identity.workspaceSelectionHash,
    environmentFingerprint: identity.environmentFingerprint,
    tests: "included",
    generatedPolicy: "include-existing",
    options: {},
  };
  return { id: contextId(withoutId), ...withoutId };
}

function diagnosticOf(
  context: AnalysisContext,
  phase: SemanticDiagnostic["phase"],
  severity: SemanticDiagnostic["severity"],
  code: string,
  message: string,
  span: Span | null,
): SemanticDiagnostic {
  const withoutId: Omit<SemanticDiagnostic, "id"> = { context: context.id, phase, severity, code, message, span };
  return { id: diagnosticId(withoutId), ...withoutId };
}

/**
 * A file's UTF-16 code-unit offsets are not byte offsets. This builds the
 * code-unit → UTF-8 byte map for one file: ASCII units advance one byte,
 * two-unit astral pairs advance four, and a lone surrogate — which the
 * encoder replaces with U+FFFD — advances three, exactly what TextEncoder
 * produces. The map's validity is enforced by the source-index hash check
 * at the call site.
 */
function byteMapOf(text: string): Uint32Array {
  const map = new Uint32Array(text.length + 1);
  let byte = 0;
  for (let i = 0; i < text.length; i++) {
    map[i] = byte;
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        byte += 4;
        map[++i] = byte;
        continue;
      }
    }
    byte += unit < 0x80 ? 1 : unit < 0x800 ? 2 : 3;
  }
  map[text.length] = byte;
  return map;
}

/** The byte span of a syntax node's extent, built and validated through the file's source index. */
function spanOf(coordinates: FileCoordinates, node: Node): Span {
  return coordinates.index.span(coordinates.map[node.getStart()] ?? 0, coordinates.map[node.getEnd()] ?? 0);
}

/**
 * The declaration walk for one file. Mapping policy for this slice:
 *
 *  - emitted: function, class, interface, type alias, enum, enum member,
 *    constant, variable (each destructuring binding is its own declaration),
 *    method (class methods, object-literal methods, property/prototype
 *    assignments, get/set accessors, and Object.defineProperty/Properties
 *    or verified property-definer helpers), constructor, property (class
 *    members), parameter, type parameter, namespace/module, and interface
 *    method/property signatures;
 *  - counted as omissions and skipped whole: unassigned named function and
 *    class expressions, and index/call/construct signatures;
 *  - skipped silently (expressions, not declarations): unassigned arrow
 *    functions.
 */
function walkFileDeclarations(scope: {
  context: AnalysisContext;
  container: ContainerId;
  sourceFile: TsSourceFile;
  exportsOf: readonly string[];
  coordinates: FileCoordinates;
  declarations: Declaration[];
  omit: (reason: string) => void;
}): void {
  const { context, container, sourceFile, exportsOf, coordinates, declarations, omit } = scope;
  const helpers: ReadonlyMap<string, PropertyDefinerHelper> = analyzePropertyDefinerHelpers(sourceFile);
  const topLevelByName = new Map<string, OwnerRef>();

  const emit = (
    node: Node,
    kind: DeclarationKind,
    owner: OwnerRef,
    nameNode: Node | null,
    name: string | null,
    role: "declaration" | "definition",
    visibility: Visibility,
    exported?: boolean,
    details?: Declaration["details"],
  ): DeclarationId => {
    const extent = spanOf(coordinates, node);
    const sites: DeclarationSite[] = [{ extent, name: nameNode ? spanOf(coordinates, nameNode) : null, role }];
    const withoutId = {
      context: context.id,
      container,
      kind,
      owner: owner?.id ?? null,
      origin: { kind: "repository", sites } as const,
    };
    const declaration: Declaration = {
      id: declarationId(withoutId),
      context: context.id,
      container,
      owner: owner?.id ?? null,
      kind,
      name,
      exported: exported ?? exportedOf(node, name, owner, exportsOf),
      visibility,
      origin: { kind: "repository", sites },
      type: null,
      signatures: [],
      documentation: null,
      ...(details ? { details } : {}),
    };
    declarations.push(declaration);
    return declaration.id;
  };

  const resolveChainOwner = (chain: readonly string[], currentOwner: OwnerRef): { resolvedOwner: OwnerRef; emittedName: string } => {
    if (currentOwner === null && chain.length >= 2) {
      const top = topLevelByName.get(chain[0]!);
      if (top) {
        return { resolvedOwner: top, emittedName: chain.slice(1).join(".") };
      }
    }
    return { resolvedOwner: currentOwner, emittedName: chain.join(".") };
  };

  const children = (node: Node, owner: OwnerRef, shadowed: ReadonlySet<string>): void => {
    node.forEachChild((child) => visit(child, owner, shadowed));
  };

  const visit = (node: Node, owner: OwnerRef, shadowed: ReadonlySet<string>): void => {
    // Expressions that bind nothing this slice emits. Unassigned arrow
    // functions are not declarations; unassigned named function/class
    // expressions are counted as omissions.
    if (Node.isArrowFunction(node)) return;
    if (Node.isFunctionExpression(node) || Node.isClassExpression(node)) {
      omit(OMISSIONS.expression);
      return;
    }

    if (Node.isBinaryExpression(node)) {
      const assign = matchExecutableAssignment(node);
      if (assign) {
        const { resolvedOwner, emittedName } = resolveChainOwner(assign.chain, owner);
        const kind: DeclarationKind = assign.isMethod ? "method" : assign.kind;
        const id = emit(node, kind, resolvedOwner, assign.nameNode, emittedName, "definition", "unspecified", assign.exported);
        children(assign.rhs, { id, kind }, collectShadowedNames(assign.rhs, shadowed));
        return;
      }
    }

    if (Node.isCallExpression(node)) {
      const defs = matchPropertyDefinitionCall(node, helpers, shadowed);
      if (defs.length > 0) {
        for (const def of defs) {
          const { resolvedOwner, emittedName } = resolveChainOwner(def.chain, owner);
          const details: Declaration["details"] =
            def.role === "getter" || def.role === "setter" ? { accessor: { role: def.role } } : undefined;
          const id = emit(def.extentNode, "method", resolvedOwner, def.keyNode, emittedName, "definition", "unspecified", def.exported, details);
          children(def.fnNode, { id, kind: "method" }, collectShadowedNames(def.fnNode, shadowed));
        }
        return;
      }
    }

    if (Node.isFunctionDeclaration(node)) {
      const nameNode = node.getNameNode() ?? null;
      const name = nameNode?.getText() ?? null;
      const id = emit(node, "function", owner, nameNode, name, node.getBody() ? "definition" : "declaration", visibilityOf(node));
      if (owner === null && name) topLevelByName.set(name, { id, kind: "function" });
      children(node, { id, kind: "function" }, collectShadowedNames(node, shadowed));
      return;
    }

    if (Node.isClassDeclaration(node)) {
      const nameNode = node.getNameNode() ?? null;
      const name = nameNode?.getText() ?? null;
      const id = emit(node, "class", owner, nameNode, name, "definition", visibilityOf(node));
      if (owner === null && name) topLevelByName.set(name, { id, kind: "class" });
      children(node, { id, kind: "class" }, shadowed);
      return;
    }

    if (Node.isInterfaceDeclaration(node)) {
      const nameNode = node.getNameNode();
      const id = emit(node, "interface", owner, nameNode, nameNode.getText(), "declaration", visibilityOf(node));
      children(node, { id, kind: "interface" }, shadowed);
      return;
    }

    if (Node.isTypeAliasDeclaration(node)) {
      const nameNode = node.getNameNode();
      const id = emit(node, "type-alias", owner, nameNode, nameNode.getText(), "declaration", visibilityOf(node));
      children(node, { id, kind: "type-alias" }, shadowed);
      return;
    }

    if (Node.isEnumDeclaration(node)) {
      const nameNode = node.getNameNode();
      const id = emit(node, "enum", owner, nameNode, nameNode.getText(), "definition", visibilityOf(node));
      children(node, { id, kind: "enum" }, shadowed);
      return;
    }

    if (Node.isEnumMember(node)) {
      const nameNode = node.getNameNode();
      emit(node, "enum-member", owner, nameNode, nameTextOf(nameNode), "definition", "unspecified");
      return;
    }

    if (Node.isModuleDeclaration(node)) {
      const nameNode = node.getNameNode();
      const isAmbientModule = nameNode.getKind() === SyntaxKind.StringLiteral;
      const kind: DeclarationKind = isAmbientModule ? "module" : "namespace";
      const id = emit(
        node,
        kind,
        owner,
        nameNode,
        nameTextOf(nameNode),
        node.hasDeclareKeyword() ? "declaration" : "definition",
        visibilityOf(node),
      );
      children(node, { id, kind }, shadowed);
      return;
    }

    if (Node.isVariableDeclaration(node)) {
      const list = node.getParent();
      // The compiler records the list's keyword as a node flag; this ts-morph
      // version exposes it on the compiler node only.
      const isConst =
        list !== undefined && Node.isVariableDeclarationList(list) && (list.compilerNode.flags & ts.NodeFlags.Const) !== 0;
      const kind: DeclarationKind = isConst ? "constant" : "variable";
      const initializer = node.getInitializer();
      const role = initializer ? "definition" : "declaration";
      const nameNode = node.getNameNode();
      let memberOwner: OwnerRef = owner;
      // A destructuring declaration introduces one binding per name; each
      // binding is emitted on its own, anchored at its own name, so several
      // declarations on one line stay distinct occurrences with distinct
      // identities.
      if (Node.isIdentifier(nameNode)) {
        const name = nameNode.getText();
        const id = emit(node, kind, owner, nameNode, name, role, "unspecified", exportedVariableOf(list?.getParent(), name, owner, exportsOf));
        if (owner === null) topLevelByName.set(name, { id, kind });
        if (initializer && (Node.isObjectLiteralExpression(initializer) || Node.isFunctionExpression(initializer) || Node.isArrowFunction(initializer))) {
          memberOwner = { id, kind };
        }
      } else {
        for (const bindingName of collectBindings(nameNode)) {
          emit(bindingName, kind, owner, bindingName, bindingName.getText(), role, "unspecified", exportedVariableOf(list?.getParent(), bindingName.getText(), owner, exportsOf));
        }
      }
      if (initializer && (Node.isFunctionExpression(initializer) || Node.isArrowFunction(initializer))) {
        children(initializer, memberOwner, collectShadowedNames(initializer, shadowed));
      } else {
        children(node, memberOwner, shadowed);
      }
      return;
    }

    if (Node.isParameterDeclaration(node)) {
      const nameNode = node.getNameNode();
      const isNamed = Node.isIdentifier(nameNode);
      emit(
        node,
        "parameter",
        owner,
        isNamed ? nameNode : null,
        isNamed ? nameNode.getText() : null,
        node.getInitializer() ? "definition" : "declaration",
        visibilityOf(node),
      );
      return;
    }

    if (Node.isTypeParameterDeclaration(node)) {
      const nameNode = node.getNameNode();
      emit(node, "type-parameter", owner, nameNode, nameNode.getText(), "declaration", "unspecified");
      return;
    }

    if (Node.isMethodDeclaration(node)) {
      const parent = node.getParent();
      if (parent && (Node.isClassDeclaration(parent) || Node.isClassExpression(parent) || Node.isObjectLiteralExpression(parent))) {
        const nameNode = node.getNameNode();
        const id = emit(node, "method", owner, nameNode, nameTextOf(nameNode), node.getBody() ? "definition" : "declaration", visibilityOf(node, nameNode));
        children(node, { id, kind: "method" }, collectShadowedNames(node, shadowed));
        return;
      }
      return;
    }

    if (Node.isPropertyAssignment(node)) {
      const parent = node.getParent();
      const initializer = node.getInitializer();
      if (parent && Node.isObjectLiteralExpression(parent) && initializer && (Node.isFunctionExpression(initializer) || Node.isArrowFunction(initializer))) {
        const nameNode = node.getNameNode();
        if (Node.isIdentifier(nameNode) || Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode)) {
          const id = emit(node, "method", owner, nameNode, nameTextOf(nameNode), "definition", "unspecified");
          children(initializer, { id, kind: "method" }, collectShadowedNames(initializer, shadowed));
          return;
        }
      }
      children(node, owner, shadowed);
      return;
    }

    if (Node.isGetAccessorDeclaration(node) || Node.isSetAccessorDeclaration(node)) {
      const parent = node.getParent();
      if (parent && (Node.isClassDeclaration(parent) || Node.isClassExpression(parent) || Node.isObjectLiteralExpression(parent))) {
        const nameNode = node.getNameNode();
        if (Node.isIdentifier(nameNode) || Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode)) {
          const role = Node.isGetAccessorDeclaration(node) ? "getter" : "setter";
          const id = emit(node, "method", owner, nameNode, nameTextOf(nameNode), node.getBody() ? "definition" : "declaration", visibilityOf(node, nameNode), undefined, { accessor: { role } });
          children(node, { id, kind: "method" }, collectShadowedNames(node, shadowed));
          return;
        }
      }
      return;
    }

    if (Node.isConstructorDeclaration(node)) {
      const id = emit(node, "constructor", owner, null, null, node.getBody() ? "definition" : "declaration", visibilityOf(node));
      children(node, { id, kind: "constructor" }, collectShadowedNames(node, shadowed));
      return;
    }

    if (Node.isPropertyDeclaration(node)) {
      const nameNode = node.getNameNode();
      emit(node, "property", owner, nameNode, nameTextOf(nameNode), node.getInitializer() ? "definition" : "declaration", visibilityOf(node, nameNode));
      children(node, owner, shadowed);
      return;
    }

    if (Node.isMethodSignature(node) || Node.isPropertySignature(node)) {
      const parent = node.getParent();
      if (parent && Node.isInterfaceDeclaration(parent)) {
        const isMethod = Node.isMethodSignature(node);
        const nameNode = node.getNameNode();
        const id = emit(node, isMethod ? "method" : "property", owner, nameNode, nameTextOf(nameNode), "declaration", visibilityOf(node, nameNode));
        if (isMethod) children(node, { id, kind: "method" }, shadowed);
        return;
      }
      return; // a member of an anonymous type literal: not a standalone declaration
    }

    if (Node.isIndexSignatureDeclaration(node) || Node.isCallSignatureDeclaration(node) || Node.isConstructSignatureDeclaration(node)) {
      omit(OMISSIONS.signature);
      return;
    }

    children(node, owner, shadowed);
  };

  visit(sourceFile, null, new Set());
}

/** Collects the leaf name bindings a destructuring declaration introduces, flattening nested patterns into one list. */
function collectBindings(pattern: Node): Node[] {
  if (Node.isIdentifier(pattern)) return [pattern];
  if (!Node.isObjectBindingPattern(pattern) && !Node.isArrayBindingPattern(pattern)) return [];
  const names: Node[] = [];
  for (const element of pattern.getElements()) {
    if (!Node.isBindingElement(element)) continue; // an omitted array hole
    names.push(...collectBindings(element.getNameNode()));
  }
  return names;
}

/**
 * Whether a declaration is exported, read off the same evidence the stage
 * already publishes: an explicit `export`/`export default` modifier on the
 * declaration (or its variable statement), or — for a module-level
 * declaration only — its name appearing in the file's own export list
 * (`extractExports`), the parser's published notion of what the file
 * exports. Nested declarations are never resolved against that list, so a
 * local function that happens to share an exported name is not misreported.
 */
function exportedOf(node: Node, name: string | null, owner: OwnerRef, exportsOf: readonly string[]): boolean {
  if ((node as unknown as { hasExportKeyword?: () => boolean }).hasExportKeyword?.()) return true;
  return owner === null && name !== null && exportsOf.includes(name);
}

/** A variable statement carries the export keyword its own declarations inherit. */
function exportedVariableOf(listParent: Node | undefined, name: string | null, owner: OwnerRef, exportsOf: readonly string[]): boolean {
  if (listParent && Node.isVariableStatement(listParent) && listParent.hasExportKeyword()) return true;
  return owner === null && name !== null && exportsOf.includes(name);
}

/**
 * Visibility is read off what is written: an explicit public/protected/
 * private modifier, or a `#`-private name. What TypeScript implies but does
 * not write stays "unspecified" rather than being inferred.
 */
function visibilityOf(node: Node, nameNode: Node | null = null): Visibility {
  const modifiers: readonly Node[] = (node as unknown as { getModifiers?: () => readonly Node[] }).getModifiers?.() ?? [];
  for (const modifier of modifiers) {
    const text = modifier.getText();
    if (text === "private") return "private";
    if (text === "protected") return "protected";
    if (text === "public") return "public";
  }
  if (nameNode && nameNode.getKind() === SyntaxKind.PrivateIdentifier) return "private";
  return "unspecified";
}

/** The declaration's name as written: identifier text, or the unquoted value of a string-literal name. */
function nameTextOf(nameNode: Node): string {
  if (Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode)) return nameNode.getLiteralValue();
  return nameNode.getText();
}
