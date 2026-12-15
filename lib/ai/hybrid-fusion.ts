import type { TargetWindow } from './retrieval.ts';

export const FUSION_POLICY = 'rrf-10-explicit-rank-semantic-core-1';
/** Explicit rank survives downstream bonuses/penalties; absent channels keep
 * the legacy score-based contract. Graph neighbors have no direct fusion rank. */
export const fusionPriority=(a:{fusionRank?:number},b:{fusionRank?:number})=>
  a.fusionRank===undefined&&b.fusionRank===undefined?0:(a.fusionRank??Infinity)-(b.fusionRank??Infinity);
const compare = (a: TargetWindow, b: TargetWindow) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : a.startLine - b.startLine || a.endLine - b.endLine;
const sameSource = (a: TargetWindow, b: TargetWindow) =>
  a.fileId === b.fileId && a.contentHash === b.contentHash && a.path === b.path;
const overlaps = (a: TargetWindow, b: TargetWindow) =>
  sameSource(a,b) && a.startLine <= b.endLine && b.startLine <= a.endLine;
const key = (w: TargetWindow) => JSON.stringify([w.fileId,w.contentHash,w.startLine,w.endLine]);
const protectedAnchor = (w: TargetWindow) => w.exactAnchor || w.strategies?.includes('explicit-path');

/** Source matches are protected only when the question explicitly names an
 * identifier. Ordinary lowercase prose matching a local variable is not syntax. */
export function explicitSymbolAnchor(query:string,name:string):boolean {
  if(query.trim()===name||query.includes('`'+name+'`')||query.includes('"'+name+'"'))return true;
  const identifiers:readonly string[]=query.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g)??[];
  return (/[A-Z_$]/.test(name)||name.includes('.'))&&identifiers.includes(name);
}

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
    const rrf=ranks.reduce((sum,rank) => sum+(Number.isFinite(rank)?1/(10+rank):0),0);
    const protectedMatch=group.some(n => protectedAnchor(n.w));
    const window:TargetWindow={...first,startLine:Math.min(...group.map(n=>n.w.startLine)),
      ...(protectedMatch?{exactAnchor:true}:{}),
      endLine:Math.max(...group.map(n=>n.w.endLine)),
      strategies:[...new Set(group.flatMap(n=>n.w.strategies??[]))],
      ...(group.some(n=>n.w.semanticOccurrences)?{semanticOccurrences:[...new Map(group.flatMap(n=>n.w.semanticOccurrences??[]).map(o=>[o.chunkId,o])).values()]}:{}),
      reason:'Lexical/semantic rank fusion; source verification required'};
    const semanticCore=group.map(n=>n.w.semanticCore).filter(c=>c!==undefined).sort((a,b)=>a.rank-b.rank)[0];
    if(semanticCore)window.semanticCore={...semanticCore};
    // A merged core must remain the union of all actual anchored cores.
    const cores=group.map(n=>n.w).filter(w=>w.coreStart!==undefined&&w.coreEnd!==undefined);
    if(cores.length){window.coreStart=Math.min(...cores.map(w=>w.coreStart!));window.coreEnd=Math.max(...cores.map(w=>w.coreEnd!));}
    return {window,rrf,protectedMatch};
  }).sort((a,b)=>Number(b.protectedMatch)-Number(a.protectedMatch)||b.rrf-a.rrf||compare(a.window,b.window));
  return ranked.slice(0,limit).map((row,i)=>({...row.window,fusionRank:i,score:row.protectedMatch?120-i/100:90-i/100}));
}
