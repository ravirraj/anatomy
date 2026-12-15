import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {digest} from '../lib/embeddings/chunks.ts';
import {readJson,selectCorpus,verifyEvaluationCorpus,validateQuestions,cosine,summarizeScores} from './embedding-evaluation.mjs';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';
import {QUALITY_BUDGET,sourceMap,scoreServed,serveSemanticOnly,survival,occurrenceSurvival} from './hybrid-quality-scoring.mjs';

const directory=process.argv[2],output=process.argv[3];assert(directory&&output);
const option=(key,fallback)=>process.argv.find(a=>a.startsWith(key+'='))?.slice(key.length+1)??fallback;
const root=option('--root',process.cwd()),dataset=option('--dataset','development'),top=Number(option('--top','40'));
const modes=option('--modes','A,B,C,C-no-graph,C-loop').split(',');assert([10,40].includes(top));
const labelDirectory=option('--labels',null);
const freezeFile=option('--freeze',null),freeze=freezeFile?readJson(freezeFile):null;
const checkFreeze=()=>{for(const [file,hash] of Object.entries(freeze?.hashes??{})){
 const resolved=path.resolve(root,file),relative=path.relative(path.resolve(root),resolved);
 assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Frozen files must belong to the evaluated source root');
 assert.equal(createHash('sha256').update(readFileSync(resolved)).digest('hex'),hash,'Evaluated implementation differs from freeze');
}};
checkFreeze();
const manifest=readJson(path.join(directory,'manifest.json')),pool=readJson(path.join(directory,'vectors.json'));
assert.equal(manifest.spaceId,pool.spaceId);const traceDir=output+'.traces';mkdirSync(traceDir,{recursive:true});
const report={root,dataset,top,modelSpace:pool.spaceId,budget:QUALITY_BUDGET,scoring:'actual served source; no second selection',completed:false,...(freeze?{freezeFile,policyHashes:freeze.hashes}:{}),corpora:[]};
for(const p of manifest.corpora){
 const corpus=selectCorpus(readJson(path.join(p.directory,'chunks.json')),p),envelope=readJson(path.join(p.directory,'analysis.json'));
 verifyEvaluationCorpus(corpus,envelope);assert.equal(digest(corpus.map(c=>[c.path,c.contentHash,c.extent.startByte,c.extent.endByte])),p.sourceDigest);
 const sources=sourceMap(corpus),questions=readJson(labelDirectory?path.join(labelDirectory,p.id+'.json'):dataset==='development'?p.development:dataset==='regression'?p.labels:path.join(directory,p.id+'-'+dataset+'.json')).questions;
 validateQuestions(questions,corpus);
 const docs=corpus.filter(c=>c.text.trim()).map(chunk=>{const vector=pool.entries[digest(['document',chunk.text])]?.vector;assert(vector);return {chunk,vector};});
 const evaluator=await lexicalEvaluator(envelope,corpus,{root}),rows=[];
 try {
  for(const q of questions){
   assert(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(q.id),'Question ID must be a safe trace filename');
   const vector=pool.entries[digest(['query',q.q])]?.vector;assert(vector,'Prepare exact query vector first');
   const ranked=docs.map(d=>({...d,similarity:cosine(d.vector,vector)})).sort((a,b)=>b.similarity-a.similarity||(a.chunk.id<b.chunk.id?-1:1)).slice(0,top);
   const row={id:q.id,split:q.split,modes:{}};
   for(const mode of modes){
    const events=[],at=performance.now();
    const value=mode==='B'?{result:serveSemanticOnly(ranked.map(d=>d.chunk),sources)}:await evaluator.retrieve(q.q,{
      raw:true,budget:QUALITY_BUDGET,...(mode.startsWith('A')?{}:{semanticChunks:ranked.map(d=>d.chunk)}),graph:!mode.endsWith('-no-graph'),loop:mode.endsWith('-loop'),
      observer:{onRetrievalTrace:event=>events.push(event)}});
    const score=scoreServed(q,value.result,sources);
    events.push({stage:'llm-evidence',queryId:digest(q.q),candidates:value.result.windows.map((w,i)=>({fileId:w.fileId,path:w.path,contentHash:w.contentHash,
      startLine:w.startLine,endLine:w.endLine,rank:i+1,score:w.score,fusionRank:w.fusionRank,semanticCore:w.semanticCore,characters:w.text.length}))});
    row.modes[mode]={...score,...occurrenceSurvival(q,ranked.map(d=>d.chunk),value.result,sources),retrievalMs:performance.now()-at,dbQueries:mode==='B'?0:evaluator.metrics().dbQueries,byTable:mode==='B'?{}:evaluator.metrics().byTable,providerCalls:0,embeddingCalls:0,
      passes:value.loop?.passes.length??0,initialSpans:value.loop?.initialWindows,loopPasses:value.loop?.passes.map(({queries,windowsAfterPass,...pass})=>({queryCount:queries.length,...pass,windowsAfterPass}))};
    if(mode!=='B')writeFileSync(path.join(traceDir,q.id+'-'+mode+'.json'),JSON.stringify({questionId:q.id,expected:q.evidence,
      rawSemantic:ranked.map((d,i)=>({rank:i+1,chunkId:d.chunk.id,path:d.chunk.path,contentHash:d.chunk.contentHash,extent:d.chunk.extent,similarity:d.similarity})),
      events:survival(q,events,sources),finalEvidence:score.files},null,2));
   }
   rows.push(row);
  }
 }finally{evaluator.close();}
 const summaries=Object.fromEntries(modes.map(mode=>[mode,summarizeScores(rows.map(r=>r.modes[mode]))]));
 checkFreeze();report.corpora.push({id:p.id,questions:rows.length,summaries,rows});writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({corpus:p.id,summaries}));
}
checkFreeze();report.completed=true;writeFileSync(output,JSON.stringify(report,null,2));
