// Offline R2 policy. No production module imports or registers this experiment.
import { createHash } from 'node:crypto';
import { sliceLines } from '../lib/content/read.ts';
import { createSourceIndex, type SourceIndex } from '../lib/semantic/coordinates.ts';
import type { Declaration, SemanticFactsV1, Span } from '../lib/semantic/types.ts';
import type { QAObserver } from '../lib/qa/progress.ts';
import type { EligibleFile, EligibleFiles, RetrievalBudget, RetrievalQuery, RetrievalResult, RetrievalSource, RetrievedWindow, TargetWindow, Db } from '../lib/ai/retrieval-model.ts';
import { computeEvidenceLimits, formatRetrievedContext } from '../lib/ai/retrieval-model.ts';
import { estimateCodeTokens } from '../lib/ai/budget.ts';
import { loadPackagingEvidence, formatPackagingEvidence } from '../lib/ai/packaging.ts';
import { createRetrievalSource } from '../lib/ai/retrieval-source.ts';

type Region = { startLine: number; endLine: number; span?: Span };
export type EvidenceUnit = {
  id: string; fileId: string; path: string; contentHash: string;
  channel: 'lexical' | 'semantic' | 'structural'; rank: number; originalScore: number;
  region: Region; context?: Region & { declarationId: string; kind: Declaration['kind']; implementation: boolean };
  declarationId: string | null; occurrenceIds: readonly string[];
  role: 'implementation' | 'type' | 'declaration' | 'call-site' | 'reference' | 'unknown';
  original: TargetWindow;
  relationship?: { kind: 'resolved-static-call'; occurrenceId: string; from: string; to: string };
};
type Input = {
  db: Db; query: RetrievalQuery; budget: RetrievalBudget; source: RetrievalSource;
  fileMap: EligibleFiles; lexical: readonly TargetWindow[]; semantic: readonly TargetWindow[];
  semantics?: SemanticFactsV1; observer: QAObserver;
};
type FileText = { file: EligibleFile; text: string; index?: SourceIndex };
type Limits = { maxCharacters: number; maxTokens?: number; maxFiles: number; maxWindowsPerFile: number };
const endLine = (span: Span) => span.end.column === 0 && span.end.line > span.start.line ? span.end.line - 1 : span.end.line;
const contains = (outer: Region, inner: Region) => outer.startLine <= inner.startLine && outer.endLine >= inner.endLine;
const implementationKinds = new Set<Declaration['kind']>(['function', 'method', 'constructor']);
const typeKinds = new Set<Declaration['kind']>(['interface', 'type-alias', 'type-definition', 'type-parameter']);
const key = (unit: EvidenceUnit) => JSON.stringify([unit.fileId, unit.contentHash, unit.context?.declarationId ?? unit.id]);

/** No overlap deduplication: channel/occurrence identities survive presentation. */
export function identifyEvidence(lexical: readonly TargetWindow[], semantic: readonly TargetWindow[], facts?: SemanticFactsV1): EvidenceUnit[] {
  const declarations = new Map(facts?.declarations.map(d => [String(d.id), d]));
  const sources = new Map(facts?.sources.map(s => [String(s.id), s]));
  return [lexical, semantic].flatMap((channel, channelIndex) => channel.map((candidate, index) => {
    const reference = candidate.semanticOccurrences?.[0];
    const region: Region = channelIndex === 1
      ? { startLine: candidate.startLine, endLine: candidate.endLine, ...(reference ? { span: reference.extent } : {}) }
      : { startLine: candidate.coreStart ?? candidate.startLine, endLine: candidate.coreEnd ?? candidate.endLine };
    const sites = [...declarations.values()].flatMap(declaration => declaration.origin.kind === 'repository'
      ? declaration.origin.sites.flatMap(site => {
        const source = sources.get(String(site.extent.source));
        const extent = { startLine: site.extent.start.line, endLine: endLine(site.extent), span: site.extent };
        return source?.path === candidate.path && source.sha256 === candidate.contentHash && contains(extent, region)
          ? [{ declaration, site, extent }] : [];
      }) : []).sort((a, b) => a.site.extent.endByte - a.site.extent.startByte - (b.site.extent.endByte - b.site.extent.startByte));
    const exact = reference?.declarationId ? sites.find(s => s.declaration.id === reference.declarationId) : undefined;
    const own = exact ?? sites[0];
    const enclosing = sites.find(s => implementationKinds.has(s.declaration.kind) && s.site.role === 'definition') ?? own;
    const occurrence = reference && facts?.occurrences.find(o => o.span.source === reference.extent.source && o.span.startByte < reference.extent.endByte && o.span.endByte > reference.extent.startByte);
    const role: EvidenceUnit['role'] = own && typeKinds.has(own.declaration.kind) ? 'type'
      : own && implementationKinds.has(own.declaration.kind) && own.site.role === 'definition' ? 'implementation'
      : occurrence?.kind === 'call' ? 'call-site' : occurrence?.kind === 'reference' ? 'reference' : own ? 'declaration' : 'unknown';
    return {
      id: JSON.stringify([candidate.fileId, candidate.contentHash, channelIndex, reference?.chunkId ?? index, region.startLine, region.endLine]),
      fileId: candidate.fileId, path: candidate.path, contentHash: candidate.contentHash,
      channel: channelIndex === 0 ? 'lexical' as const : 'semantic' as const, rank: index + 1, originalScore: candidate.score,
      region, ...(enclosing ? { context: { ...enclosing.extent, declarationId: String(enclosing.declaration.id), kind: enclosing.declaration.kind,
        implementation: implementationKinds.has(enclosing.declaration.kind) && enclosing.site.role === 'definition' } } : {}),
      declarationId: reference?.declarationId ?? (own ? String(own.declaration.id) : null),
      occurrenceIds: candidate.semanticOccurrences?.map(o => o.chunkId) ?? [], role, original: candidate,
    };
  }));
}

/** The source gap, not a hidden omission, pays for any presentation coalescing. */
export function groupedPresentation(regions: readonly { unit: EvidenceUnit; region: Region }[], files: ReadonlyMap<string, FileText>, perFile: number): RetrievedWindow[] | null {
  if (perFile < 1) return regions.length ? null : [];
  const grouped = new Map<string, { startLine: number; endLine: number; unit: EvidenceUnit }[]>();
  for (const { unit, region } of regions) {
    const file = files.get(unit.fileId);
    if (!file || file.file.hash !== unit.contentHash || file.file.path !== unit.path || region.startLine < 1 || region.endLine > file.file.lines || region.endLine < region.startLine) return null;
    const list = grouped.get(unit.fileId) ?? [];
    list.push({ ...region, unit }); grouped.set(unit.fileId, list);
  }
  const windows: RetrievedWindow[] = [];
  for (const [fileId, list] of grouped) {
    list.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
    const merged: typeof list = [];
    for (const item of list) {
      const previous = merged.at(-1);
      if (previous && item.startLine <= previous.endLine + 1) previous.endLine = Math.max(previous.endLine, item.endLine);
      else merged.push({ ...item });
    }
    while (merged.length > perFile) {
      let gap = 0;
      for (let i = 1; i < merged.length - 1; i++) if (merged[i + 1].startLine - merged[i].endLine < merged[gap + 1].startLine - merged[gap].endLine) gap = i;
      merged[gap].endLine = merged[gap + 1].endLine; merged.splice(gap + 1, 1);
    }
    for (const region of merged) {
      const { unit } = region, file = files.get(fileId)!;
      const text = sliceLines(file.text, region.startLine, region.endLine);
      if (text === null) return null;
      windows.push({ ...unit.original, fileId, path: unit.path, contentHash: unit.contentHash, totalLines: file.file.lines,
        startLine: region.startLine, endLine: region.endLine, text,
        reason: unit.original.reason + '; R2 grouped verified source context' });
    }
  }
  return windows;
}

const packageOf = (query: RetrievalQuery, windows: RetrievedWindow[], packaging: string): RetrievalResult => {
  const result: RetrievalResult = { analysisId: query.analysisId, query: query.rawQuery, tokens: query.tokens, plan: query.plan, windows,
    files: [...new Set(windows.map(w => w.fileId))].map(fileId => { const first = windows.find(w => w.fileId === fileId)!; return {
      fileId, path: first.path, contentHash: first.contentHash, totalLines: first.totalLines,
      windows: windows.filter(w => w.fileId === fileId).map(w => ({ startLine: w.startLine, endLine: w.endLine })) }; }),
    symbols: [], totalCharacters: windows.reduce((n, w) => n + w.text.length, 0), insufficientEvidence: !windows.length && !packaging,
    ...(packaging ? { packaging } : {}) };
  const rendered = formatRetrievedContext(result);
  result.renderedCharacters = result.insufficientEvidence ? 0 : rendered.length;
  result.totalTokens = result.insufficientEvidence ? 0 : estimateCodeTokens(rendered);
  return result;
};
const fits = (result: RetrievalResult, limits: Limits) => result.files.length <= limits.maxFiles && result.renderedCharacters! <= limits.maxCharacters
  && result.totalTokens! <= (limits.maxTokens ?? Infinity);

/** One request-owned experiment. No environment flag or production registration. */
export function createSelectionExperiment() {
  const files = new Map<string, FileText>();
  const sidecar = new WeakMap<RetrievedWindow, { unit: EvidenceUnit; region: Region }[]>();
  const records: { query: string; units: EvidenceUnit[]; selected: string[]; filesRead: number; structuralTargets: number }[] = [];
  let totalBytes = 0;
  let requestPin: RetrievalSource['publication'] | undefined;
  let requestDb: Db | undefined;
  let requestAnalysis: string | undefined;
  let lastPackaging = '';
  let initialQuery: RetrievalQuery;
  let initialPackaging = '';
  const project = (regions: { unit: EvidenceUnit; region: Region }[], query: RetrievalQuery, packaging: string, limits: Limits) => {
    const windows = groupedPresentation(regions, files, limits.maxWindowsPerFile);
    return windows === null ? null : packageOf(query, windows, packaging);
  };
  return { records,
    async select(input: Input): Promise<RetrievalResult> {
      const { db, query, budget, source, fileMap, semantics, observer } = input;
      observer.signal?.throwIfAborted();
      if (requestDb && (requestDb !== db || requestAnalysis !== query.analysisId || requestPin !== source.publication)) throw Error('R2 request scope changed');
      requestDb = db; requestAnalysis = query.analysisId;
      requestPin = source.publication;
      const packagingEvidence = await loadPackagingEvidence(createRetrievalSource(db, query.analysisId, { publication: source.publication }, {}), query.rawQuery);
      const packaging = formatPackagingEvidence(packagingEvidence);
      const limits = computeEvidenceLimits(budget, query.rawQuery, packaging);
      lastPackaging = packaging;
      if (!records.length) { initialQuery = query; initialPackaging = packaging; }
      const units = identifyEvidence(input.lexical, input.semantic, semantics);
      const behavioral = query.plan.intent !== 'locate-implementation';
      const value = (u: EvidenceUnit) => 1 / u.rank * (behavioral && (u.role === 'type' || u.role === 'reference' || u.role === 'call-site') && !u.context?.implementation ? .5 : 1);
      const groups = new Map<string, EvidenceUnit[]>();
      for (const unit of units) { const group = groups.get(key(unit)) ?? []; group.push(unit); groups.set(key(unit), group); }
      const merit = (group: EvidenceUnit[]) => [...new Set(group.map(u => u.channel))].reduce((n, c) => n + Math.max(...group.filter(u => u.channel === c).map(value)), 0);
      const packets = [...groups.values()].sort((a, b) => Number(b.some(u => u.original.exactAnchor || u.original.strategies?.includes('explicit-path'))) - Number(a.some(u => u.original.exactAnchor || u.original.strategies?.includes('explicit-path'))) || merit(b) - merit(a) || key(a[0]).localeCompare(key(b[0])));
      const checkedThisPass = new Set<string>();
      const load = async (unit: EvidenceUnit) => {
        if (checkedThisPass.has(unit.fileId)) return true;
        if (!files.has(unit.fileId) && (files.size >= limits.maxFiles || files.size >= 16 || totalBytes >= 8 * 1024 * 1024)) return false;
        const file = fileMap.get(unit.fileId);
        if (!file || file.hash !== unit.contentHash || file.path !== unit.path) return false;
        const text = await source.readContent?.(unit.original) ?? null;
        observer.signal?.throwIfAborted();
        if (text === null || createHash('sha256').update(text).digest('hex') !== file.hash) return false;
        const bytes = Buffer.byteLength(text);
        if (!files.has(file.id)) {
          if (totalBytes + bytes > 8 * 1024 * 1024) return false;
          files.set(file.id, { file, text }); totalBytes += bytes;
        }
        checkedThisPass.add(file.id); return true;
      };
      const valid = (unit: EvidenceUnit) => {
        const file = files.get(unit.fileId);
        if (!file) return false;
        for (const span of [unit.region.span, unit.context?.span]) if (span) {
          const fact = semantics?.sources.find(s => s.id === span.source && s.path === unit.path && s.sha256 === unit.contentHash);
          if (!fact) return false;
          try { file.index ??= createSourceIndex(fact, Buffer.from(file.text)); file.index.validate(span); } catch { return false; }
        }
        return true;
      };
      const options: { group: EvidenceUnit[]; regions: { unit: EvidenceUnit; region: Region }[] }[] = [];
      for (const group of packets) {
        observer.signal?.throwIfAborted();
        if (!await load(group[0])) continue;
        const members = group.filter(valid);
        if (!members.length) continue;
        const full = members[0].context;
        const complete = full && project([{ unit: members[0], region: full }], query, packaging, limits);
        if (complete && fits(complete, limits)) options.push({ group: members, regions: [{ unit: members[0], region: full! }] });
        else for (const unit of members) {
          const region = { startLine: Math.min(unit.original.startLine, unit.region.startLine), endLine: Math.max(unit.original.endLine, unit.region.endLine) };
          const regions = [{ unit, region }, ...(unit.context ? [{ unit, region: { startLine: unit.context.startLine, endLine: unit.context.startLine } }] : [])];
          options.push({ group: [unit], regions });
        }
      }
      let selected: { unit: EvidenceUnit; region: Region }[] = [];
      let result = packageOf(query, [], packaging);
      if (!fits(result, limits)) { lastPackaging = ''; if (!records.length) initialPackaging = ''; result = packageOf(query, [], ''); }
      const used = new Set<number>();
      while (used.size < options.length) {
        observer.signal?.throwIfAborted();
        let best: { index: number; result: RetrievalResult; utility: number; anchor: boolean } | undefined;
        for (const [index, option] of options.entries()) {
          if (used.has(index)) continue;
          const novel = option.group.filter(unit => !result.windows.some(w => w.fileId === unit.fileId && w.contentHash === unit.contentHash && contains(w, unit.region)));
          if (!novel.length) { used.add(index); continue; }
          const proposed = project([...selected, ...option.regions], query, lastPackaging, limits);
          if (!proposed || !fits(proposed, limits)) continue;
          const cost = Math.max(1, proposed.renderedCharacters! - result.renderedCharacters!);
          const utility = merit(novel) / cost;
          const anchor = option.group.some(u => u.original.exactAnchor || u.original.strategies?.includes('explicit-path'));
          if (!best || Number(anchor) > Number(best.anchor) || anchor === best.anchor && utility > best.utility) best = { index, result: proposed, utility, anchor };
        }
        if (!best) break;
        used.add(best.index); selected = [...selected, ...options[best.index].regions]; result = best.result;
      }
      // Structural expansion uses only already resolved static call facts.
      let structuralTargets = 0;
      for (const parent of selected) {
        if (structuralTargets >= limits.seedLimit) break;
        const id = parent.unit.context?.declarationId;
        if (!id || !parent.unit.context?.implementation) continue;
        for (const call of semantics?.occurrences ?? []) {
          if (structuralTargets >= limits.seedLimit) break;
          if (call.kind !== 'call' || call.enclosingDeclaration !== id || call.staticTarget.status !== 'resolved') continue;
          const target = semantics?.declarations.find(d => d.id === (call.staticTarget.status === 'resolved' ? call.staticTarget.target : null));
          if (!target || target.origin.kind !== 'repository' || !implementationKinds.has(target.kind)) continue;
          const site = target.origin.sites.find(s => s.role === 'definition');
          const fact = site && semantics?.sources.find(s => s.id === site.extent.source);
          const file = fact && [...fileMap.values()].find(f => f.path === fact.path && f.hash === fact.sha256);
          if (!site || !file || result.windows.some(w => w.fileId === file.id && contains(w, { startLine: site.extent.start.line, endLine: endLine(site.extent) }))) continue;
          const original: TargetWindow = { fileId: file.id, path: file.path, contentHash: file.hash, totalLines: file.lines, startLine: site.extent.start.line, endLine: endLine(site.extent), score: parent.unit.originalScore, reason: 'Verified SemanticFacts static-call target; no stored-edge claim', strategies: ['expansion'] };
          const unit: EvidenceUnit = { ...parent.unit, id: String(call.id), channel: 'structural', fileId: file.id, path: file.path, contentHash: file.hash, region: { startLine: original.startLine, endLine: original.endLine, span: site.extent }, context: undefined, original, declarationId: String(target.id), occurrenceIds: [String(call.id)], relationship: { kind: 'resolved-static-call', occurrenceId: String(call.id), from: id, to: String(target.id) } };
          if (!await load(unit) || !valid(unit)) continue;
          const region = { unit, region: unit.region }, proposed = project([...selected, region], query, lastPackaging, limits);
          if (proposed && fits(proposed, limits)) { selected.push(region); result = proposed; units.push(unit); structuralTargets++; }
        }
      }
      for (const window of result.windows) sidecar.set(window, selected.filter(r => r.unit.fileId === window.fileId && contains(window, r.region)));
      const selectedIds = units.filter(u => result.windows.some(w => w.fileId === u.fileId && contains(w, u.region))).map(u => u.id);
      records.push({ query: query.rawQuery, units, selected: selectedIds, filesRead: files.size, structuralTargets });
      return result;
    },
    /** Add-only focused merge; scores cannot evict complementary initial source. */
    merge(current: { windows: RetrievedWindow[]; totalCharacters: number; totalTokens?: number; renderedCharacters?: number }, candidates: RetrievedWindow[], limits: Limits) {
      let regions = current.windows.flatMap(w => sidecar.get(w) ?? []);
      let result = packageOf(initialQuery, current.windows, initialPackaging);
      let added = 0, rejectedBudget = 0, rejectedOverlap = 0;
      const beforeFiles = new Set(current.windows.map(w => w.fileId));
      for (const candidate of candidates) {
        if (result.windows.some(w => w.fileId === candidate.fileId && contains(w, candidate))) { rejectedOverlap++; continue; }
        const incoming = sidecar.get(candidate) ?? [];
        const proposed = project([...regions, ...incoming], initialQuery, initialPackaging, limits);
        if (!incoming.length || !proposed || !fits(proposed, limits)) { rejectedBudget++; continue; }
        regions = [...regions, ...incoming]; result = proposed; added++;
      }
      for (const window of result.windows) sidecar.set(window, regions.filter(r => r.unit.fileId === window.fileId && contains(window, r.region)));
      return { windows: result.windows, totalCharacters: result.totalCharacters, totalTokens: result.totalTokens!, renderedCharacters: result.renderedCharacters!, added,
        addedFiles: result.files.filter(f => !beforeFiles.has(f.fileId)).length, replacedFiles: 0, rejectedBudget, rejectedOverlap,
        rejectedPerFileCap: 0, rejectedQuality: 0, candidatesConsidered: candidates.length, replacedCharacters: 0, replacedTokens: 0 };
    },
  };
}
