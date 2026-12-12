import type { TargetWindow } from './retrieval.ts';

export const FUSION_POLICY = 'rrf-60-equal-overlap-1';
const compare = (a: TargetWindow, b: TargetWindow) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : a.startLine - b.startLine || a.endLine - b.endLine;
const sameSource = (a: TargetWindow, b: TargetWindow) =>
  a.fileId === b.fileId && a.contentHash === b.contentHash && a.path === b.path;
const overlaps = (a: TargetWindow, b: TargetWindow) =>
  sameSource(a,b) && a.startLine <= b.endLine && b.startLine <= a.endLine;
const key = (w: TargetWindow) => JSON.stringify([w.fileId,w.contentHash,w.startLine,w.endLine]);
const protectedAnchor = (w: TargetWindow) => w.exactAnchor || w.strategies?.includes('explicit-path');

/** Rank channels, never mix their unrelated raw scores. Connected overlapping
 * ranges share one vote per channel. Existing downstream merging owns adjacency.
 * Scores project frozen ranks onto the existing serving/coverage score scale. */
export function fuseSeedWindows(lexical: readonly TargetWindow[], semantic: readonly TargetWindow[], limit=100): TargetWindow[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error('Invalid fusion limit');
  if (!semantic.length) return [...lexical];
  const channels = [lexical,semantic].map(channel => {
    const seen = new Set<string>();
    return channel.filter(w => { const k=key(w);if(seen.has(k))return false;seen.add(k);return true; }).slice(0,100);
  });
  const nodes = channels.flatMap((channel,c) => channel.map((w,i) => ({w,c,rank:i+1})));
  const groups: typeof nodes[] = [];
  for (const node of nodes) {
    const matches=groups.filter(g => g.some(n => overlaps(n.w,node.w)));
    const group=[node,...matches.flat()];
    for (const old of matches) groups.splice(groups.indexOf(old),1);
    groups.push(group);
  }
  const ranked=groups.map(group => {
    const ordered=[...group].sort((a,b) => compare(a.w,b.w));
    const first=ordered[0].w;
    const ranks=[0,1].map(c => Math.min(...group.filter(n => n.c===c).map(n => n.rank)));
    const rrf=ranks.reduce((sum,rank) => sum+(Number.isFinite(rank)?1/(60+rank):0),0);
    const protectedMatch=group.some(n => protectedAnchor(n.w));
    const window:TargetWindow={...first,startLine:Math.min(...group.map(n=>n.w.startLine)),
      ...(protectedMatch?{exactAnchor:true}:{}),
      endLine:Math.max(...group.map(n=>n.w.endLine)),
      strategies:[...new Set(group.flatMap(n=>n.w.strategies??[]))],
      ...(group.some(n=>n.w.semanticOccurrences)?{semanticOccurrences:[...new Map(group.flatMap(n=>n.w.semanticOccurrences??[]).map(o=>[o.chunkId,o])).values()]}:{}),
      reason:'Lexical/semantic rank fusion; source verification required'};
    // A merged core must remain the union of all actual anchored cores.
    const cores=group.map(n=>n.w).filter(w=>w.coreStart!==undefined&&w.coreEnd!==undefined);
    if(cores.length){window.coreStart=Math.min(...cores.map(w=>w.coreStart!));window.coreEnd=Math.max(...cores.map(w=>w.coreEnd!));}
    return {window,rrf,protectedMatch};
  }).sort((a,b)=>Number(b.protectedMatch)-Number(a.protectedMatch)||b.rrf-a.rrf||compare(a.window,b.window));
  return ranked.slice(0,limit).map((row,i)=>({...row.window,score:row.protectedMatch?120-i/100:90-i/100}));
}
