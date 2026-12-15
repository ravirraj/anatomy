import { fusionPriority } from './hybrid-fusion.ts';
import { type TargetWindow } from './retrieval-model.ts';
/**
 * General, vocabulary-free penalty for files that are unlikely to carry the
 * primary implementation evidence for a question: test harnesses, specs,
 * documentation, configuration and setup files. These still enter the package
 * when nothing better is available, but they never crowd out a same-or-lower
 * scored source file. Repository-adaptive: the patterns are file kinds, not
 * repository-specific words.
 */
export function isExplicitSupportQuery(rawQuery: string): boolean {
  return /\b(tests?|specs?|testing|type-?tests?|bench(mark(er)?s?)?|examples?|fixtures?)\b/i.test(rawQuery);
}

export function supportFilePenalty(path: string): number {
  const lower = path.toLowerCase();
  const segments = lower.split("/");
  const filename = segments[segments.length - 1] ?? lower;
  let penalty = 0;
  if (segments.some((s) => s === "test" || s === "tests" || s === "__tests__" || s === "spec" || s === "specs" || s === "docs" || s === "doc" || s === "benchmark" || s === "benchmarks" || s === "bench" || s === "examples" || s === "example" || s === "fixtures" || s === "fixture"))
    penalty += 15;
  if (/\.(test|spec|bench|benchmark|benchmarker)\.[a-z]+$/.test(filename) || /^(test|spec|bench|benchmark|benchmarker)\.[cm]?[jt]sx?$/.test(filename) || /(?:^|\.)test-d\.[cm]?tsx?$/.test(filename) || /benchmarker\.[cm]?[jt]sx?$/.test(filename))
    penalty += 15;
  if (/\.(config|conf)\.[a-z]+$/.test(filename))
    penalty += 10;
  if (/(^|\.)(eslint|prettier|babel|jest|vitest|setup|mocks?|fixtures?)\b/.test(filename))
    penalty += 10;
  return penalty;
}
/** Effective ranking score: raw score minus the support-file penalty. */
export function effectiveScore(win: {
  score: number;
  path: string;
}): number {
  return win.score - supportFilePenalty(win.path);
}
/**
 * Merges overlapping or close line windows on the same file. The merged
 * window keeps the strongest score and unions the retrieval strategies that
 * produced it — evidence confirmed by two independent strategies (say, a
 * symbol match *and* a path match) gets a small corroboration bonus, which
 * is what lifts cross strategy-confirmed files above generic setup files
 * at comparable scores.
 */
export function mergeCandidateWindows(windows: TargetWindow[]): TargetWindow[] {
  const byFile = new Map<string, TargetWindow[]>();
  for (const win of windows) {
    const sourceKey = JSON.stringify([win.fileId, win.path, win.contentHash]);
    const list = byFile.get(sourceKey) ?? [];
    list.push(win);
    byFile.set(sourceKey, list);
  }
  const merged: TargetWindow[] = [];
  for (const list of byFile.values()) {
    // Sort by start line ascending
    list.sort((a, b) => a.startLine - b.startLine);
    let current = list[0]!;
    for (let i = 1;i < list.length;i++) {
      const next = list[i]!;
      // If windows overlap or are within 5 lines of each other, merge them
      if (next.startLine <= current.endLine + 5) {
        const strategies = [...new Set([...(current.strategies ?? []), ...(next.strategies ?? [])])];
        // The merged window must keep every input core whole: union of the
        // spans (candidates carry at most one core each; a core-less input
        // contributes nothing).
        const cores = [current, next].filter((w) => w.coreStart !== undefined && w.coreEnd !== undefined);
        const core = cores.length === 0
          ? {}
          : {
            coreStart: Math.min(...cores.map((w) => w.coreStart!)),
            coreEnd: Math.max(...cores.map((w) => w.coreEnd!)),
          };
        const corroboration = Math.min(8, Math.max(0, strategies.length - 1) * 4);
        // Provenance stays honest under merging: a window is "derived" only
        // when every input was derived, and treats any undefined input as
        // neither — the moment indexed evidence backs the file it is
        // "indexed"; the derived hint additionally survives in the reason.
        const provenance = current.provenance === "indexed" || next.provenance === "indexed"
          ? ("indexed" as const)
          : (current.provenance ?? next.provenance);
        const tokensMatched = new Set(Array.from(`${current.reason}; ${next.reason}`.matchAll(/matches token "([^"]+)"/g)).map((m) => m[1]));
        const multiTokenBonus = tokensMatched.size >= 2 ? 8 : 0;
        current = {
          fileId: current.fileId,
          path: current.path,
          contentHash: current.contentHash,
          totalLines: current.totalLines,
          startLine: Math.min(current.startLine, next.startLine),
          endLine: Math.max(current.endLine, next.endLine),
          score: Math.max(current.score, next.score) + corroboration + multiTokenBonus,
          strategies,
          ...((current.fusionRank !== undefined || next.fusionRank !== undefined) ? { fusionRank: Math.min(current.fusionRank ?? Infinity, next.fusionRank ?? Infinity) } : {}),
          ...((current.semanticCore || next.semanticCore) ? { semanticCore: [current.semanticCore, next.semanticCore].filter(c => c !== undefined).sort((a, b) => a.rank - b.rank)[0] } : {}),
          ...((current.executableOwner || next.executableOwner) ? { executableOwner: current.executableOwner ?? next.executableOwner } : {}),
          ...((current.semanticOccurrences || next.semanticOccurrences) ? { semanticOccurrences: [...new Map([...(current.semanticOccurrences ?? []), ...(next.semanticOccurrences ?? [])].map(o => [o.chunkId, o])).values()] } : {}),
          provenance,
          ...core,
          reason: next.reason === current.reason
            ? current.reason
            : `${current.reason}; ${next.reason}${corroboration > 0 ? ` (+${corroboration} from ${strategies.length} strategies)` : ""}${multiTokenBonus > 0 ? ` (+${multiTokenBonus} from multiple query concepts)` : ""}`,
        };
      }
      else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
  }
  return merged;
}
/** Existing serving order; discovery and rescue retain their distinct comparisons. */
export const servingPriority = (a: TargetWindow, b: TargetWindow): number => Number(b.strategies?.includes('explicit-path') ?? false) - Number(a.strategies?.includes('explicit-path') ?? false)
  || fusionPriority(a, b) || effectiveScore(b) - effectiveScore(a) || a.path.localeCompare(b.path);

/** Final overflow recovery must use retained priority, never serving position. */
export function evictLowestPriorityWindow<T extends TargetWindow>(windows: T[]): T {
  const weakest = windows.reduce((worst, w, i, all) => servingPriority(w, all[worst]!) >= 0 ? i : worst, 0);
  return windows.splice(weakest, 1)[0]!;
}
