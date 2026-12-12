import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {digest} from '../lib/embeddings/chunks.ts';
import {configuredEmbeddingProvider} from '../lib/embeddings/config.ts';
import {readJson,selectCorpus,validateQuestions,verifyEvaluationCorpus} from './embedding-evaluation.mjs';

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local query inference required');
const directory=process.argv[2],freezeFile=path.join(directory,'..','policy-freeze.json'),freeze=readJson(freezeFile);
const check=()=>{for(const [file,hash]of Object.entries(freeze.hashes))assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),hash,'Policy must stay frozen before holdout scoring');};
check();const spec=readJson('scripts/fixtures/hybrid-quality-holdout.json'),manifest=readJson(path.join(directory,'manifest.json'));
const pool=readJson(path.join(directory,'vectors.json'));
const provider=configuredEmbeddingProvider({...process.env,EMBEDDING_MODE:'local'});let calls=0;
try {
 for(const p of manifest.corpora){
  const corpus=selectCorpus(readJson(path.join(p.directory,'chunks.json')),p);verifyEvaluationCorpus(corpus,readJson(path.join(p.directory,'analysis.json')));
  const sources=new Map();for(const c of corpus)sources.set(c.path,(sources.get(c.path)??'')+c.text);
  const questions=spec.questions.filter(q=>q.corpus===p.id).map(q=>({id:q.id,q:q.q,split:'heldout',evidence:q.evidence.map(e=>{
   const raw=Buffer.from(sources.get(e.path)),starts=[0];for(let i=0;i<raw.length;i++)if(raw[i]===10)starts.push(i+1);
   const startByte=starts[e.startLine-1],endByte=starts[e.endLine]??raw.length;assert(Number.isSafeInteger(startByte)&&endByte>startByte);
   const chunks=corpus.filter(c=>c.path===e.path),decl=chunks.find(c=>c.declaration&&c.extent.startByte<endByte&&c.extent.endByte>startByte)?.declaration?.id;
   return {path:e.path,sourceHash:chunks[0].contentHash,startByte,endByte,spanHash:digest([...raw.subarray(startByte,endByte)]),...(decl?{declarationId:decl}:{})};
  })}));
  validateQuestions(questions,corpus);writeFileSync(path.join(directory,p.id+'-holdout.json'),JSON.stringify({authorship:spec.authorship,policyHashes:freeze.hashes,questions},null,2));
  for(const q of questions){const key=digest(['query',q.q]);if(pool.entries[key])continue;const r=await provider.embed({kind:'query',inputs:[q.q],timeoutMs:120000});assert(r.ok);calls++;pool.entries[key]={vector:r.vectors[0],origin:'actual-node-fp32-post-freeze'};}
 }
}finally{await provider.close();writeFileSync(path.join(directory,'vectors.json'),JSON.stringify(pool));}
check();writeFileSync(path.join(directory,'holdout-provenance.json'),JSON.stringify({authorship:spec.authorship,queries:spec.questions.length,actualQueryInferences:calls,frozenPolicy:freeze.hashes},null,2));
console.log(JSON.stringify({queries:spec.questions.length,actualQueryInferences:calls,policyUnchanged:true,blindExternalEvaluation:false}));
