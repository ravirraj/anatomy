import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {digest} from '../lib/embeddings/chunks.ts';
import {createSourceIndex} from '../lib/semantic/coordinates.ts';
import {readAnalysis,getSemanticSection,getParseResultProjection} from '../lib/semantic/compatibility.ts';

export function verifyEvaluationCorpus(chunks,envelope) {
  const analysis=readAnalysis(envelope);assert.ok(!('error' in analysis),'Verified analysis contract required');
  const base=getParseResultProjection(analysis),section=getSemanticSection(analysis),sources=section.status==='present'?section.facts.sources:[];
  const files=new Map(base.files.map(f=>[f.path,f])),groups=new Map();
  const scope=chunks[0]?.scope;
  for(const c of chunks){assert.equal(digest(c.scope),digest(scope),'One evaluation corpus must have one tenant/analysis/publication scope');const list=groups.get(c.path)??[];list.push(c);groups.set(c.path,list);}
  for(const [file,list]of groups){const record=files.get(file);assert.ok(record,'Chunk file must be parser-eligible');let cursor=0;
    for(const c of list){assert.equal(c.contentHash,record.hash);assert.equal(c.extent.startByte,cursor);assert.equal(Buffer.byteLength(c.text),c.extent.endByte-c.extent.startByte);assert.equal(c.fileId,list[0].fileId);assert.equal(digest(c.scope),digest(list[0].scope));cursor=c.extent.endByte;}
    const raw=Buffer.from(list.map(c=>c.text).join(''));assert.equal(raw.length,record.bytes);assert.equal(createHash('sha256').update(raw).digest('hex'),record.hash,'Exact verified corpus bytes');
    const source=sources.find(s=>s.path===file)??{id:list[0].extent.source,path:file,sha256:record.hash,bytes:record.bytes,generated:false};const index=createSourceIndex(source,raw);for(const c of list)index.validate(c.extent);
  }
}

// Profiles are corpus selection, not retrieval rules. Empty prefixes means all
// files admitted by the existing parser; labels cannot change this universe.
export function selectCorpus(chunks, profile={}) {
  const prefixes=profile.includePrefixes??[];
  assert.ok(Array.isArray(prefixes)&&prefixes.every(x=>typeof x==='string'&&x&&!x.includes('..')));
  return chunks.filter(c=>!prefixes.length||prefixes.some(p=>c.path.startsWith(p)));
}
export function validateQuestions(questions, chunks) {
  const sources=new Map();
  for(const c of chunks){const key=c.path;const list=sources.get(key)??[];list.push(c);sources.set(key,list);}
  const files=new Map();
  for(const [file,list]of sources){list.sort((a,b)=>a.extent.startByte-b.extent.startByte);let cursor=0;for(const c of list){assert.equal(c.extent.startByte,cursor);cursor=c.extent.endByte;}files.set(file,{text:list.map(c=>c.text).join(''),hash:list[0].contentHash});}
  for(const q of questions){
    assert.ok(typeof q.id==='string'&&typeof q.q==='string'&&['development','heldout'].includes(q.split));assert.ok(Array.isArray(q.evidence));
    for(const e of q.evidence){const f=files.get(e.path);assert.ok(f,`Missing labeled file: ${e.path}`);assert.equal(e.sourceHash,f.hash,'Pinned label source hash');assert.ok(Number.isSafeInteger(e.startByte)&&Number.isSafeInteger(e.endByte)&&e.startByte>=0&&e.endByte>e.startByte&&e.endByte<=Buffer.byteLength(f.text));assert.equal(digest([...Buffer.from(f.text).subarray(e.startByte,e.endByte)]),e.spanHash,'Pinned evidence bytes');if(e.declarationId)assert.ok(chunks.some(c=>c.path===e.path&&c.declaration?.id===e.declarationId&&c.extent.startByte<e.endByte&&c.extent.endByte>e.startByte),'Pinned declaration must exist in the evaluated analysis');}
  }
}
export function cosine(a,b){let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}return dot/Math.sqrt(aa*bb);}
export function rankUnits(units,vectors,query) {
  assert.equal(units.length,vectors.length);
  return units.map((unit,i)=>({unit,score:cosine(vectors[i],query)})).sort((a,b)=>b.score-a.score||(a.unit.id<b.unit.id?-1:a.unit.id>b.unit.id?1:0));
}
export function scoreCandidates(question, candidates, {candidateLimit=10,evidenceBytes=8192}={}) {
  const selected=[];let bytes=0;
  for(const c of candidates){const n=c.occurrences.reduce((s,o)=>s+Buffer.byteLength(o.text),0);if(selected.length===candidateLimit)break;if(bytes+n>evidenceBytes)continue;selected.push(c);bytes+=n;}
  const evidence=question.evidence;
  const files=[...new Set(selected.flatMap(c=>c.occurrences.map(o=>o.path)))];
  const relevant=[...new Set(evidence.map(e=>e.path))];
  const spans=selected.flatMap(c=>c.occurrences.map(o=>({path:o.path,startByte:o.extent.startByte,endByte:o.extent.endByte,declaration:o.declaration?.id??null})));
  const hit=e=>spans.some(s=>s.path===e.path&&s.startByte<e.endByte&&s.endByte>e.startByte);
  const complete=e=>{const intervals=spans.filter(s=>s.path===e.path).sort((a,b)=>a.startByte-b.startByte);let cursor=e.startByte;for(const s of intervals){if(s.startByte>cursor)break;if(s.endByte>cursor)cursor=s.endByte;}return cursor>=e.endByte;};
  const rank=files.findIndex(p=>relevant.includes(p))+1;
  const result={unknown:!evidence.length,candidates:selected.length,evidenceBytes:bytes,files,reciprocalRank:rank?1/rank:0,spanRecall:evidence.length?evidence.filter(hit).length/evidence.length:null,completeEvidence:evidence.length?evidence.every(complete):null,
    declarationRecall:evidence.some(e=>e.declarationId)?evidence.filter(e=>e.declarationId&&spans.some(s=>s.path===e.path&&s.declaration===e.declarationId)).length/evidence.filter(e=>e.declarationId).length:null,
    labelPrecision:selected.length?selected.filter(c=>c.occurrences.some(s=>evidence.some(e=>s.path===e.path&&s.extent.startByte<e.endByte&&s.extent.endByte>e.startByte))).length/selected.length:0};
  for(const k of [1,5,10])result['recall@'+k]=relevant.length?relevant.filter(p=>files.slice(0,k).includes(p)).length/relevant.length:null;
  return result;
}
export function summarizeScores(rows){const positive=rows.filter(r=>!r.unknown),average=k=>{const v=positive.map(r=>r[k]).filter(x=>x!==null);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};return {positive:positive.length,unknown:rows.length-positive.length,...Object.fromEntries(['recall@1','recall@5','recall@10','reciprocalRank','spanRecall','completeEvidence','declarationRecall','labelPrecision'].map(k=>[k,average(k)]))};}
export const readJson=file=>JSON.parse(readFileSync(file,'utf8'));
