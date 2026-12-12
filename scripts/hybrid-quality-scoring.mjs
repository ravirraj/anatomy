import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sliceLines} from '../lib/content/read.ts';
import {estimateCodeTokens,estimateProseTokens} from '../lib/ai/budget.ts';
import {formatRetrievedContext} from '../lib/ai/retrieval.ts';
import {scoreCandidates} from './embedding-evaluation.mjs';
import {createSourceIndex} from '../lib/semantic/coordinates.ts';

export const QUALITY_BUDGET={maxCharacters:8192,maxTokens:2730,maxFiles:10,maxWindowsPerFile:2};
export function sourceMap(corpus){const map=new Map();for(const c of corpus){const group=map.get(c.path)??{chunks:[],raw:[],hash:c.contentHash};group.chunks.push(c);group.raw.push(Buffer.from(c.text));map.set(c.path,group);}for(const [file,g] of map){g.raw=Buffer.concat(g.raw);assert.equal(createHash('sha256').update(g.raw).digest('hex'),g.hash);g.index=createSourceIndex({id:g.chunks[0].extent.source,path:file,sha256:g.hash,bytes:g.raw.length,generated:false},g.raw);g.starts=[0];for(let i=0;i<g.raw.length;i++)if(g.raw[i]===10)g.starts.push(i+1);}return map;}
export function servedCandidates(result,sources){const integrityErrors=[];const candidates=result.windows.flatMap(w=>{
 const g=sources.get(w.path);assert(g);assert.equal(w.contentHash,g.hash);
 if(sliceLines(g.raw.toString('utf8'),w.startLine,w.endLine)!==w.text){integrityErrors.push({path:w.path,contentHash:w.contentHash,startLine:w.startLine,endLine:w.endLine,reason:'served-text-coordinate-mismatch'});return [];}
 const begin=g.starts[w.startLine-1],end=g.starts[w.endLine]??g.raw.length;assert(Number.isSafeInteger(begin)&&end>begin);
 return [{id:w.fileId+':'+begin+':'+end,occurrences:g.chunks.filter(c=>c.extent.startByte<end&&c.extent.endByte>begin).map(c=>{
  const startByte=Math.max(begin,c.extent.startByte),endByte=Math.min(end,c.extent.endByte);
  return {...c,text:g.raw.subarray(startByte,endByte).toString('utf8'),extent:g.index.span(startByte,endByte)};
 })}];
});return {candidates,integrityErrors};}
export function scoreServed(question,result,sources){
 const {candidates,integrityErrors}=servedCandidates(result,sources);
 const rendered=formatRetrievedContext(result);
 const budgetViolations=[];
 if(rendered.length>QUALITY_BUDGET.maxCharacters)budgetViolations.push({reason:'rendered-character-cap',actual:rendered.length,limit:QUALITY_BUDGET.maxCharacters,ledger:result.renderedCharacters});
 if((result.totalTokens??0)>QUALITY_BUDGET.maxTokens)budgetViolations.push({reason:'evidence-token-cap',actual:result.totalTokens,limit:QUALITY_BUDGET.maxTokens});
 return {...scoreCandidates(question,candidates,{candidateLimit:Number.MAX_SAFE_INTEGER,evidenceBytes:Infinity}),sourceConsistencyErrors:integrityErrors,budgetViolations,renderedCharacters:rendered.length,
  estimatedTokens:result.totalTokens??candidates.reduce((n,c)=>n+c.occurrences.reduce((sum,o)=>sum+estimateCodeTokens(o.text),0),0)};
}
/** Evaluation-only semantic channel: physically verified whole source lines,
 * identical global/per-file caps and rendered header accounting. No graph,
 * lexical discovery, oracle labels or production alternative engine. */
export function serveSemanticOnly(chunks,sources){
 const windows=[],perFile=new Map();let chars=0,tokens=0;
 for(const c of chunks){
  const g=sources.get(c.path);assert.equal(c.contentHash,g.hash);
  const startLine=c.extent.start.line,endLine=c.extent.end.column===0&&c.extent.end.line>startLine?c.extent.end.line-1:c.extent.end.line;
  if(windows.some(w=>w.path===c.path&&w.startLine<=endLine&&startLine<=w.endLine))continue;
  if(!perFile.has(c.path)&&perFile.size>=10)continue;if((perFile.get(c.path)??0)>=2)continue;
  const text=sliceLines(g.raw.toString('utf8'),startLine,endLine);assert(text!==null);
  const cost=text.length+`--- File: ${c.path} (lines ${startLine}-${endLine}) [hash: ${c.contentHash}] ---\n`.length+2;
  const tokenCost=estimateCodeTokens(text)+estimateProseTokens(c.path)+15;
  if(chars+cost>8192||tokens+tokenCost>2730)continue;
  chars+=cost;tokens+=tokenCost;perFile.set(c.path,(perFile.get(c.path)??0)+1);
  windows.push({fileId:c.fileId,path:c.path,contentHash:c.contentHash,totalLines:g.starts.length,startLine,endLine,text,score:80,reason:'Evaluation semantic channel'});
 }
 return {windows,files:[],symbols:[],totalTokens:tokens,totalCharacters:windows.reduce((n,w)=>n+w.text.length,0),renderedCharacters:chars};
}
export function survival(question,events,sources){return events.map(event=>({...event,candidates:event.candidates.map(c=>{
 const g=sources.get(c.path),begin=g?.starts[c.startLine-1],end=g?.starts[c.endLine]??g?.raw.length;
 return {...c,relevantEvidence:question.evidence.flatMap((e,i)=>e.path===c.path&&Number.isSafeInteger(begin)&&begin<e.endByte&&end>e.startByte?[i]:[])};
})}));}
