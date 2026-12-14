import { readComplete } from '../analysis/load.ts';
import { withinQuestionPublication } from '../analysis/question-publication.ts';
import type { SemanticRequest } from '../embeddings/query.ts';
import { PRIMARY_MANIFEST_NAMES } from '../parser/screening.ts';
import { isCodeFile } from '../parser/walk.ts';
import type { QAObserver } from '../qa/progress.ts';
import type { SemanticFactsV1 } from '../semantic/types.ts';
import { explicitSymbolAnchor, fuseSeedWindows, fusionPriority } from './hybrid-fusion.ts';
import { sanitizeEvidenceValue, scoreAgainst } from './packaging.ts';
import type { EligibleFiles } from './retrieval-model.ts';
import { type CandidateTrace, type Db, formatApiSurfaceFor, mapSymbolCandidateRow, type RetrievalBudget, type RetrievalQuery, type RetrievalResult, type RetrievalSource, type TargetWindow } from './retrieval-model.ts';
import { ENTRY_POINT_PATTERNS, EXPLICIT_HTTP_METHODS, FRONTEND_ROLES, GENERIC_PENALTY, identifierSubtokens, isOnboardingQuery, KIND_PENALTY, MAX_ENTRY_SEEDS, queryAsksForEntryPoints, ROLE_HINTS, ROUTE_METHOD_MISMATCH_PENALTY, sameFamily, STOP_WORDS, type TokenVariant, tokenVariants } from './retrieval-query.ts';
import { effectiveScore } from './retrieval-windows.ts';
import { resolveQuestionOwnerRegion } from './retrieval-owner.ts';
/** Discover eligible lexical/declaration/semantic seeds; never select served evidence. */
export async function discoverCandidates(db: Db, query: RetrievalQuery, budget: RetrievalBudget, source: RetrievalSource, semantics: SemanticFactsV1 | undefined, observer: QAObserver, trace: CandidateTrace, semantic?: SemanticRequest) {
  const { analysisId, rawQuery, tokens, plan } = query;
  const { publication, readMetadata } = source;
  const genericTokens = new Set(plan.unusedTokens.filter(u => u.reason === 'generic-verb').map(u => u.word));
  // Stage 1: Load indexed files for this analysis
  const fileQuery = () => withinQuestionPublication(db
    .from("files")
    .select("id, path, hash, lines, content_status, file_roles(role, source)", { count: "exact" })
    .eq("analysis_id", analysisId), publication)
    .is("skip_reason", null);
  const filesData = await readMetadata("files", () => readComplete(fileQuery(), (from, to) => fileQuery().order("id").range(from, to)));
  const fileMap = new Map<string, {
    id: string;
    path: string;
    hash: string;
    lines: number;
    role: string | null;
  }>();
  for (const f of filesData ?? []) {
    // CI-4 security gate: only field-trusted content may become retrieval
    // evidence. Excluded and legacy-unclassified files never enter the
    // candidate map at construction, so no later stage — symbol/route/path
    // seeding, graph expansion or derived-reference resolution, which all
    // resolve neighbours strictly against this map — can reintroduce them.
    // `stored` and `absent` stay candidates: an absent file's window is only
    // served after the content read service authorizes its verified backfill.
    // For code files, `stored` and `absent` stay candidates (lazy backfill).
    // For non-code files, strictly allow only eligible primary manifests that
    // are already securely stored. Absent, excluded, legacy-unclassified, or
    // unrecognized non-code files are never retrieval candidates.
    if (f.content_status === "excluded" || f.content_status === "legacy_unclassified") {
      continue;
    }
    const isCode = isCodeFile(f.path);
    const filename = f.path.split("/").pop() ?? f.path;
    const isPrimaryManifest = PRIMARY_MANIFEST_NAMES.has(filename);
    if (!isCode) {
      if (!isPrimaryManifest || f.content_status !== "stored") {
        continue;
      }
    }
    if (f.hash && typeof f.lines === "number") {
      const roleRow = f.file_roles?.[0];
      fileMap.set(f.id, {
        id: f.id,
        path: f.path,
        hash: f.hash,
        lines: f.lines,
        role: roleRow?.role ?? null,
      });
    }
  }
  if (fileMap.size === 0)
    return { fileMap, seedWindows: [], apiBlockByPath: new Map<string, string>(), hasExplicitFileMatch: false };
  // Stage 2: Discover candidate seeds from symbols, routes, and files
  // Overlap optional discovery with lexical symbol/route/path reads, after
  // establishing an eligible file universe. Observe fatal errors immediately.
  const semanticWork = semantic?.discover().then(value => ({ value }), error => ({ error }));
  const seedWindows: TargetWindow[] = [];
  const GENERIC_QUERY_WORDS = new Set([
    "controller", "controllers", "handler", "handlers", "service", "services",
    "middleware", "middlewares", "model", "models", "schema", "schemas",
    "route", "routes", "router", "routers", "endpoint", "endpoints",
    "component", "components", "store", "stores",
    "file", "files", "function", "functions", "method", "methods",
    "class", "classes", "module", "modules", "type", "types",
    "code", "config", "configuration",
    "call", "create", "handle", "implement", "learn", "need", "run", "tell",
    "understand", "want", "write", "locate", "located", "find", "get", "use",
  ]);
  const repoTokens = new Set<string>();
  try {
    const analysisData = await readMetadata("analysis-project", async () => {
      const { data } = await db
        .from("analyses")
        .select("projects(repo_name, repo_owner)")
        .eq("id", analysisId)
        .single();
      return data ?? null;
    });
    if (analysisData?.projects) {
      const p = analysisData.projects as {
        repo_name?: string;
        repo_owner?: string;
      };
      if (p.repo_name) {
        for (const st of identifierSubtokens(p.repo_name))
          repoTokens.add(st.toLowerCase());
      }
      if (p.repo_owner) {
        for (const st of identifierSubtokens(p.repo_owner))
          repoTokens.add(st.toLowerCase());
      }
    }
  }
  catch {
    // Offline fixtures or stub dbs may not have projects relation
  }
  const domainTokens = new Set(tokens.filter((t) => !GENERIC_QUERY_WORDS.has(t) && !STOP_WORDS.has(t) && !repoTokens.has(t) && t.length >= 3));
  const matchedDomainTokens = new Set<string>();
  const [symbolDiscovery, routeDiscovery] = await Promise.all([
    discoverSymbolSeeds(db, query, { genericTokens, repoTokens, domainTokens }, fileMap, source, semantics, semantic),
    discoverRouteSeeds(db, query, { genericTokens, repoTokens, domainTokens }, fileMap, source),
  ]);
  const { symbolRows } = symbolDiscovery;
  seedWindows.push(...symbolDiscovery.seedWindows);
  for (const token of symbolDiscovery.matchedDomainTokens)
    matchedDomainTokens.add(token);
  // API-surface appendix per file path, prebuilt from the same symbol rows
  // Stage A already read. Every new serving phase below includes this block
  // cost in its budget check, so a full package never has to give up a whole
  // window just to make room for the appendix the prompt was always going to
  // attach to its line-1 windows.
  const apiBlockByPath = new Map<string, string>();
  {
    const symbolsByPathAll = new Map<string, NonNullable<RetrievalResult["symbols"]>>();
    for (const row of symbolRows) {
      const file = fileMap.get(row.file_id as string);
      if (!file)
        continue;
      const list = symbolsByPathAll.get(file.path) ?? [];
      list.push(mapSymbolCandidateRow(row, file.path));
      symbolsByPathAll.set(file.path, list);
    }
    for (const [path, syms] of symbolsByPathAll) {
      apiBlockByPath.set(path, formatApiSurfaceFor(syms));
    }
  }
  seedWindows.push(...routeDiscovery.seedWindows);
  for (const token of routeDiscovery.matchedDomainTokens)
    matchedDomainTokens.add(token);
  // C. Search file paths: matched against the filename (strongest), then any
  // path segment, using the same concept variants and identifier subtokens,
  // so "authentication" finds src/middlewares/auth.middleware.js and
  // "database" finds src/database/connectDB.js without substring noise.
  const explicitNamedPaths = new Set((rawQuery.match(/[a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+/g) ?? []).map((p) => p.toLowerCase()));
  const hasExplicitFileMatch = [...fileMap.values()].some((f) => {
    const p = f.path.toLowerCase();
    const fn = p.split("/").pop() ?? p;
    return explicitNamedPaths.has(p) || explicitNamedPaths.has(fn);
  });
  for (const file of fileMap.values()) {
    const pathLower = file.path.toLowerCase();
    const filename = pathLower.split("/").pop() ?? pathLower;
    const nameParts = [
      ...identifierSubtokens(filename),
      ...pathLower.split("/").flatMap((seg) => identifierSubtokens(seg)),
    ];
    const filenameParts = new Set([filename, ...identifierSubtokens(filename)]);
    const matchedVariants = new Set<string>();
    let bestConcept = 0;
    let bestGeneric = 0;
    let matchedToken = "";
    let matchedKind: TokenVariant["kind"] = "original";
    let genericOnly = false;
    for (const token of tokens) {
      const generic = genericTokens.has(token);
      for (const { text: variant, kind } of tokenVariants(token)) {
        const penalty = KIND_PENALTY[kind];
        let score = 0;
        if (filename === variant || pathLower === variant) {
          score = 85;
        }
        else if (filenameParts.has(variant)) {
          score = 80;
        }
        else if (variant.length >= 3 && nameParts.includes(variant)) {
          score = 70;
        }
        else if (variant.length >= 5 && pathLower.includes(variant)) {
          score = 45;
        }
        const scored = score - penalty;
        if (scored > (generic ? bestGeneric : bestConcept)) {
          if (generic)
            bestGeneric = scored;
          else {
            bestConcept = scored;
            genericOnly = false;
          }
          matchedToken = token;
          matchedKind = kind;
        }
        if (score > 0)
          matchedVariants.add(variant);
      }
      genericOnly = bestConcept === 0 && bestGeneric > 0;
    }
    let bestScore = genericOnly ? bestGeneric - GENERIC_PENALTY : bestConcept;
    // Corroboration: two distinct concept variants in one path (e.g. an SDK
    // client package matching both "packages" and "client") confirm the same
    // idea from different segments — a single segment hit alone does not.
    // Ranks the public client surface into the same band as weaker exact
    // matches rather than below every loosely-related support file.
    if (bestScore > 0 && matchedVariants.size >= 2)
      bestScore += 14;
    const isExplicitlyNamed = explicitNamedPaths.has(pathLower) || explicitNamedPaths.has(filename);
    if (isExplicitlyNamed) {
      bestScore = 120;
      matchedToken = filename;
    }
    else if (plan.intent === "cli-execution" && bestScore > 0) {
      const isCli = pathLower.includes("/cli/") || pathLower.startsWith("cli/") || file.role === "cli" || pathLower.includes("/bin/") || pathLower.startsWith("bin/") || pathLower.includes("/commands/") || pathLower.includes("/cmd/");
      if (isCli) {
        bestScore += 25;
      }
      else if (pathLower.includes("/components/") || pathLower.includes("/ui/") || pathLower.includes("/docs/") || pathLower.includes("/examples/") || (file.role !== null && FRONTEND_ROLES.has(file.role))) {
        bestScore = 0;
      }
      else {
        bestScore = Math.min(bestScore, 40);
      }
    }
    if (hasExplicitFileMatch && !isExplicitlyNamed && matchedKind === "glossary") {
      bestScore = 0;
    }
    if (bestScore > 0) {
      if (isExplicitlyNamed) {
        for (const dt of domainTokens)
          matchedDomainTokens.add(dt);
      }
      else if (domainTokens.has(matchedToken)) {
        matchedDomainTokens.add(matchedToken);
      }
      if (file.role)
        bestScore += 10;
      const explicitSymbols = isExplicitlyNamed
        ? seedWindows.filter(s => s.fileId === file.id && s.strategies?.includes("symbol"))
        : [];
      if (explicitSymbols.length > 0) {
        // Prefer the requested implementation to a file header that may
        // contain large assets or unrelated declarations.
        for (const symbol of explicitSymbols) {
          symbol.strategies = [...new Set([...(symbol.strategies ?? []), "explicit-path" as const, "path" as const])];
          symbol.score = Math.max(symbol.score, bestScore);
          symbol.reason = `file explicitly named in query ("${filename}"); ${symbol.reason}`;
        }
        continue;
      }
      const existingSymbol = plan.intent === "cli-execution" && seedWindows.find((s) => s.fileId === file.id && s.strategies?.includes("symbol"));
      if (existingSymbol && !isExplicitlyNamed) {
        if (!existingSymbol.strategies?.includes("path")) {
          existingSymbol.strategies = [...(existingSymbol.strategies ?? []), "path"];
        }
        existingSymbol.score = Math.max(existingSymbol.score, bestScore);
        existingSymbol.reason += `; file path matches token "${matchedToken}"`;
      }
      else {
        const endLine = Math.min(file.lines, 50);
        seedWindows.push({
          fileId: file.id,
          path: file.path,
          contentHash: file.hash,
          totalLines: file.lines,
          startLine: 1,
          endLine,
          score: bestScore,
          strategies: isExplicitlyNamed ? ["explicit-path", "path"] : ["path"],
          reason: isExplicitlyNamed
            ? `file explicitly named in query ("${filename}")`
            : `file path matches token "${matchedToken}"${genericOnly ? " (generic verb only, demoted)" : ""}`,
        });
      }
    }
  }
  // C3. Entry points the repository itself declares or infers. When the query
  // asks where execution begins ("Where does the application start?"), the
  // facts in entry_points are the answer even when no path or symbol spells
  // "start" — the parser recorded that a manifest names this file. Two gates
  // keep this from promoting unrelated files: the query must ask the
  // entry-point concept (ENTRY_INTENT_WORDS), and it must not already name a
  // file, which the explicit-path stage answers without extra candidates.
  // Unresolved declarations seed nothing — there is no file to open.
  if (queryAsksForEntryPoints(tokens) && !hasExplicitFileMatch) {
    let entryRows: {
      path: string;
      kind: string;
      source: string;
      manifest_path: string | null;
      detail: string | null;
      resolved: boolean;
    }[] = [];
    try {
      entryRows = await readMetadata("entry_points", async () => {
        const { data, error } = await withinQuestionPublication(db
          .from("entry_points")
          .select("path, kind, source, manifest_path, detail, resolved")
          .eq("analysis_id", analysisId), publication);
        if (!error && Array.isArray(data)) {
          return data as typeof entryRows;
        }
        return [] as typeof entryRows;
      });
    }
    catch {
      // Mock or legacy schemas may not serve entry_points; absence seeds
      // nothing, the same compatibility the symbol stage keeps.
    }
    const fileByPath = new Map([...fileMap.values()].map((f) => [f.path.toLowerCase(), f] as const));
    const candidates = entryRows
      .filter((e) => e.resolved)
      .map((e) => ({
        row: e,
        file: fileByPath.get(e.path.toLowerCase()),
        // How strongly the query names this entry: its path, its declaring
        // manifest or its bin name echoing a query word ranks the fact above
        // the other declared entries, the way "main" finds the main entry.
        relevance: scoreAgainst(tokens, [e.path, e.source, e.manifest_path ?? "", e.detail ?? ""]),
      }))
      .filter((c) => c.file !== undefined);
    // Deterministic order: declared facts before inferred ones, then the
    // entries the query names most directly, then a stable path/source order.
    // Duplicate declarations of one file collapse to the most canonical
    // source ("main" before "bin" before the rest).
    const sourceRank = (source: string) => (source.endsWith("main") ? 0 : source.endsWith("bin") ? 1 : 2);
    candidates.sort((a, b) => Number(b.row.kind === "declared") - Number(a.row.kind === "declared") ||
      b.relevance - a.relevance ||
      sourceRank(a.row.source) - sourceRank(b.row.source) ||
      a.row.path.localeCompare(b.row.path) ||
      a.row.source.localeCompare(b.row.source));
    const byPath = new Map<string, (typeof candidates)[number]>();
    for (const candidate of candidates) {
      const key = candidate.row.path.toLowerCase();
      if (!byPath.has(key))
        byPath.set(key, candidate);
    }
    for (const { row, file, relevance } of [...byPath.values()].slice(0, MAX_ENTRY_SEEDS)) {
      const bonus = relevance >= 90 ? 15 : relevance >= 50 ? 8 : 0;
      seedWindows.push({
        fileId: file!.id,
        path: file!.path,
        contentHash: file!.hash,
        totalLines: file!.lines,
        startLine: 1,
        endLine: Math.min(file!.lines, 50),
        score: (row.kind === "declared" ? 60 : 45) + bonus,
        strategies: ["entry-point"],
        reason: `${row.kind} entry point (${sanitizeEvidenceValue(row.source)}${row.detail ? `, ${sanitizeEvidenceValue(row.detail)}` : ""})`,
      });
    }
    // The concepts the query used to ask for entries ground the topic only
    // when the repository actually has entry evidence; without this the
    // domain-token gate below would discard the seeds the stage just earned.
    if (byPath.size > 0) {
      for (const token of tokens) {
        if (domainTokens.has(token) && queryAsksForEntryPoints([token])) {
          matchedDomainTokens.add(token);
        }
      }
    }
  }
  // C2. Role-aware seeding: the pipe already labels files by architectural
  // role (model, router, middleware, controller, service, ...); a question
  // that names an architecture concept should find those files even when no
  // path or symbol name echoes the wording. Ranks below name matches so it
  // only carries files into the budget that belong to the named concept.
  const broadQuery = isOnboardingQuery(rawQuery);
  const hasDirectSeeds = seedWindows.some((s) => !s.strategies?.includes("role"));
  if (broadQuery || hasDirectSeeds || budget.isIterativePass) {
    for (const hint of ROLE_HINTS) {
      const tokensForRole = tokens.filter((token) => tokenVariants(token).some((v) => hint.words.includes(v.text)));
      if (tokensForRole.length === 0)
        continue;
      for (const file of fileMap.values()) {
        if (file.role !== hint.role)
          continue;
        const endLine = Math.min(file.lines, 50);
        seedWindows.push({
          fileId: file.id,
          path: file.path,
          contentHash: file.hash,
          totalLines: file.lines,
          startLine: 1,
          endLine,
          score: 55,
          strategies: ["role"],
          reason: `file holds the "${hint.role}" role, which the question's topic names`,
        });
      }
    }
    // D. For broad repository or onboarding queries, prioritize foundational
    // entry points and hubs. These are *generic* seeds — they never displace
    // real concept matches. A specific question that matches no concept
    // vocabulary instead short-circuits to insufficient evidence rather than
    // being papered over with bootstrap files.
  }
  if (broadQuery) {
    type FileRecord = {
      id: string;
      path: string;
      hash: string;
      lines: number;
      role: string | null;
    };
    const scoredFiles: {
      file: FileRecord;
      score: number;
      reason: string;
      strategy: string;
    }[] = [];
    for (const file of fileMap.values()) {
      let score = 0;
      let reason = "";
      let strategy = "entry";
      const isEntry = ENTRY_POINT_PATTERNS.some((p) => p.test(file.path));
      if (isEntry) {
        score = 30;
        strategy = "entry";
        reason = "primary application entry point / core module";
        // Modern taxonomy roles name the repository's routable surfaces; they
        // seed like entry points for broad queries. "route"/"entry" stay for
        // analyses stored under an older taxonomy.
      }
      else if (file.role === "router" || file.role === "page-route" || file.role === "api-endpoint" ||
        file.role === "route" || file.role === "entry") {
        score = 28;
        strategy = "entry";
        reason = `core role "${file.role}"`;
      }
      else if (file.path.split("/").length <= 2) {
        score = 24;
        strategy = "entry";
        reason = "shallow repository structure file";
      }
      if (score > 0) {
        scoredFiles.push({ file, score, reason, strategy });
      }
    }
    scoredFiles.sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path));
    const maxEntrySeeds = broadQuery ? 4 : 2;
    for (const item of scoredFiles.slice(0, maxEntrySeeds)) {
      const endLine = Math.min(item.file.lines, 40);
      seedWindows.push({
        fileId: item.file.id,
        path: item.file.path,
        contentHash: item.file.hash,
        totalLines: item.file.lines,
        startLine: 1,
        endLine,
        score: item.score,
        strategies: [item.strategy],
        reason: item.reason,
      });
    }
  }
  // For specific (non-broad) queries: verify that the matched seeds actually
  // ground the question's specific domain concepts, rather than matching
  // only generic architecture vocabulary (e.g. "controller", "handler", "service")
  // or generic verbs when the core subject is absent from the repository.
  if (!broadQuery && !budget.isIterativePass && domainTokens.size > 0) {
    if (matchedDomainTokens.size === 0) {
      seedWindows.length = 0;
    }
  }
  // If no seeds found at all, return insufficient evidence early
  if (semanticWork) {
    const outcome = await semanticWork;
    if ('error' in outcome)
      throw outcome.error;
    observer.signal?.throwIfAborted();
    const semanticWindows: TargetWindow[] = [];
    const semanticFiles = outcome.value.candidates
      .map((c) => fileMap.get(c?.file_id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f && f.hash));
    await source.prefetch?.(semanticFiles.map((f) => ({ fileId: f.id, contentHash: f.hash!, path: f.path })));
    for (const [semanticRank, candidate] of outcome.value.candidates.entries()) {
      const file = fileMap.get(candidate?.file_id);
      if (!file)
        continue;
      const admitted = await semantic!.admit(candidate, file, async (f) => {
        const text = await source.readMetadata(JSON.stringify(['file-text', f.id, f.hash]), async () =>
          (await source.readContent?.({ fileId: f.id, path: f.path, contentHash: f.hash })) ?? undefined);
        return text ?? null;
      });
      if (admitted)
        semanticWindows.push({ ...admitted, ...(admitted.semanticCore ? { semanticCore: { ...admitted.semanticCore, rank: semanticRank } } : {}) });
      else
        trace('rejected', [{
          fileId: file.id, path: file.path, contentHash: file.hash, totalLines: file.lines,
          startLine: 0, endLine: 0, score: 0, reason: ''
        }], 'source-admission-rejected');
    }
    if (semanticWindows.length) {
      observer.onMetric?.('lexicalCandidates', seedWindows.length);
      const at = performance.now();
      const lexical = [...seedWindows].sort((a, b) => effectiveScore(b) - effectiveScore(a) || a.path.localeCompare(b.path));
      trace('lexical', lexical);
      trace('admitted', semanticWindows);
      const fused = fuseSeedWindows(lexical, semanticWindows);
      trace('fused', fused);
      seedWindows.splice(0, seedWindows.length, ...fused);
      observer.onMetric?.('fusionMs', performance.now() - at);
    }
  }
  // Sort seed windows by score descending, then path ascending
  seedWindows.sort((a, b) => fusionPriority(a, b) || effectiveScore(b) - effectiveScore(a) || a.path.localeCompare(b.path));
  return { fileMap, seedWindows, apiBlockByPath, hasExplicitFileMatch };
}
type DiscoveryTokens = {
  genericTokens: Set<string>;
  repoTokens: Set<string>;
  domainTokens: Set<string>;
};
async function discoverSymbolSeeds(db: Db, query: RetrievalQuery, matching: DiscoveryTokens, fileMap: EligibleFiles, source: RetrievalSource, semantics: SemanticFactsV1 | undefined, semantic: SemanticRequest | undefined) {
  const { analysisId, rawQuery, tokens, plan } = query;
  const { genericTokens, repoTokens, domainTokens } = matching;
  const { publication, readMetadata } = source;
  const seedWindows: TargetWindow[] = [];
  const matchedDomainTokens = new Set<string>();
  // A. Search symbols, matched against both the full identifier and its
  // subtokens ("AuthService" -> ["auth","service"]) for every concept
  // variant the query token expands to.
  // The core span (end_line) is served from the same row when the runtime
  // schema exposes it (production does); the typed fallback keeps older
  // generated typings and mock rows readable, mirroring the Phase-2 read.
  const symbolRows = await readMetadata("symbols", async () => {
    let symbolRows: Record<string, unknown>[] = [];
    try {
      const query = () => withinQuestionPublication(db
        .from("symbols")
        .select("file_id, name, kind, line, end_line, exported", { count: "exact" })
        .eq("analysis_id", analysisId), publication);
      symbolRows = await readComplete(query(), (from, to) => query().order("id").range(from, to));
    }
    catch {
      symbolRows = [];
    }
    if (symbolRows.length === 0) {
      const query = () => withinQuestionPublication(db
        .from("symbols")
        .select("file_id, name, kind, line, exported", { count: "exact" })
        .eq("analysis_id", analysisId), publication);
      const initial = await query();
      if (initial.error)
        return undefined;
      symbolRows = await readComplete(Promise.resolve(initial), (from, to) => query().order("id").range(from, to));
    }
    return symbolRows;
  }) ?? [];
  const declarationRows: Record<string, unknown>[] = [];
  if (publication?.publicationId && semantics) {
    const sources = new Map(semantics.sources.map(source => [source.id, source]));
    const byPath = new Map([...fileMap.values()].map(file => [file.path, file]));
    const seen = new Set(symbolRows.map(row => JSON.stringify([row.file_id, row.name, row.line])));
    for (const declaration of semantics.declarations) {
      if (declaration.origin.kind !== "repository" || !declaration.name)
        continue;
      const name = declaration.name.toLowerCase();
      const parts = identifierSubtokens(declaration.name);
      if (!tokens.some(token => domainTokens.has(token) && (name === token || parts.includes(token))))
        continue;
      for (const site of declaration.origin.sites) {
        const semanticSource = sources.get(site.extent.source);
        const file = semanticSource && byPath.get(semanticSource.path);
        const line = (site.name ?? site.extent).start.line;
        const key = JSON.stringify([file?.id, declaration.name, line]);
        if (!file || file.hash !== semanticSource?.sha256 || line < 1 || line > file.lines || seen.has(key))
          continue;
        const needsOwner = (declaration.kind === 'parameter' || declaration.kind === 'variable' || declaration.kind === 'constant' || declaration.kind === 'property' || declaration.kind === 'field') && declaration.owner;
        const owner = (needsOwner || declaration.kind === 'function' || declaration.kind === 'method') && source.readContent
          ? resolveQuestionOwnerRegion(semantics, declaration, site.extent,
              await source.readMetadata(JSON.stringify(['file-text', file.id, file.hash]), async () =>
                await source.readContent!({ fileId: file.id, path: file.path, contentHash: file.hash }) ?? undefined).then(v => v ?? '').catch(() => ''), tokens)
          : undefined;
        declarationRows.push({
          file_id: file.id, name: declaration.name, kind: declaration.kind, line,
          exported: declaration.exported === true, semantic: true,
          ...(owner ? { executableOwner: owner } : {}),
        });
        seen.add(key);
        if (declarationRows.length >= 32)
          break;
      }
      if (declarationRows.length >= 32)
        break;
    }
  }
  if (symbolRows.length || declarationRows.length) {
    for (const row of [...symbolRows, ...declarationRows]) {
      const sym = {
        file_id: row.file_id as string,
        name: row.name as string,
        kind: row.kind as string,
        line: row.line as number,
        exported: row.exported as boolean,
        ...(typeof row.end_line === "number" ? { end_line: row.end_line } : {}),
      };
      const file = fileMap.get(sym.file_id);
      if (!file)
        continue;
      const nameLower = sym.name.toLowerCase();
      const subtokens = identifierSubtokens(sym.name);
      let bestConcept = 0;
      let bestGeneric = 0;
      let matchedToken = "";
      const matchedConceptTokens = new Set<string>();
      for (const token of tokens) {
        const generic = genericTokens.has(token) || repoTokens.has(token);
        for (const { text: variant, kind } of tokenVariants(token)) {
          const penalty = KIND_PENALTY[kind];
          let score = 0;
          if (nameLower === variant) {
            score = 100;
          }
          else if (subtokens.includes(variant)) {
            score = 95;
          }
          else {
            // Word-family prefixes only (see sameFamily): "authentication"
            // still matches "authenticate", but unrelated words that merely
            // share the beginning ("authorize"/"author" vs "auth") no longer
            // leak into the concept.
            const fullName = sameFamily(nameLower, variant);
            const sub = subtokens.some((st) => sameFamily(st, variant));
            if (fullName)
              score = 75;
            else if (sub)
              score = 55;
            else if (variant.length >= 5 && subtokens.some((st) => st.includes(variant)))
              score = 40;
          }
          if (score > 0 && !generic) {
            matchedConceptTokens.add(token);
          }
          const scored = score - penalty;
          // Concept evidence always outranks generic-verb evidence.
          if (generic) {
            if (scored > bestGeneric) {
              bestGeneric = scored;
              matchedToken = token;
            }
          }
          else if (scored > bestConcept) {
            bestConcept = scored;
            matchedToken = token;
          }
        }
      }
      // A window matched only through generic verbs ("implement", "handle"…)
      // is demoted so verb-named code cannot drown concept-named code.
      const genericOnly = bestConcept === 0 && bestGeneric > 0;
      let bestScore = genericOnly ? bestGeneric - GENERIC_PENALTY : bestConcept;
      if (bestScore > 0 && matchedConceptTokens.size >= 2) {
        bestScore += 12;
      }
      if (bestScore > 0 && plan.intent === "cli-execution") {
        const pLower = file.path.toLowerCase();
        const fn = pLower.split("/").pop() ?? pLower;
        const isExplicit = rawQuery.toLowerCase().includes(fn) || rawQuery.toLowerCase().includes(pLower);
        if (!isExplicit) {
          const isCli = pLower.includes("/cli/") || pLower.startsWith("cli/") || file.role === "cli" || pLower.includes("/bin/") || pLower.startsWith("bin/") || pLower.includes("/commands/") || pLower.includes("/cmd/");
          if (isCli) {
            bestScore += 20;
          }
          else if (pLower.includes("/components/") || pLower.includes("/ui/") || pLower.includes("/docs/") || pLower.includes("/examples/") || (file.role !== null && FRONTEND_ROLES.has(file.role))) {
            bestScore = 0;
          }
          else {
            bestScore = Math.min(bestScore, 40);
          }
        }
      }
      if (bestScore > 0) {
        if (domainTokens.has(matchedToken)) {
          matchedDomainTokens.add(matchedToken);
        }
        if (sym.exported)
          bestScore += 5;
        const isCliFile = plan.intent === "cli-execution" && (file.path.startsWith("cli/") || file.path.includes("/cli/") || file.role === "cli" || file.path.includes("/bin/"));
        const padBefore = isCliFile ? 5 : 15;
        const padAfter = isCliFile ? 20 : 25;
        const owner = row.executableOwner as TargetWindow['executableOwner'];
        const startLine = Math.max(1, (owner?.startLine ?? sym.line) - padBefore);
        // The matched evidence core: the symbol's own span, clamped to the
        // file. Whole-span conservation is a serving invariant — a window
        // can compact toward the core but never split or omit it.
        const coreEnd = typeof sym.end_line === "number" && sym.end_line > sym.line
          ? Math.min(sym.end_line, file.lines)
          : Math.min(file.lines, sym.line);
        const endLine = Math.min(file.lines, Math.max(sym.line + padAfter, coreEnd, owner?.endLine ?? 0));
        seedWindows.push({
          fileId: file.id,
          path: file.path,
          contentHash: file.hash,
          totalLines: file.lines,
          startLine,
          endLine,
          score: bestScore,
          strategies: ["symbol"],
          ...(semantic && tokens.includes(sym.name.toLowerCase()) && explicitSymbolAnchor(rawQuery, sym.name) ? { exactAnchor: true } : {}),
          reason: `${row.semantic ? "indexed declaration" : "symbol"} "${sym.name}" (${sym.kind}) matches token "${matchedToken}"${genericOnly ? " (generic verb only, demoted)" : ""}`,
          coreStart: owner?.startLine ?? sym.line,
          coreEnd: owner?.endLine ?? coreEnd,
          ...(owner ? { executableOwner: owner } : {}),
        });
      }
    }
  }
  return { seedWindows, matchedDomainTokens, symbolRows };
}
async function discoverRouteSeeds(db: Db, query: RetrievalQuery, matching: DiscoveryTokens, fileMap: EligibleFiles, source: RetrievalSource) {
  const { analysisId, rawQuery, tokens } = query;
  const { genericTokens, repoTokens, domainTokens } = matching;
  const { publication, readMetadata } = source;
  const seedWindows: TargetWindow[] = [];
  const matchedDomainTokens = new Set<string>();
  // B. Search routes
  const routeQuery = () => withinQuestionPublication(db
    .from("routes")
    .select("file_id, method, path, line", { count: "exact" })
    .eq("analysis_id", analysisId), publication);
  const routesData = await readMetadata("routes", async () => {
    const routeFirst = await routeQuery();
    if (routeFirst.error)
      return undefined;
    return readComplete(Promise.resolve(routeFirst), (from, to) => routeQuery().order("id").range(from, to));
  });
  // HTTP methods the query spells out in upper case ("GET /users"); see the
  // demotion in the loop below.
  const explicitMethods = new Set((rawQuery.match(EXPLICIT_HTTP_METHODS) ?? []).map((m) => m.toLowerCase()));
  if (routesData) {
    for (const route of routesData) {
      const file = fileMap.get(route.file_id);
      if (!file)
        continue;
      const routeLower = route.path.toLowerCase();
      const methodLower = route.method.toLowerCase();
      const segments = routeLower.split(/[^a-z0-9]+/).filter(Boolean);
      let bestConcept = 0;
      let bestGeneric = 0;
      let matchedToken = "";
      for (const token of tokens) {
        const generic = genericTokens.has(token) || repoTokens.has(token);
        for (const { text: variant, kind } of tokenVariants(token)) {
          const penalty = KIND_PENALTY[kind];
          let score = 0;
          if (segments.some((s) => s === variant)) {
            score = 100;
          }
          else if (variant.length >= 3 && routeLower.includes(variant)) {
            score = 65;
          }
          else if (methodLower === variant) {
            score = 50;
          }
          else
            continue;
          const scored = score - penalty;
          if (generic) {
            if (scored > bestGeneric) {
              bestGeneric = scored;
              matchedToken = token;
            }
          }
          else if (scored > bestConcept) {
            bestConcept = scored;
            matchedToken = token;
          }
        }
      }
      const genericOnly = bestConcept === 0 && bestGeneric > 0;
      let bestScore = genericOnly ? bestGeneric - GENERIC_PENALTY : bestConcept;
      // A method spelled in upper case in the query ("GET /users") is part of
      // what is asked for: a route registered for another method keeps its
      // path match but loses its standing as a full match. The tokenizer
      // can't carry this signal — "get" is a stop-word it drops, and lowercase
      // method words are ordinary English — so the explicitness is read from
      // the raw query's casing. Path-only queries match no methods and are
      // never demoted.
      let mismatchNote = "";
      if (bestScore > 0 && explicitMethods.size > 0 && !explicitMethods.has(methodLower)) {
        bestScore -= ROUTE_METHOD_MISMATCH_PENALTY;
        mismatchNote = " (explicit method mismatch, demoted)";
      }
      if (bestScore > 0) {
        if (domainTokens.has(matchedToken)) {
          matchedDomainTokens.add(matchedToken);
        }
        const startLine = Math.max(1, route.line - 10);
        const endLine = Math.min(file.lines, route.line + 30);
        seedWindows.push({
          fileId: file.id,
          path: file.path,
          contentHash: file.hash,
          totalLines: file.lines,
          startLine,
          endLine,
          score: bestScore,
          strategies: ["route"],
          reason: `route "${route.method} ${route.path}" matches token "${matchedToken}"${genericOnly ? " (generic verb only, demoted)" : ""}${mismatchNote}`,
        });
      }
    }
  }
  return { seedWindows, matchedDomainTokens };
}
