import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {prepareEmbeddingUnits} from '../lib/embeddings/units.ts';
import {documentBatches} from '../lib/embeddings/batches.ts';
import {createLocalBackend} from '../lib/embeddings/local.ts';
import {createEmbeddingProvider} from '../lib/embeddings/provider.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {selectCorpus,verifyEvaluationCorpus,validateQuestions,rankUnits,scoreCandidates,summarizeScores,readJson} from './embedding-evaluation.mjs';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local acceptance required');
const config=readJson(process.argv[2]),output=process.argv[3];
const {Tokenizer}=createRequire(path.resolve('tools/embeddings/runtime/package.json'))('@huggingface/tokenizers');
const fp32=process.env.EMBEDDING_EXPORT_DIR;
const tokenizer=new Tokenizer(readJson(path.join(fp32,'tokenizer.json')),readJson(path.join(fp32,'tokenizer_config.json')));
const count=t=>tokenizer.encode(t).ids.length;
const all=[];
for(const profile of config.corpora){
 const corpus=selectCorpus(readJson(path.join(profile.directory,'chunks.json')),profile),questions=readJson(profile.labels).questions;
 verifyEvaluationCorpus(corpus,readJson(path.join(profile.directory,'analysis.json')));
 // Labels are validated, then supplied only to the scorer below. Preparation,
 // model calls, schedules and ranking consume source and question text alone.
 validateQuestions(questions,corpus);
 const variants=[];
 for(const variant of config.variants){
  const prepStart=performance.now(),units=prepareEmbeddingUnits(corpus,{tokenCount:count,group:variant.group??false,maxTokens:variant.maxTokens??512}),preparationMs=performance.now()-prepStart;
  const manifest=variant.manifest?readJson(variant.manifest):codeRankFp32;
  const backend=createLocalBackend({modelDirectory:variant.modelDirectory??fp32,runtimeDirectory:path.resolve('tools/embeddings/runtime'),threads:variant.threads??2,batchSize:variant.batchSize??2,manifest});
  const provider=createEmbeddingProvider(backend,{timeoutMs:120000}),vectors=Array(units.length),queries=[],timings=[],latencies=[];
  const start=performance.now(),parentCpu=process.cpuUsage();let indexingMs,initial;
  try{
   // One retained provider per entire variant, with no per-batch verification.
   assert.equal((await provider.embed({kind:'query',inputs:['Locate implementation']})).ok,true);initial=backend.diagnostics();
   const indexStart=performance.now();
   for(const batch of documentBatches(units,u=>u.tokens,{batchSize:variant.batchSize??2,lengthAware:variant.lengthAware??false,windowSize:64})){
    const at=performance.now(),r=await provider.embed({kind:'document',inputs:batch.map(x=>x.item.text)});assert.equal(r.ok,true,JSON.stringify(r));batch.forEach((b,i)=>{vectors[b.index]=r.vectors[i];});timings.push({...backend.diagnostics(),totalMs:performance.now()-at});
    if(timings.length%200===0)console.log(JSON.stringify({corpus:profile.id,variant:variant.id,completed:vectors.filter(Boolean).length,total:units.length}));
   }
   indexingMs=performance.now()-indexStart;
   for(const q of questions){const at=performance.now(),r=await provider.embed({kind:'query',inputs:[q.q]});assert.equal(r.ok,true,JSON.stringify(r));queries.push(r.vectors[0]);latencies.push(performance.now()-at);}
  }finally{await provider.close();}
  const used=process.cpuUsage(parentCpu),sum=k=>timings.reduce((n,t)=>n+(t[k]??0),0),rows=[];
  for(let i=0;i<questions.length;i++){const at=performance.now(),ranked=rankUnits(units,vectors,queries[i]);rows.push({id:questions[i].id,split:questions[i].split,...scoreCandidates(questions[i],ranked.map(x=>x.unit),config.budgets),rankingMs:performance.now()-at,topUnits:ranked.slice(0,10).map(x=>({id:x.unit.id,paths:[...new Set(x.unit.occurrences.map(o=>o.path))],score:x.score}))});}
  const summary={corpus:profile.id,variant:variant.id,sourceFiles:new Set(corpus.map(c=>c.path)).size,sourceChunks:corpus.length,sourceBytes:corpus.reduce((n,c)=>n+Buffer.byteLength(c.text),0),units:units.length,vectorBytes:units.length*768*4,preparationMs,indexingMs,elapsedMs:performance.now()-start,unitsPerSecond:units.length*1000/indexingMs,sourceBytesPerSecond:corpus.reduce((n,c)=>n+Buffer.byteLength(c.text),0)*1000/indexingMs,parentCpuMs:(used.user+used.system)/1000,initial,final:timings.at(-1),calls:timings.length,queryLatenciesMs:latencies,totals:Object.fromEntries(['modelTokens','paddedTokens','executionMs','tokenizationMs','tensorPreparationMs','collectionMs','roundTripMs','totalMs'].map(k=>[k,sum(k)])),scores:Object.fromEntries(['development','heldout'].map(split=>[split,summarizeScores(rows.filter(r=>r.split===split))]))};
  variants.push({summary,rows});console.log(JSON.stringify(summary));writeFileSync(output,JSON.stringify({config,corpora:[...all,{id:profile.id,variants}]},null,2));
 }
 const lexical=await lexicalEvaluator(readJson(path.join(profile.directory,'analysis.json')),corpus),lexRows=[];
 try{for(const q of questions){const at=performance.now(),c=await lexical.retrieve(q.q);lexRows.push({id:q.id,split:q.split,...scoreCandidates(q,c,config.budgets),retrievalMs:performance.now()-at});}}finally{lexical.close();}
 const lexicalResult={summary:Object.fromEntries(['development','heldout'].map(split=>[split,summarizeScores(lexRows.filter(r=>r.split===split))])),rows:lexRows};
 all.push({id:profile.id,variants,lexical:lexicalResult});writeFileSync(output,JSON.stringify({config,corpora:all},null,2));
}
// Vectors exist only in this process. Results contain metrics/candidate IDs,
// never vector payloads or source text; no reusable persistent index is written.
