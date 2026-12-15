import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {digest} from '../lib/embeddings/chunks.ts';
import {configuredEmbeddingProvider} from '../lib/embeddings/config.ts';
import {vectorSpaceId,validateVectors} from '../lib/embeddings/provider.ts';
import {readJson,selectCorpus,validateQuestions,verifyEvaluationCorpus} from './embedding-evaluation.mjs';

// Offline input only. No question templates or labels are imported by serving.
const [directory,specFile,output]=process.argv.slice(2,5);assert(directory&&specFile&&output,'Usage: data-directory questions.json output-directory [--freeze=file]');
const freezeFile=process.argv.find(a=>a.startsWith('--freeze='))?.slice(9),freeze=freezeFile?readJson(freezeFile):null;
const checkFreeze=()=>{for(const [file,hash] of Object.entries(freeze?.hashes??{}))assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),hash,'Frozen implementation changed');};
checkFreeze();
const spec=readJson(specFile),manifest=readJson(path.join(directory,'manifest.json')),pool=readJson(path.join(directory,'vectors.json'));
assert(Array.isArray(spec.questions)&&spec.questions.length>0);assert.equal(manifest.spaceId,pool.spaceId);assert.equal(vectorSpaceId(pool.identity),pool.spaceId);
const ids=new Set();for(const q of spec.questions){assert(typeof q.id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(q.id)&&!ids.has(q.id),'Question IDs must be unique safe filenames');ids.add(q.id);assert(manifest.corpora.some(c=>c.id===q.corpus));assert(typeof q.q==='string'&&q.q.trim());}
mkdirSync(output,{recursive:true});let provider,calls=0;
try {
 for(const p of manifest.corpora){
  const corpus=selectCorpus(readJson(path.join(p.directory,'chunks.json')),p);verifyEvaluationCorpus(corpus,readJson(path.join(p.directory,'analysis.json')));
  assert.equal(digest(corpus.map(c=>[c.path,c.contentHash,c.extent.startByte,c.extent.endByte])),p.sourceDigest);
  const sources=new Map();for(const c of corpus)sources.set(c.path,(sources.get(c.path)??'')+c.text);
  const questions=spec.questions.filter(q=>q.corpus===p.id).map(q=>({id:q.id,q:q.q,split:freeze?'heldout':'development',evidence:(q.evidence??[]).map(e=>{
   const content=sources.get(e.path);assert(content!==undefined,'Label path must exist');const raw=Buffer.from(content),starts=[0];for(let i=0;i<raw.length;i++)if(raw[i]===10)starts.push(i+1);
   assert(Number.isInteger(e.startLine)&&Number.isInteger(e.endLine)&&e.startLine>=1&&e.endLine>=e.startLine&&e.endLine<=content.split('\n').length-(content.endsWith('\n')?1:0));
   const startByte=starts[e.startLine-1],endByte=starts[e.endLine]??raw.length,chunks=corpus.filter(c=>c.path===e.path);
   const decl=chunks.find(c=>c.declaration&&c.extent.startByte<endByte&&c.extent.endByte>startByte)?.declaration?.id;
   return {path:e.path,sourceHash:chunks[0].contentHash,startByte,endByte,spanHash:digest([...raw.subarray(startByte,endByte)]),...(decl?{declarationId:decl}:{})};
  })}));
  validateQuestions(questions,corpus);writeFileSync(path.join(output,p.id+'.json'),JSON.stringify({authorship:spec.authorship??'User-supplied; independence not inferred',questions},null,2));
  for(const q of questions){const key=digest(['query',q.q]);if(pool.entries[key]){validateVectors([pool.entries[key].vector],1,pool.identity.dimensions);continue;}
   assert.equal(process.env.EMBEDDING_LOCAL_ACCEPTANCE,'true','Missing query vectors require explicit local inference');
   provider??=configuredEmbeddingProvider({...process.env,EMBEDDING_MODE:'local'});assert.equal(vectorSpaceId(provider.identity),pool.spaceId);
   const r=await provider.embed({kind:'query',inputs:[q.q],timeoutMs:120000});assert(r.ok);validateVectors(r.vectors,1,pool.identity.dimensions);calls++;
   pool.entries[key]={vector:r.vectors[0],origin:'actual-node-fp32-supplied-query'};
  }
 }
 checkFreeze();writeFileSync(path.join(output,'manifest.json'),JSON.stringify(manifest));writeFileSync(path.join(output,'vectors.json'),JSON.stringify(pool));
 writeFileSync(path.join(output,'question-provenance.json'),JSON.stringify({specFile,authorship:spec.authorship??'unspecified',questions:ids.size,actualQueryInferences:calls,documentInferences:0,freeze},null,2));
 console.log(JSON.stringify({questions:ids.size,actualQueryInferences:calls,documentInferences:0}));
}finally{await provider?.close();}
