import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {readJson,cosine,verifyEvaluationCorpus} from './embedding-evaluation.mjs';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';
import {sourceMap,servedCandidates,serveSemanticOnly,QUALITY_BUDGET} from './hybrid-quality-scoring.mjs';

const directory=process.argv[2],output=process.argv[3];assert(directory&&output);
const corpus=readJson(path.join(directory,'chunks.json')).filter(c=>/^(lib|app|components|hooks)\//.test(c.path));
const envelope=readJson(path.join(directory,'analysis.json'));verifyEvaluationCorpus(corpus,envelope);
const documents=corpus.filter(c=>c.text.trim()),inputs=readJson(path.join(directory,'reference-inputs.json'));
const vectors=readJson(path.join(directory,'reference-inputs.json.reference.json'));
const questions=readJson('scripts/fixtures/embedding-retrieval.json').questions;
assert.equal(inputs.length,documents.length+questions.length);assert.equal(vectors.length,inputs.length);
documents.forEach((c,i)=>assert.deepEqual(inputs[i],{kind:'document',text:c.text}));
questions.forEach((q,i)=>assert.deepEqual(inputs[documents.length+i],{kind:'query',text:q.q}));
const root=process.argv.find(a=>a.startsWith('--root='))?.slice(7)??process.cwd();
const sources=sourceMap(corpus),evaluator=await lexicalEvaluator(envelope,corpus,{root}),rows=[];
try {
 for(let i=0;i<questions.length;i++){
  const question=questions[i];
  const ranked=documents.map((chunk,j)=>({chunk,score:cosine(vectors[j],vectors[documents.length+i])})).sort((a,b)=>b.score-a.score||(a.chunk.id<b.chunk.id?-1:1));
  const semanticChunks=ranked.slice(0,40).map(r=>r.chunk),modes={};
  for(const mode of ['A','B','C','D']){
   const result=mode==='B'?serveSemanticOnly(semanticChunks,sources):
    (await evaluator.retrieve(question.q,{raw:true,loop:true,...(mode==='A'?{}:{semanticChunks}),graph:mode!=='C',budget:QUALITY_BUDGET})).result;
   const {candidates,integrityErrors}=servedCandidates(result,sources);
   const files=[...new Set(candidates.flatMap(c=>c.occurrences.map(o=>o.path)))];
   const rank=files.findIndex(p=>question.relevant.includes(p))+1;
   modes[mode]={files,sourceConsistencyErrors:integrityErrors,mrr:rank?1/rank:0,...Object.fromEntries([1,5,10].map(k=>['recall@'+k,question.relevant.length?question.relevant.filter(p=>files.slice(0,k).includes(p)).length/question.relevant.length:null]))};
  }
  rows.push({split:question.split,unknown:question.relevant.length===0,...modes});
 }
}finally{evaluator.close();}
const summaries=Object.fromEntries(['development','heldout'].map(split=>[split,Object.fromEntries(['A','B','C','D'].map(mode=>{
 const positive=rows.filter(r=>r.split===split&&!r.unknown);
 return [mode,{positive:positive.length,...Object.fromEntries(['mrr','recall@1','recall@5','recall@10'].map(k=>[k,positive.reduce((sum,r)=>sum+r[mode][k],0)/positive.length]))}];
}))]));
const report={root,fusionPolicy:evaluator.policy,questions:rows.length,exactFrozenInputAgreement:true,historicalOfficialReferenceVectors:true,liveInference:false,mockTransport:true,semanticCandidateLimit:40,sourceSpanLabels:false,scoring:'actual final coverage-loop evidence; no second selection',summaries,rows};
writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({summaries,questions:rows.length}));
