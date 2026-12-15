import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {digest} from '../lib/embeddings/chunks.ts';
import {UNIT_POLICY} from '../lib/embeddings/units.ts';
import {FUSION_POLICY} from '../lib/ai/hybrid-fusion.ts';
import {selectCorpus,verifyEvaluationCorpus,validateQuestions,scoreCandidates,summarizeScores,readJson} from './embedding-evaluation.mjs';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';
import {estimateCodeTokens} from '../lib/ai/budget.ts';

// Reuse frozen actual FP32 top-ten ranks, not answer labels, to avoid repeating
// full Anatomy inference. This is a mock-transport policy comparison; actual
// persisted-index/query inference acceptance is accept-hybrid-local.mjs.
const config=readJson(process.argv[2]),rankings=readJson(process.argv[3]),output=process.argv[4];assert(output);
const report={fusionPolicy:FUSION_POLICY,actualHistoricalFp32Rankings:true,liveInference:false,mockTransport:true,semanticRankLimit:10,scoringBudgets:{candidateLimit:10,evidenceBytes:8192},corpora:[]};
for(const profile of config.corpora){
 const chunks=selectCorpus(readJson(path.join(profile.directory,'chunks.json')),profile),envelope=readJson(path.join(profile.directory,'analysis.json'));
 verifyEvaluationCorpus(chunks,envelope);
 const questions=readJson(profile.labels).questions;validateQuestions(questions,chunks);
 const ranks=rankings.corpora.find(c=>c.id===profile.id).variants.find(v=>v.summary.variant==='fp32-length-aware');assert(ranks);
 const units=new Map(chunks.filter(c=>c.text.trim()).map(c=>[digest([`${UNIT_POLICY}/single/512`,[c.id]]),c]));
 const evaluator=await lexicalEvaluator(envelope,chunks),rows=[];
 try {
  for(const q of questions){
   const row=ranks.rows.find(r=>r.id===q.id);assert(row);
   const semanticChunks=row.topUnits.map(u=>{const c=units.get(u.id);assert(c,'Frozen rank must resolve to the exact corpus occurrence');return c;});
   const modes={};
   for(const mode of ['A','B','C','D']){
    const at=performance.now();
    const candidates=mode==='B'?semanticChunks.map(c=>({id:c.id,occurrences:[c]})):
      await evaluator.retrieve(q.q,{...(mode==='A'?{}:{semanticChunks}),graph:mode!=='C',budget:{maxCharacters:8192,maxTokens:2730,maxFiles:10}});
    let bytes=0,selected=0,estimatedEvidenceTokens=0;
    for(const candidate of candidates){const size=candidate.occurrences.reduce((n,c)=>n+Buffer.byteLength(c.text),0);
      if(selected===10)break;if(bytes+size>8192)continue;bytes+=size;selected++;estimatedEvidenceTokens+=candidate.occurrences.reduce((n,c)=>n+estimateCodeTokens(c.text),0);}
    const score=scoreCandidates(q,candidates,report.scoringBudgets);
    modes[mode]={...score,estimatedEvidenceTokens,candidateDiversity:score.files.length,dbQueries:mode==='B'?0:evaluator.metrics().dbQueries,
      queryEmbeddingCalls:0,retrievalMs:performance.now()-at};
   }
   rows.push({id:q.id,split:q.split,...modes});
  }
 } finally {evaluator.close();}
 const summaries=Object.fromEntries(['development','heldout'].map(split=>[split,Object.fromEntries(['A','B','C','D'].map(mode=>[mode,summarizeScores(rows.filter(r=>r.split===split).map(r=>r[mode]))]))]));
 report.corpora.push({id:profile.id,summaries,rows});writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({corpus:profile.id,summaries}));
}
