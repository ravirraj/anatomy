import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {readJson,cosine,verifyEvaluationCorpus} from './embedding-evaluation.mjs';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';
import {FUSION_POLICY} from '../lib/ai/hybrid-fusion.ts';

const directory=process.argv[2],output=process.argv[3];assert(directory&&output);
const corpus=readJson(path.join(directory,'chunks.json')).filter(c=>/^(lib|app|components|hooks)\//.test(c.path));
const envelope=readJson(path.join(directory,'analysis.json'));verifyEvaluationCorpus(corpus,envelope);
const documents=corpus.filter(c=>c.text.trim()),inputs=readJson(path.join(directory,'reference-inputs.json'));
const vectors=readJson(path.join(directory,'reference-inputs.json.reference.json'));
const questions=readJson('scripts/fixtures/embedding-retrieval.json').questions;
assert.equal(inputs.length,documents.length+questions.length);assert.equal(vectors.length,inputs.length);
documents.forEach((c,i)=>assert.deepEqual(inputs[i],{kind:'document',text:c.text}));
questions.forEach((q,i)=>assert.deepEqual(inputs[documents.length+i],{kind:'query',text:q.q}));
const evaluator=await lexicalEvaluator(envelope,corpus),rows=[];
try {
 for(let i=0;i<questions.length;i++){
  const question=questions[i];
  const ranked=documents.map((chunk,j)=>({chunk,score:cosine(vectors[j],vectors[documents.length+i])})).sort((a,b)=>b.score-a.score||(a.chunk.id<b.chunk.id?-1:1));
  const semanticChunks=ranked.slice(0,40).map(r=>r.chunk),modes={};
  for(const mode of ['A','B','C','D']){
   const candidates=mode==='B'?semanticChunks.map(c=>({occurrences:[c]})):
    await evaluator.retrieve(question.q,{...(mode==='A'?{}:{semanticChunks}),graph:mode!=='C',budget:{maxCharacters:8192,maxTokens:2730,maxFiles:10}});
   const selected=[];let bytes=0;
   for(const candidate of candidates){const size=candidate.occurrences.reduce((n,c)=>n+Buffer.byteLength(c.text),0);
    if(selected.length===10)break;if(bytes+size>8192)continue;bytes+=size;selected.push(candidate);}
   const files=[...new Set(selected.flatMap(c=>c.occurrences.map(o=>o.path)))].slice(0,10);
   const rank=files.findIndex(p=>question.relevant.includes(p))+1;
   modes[mode]={files,mrr:rank?1/rank:0,...Object.fromEntries([1,5,10].map(k=>['recall@'+k,question.relevant.length?question.relevant.filter(p=>files.slice(0,k).includes(p)).length/question.relevant.length:null]))};
  }
  rows.push({split:question.split,unknown:question.relevant.length===0,...modes});
 }
}finally{evaluator.close();}
const summaries=Object.fromEntries(['development','heldout'].map(split=>[split,Object.fromEntries(['A','B','C','D'].map(mode=>{
 const positive=rows.filter(r=>r.split===split&&!r.unknown);
 return [mode,{positive:positive.length,...Object.fromEntries(['mrr','recall@1','recall@5','recall@10'].map(k=>[k,positive.reduce((sum,r)=>sum+r[mode][k],0)/positive.length]))}];
}))]));
const report={fusionPolicy:FUSION_POLICY,questions:rows.length,exactFrozenInputAgreement:true,historicalOfficialReferenceVectors:true,liveInference:false,mockTransport:true,semanticCandidateLimit:40,sourceSpanLabels:false,summaries,rows};
writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({summaries,questions:rows.length}));
