import { readComplete } from '../analysis/load.ts';
import { withinQuestionPublication } from '../analysis/question-publication.ts';
import type { BackfillDeps } from '../content/read.ts';
import { estimateCodeTokens, resolveModelProfile } from './budget.ts';
import { resolveBaseUrl } from './client.ts';
import { fusionPriority } from './hybrid-fusion.ts';
import { formatPackagingEvidence, loadPackagingEvidence } from './packaging.ts';
import type { QuestionPlan } from './planner.ts';
import { QUESTION_SYSTEM } from './prompts.ts';
import { windowEvidenceCost, computeEvidenceLimits, DEFAULT_BUDGET, formatApiSurfaceFor, mapSymbolCandidateRow, type CandidateTrace, type Db, type RetrievalBudget, type RetrievalQuery, type RetrievalResult, type RetrievalSource, type RetrievedWindow, type TargetWindow } from './retrieval-model.ts';
import { effectiveScore, evictLowestPriorityWindow, isExplicitSupportQuery, servingPriority, supportFilePenalty } from './retrieval-windows.ts';
/**
 * Serving-layer displacement margin. Within-margin score differences are
 * dominated by corroboration bonuses (+4/+8 per corroborating strategy,
 * +8/+12 for multiple query concepts) — badges the ranking layer itself
 * treats as a tie. When the post-serving rescue needs budget to admit a
 * starved candidate, it may therefore also displace a served window whose
 * effective score sits within this margin of the candidate's, in addition
 * to every strictly weaker one. Serving-only policy: ranking, ordering and
 * explicit-path priority are untouched.
 */
export const SERVING_DISPLACEMENT_MARGIN = 15;
/** Own the allocation ledger, compaction and rescue; return one final package. */
export async function selectEvidence(db: Db, query: RetrievalQuery, budget: RetrievalBudget, source: RetrievalSource, candidates: {
  mergedWindows: TargetWindow[];
  apiBlockByPath: Map<string, string>;
  hasExplicitFileMatch: boolean;
}, trace: CandidateTrace): Promise<RetrievalResult> {
  const { analysisId, rawQuery, tokens, plan } = query;
  const { publication, readMetadata, readWindow } = source;
  const { mergedWindows, apiBlockByPath, hasExplicitFileMatch } = candidates;
  const config = { ...DEFAULT_BUDGET, ...budget };
  const rawOrdered = orderEvidenceWindows(mergedWindows, plan, config.maxFilesPerDirectory, trace);
  const orderedForBudget = !isExplicitSupportQuery(rawQuery) && config.maxFiles > 1
    ? [
        ...rawOrdered.filter((w) => supportFilePenalty(w.path) === 0),
        ...rawOrdered.filter((w) => supportFilePenalty(w.path) > 0),
      ]
    : rawOrdered;
  // Packaging facts ride alongside the code windows on Pass 0; iterative
  // refinement passes reuse Pass 0 packaging in retrieval-loop.ts.
  const packagingEvidence = budget.isIterativePass
    ? { relevant: false, blocks: [] as string[], counts: { manifests: 0, dependencies: 0, config: 0, entries: 0 }, manifests: undefined }
    : await readMetadata(`packaging:${rawQuery}`, () =>
        loadPackagingEvidence(db, analysisId, rawQuery, publication),
      );
  let packagingText = formatPackagingEvidence(packagingEvidence);
  const hasExplicitCodeTarget = /[a-zA-Z0-9_\-./]+\.(?:tsx?|jsx?|mjs|cjs|py|rs|go)\b/i.test(rawQuery) || hasExplicitFileMatch;
  const profile = budget.profile ?? (budget.model ? resolveModelProfile(budget.model, resolveBaseUrl()) : undefined);
  if (profile) {
    const promptOverhead = QUESTION_SYSTEM.length + rawQuery.length + 1500;
    const totalEvidenceBudget = Math.max(0, profile.maxInputCharacters - promptOverhead);
    const minCodeReserved = hasExplicitCodeTarget
      ? Math.min(3600, Math.floor(totalEvidenceBudget * 0.75))
      : Math.min(3200, Math.floor(totalEvidenceBudget * 0.65));
    const maxPkgAllowance = Math.max(0, totalEvidenceBudget - minCodeReserved);
    if (packagingText.length > maxPkgAllowance) {
      // Keep a complete prefix of blocks, including their authority/limitations
      // footers. Never cut a metadata row or an evidence envelope mid-structure.
      const blocks: string[] = [];
      for (const block of packagingEvidence.blocks) {
        if ([...blocks, block].join("\n\n").length > maxPkgAllowance) break;
        blocks.push(block);
      }
      packagingText = blocks.join("\n\n");
    }
  }
  const limits = computeEvidenceLimits(budget, rawQuery, packagingText);
  // Ensure packaging metadata never crowds out executable code when `profile`
  // is omitted or `limits.maxTokens` is tighter than `limits.maxCharacters`.
  const maxPkgTokens = Math.floor(limits.maxTokens * 0.3);
  const maxPkgChars = Math.floor(limits.maxCharacters * 0.35);
  if (packagingText.length > maxPkgChars || estimateCodeTokens(packagingText) > maxPkgTokens) {
    const blocks: string[] = [];
    for (const block of packagingEvidence.blocks) {
      const candidate = [...blocks, block].join("\n\n");
      if (candidate.length > maxPkgChars || estimateCodeTokens(candidate) > maxPkgTokens) break;
      blocks.push(block);
    }
    packagingText = blocks.join("\n\n");
  }
  // Explicit handling of zero or insufficient remaining evidence budget:
  if (limits.maxCharacters <= 0 || limits.maxTokens <= 0) {
    return {
      analysisId,
      query: rawQuery,
      tokens,
      plan,
      windows: [],
      files: [],
      symbols: [],
      totalCharacters: 0,
      totalTokens: 0,
      renderedCharacters: 0,
      insufficientEvidence: true,
    };
  }
  // Packaging only enters the package if it fits cleanly within the available evidence budget.
  const pkgChars = packagingText.length;
  const pkgTokens = estimateCodeTokens(packagingText ? packagingText + '\n\n' : '');
  const includePackaging = packagingText !== ""
    && pkgChars + 2 <= limits.maxCharacters
    && pkgTokens <= limits.maxTokens
    && (mergedWindows.length === 0 || pkgChars <= Math.floor(limits.maxCharacters * 0.45))
    && (profile ? limits.reservedCharacters <= profile.maxInputCharacters : true);
  const effectivePackagingText = includePackaging ? packagingText : "";
  // Read the actual enriched rows before admission, using the same scoped,
  // request-cached query as before. Discovery rows omit appendix signatures.
  const candidateFiles = new Map(mergedWindows.map(w => [w.fileId, {
    fileId: w.fileId, path: w.path, contentHash: w.contentHash, totalLines: w.totalLines,
  }]));
  const candidateSymbols = await loadSelectedSymbols(db, analysisId, publication, readMetadata, candidateFiles);
  for (const file of candidateFiles.values())
    apiBlockByPath.set(file.path, formatApiSurfaceFor(candidateSymbols.filter(s => s.fileId === file.fileId)));
  const omittedApiPaths = new Set<string>();
  const asksApiSurface = /\b(api|exports?|exported|interface|signature|surface|public|overview|structure)\b/i.test(rawQuery);
  await source.prefetch?.(orderedForBudget.slice(0, 60));
  const { retrievedWindows, includedFilesMap, currentCharacters, currentTokens, rawCodeCharacters: allocatedCodeCharacters } = await allocateEvidence(orderedForBudget, plan, readWindow, { limits, apiBlockByPath, omittedApiPaths, asksApiSurface, effectivePackagingText, pkgChars, pkgTokens, queryTokens: tokens }, trace);
  let rawCodeCharacters = allocatedCodeCharacters;
  let retrievedSymbols = candidateSymbols.filter(s => includedFilesMap.has(s.fileId) && !omittedApiPaths.has(s.path));
  // Calculate API surface footprint and verify total evidence bounds.
  // The per-file appendix itself is precomputed above (apiBlockByPath) from
  // the same symbol rows; here it is attached to line-1 windows of the final
  // package, which is why every serving-phase budget check reserves it.
  // Enrichment may add signatures/documentation absent from the discovery rows.
  // Final accounting must use exactly the symbols the renderer will receive.
  const getApiSurfaceBlock = (path: string): string => apiBlockByPath.get(path) ?? "";
  let totalEvidenceChars = currentCharacters;
  let totalEvidenceTokens = currentTokens;
  for (const win of retrievedWindows) {
    if (win.startLine === 1) {
      const block = getApiSurfaceBlock(win.path);
      if (block) {
        totalEvidenceChars += block.length;
        totalEvidenceTokens += estimateCodeTokens(block);
      }
    }
  }
  // Post-retrieval compaction: If API surface pushes total evidence beyond the operational budget,
  // atomically evict by retained priority, independent of serving array position.
  // Original whole-window line bounds are strictly preserved (no partial line truncations).
  while (retrievedWindows.length > 0 &&
    (totalEvidenceChars > limits.maxCharacters || totalEvidenceTokens > limits.maxTokens)) {
    const dropped = evictLowestPriorityWindow(retrievedWindows);
    trace('rejected', [dropped!], 'final-package-budget');
    const { chars: droppedChars, tokens: droppedTokens } = windowEvidenceCost(dropped);
    totalEvidenceChars -= droppedChars;
    totalEvidenceTokens -= droppedTokens;
    rawCodeCharacters -= dropped.text.length;
    if (dropped.startLine === 1) {
      const block = getApiSurfaceBlock(dropped.path);
      if (block) {
        totalEvidenceChars -= block.length;
        totalEvidenceTokens -= estimateCodeTokens(block);
      }
    }
    // Synchronize includedFilesMap and symbols
    const fileRecord = includedFilesMap.get(dropped.fileId);
    if (fileRecord) {
      fileRecord.windows = fileRecord.windows.filter((w) => !(w.startLine === dropped.startLine && w.endLine === dropped.endLine));
      if (fileRecord.windows.length === 0) {
        includedFilesMap.delete(dropped.fileId);
        apiBlockByPath.delete(dropped.path);
        retrievedSymbols = retrievedSymbols.filter((s) => s.fileId !== dropped.fileId);
      }
    }
  }
  // Adaptive complete-file retention: when a selected primary implementation file
  // fits completely in the rendered evidence envelope, prefer the complete file
  // over fragmented windows (evicting weaker support/benchmark windows if needed).
  if (!budget.isIterativePass && retrievedWindows.length > 0 && limits.maxTokens >= 1200) {
    const asksSupport = isExplicitSupportQuery(rawQuery);
    const seenExpand = new Set<string>();
    const orderedReps = [...retrievedWindows].sort(servingPriority);
    for (const rep of orderedReps) {
      if (seenExpand.has(rep.fileId)) continue;
      seenExpand.add(rep.fileId);
      if (supportFilePenalty(rep.path) > 0 || rep.totalLines > 220) continue;
      const fileWins = retrievedWindows.filter(w => w.fileId === rep.fileId);
      if (fileWins.length === 1 && fileWins[0]!.startLine === 1 && fileWins[0]!.endLine === rep.totalLines) continue;
      if (fileWins.length === 1 && !fileWins[0]!.executableOwner && !fileWins[0]!.semanticCore) continue;
      const fullText = await readWindow(rep, 1, rep.totalLines).catch(() => null);
      if (!fullText) continue;
      const fullWin: RetrievedWindow = {
        ...rep,
        startLine: 1,
        endLine: rep.totalLines,
        text: fullText,
        score: Math.max(...fileWins.map(w => w.score)),
      };
      const fullCost = windowEvidenceCost(fullWin);
      const block = rep.omitApiSurface ? "" : getApiSurfaceBlock(rep.path);
      const blockChars = block ? block.length : 0;
      const blockTokens = block ? estimateCodeTokens(block) : 0;
      const hadLine1 = fileWins.some(w => w.startLine === 1 && !w.omitApiSurface);
      let oldChars = 0, oldTokens = 0, oldRawChars = 0;
      for (const w of fileWins) {
        const c = windowEvidenceCost(w);
        oldChars += c.chars;
        oldTokens += c.tokens;
        oldRawChars += w.text.length;
      }
      const deltaChars = fullCost.chars + (hadLine1 ? 0 : blockChars) - oldChars;
      const deltaTokens = fullCost.tokens + (hadLine1 ? 0 : blockTokens) - oldTokens;
      let nextChars = totalEvidenceChars + deltaChars;
      let nextTokens = totalEvidenceTokens + deltaTokens;
      const evictCandidates = !asksSupport
        ? retrievedWindows
            .filter(w => w.fileId !== rep.fileId && supportFilePenalty(w.path) > 0 && servingPriority(rep, w) < 0)
            .sort((a, b) => servingPriority(b, a))
        : [];
      const toEvict: RetrievedWindow[] = [];
      for (const cand of evictCandidates) {
        if (nextChars <= limits.maxCharacters && nextTokens <= limits.maxTokens) break;
        const c = windowEvidenceCost(cand);
        let cChars = c.chars, cTokens = c.tokens;
        if (cand.startLine === 1 && !cand.omitApiSurface) {
          const cb = getApiSurfaceBlock(cand.path);
          if (cb) { cChars += cb.length; cTokens += estimateCodeTokens(cb); }
        }
        nextChars -= cChars;
        nextTokens -= cTokens;
        toEvict.push(cand);
      }
      let chosenWin = fullWin;
      let chosenChars = nextChars;
      let chosenTokens = nextTokens;
      if (nextChars > limits.maxCharacters || nextTokens > limits.maxTokens) {
        const fullLines = fullText.split("\n");
        let sLine = Math.min(...fileWins.map(w => w.startLine));
        let eLine = Math.max(...fileWins.map(w => w.endLine));
        const baseChars = nextChars - fullCost.chars - (hadLine1 ? 0 : blockChars);
        const baseTokens = nextTokens - fullCost.tokens - (hadLine1 ? 0 : blockTokens);
        const fits = (s: number, e: number) => {
          const t = fullLines.slice(s - 1, e).join("\n");
          const c = windowEvidenceCost({ ...rep, startLine: s, endLine: e, text: t });
          const apiC = s === 1 && !rep.omitApiSurface ? blockChars : 0;
          const apiT = s === 1 && !rep.omitApiSurface ? blockTokens : 0;
          return {
            ok: baseChars + c.chars + apiC <= limits.maxCharacters && baseTokens + c.tokens + apiT <= limits.maxTokens,
            chars: baseChars + c.chars + apiC,
            tokens: baseTokens + c.tokens + apiT,
            text: t,
          };
        };
        let bestFit = fits(sLine, eLine);
        if (bestFit.ok) {
          while (sLine > 1 || eLine < rep.totalLines) {
            let grew = false;
            if (eLine < rep.totalLines) {
              const cand = fits(sLine, eLine + 1);
              if (cand.ok) { eLine++; bestFit = cand; grew = true; }
            }
            if (sLine > 1) {
              const cand = fits(sLine - 1, eLine);
              if (cand.ok) { sLine--; bestFit = cand; grew = true; }
            }
            if (!grew) break;
          }
          const prevLines = fileWins.reduce((sum, w) => sum + (w.endLine - w.startLine + 1), 0);
          if (eLine - sLine + 1 > prevLines + 10) {
            chosenWin = { ...fullWin, startLine: sLine, endLine: eLine, text: bestFit.text };
            chosenChars = bestFit.chars;
            chosenTokens = bestFit.tokens;
          }
        }
      }
      if (chosenChars <= limits.maxCharacters && chosenTokens <= limits.maxTokens) {
        for (const ev of toEvict) {
          const idx = retrievedWindows.indexOf(ev);
          if (idx !== -1) retrievedWindows.splice(idx, 1);
          rawCodeCharacters -= ev.text.length;
          const rec = includedFilesMap.get(ev.fileId);
          if (rec) {
            rec.windows = rec.windows.filter(w => !(w.startLine === ev.startLine && w.endLine === ev.endLine));
            if (rec.windows.length === 0) {
              includedFilesMap.delete(ev.fileId);
              apiBlockByPath.delete(ev.path);
              retrievedSymbols = retrievedSymbols.filter(s => s.fileId !== ev.fileId);
            }
          }
        }
        for (const old of fileWins) {
          const idx = retrievedWindows.indexOf(old);
          if (idx !== -1) retrievedWindows.splice(idx, 1);
        }
        retrievedWindows.push(chosenWin);
        totalEvidenceChars = chosenChars;
        totalEvidenceTokens = chosenTokens;
        rawCodeCharacters += chosenWin.text.length - oldRawChars;
        const rec = includedFilesMap.get(rep.fileId);
        if (rec) rec.windows = [{ startLine: chosenWin.startLine, endLine: chosenWin.endLine }];
      }
    }
  }
  trace('final', retrievedWindows);
  return {
    analysisId,
    query: rawQuery,
    tokens,
    plan,
    windows: retrievedWindows,
    files: [...includedFilesMap.values()],
    symbols: retrievedSymbols,
    totalCharacters: rawCodeCharacters,
    totalTokens: totalEvidenceTokens,
    renderedCharacters: totalEvidenceChars,
    insufficientEvidence: retrievedWindows.length === 0 && effectivePackagingText === "",
    ...(effectivePackagingText ? { packaging: effectivePackagingText } : {}),
    ...(includePackaging && packagingEvidence.manifests ? { manifests: packagingEvidence.manifests } : {}),
  };
}
function orderEvidenceWindows(mergedWindows: TargetWindow[], plan: QuestionPlan, maxFilesPerDirectory: number, trace: CandidateTrace) {
  // Stage 5: Retrieve actual source text and enforce budget.
  // Breadth first: every file gets its best window served before any file
  // claims a second one, so one dense file cannot eat the character budget —
  // a spread of related files grounds answers better than one deep file.
  const order = [...mergedWindows].sort(servingPriority);
  const rounds: TargetWindow[][] = [];
  const grouped = new Map<string, {
    windows: TargetWindow[];
    best: TargetWindow;
  }>();
  const hasRichCore = (w: TargetWindow) => Boolean(w.executableOwner || w.semanticCore);
  for (const win of order) {
    const entry = grouped.get(win.fileId);
    if (!entry) {
      grouped.set(win.fileId, { windows: [win], best: win });
      rounds.push([win]);
    }
    else {
      entry.windows.push(win);
      if (!hasRichCore(entry.best) && hasRichCore(win)) {
        entry.best = win;
        const idx = rounds.findIndex((g) => g[0]?.fileId === win.fileId);
        if (idx !== -1) rounds[idx] = [win];
      }
    }
  }
  // Round 1: one window per file in best-score order.
  const allBest = rounds
    .map((group) => group[0]!)
    .sort(servingPriority);
  // Remaining rounds: extra windows per file, interleaved by score so the
  // strongest leftovers land before weaker extras.
  const extras: TargetWindow[] = [];
  {
    const leftovers = order.filter((w) => w !== (grouped.get(w.fileId)?.best ?? w));
    const perFile = new Map<string, TargetWindow[]>();
    for (const w of leftovers) {
      const list = perFile.get(w.fileId) ?? [];
      list.push(w);
      perFile.set(w.fileId, list);
    }
    const queues = [...perFile.values()].map((ws) => ws.sort((a, b) => fusionPriority(a, b) || effectiveScore(b) - effectiveScore(a) || a.startLine - b.startLine));
    let rest = true;
    while (rest) {
      rest = false;
      for (const q of queues) {
        const next = q.shift();
        if (next !== undefined) {
          extras.push(next);
          rest = true;
        }
      }
    }
  }
  // Per-directory breadth rule, applied greedily in score order: the highest
  // remaining candidate wins the next slot unless its directory already holds
  // its round-1 share. A heavily-matched directory cannot claim the budget
  // before other matched directories get in (a cross-file question wants
  // spread over the whole feature — the server side AND the client package
  // side), while a question concentrated in one directory fills every slot
  // with the same files the plain score order would pick. Skipped candidates
  // resume score order right after.
  const orderedForBudget: TargetWindow[] = [];
  const dirCounts = new Map<string, number>();
  const available = [...allBest];
  const strongForSpread = (w: TargetWindow) =>
    w.strategies?.includes("explicit-path")
    || (w.fusionRank !== undefined ? w.fusionRank < 16 : w.score >= 90);
  while (available.length > 0) {
    let picked = -1;
    for (let i = 0;i < available.length;i++) {
      if (!strongForSpread(available[i]!)) continue;
      const slash = available[i].path.lastIndexOf("/");
      const dir = slash === -1 ? "" : available[i].path.slice(0, slash);
      const isExplicit = available[i].strategies?.includes("explicit-path");
      const isCliDir = plan.intent === "cli-execution" && (dir === "cli" || dir.endsWith("/cli") || dir.includes("/cli/") || dir.includes("/bin"));
      const maxDir = isCliDir ? 4 : maxFilesPerDirectory;
      if (isExplicit || (dirCounts.get(dir) ?? 0) < maxDir) {
        picked = i;
        break;
      }
    }
    if (picked === -1)
      break;
    const [win] = available.splice(picked, 1);
    const slash = win.path.lastIndexOf("/");
    const dir = slash === -1 ? "" : win.path.slice(0, slash);
    dirCounts.set(dir, (dirCounts.get(dir) ?? 0) + 1);
    orderedForBudget.push(win);
  }
  orderedForBudget.push(...available, ...extras);
  // Diversity is a soft preference: a verified executable core may cross
  // weaker supporting candidates, including when it is a second file window.
  // Preserve ordinary breadth and all higher-priority explicit/fusion evidence.
  for (const owner of orderedForBudget.filter(w => w.executableOwner)) {
    const from = orderedForBudget.indexOf(owner);
    const to = orderedForBudget.findIndex((w, i) => i < from && servingPriority(owner, w) < 0);
    if (to >= 0) { orderedForBudget.splice(from, 1); orderedForBudget.splice(to, 0, owner); }
  }
  trace('ordered', orderedForBudget);
  if (process.env.RETRIEVAL_DEBUG) {
    for (const [i, win] of orderedForBudget.slice(0, Number(process.env.RETRIEVAL_DEBUG) || 30).entries()) {
      console.error(`budget[${i}] ${win.score} ${win.provenance ?? "-"} ${win.path} ${win.startLine}-${win.endLine} :: ${win.reason.slice(0, 160)}`);
    }
  }
  return orderedForBudget;
}
/** Stateful serving transaction. Maps and mutable ledgers do not escape. */
async function allocateEvidence(orderedForBudget: TargetWindow[], plan: QuestionPlan, readWindow: RetrievalSource['readWindow'], bounds: {
  limits: ReturnType<typeof computeEvidenceLimits>;
  apiBlockByPath: Map<string, string>;
  omittedApiPaths: Set<string>;
  asksApiSurface: boolean;
  effectivePackagingText: string;
  pkgChars: number;
  pkgTokens: number;
  queryTokens: readonly string[];
}, trace: CandidateTrace) {
  const { limits, apiBlockByPath, omittedApiPaths, asksApiSurface, effectivePackagingText, pkgChars, pkgTokens, queryTokens } = bounds;
  const retrievedWindows: RetrievedWindow[] = [];
  const includedFilesMap = new Map<string, {
    fileId: string;
    path: string;
    contentHash: string;
    totalLines: number;
    windows: {
      startLine: number;
      endLine: number;
    }[];
  }>();
  const fileWindowCounts = new Map<string, number>();
  // Exact per-window serving costs (character header included). Every phase
  // below adds and removes windows through these figures, so character,
  // token and raw-code accounting can never drift between phases.
  const servedCosts = new Map<string, {
    chars: number;
    tokens: number;
  }>();
  const servedExplicit = new Set<string>();
  // Per-served-window serving context: the candidate's original bounds and
  // its full already-fetched text. Compacted kernels grow back inside those
  // bounds only, so pad expansion never needs another source read.
  const servedContext = new Map<string, {
    candidate: TargetWindow;
    candidateText: string;
  }>();
  const windowKey = (w: {
    fileId: string;
    startLine: number;
    endLine: number;
  }): string => `${w.fileId}|${w.startLine}|${w.endLine}`;
  // The header embeds the full canonical content hash (no truncation): two
  // repositories cannot share window identity by grinding an 8-hex prefix
  // (Phase 2, B2). Keep this template byte-identical to the render in
  // formatRetrievedContext below and to windowHeaderCost in retrieval-loop.ts.
  const windowCostOf = (path: string, contentHash: string, startLine: number, endLine: number, text: string): {
    chars: number;
    tokens: number;
  } => windowEvidenceCost({ path, contentHash, startLine, endLine, text });
  // Appendix overhead the final prompt attaches to any window containing
  // line 1. Ledger costs count window text and header only; fit checks
  // charge this overhead on top, so the total the prompt sees is exactly
  // what every serving phase respects.
  const apiBlockCostOf = (path: string, startLine: number): {
    chars: number;
    tokens: number;
  } => {
    if (startLine !== 1)
      return { chars: 0, tokens: 0 };
    const block = apiBlockByPath.get(path) ?? "";
    return block ? { chars: block.length, tokens: estimateCodeTokens(block) } : { chars: 0, tokens: 0 };
  };
  const servedAppendices = () => retrievedWindows.reduce((sum, w) => {
    const cost = apiBlockCostOf(w.path, w.startLine);
    return { chars: sum.chars + cost.chars, tokens: sum.tokens + cost.tokens };
  }, { chars: 0, tokens: 0 });
  // Packaging shares the evidence envelope with source windows. Reserve its
  // separator too; the renderer omits it only when no source window survives.
  let currentCharacters = effectivePackagingText ? pkgChars + 2 : 0;
  let currentTokens = effectivePackagingText ? pkgTokens : 0;
  let rawCodeCharacters = 0;
  const serveWindow = (candidate: TargetWindow, startLine: number, endLine: number, text: string, candidateText: string): void => {
    const cost = windowCostOf(candidate.path, candidate.contentHash, startLine, endLine, text);
    const key = windowKey({ fileId: candidate.fileId, startLine, endLine });
    servedCosts.set(key, cost);
    if (candidate.strategies?.includes("explicit-path"))
      servedExplicit.add(key);
    servedContext.set(key, { candidate, candidateText });
    currentCharacters += cost.chars;
    currentTokens += cost.tokens;
    rawCodeCharacters += text.length;
    fileWindowCounts.set(candidate.fileId, (fileWindowCounts.get(candidate.fileId) ?? 0) + 1);
    const existingFile = includedFilesMap.get(candidate.fileId);
    if (existingFile) {
      existingFile.windows.push({ startLine, endLine });
    }
    else {
      includedFilesMap.set(candidate.fileId, {
        fileId: candidate.fileId,
        path: candidate.path,
        contentHash: candidate.contentHash,
        totalLines: candidate.totalLines,
        windows: [{ startLine, endLine }],
      });
    }
    retrievedWindows.push({
      ...(omittedApiPaths.has(candidate.path) ? { omitApiSurface: true } : {}),
      fileId: candidate.fileId,
      path: candidate.path,
      contentHash: candidate.contentHash,
      totalLines: candidate.totalLines,
      startLine,
      endLine,
      score: candidate.score,
      text,
      reason: candidate.reason,
      // Pure data passthrough for diagnostics: the served window carries the
      // strategies its candidate was seeded by. Nothing downstream reads this
      // for selection or scoring; hand-constructed candidates may omit it.
      ...(candidate.strategies ? { strategies: candidate.strategies } : {}),
      ...(candidate.semanticOccurrences ? { semanticOccurrences: candidate.semanticOccurrences } : {}),
      ...(candidate.fusionRank !== undefined ? { fusionRank: candidate.fusionRank } : {}),
      ...(candidate.semanticCore ? { semanticCore: candidate.semanticCore } : {}),
      ...(candidate.executableOwner ? { executableOwner: candidate.executableOwner } : {}),
      provenance: candidate.provenance,
    });
    trace('served', [retrievedWindows[retrievedWindows.length - 1]]);
  };
  // Phase B — bounded core compaction (single window, no budget change):
  // the whole padded candidate does not fit, so serve the matched evidence
  // core instead. The core — the matched symbol's whole line span — is
  // served without splitting or omission, and the recorded bounds stay
  // inside the already-fetched slice, so citation ranges and slice content
  // always agree. Core-less candidates keep today's atomic rejection and
  // become a rescue candidate instead.
  const coreWindowWithin = (candidate: TargetWindow, candidateText: string): {
    startLine: number;
    endLine: number;
    text: string;
  } | null => {
    if (candidate.semanticCore) {
      const semStart = candidate.semanticCore.startLine;
      const semEnd = candidate.semanticCore.endLine;
      // Preserve the union core when multiple explicitly requested symbols
      // merged (`exactAnchor`); otherwise prefer the tight `semanticCore`
      // so a late verified semantic hit survives an oversized lexical span.
      candidate = candidate.exactAnchor && candidate.coreStart !== undefined && candidate.coreEnd !== undefined
        ? { ...candidate, coreStart: Math.min(candidate.coreStart, semStart), coreEnd: Math.max(candidate.coreEnd, semEnd) }
        : { ...candidate, coreStart: semStart, coreEnd: semEnd };
    }
    if (candidate.coreStart === undefined ||
      candidate.coreEnd === undefined ||
      candidate.coreStart < candidate.startLine ||
      candidate.coreEnd > candidate.endLine ||
      candidate.coreStart > candidate.coreEnd) {
      return null;
    }
    const lines = candidateText.split("\n");
    return {
      startLine: candidate.coreStart,
      endLine: candidate.coreEnd,
      text: lines.slice(candidate.coreStart - candidate.startLine, candidate.coreEnd - candidate.startLine + 1).join("\n"),
    };
  };
  // The single most valuable candidate that could not fit at all (compact
  // kernel included). First-in-order candidate wins score ties, keeping the
  // walk fully deterministic.
  const missState: {
    best: {
      candidate: TargetWindow;
      text: string;
    } | null;
  } = { best: null };
  const noteMiss = (candidate: TargetWindow, text: string): void => {
    trace('rejected', [{ ...candidate, text }], 'budget-does-not-fit');
    if (missState.best === null ||
      servingPriority(candidate, missState.best.candidate) < 0) {
      missState.best = { candidate, text };
    }
  };
  // Round 1 — same walk as before: full windows in serve priority order.
  for (const win of orderedForBudget) {
    if (currentCharacters >= limits.maxCharacters || currentTokens >= limits.maxTokens)
      break;
    const isNewFile = !includedFilesMap.has(win.fileId);
    if (isNewFile && includedFilesMap.size >= limits.maxFiles) {
      trace('rejected', [win], 'file-cap');
      continue;
    }
    const currentWindowsForFile = fileWindowCounts.get(win.fileId) ?? 0;
    const fileWindowLimit = win.exactAnchor ? limits.maxWindowsPerFile + 2 : limits.maxWindowsPerFile;
    if (currentWindowsForFile >= fileWindowLimit) {
      trace('rejected', [win], 'per-file-window-cap');
      continue;
    }
    try {
      const text = await readWindow(win, win.startLine, win.endLine);
      if (text === null) {
        trace('rejected', [win], 'source-unavailable');
        continue;
      }
      trace('costed', [{ ...win, text }]);
      const candidateCost = windowCostOf(win.path, win.contentHash, win.startLine, win.endLine, text);
      const candidateBlock = apiBlockCostOf(win.path, win.startLine);
      const fitsFullCandidate =
        currentCharacters + servedAppendices().chars + candidateCost.chars + candidateBlock.chars <= limits.maxCharacters &&
        currentTokens + servedAppendices().tokens + candidateCost.tokens + candidateBlock.tokens <= limits.maxTokens;
      // Preserve fitting primary implementation windows whole instead of
      // prematurely shrinking them to a small core, unless the window would
      // consume most of the remaining budget on its own.
      if (fitsFullCandidate && supportFilePenalty(win.path) === 0 && candidateCost.tokens <= Math.floor(limits.maxTokens * 0.45)) {
        serveWindow(win, win.startLine, win.endLine, text, text);
        continue;
      }
      const maybeOmitOptionalApi = (cost: { chars: number; tokens: number }, block: { chars: number; tokens: number }): { chars: number; tokens: number } => {
        if (block.chars <= 0) return block;
        const app = servedAppendices();
        const fitsWithout = currentCharacters + app.chars + cost.chars <= limits.maxCharacters
          && currentTokens + app.tokens + cost.tokens <= limits.maxTokens;
        const overflowsWith = currentCharacters + app.chars + cost.chars + block.chars > limits.maxCharacters
          || currentTokens + app.tokens + cost.tokens + block.tokens > limits.maxTokens;
        const oversizedOptional = !asksApiSurface && block.chars > Math.floor(limits.maxCharacters * 0.12);
        if ((fitsWithout && overflowsWith) || oversizedOptional) {
          apiBlockByPath.set(win.path, '');
          omittedApiPaths.add(win.path);
          trace('costed', [win], 'optional-api-surface-omitted');
          return { chars: 0, tokens: 0 };
        }
        return block;
      };
      // Allocate verified direct cores when the full window is oversized or
      // does not fit; pad expansion runs after core admission.
      const preferred = win.semanticCore || win.executableOwner ? coreWindowWithin(win, text) : null;
      if (preferred) {
        const cost = windowCostOf(win.path, win.contentHash, preferred.startLine, preferred.endLine, preferred.text);
        const block = maybeOmitOptionalApi(cost, apiBlockCostOf(win.path, preferred.startLine));
        if (currentCharacters + servedAppendices().chars + cost.chars + block.chars <= limits.maxCharacters && currentTokens + servedAppendices().tokens + cost.tokens + block.tokens <= limits.maxTokens) {
          serveWindow(win, preferred.startLine, preferred.endLine, preferred.text, text);
          continue;
        }
      }
      if (fitsFullCandidate) {
        serveWindow(win, win.startLine, win.endLine, text, text);
        continue;
      }
      const remainingChars = limits.maxCharacters - currentCharacters - servedAppendices().chars;
      const remainingTokens = limits.maxTokens - currentTokens - servedAppendices().tokens;
      const core = coreWindowWithin(win, text);
      if (core) {
        const coreCost = windowCostOf(win.path, win.contentHash, core.startLine, core.endLine, core.text);
        const blockOverhead = maybeOmitOptionalApi(coreCost, apiBlockCostOf(win.path, core.startLine));
        if (coreCost.chars + blockOverhead.chars <= remainingChars &&
          coreCost.tokens + blockOverhead.tokens <= remainingTokens) {
          serveWindow(win, core.startLine, core.endLine, core.text, text);
          continue;
        }
      }
      // When a primary implementation declaration slightly exceeds the remaining
      // budget (e.g. due to packaging overhead), retain the highest-scoring
      // contiguous subregion that fits instead of dropping the file completely.
      if ((win.executableOwner || win.semanticCore || (win.coreStart !== undefined && win.coreEnd !== undefined)) && supportFilePenalty(win.path) === 0
        && (includedFilesMap.size === 0 || (remainingChars >= 1200 && remainingTokens >= 400))) {
        const range = core ?? { startLine: win.startLine, endLine: win.endLine, text };
        const rangeLines = range.text.split("\n");
        const appBefore = servedAppendices();
        const prevApiBlock = apiBlockByPath.get(win.path);
        const block = apiBlockCostOf(win.path, range.startLine);
        const clearedHere = block.chars > 0;
        if (clearedHere) {
          apiBlockByPath.set(win.path, '');
          omittedApiPaths.add(win.path);
        }
        const availChars = limits.maxCharacters - currentCharacters - appBefore.chars;
        const availTokens = limits.maxTokens - currentTokens - appBefore.tokens;
        const qTokens = queryTokens.map(t => t.toLowerCase()).filter(t => t.length >= 3);
        const prefixHits = new Array<number>(rangeLines.length + 1).fill(0);
        for (let i = 0; i < rangeLines.length; i++) {
          const lower = rangeLines[i]!.toLowerCase();
          let h = 0;
          for (const tok of qTokens) {
            if (lower.includes(tok)) h++;
          }
          prefixHits[i + 1] = prefixHits[i]! + h;
        }
        let best: { startLine: number; endLine: number; text: string; score: number; lines: number } | null = null;
        for (let sIdx = 0; sIdx < rangeLines.length; sIdx += 5) {
          let lo = sIdx;
          let hi = rangeLines.length - 1;
          let fitEnd = -1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const candText = rangeLines.slice(sIdx, mid + 1).join("\n");
            const sLine = range.startLine + sIdx;
            const eLine = range.startLine + mid;
            const c = windowCostOf(win.path, win.contentHash, sLine, eLine, candText);
            const b = apiBlockCostOf(win.path, sLine);
            if (c.chars + b.chars <= availChars && c.tokens + b.tokens <= availTokens) {
              fitEnd = mid;
              lo = mid + 1;
            } else {
              hi = mid - 1;
            }
          }
          if (fitEnd >= sIdx) {
            const lineCount = fitEnd - sIdx + 1;
            const hitScore = prefixHits[fitEnd + 1]! - prefixHits[sIdx]!;
            if (!best || hitScore > best.score || (hitScore === best.score && lineCount > best.lines)) {
              best = {
                startLine: range.startLine + sIdx,
                endLine: range.startLine + fitEnd,
                text: rangeLines.slice(sIdx, fitEnd + 1).join("\n"),
                score: hitScore,
                lines: lineCount,
              };
            }
          }
          if (fitEnd === rangeLines.length - 1) break;
        }
        if (best && best.lines >= Math.min(15, rangeLines.length)) {
          if (block.chars > 0) trace('costed', [win], 'optional-api-surface-omitted');
          serveWindow(win, best.startLine, best.endLine, best.text, text);
          continue;
        }
        if (clearedHere && prevApiBlock !== undefined) {
          apiBlockByPath.set(win.path, prevApiBlock);
          omittedApiPaths.delete(win.path);
        }
      }
      noteMiss(win, text);
    }
    catch {
      // Content unavailable or unreadable, continue to next candidate
      trace('rejected', [win], 'source-read-failed');
      continue;
    }
  }
  // Phase C — pad expansion: leftover budget flows back into the served
  // windows round-robin (serve order), one line at a time, always inside the
  // candidate's original bounds. A window grows only while each added line
  // still fits the remaining budget, so the leftover is shared by all served
  // files instead of one large file claiming it. Stops when a full round
  // grows nothing.
  const expandServedPads = (): void => {
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0;i < retrievedWindows.length;i++) {
        if (currentCharacters >= limits.maxCharacters || currentTokens >= limits.maxTokens)
          return;
        const served = retrievedWindows[i]!;
        const key = windowKey(served);
        const contextEntry = servedContext.get(key);
        if (!contextEntry)
          continue;
        const candidate = contextEntry.candidate;
        if (served.startLine <= candidate.startLine && served.endLine >= candidate.endLine)
          continue;
        for (const side of ["before", "after"] as const) {
          if (side === "before" ? served.startLine <= candidate.startLine : served.endLine >= candidate.endLine) {
            continue;
          }
          const nextStart = side === "before" ? served.startLine - 1 : served.startLine;
          const nextEnd = side === "after" ? served.endLine + 1 : served.endLine;
          const candidateLines = contextEntry.candidateText.split("\n");
          const nextText = candidateLines
            .slice(nextStart - candidate.startLine, nextEnd - candidate.startLine + 1)
            .join("\n");
          const nextCost = windowCostOf(served.path, served.contentHash, nextStart, nextEnd, nextText);
          const prevCost = servedCosts.get(key)!;
          const deltaChars = nextCost.chars - prevCost.chars;
          const deltaTokens = nextCost.tokens - prevCost.tokens;
          // The window's appendix (if grown bounds cover line 1) counts on
          // top of the window cost, mirroring the final prompt total.
          let blockChars = 0;
          let blockTokens = 0;
          for (const w of retrievedWindows) {
            const block = apiBlockCostOf(w.path, w === served ? nextStart : w.startLine);
            blockChars += block.chars;
            blockTokens += block.tokens;
          }
          if (currentCharacters + deltaChars + blockChars > limits.maxCharacters ||
            currentTokens + deltaTokens + blockTokens > limits.maxTokens) {
            continue;
          }
          // Apply the one-line growth atomically across the ledgers.
          const nextKey = windowKey({ fileId: served.fileId, startLine: nextStart, endLine: nextEnd });
          servedCosts.delete(key);
          servedCosts.set(nextKey, nextCost);
          if (servedExplicit.has(key)) {
            servedExplicit.delete(key);
            servedExplicit.add(nextKey);
          }
          servedContext.delete(key);
          servedContext.set(nextKey, contextEntry);
          currentCharacters += deltaChars;
          currentTokens += deltaTokens;
          rawCodeCharacters += nextText.length - served.text.length;
          const record = includedFilesMap.get(served.fileId)!;
          record.windows = record.windows.map((w) => w.startLine === served.startLine && w.endLine === served.endLine
            ? { startLine: nextStart, endLine: nextEnd }
            : w);
          served.startLine = nextStart;
          served.endLine = nextEnd;
          served.text = nextText;
          grew = true;
          break;
        }
      }
    }
  };
  expandServedPads();
  // Phase D — bounded displacement rescue, simulated transactionally before
  // any mutation: serve the single most valuable starved candidate by
  // dropping a minimal set of strictly weaker served windows (or, within
  // SERVING_DISPLACEMENT_MARGIN, windows whose corroboration-inflated score
  // the ranking layer itself treats as a tie). Cross-file coverage is
  // preserved by construction: a file's last window is dropped only when the
  // rescued candidate introduces a new file (net file count preserved, at
  // most one such swap), and explicit-path windows are never displaced. If
  // no plan is feasible, nothing changes — the package is exactly as the
  // walk left it.
  if (missState.best) {
    const miss = missState.best.candidate;
    const missText = missState.best.text;
    const missEff = effectiveScore({ score: miss.score, path: miss.path });
    const missIsNewFile = !includedFilesMap.has(miss.fileId);
    const missWindowLimit = miss.exactAnchor ? limits.maxWindowsPerFile + 2 : limits.maxWindowsPerFile;
    const capsAllow = missIsNewFile
      ? includedFilesMap.size < limits.maxFiles
      : (fileWindowCounts.get(miss.fileId) ?? 0) < missWindowLimit;
    if (capsAllow) {
      let rescueSucceeded = false;
      const droppedInRescue = new Set<string>();
      const dropPool = retrievedWindows
        .map((w, index) => ({ w, index }))
        .filter(({ w }) => {
          if (servedExplicit.has(windowKey(w)))
            return false;
          if (plan.intent === "cli-execution" && (w.path.startsWith("cli/") || w.path.includes("/cli/") || w.path.includes("/bin/"))) {
            return false;
          }
          if (w.executableOwner && servingPriority(miss, w) >= 0) return false;
          const wEff = effectiveScore({ score: w.score, path: w.path });
          if (miss.fusionRank !== undefined || w.fusionRank !== undefined)
            return fusionPriority(miss, w) < 0;
          return wEff < missEff || wEff - missEff <= SERVING_DISPLACEMENT_MARGIN;
        })
        // Substitute the costliest evidence first: fewer, larger drops keep
        // the many small files in the package and free budget fastest.
        .sort((a, b) => b.w.text.length - a.w.text.length ||
          effectiveScore({ score: b.w.score, path: b.w.path }) -
          effectiveScore({ score: a.w.score, path: a.w.path }) ||
          a.w.path.localeCompare(b.w.path) ||
          a.w.startLine - b.w.startLine);
      // Serving variants, most complete first: the full candidate window,
      // then (when available) the compacted evidence core.
      const missLines = missText.split("\n");
      const variants: {
        startLine: number;
        endLine: number;
        text: string;
        cost: {
          chars: number;
          tokens: number;
        };
      }[] = [
          {
            startLine: miss.startLine,
            endLine: miss.endLine,
            text: missText,
            cost: windowCostOf(miss.path, miss.contentHash, miss.startLine, miss.endLine, missText),
          },
        ];
      const semanticRescue = miss.semanticCore ? coreWindowWithin(miss, missText) : null;
      if (semanticRescue)
        variants.push({ ...semanticRescue, cost: windowCostOf(miss.path, miss.contentHash, semanticRescue.startLine, semanticRescue.endLine, semanticRescue.text) });
      if (miss.coreStart !== undefined && miss.coreEnd !== undefined && miss.coreStart >= miss.startLine && miss.coreEnd <= miss.endLine) {
        const coreText = missLines
          .slice(miss.coreStart - miss.startLine, miss.coreEnd - miss.startLine + 1)
          .join("\n");
        variants.push({
          startLine: miss.coreStart,
          endLine: miss.coreEnd,
          text: coreText,
          cost: windowCostOf(miss.path, miss.contentHash, miss.coreStart, miss.coreEnd, coreText),
        });
      }
      else if (miss.coreStart !== undefined && miss.coreEnd !== undefined) {
        const coreText = await readWindow(miss, miss.coreStart, miss.coreEnd);
        if (coreText !== null) {
          variants.push({
            startLine: miss.coreStart,
            endLine: miss.coreEnd,
            text: coreText,
            cost: windowCostOf(miss.path, miss.contentHash, miss.coreStart, miss.coreEnd, coreText),
          });
        }
      }
      for (const variant of variants) {
        // Simulation over a copied ledger: no mutation happens until a plan
        // is feasible, so an infeasible rescue restores the exact original
        // package (nothing was ever changed). Figures include the appendix
        // overhead of every final line-1 window.
        const liveCounts = new Map(fileWindowCounts);
        const variantBlock = apiBlockCostOf(miss.path, variant.startLine);
        let projectedChars = currentCharacters + variant.cost.chars;
        let projectedTokens = currentTokens + variant.cost.tokens;
        let blockChars = variantBlock.chars;
        let blockTokens = variantBlock.tokens;
        const chosen: RetrievedWindow[] = [];
        let emptiedFiles = 0;
        for (const w of retrievedWindows) {
          if (w.startLine === 1) {
            const block = apiBlockCostOf(w.path, 1);
            blockChars += block.chars;
            blockTokens += block.tokens;
          }
        }
        if (projectedChars + blockChars > limits.maxCharacters ||
          projectedTokens + blockTokens > limits.maxTokens) {
          for (const entry of dropPool) {
            if (projectedChars + blockChars <= limits.maxCharacters &&
              projectedTokens + blockTokens <= limits.maxTokens) {
              break;
            }
            const w = entry.w;
            const live = liveCounts.get(w.fileId) ?? 1;
            const isFileEmptying = live <= 1;
            if (isFileEmptying && (!missIsNewFile || emptiedFiles >= 1))
              continue;
            const cost = servedCosts.get(windowKey(w));
            if (!cost)
              continue;
            liveCounts.set(w.fileId, live - 1);
            if (isFileEmptying)
              emptiedFiles += 1;
            chosen.push(w);
            projectedChars -= cost.chars;
            projectedTokens -= cost.tokens;
            if (w.startLine === 1) {
              const block = apiBlockCostOf(w.path, 1);
              blockChars -= block.chars;
              blockTokens -= block.tokens;
            }
          }
        }
        if (projectedChars + blockChars <= limits.maxCharacters &&
          projectedTokens + blockTokens <= limits.maxTokens) {
          // Apply the whole plan atomically: every drop and the add together.
          for (const w of chosen) {
            const key = windowKey(w);
            droppedInRescue.add(key);
            const cost = servedCosts.get(key)!;
            servedCosts.delete(key);
            servedExplicit.delete(key);
            servedContext.delete(key);
            currentCharacters -= cost.chars;
            currentTokens -= cost.tokens;
            rawCodeCharacters -= w.text.length;
            fileWindowCounts.set(w.fileId, Math.max(0, (fileWindowCounts.get(w.fileId) ?? 1) - 1));
            const index = retrievedWindows.indexOf(w);
            retrievedWindows.splice(index, 1);
            const record = includedFilesMap.get(w.fileId);
            if (record) {
              record.windows = record.windows.filter((r) => !(r.startLine === w.startLine && r.endLine === w.endLine));
              if (record.windows.length === 0)
                includedFilesMap.delete(w.fileId);
            }
          }
          serveWindow(miss, variant.startLine, variant.endLine, variant.text, missText);
          rescueSucceeded = true;
          break;
        }
      }
      // The rescued window takes its effective-score position in the serve
      // order, so later low-value compaction still pops strictly weaker
      // windows before it ever reaches the rescue.
      const last = retrievedWindows[retrievedWindows.length - 1];
      if (retrievedWindows.length > 1 && last && last.fileId === miss.fileId) {
        const servedEff = effectiveScore({ score: last.score, path: last.path });
        let insertAfter = -1;
        for (let i = 0;i < retrievedWindows.length - 1;i++) {
          const w = retrievedWindows[i]!;
          if (last.fusionRank !== undefined ? fusionPriority(w, last) <= 0 : effectiveScore({ score: w.score, path: w.path }) >= servedEff)
            insertAfter = i;
        }
        // -1 means the rescue outranks everything still served: it belongs
        // at the front of the serve order instead of the pop-tail.
        const insertAt = insertAfter === -1 ? 0 : insertAfter + 1;
        if (insertAt !== retrievedWindows.length - 1) {
          retrievedWindows.splice(retrievedWindows.length - 1, 1);
          retrievedWindows.splice(insertAt === 0 ? 0 : insertAt, 0, last);
        }
      }
      // Stage 5 second-chance sweep: after successful R2 rescue frees budget,
      // candidates that were skipped earlier in the walk get a second chance
      // to fit into the remaining budget before pad expansion.
      if (rescueSucceeded && currentCharacters < limits.maxCharacters && currentTokens < limits.maxTokens) {
        for (const win of orderedForBudget) {
          if (currentCharacters >= limits.maxCharacters || currentTokens >= limits.maxTokens)
            break;
          const key = windowKey(win);
          if (droppedInRescue.has(key))
            continue;
          if (includedFilesMap.has(win.fileId))
            continue;
          const isNewFile = !includedFilesMap.has(win.fileId);
          if (isNewFile && includedFilesMap.size >= limits.maxFiles)
            continue;
          try {
            const text = await readWindow(win, win.startLine, win.endLine);
            if (text === null)
              continue;
            const candidateCost = windowCostOf(win.path, win.contentHash, win.startLine, win.endLine, text);
            if (currentCharacters + servedAppendices().chars + candidateCost.chars + apiBlockCostOf(win.path, win.startLine).chars <= limits.maxCharacters &&
              currentTokens + servedAppendices().tokens + candidateCost.tokens + apiBlockCostOf(win.path, win.startLine).tokens <= limits.maxTokens) {
              serveWindow(win, win.startLine, win.endLine, text, text);
              continue;
            }
            const remainingChars = limits.maxCharacters - currentCharacters - servedAppendices().chars;
            const remainingTokens = limits.maxTokens - currentTokens - servedAppendices().tokens;
            const core = coreWindowWithin(win, text);
            if (core) {
              const coreCost = windowCostOf(win.path, win.contentHash, core.startLine, core.endLine, core.text);
              const blockOverhead = apiBlockCostOf(win.path, core.startLine);
              if (coreCost.chars + blockOverhead.chars <= remainingChars &&
                coreCost.tokens + blockOverhead.tokens <= remainingTokens) {
                serveWindow(win, core.startLine, core.endLine, core.text, text);
                continue;
              }
            }
          }
          catch {
            continue;
          }
        }
      }
    }
  }
  expandServedPads();
  return { retrievedWindows, includedFilesMap, currentCharacters, currentTokens, rawCodeCharacters };
}
async function loadSelectedSymbols(db: Db, analysisId: string, publication: BackfillDeps['publication'], readMetadata: RetrievalSource['readMetadata'], includedFilesMap: Map<string, RetrievalResult['files'][number]>) {
  // Enriched symbol/API surface for the retrieved files (Phase 2). Loaded
  // before budget selection so admission reserves the actual enriched appendix.
  let retrievedSymbols: RetrievalResult["symbols"] = [];
  const retrievedFileIds = [...includedFilesMap.keys()];
  if (retrievedFileIds.length > 0) {
    const symData = await readMetadata("enrichedSymbols", async () => {
      let symData: Record<string, unknown>[] = [];
      try {
        const query = () => withinQuestionPublication(db
          .from("symbols")
          .select("file_id, name, kind, line, end_line, exported, export_kind, signature, return_type, documentation", { count: "exact" })
          .eq("analysis_id", analysisId), publication);
        const initial = await query();
        if (initial.error)
          return undefined;
        symData = await readComplete(Promise.resolve(initial), (from, to) => query().order("id").range(from, to));
      }
      catch {
        const query = () => withinQuestionPublication(db
          .from("symbols")
          .select("file_id, name, kind, line, exported", { count: "exact" })
          .eq("analysis_id", analysisId), publication);
        const initial = await query();
        if (initial.error)
          return undefined;
        symData = await readComplete(Promise.resolve(initial), (from, to) => query().order("id").range(from, to));
      }
      return symData;
    });
    if (symData) {
      const retrievedSet = new Set(retrievedFileIds);
      const pathById = new Map([...includedFilesMap.values()].map((f) => [f.fileId, f.path]));
      retrievedSymbols = symData
        .filter((s: Record<string, unknown>) => retrievedSet.has(s.file_id as string))
        .map((s: Record<string, unknown>) => mapSymbolCandidateRow(s, pathById.get(s.file_id as string) ?? ""))
        .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.name.localeCompare(b.name));
    }
  }
  return retrievedSymbols;
}
