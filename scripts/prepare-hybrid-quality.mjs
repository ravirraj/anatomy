import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {digest} from '../lib/embeddings/chunks.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {configuredEmbeddingProvider} from '../lib/embeddings/config.ts';
import {validateVectors,vectorSpaceId} from '../lib/embeddings/provider.ts';
import {readJson,selectCorpus,verifyEvaluationCorpus,validateQuestions} from './embedding-evaluation.mjs';

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local model acceptance required');
const config=readJson(process.argv[2]),referenceDirectory=process.argv[3],output=process.argv[4];assert(output);
mkdirSync(output,{recursive:true});
const file=path.join(output,'vectors.json');
const pool=existsSync(file)?readJson(file):{spaceId:vectorSpaceId(codeRankFp32.identity),identity:codeRankFp32.identity,entries:{}};
assert.equal(pool.spaceId,vectorSpaceId(codeRankFp32.identity));
const inputs=readJson(path.join(referenceDirectory,'reference-inputs.json')),vectors=readJson(path.join(referenceDirectory,'reference-inputs.json.reference.json'));
assert.equal(inputs.length,vectors.length);validateVectors(vectors,vectors.length,768);
const referenceChunks=readJson(path.join(referenceDirectory,'chunks.json')).filter(c=>/^(lib|app|components|hooks)\//.test(c.path));
verifyEvaluationCorpus(referenceChunks,readJson(path.join(referenceDirectory,'analysis.json')));
const referenceDocs=referenceChunks.filter(c=>c.text.trim());assert.equal(referenceDocs.length,inputs.filter(i=>i.kind==='document').length);
referenceDocs.forEach((c,i)=>assert.deepEqual(inputs[i],{kind:'document',text:c.text}));
inputs.forEach((input,i)=>{pool.entries[digest([input.kind,input.text])]??={vector:vectors[i],origin:'historical-official-reference'};});
const development=readJson('scripts/fixtures/hybrid-quality-development.json'),needed=new Map(),manifest={identity:pool.identity,spaceId:pool.spaceId,corpora:[],developmentAuthorship:development.authorship};
for(const profile of config.corpora){
 const corpus=selectCorpus(readJson(path.join(profile.directory,'chunks.json')),profile),envelope=readJson(path.join(profile.directory,'analysis.json'));
 verifyEvaluationCorpus(corpus,envelope);
 const source=new Map();for(const c of corpus)source.set(c.path,(source.get(c.path)??'')+c.text);
 const questions=development.questions.filter(q=>q.corpus===profile.id).map(q=>{
  const raw=Buffer.from(source.get(q.path)),starts=[0];for(let i=0;i<raw.length;i++)if(raw[i]===10)starts.push(i+1);
  const startByte=starts[q.startLine-1],endByte=starts[q.endLine]??raw.length;assert(Number.isSafeInteger(startByte)&&endByte>startByte);
  const chunks=corpus.filter(c=>c.path===q.path),decl=chunks.find(c=>c.declaration&&c.extent.startByte<endByte&&c.extent.endByte>startByte)?.declaration?.id;
  return {id:q.id,q:q.q,split:'development',evidence:[{path:q.path,sourceHash:chunks[0].contentHash,startByte,endByte,spanHash:digest([...raw.subarray(startByte,endByte)]),...(decl?{declarationId:decl}:{})}]};
 });
 validateQuestions(questions,corpus);
 writeFileSync(path.join(output,profile.id+'-development.json'),JSON.stringify({questions,authorship:development.authorship},null,2));
 const regressions=readJson(profile.labels).questions;validateQuestions(regressions,corpus);
 let missingDocuments=0;
 for(const c of corpus.filter(c=>c.text.trim())){const key=digest(['document',c.text]);if(!pool.entries[key]){needed.set(key,{kind:'document',text:c.text});missingDocuments++;}}
 for(const q of [...questions,...regressions]){const key=digest(['query',q.q]);if(!pool.entries[key])needed.set(key,{kind:'query',text:q.q});}
 manifest.corpora.push({...profile,development:path.join(output,profile.id+'-development.json'),sourceDigest:digest(corpus.map(c=>[c.path,c.contentHash,c.extent.startByte,c.extent.endByte])),files:source.size,chunks:corpus.filter(c=>c.text.trim()).length,missingDocumentOccurrences:missingDocuments});
}
writeFileSync(path.join(output,'manifest.json'),JSON.stringify(manifest,null,2));
console.log(JSON.stringify({corpora:manifest.corpora.map(c=>({id:c.id,chunks:c.chunks,missingDocuments:c.missingDocumentOccurrences})),newInputs:needed.size}));
const provider=configuredEmbeddingProvider({...process.env,EMBEDDING_MODE:'local'});
assert.equal(vectorSpaceId(provider.identity),pool.spaceId);
let calls=0;
try {
 const list=[...needed];
 for(let i=0;i<list.length;){
  const kind=list[i][1].kind;let end=i+1;while(kind==='document'&&end<list.length&&end-i<2&&list[end][1].kind===kind)end++;
  const batch=list.slice(i,end),result=await provider.embed({kind,inputs:batch.map(([,input])=>input.text),timeoutMs:120000});assert(result.ok,JSON.stringify(result));
  batch.forEach(([key],j)=>{pool.entries[key]={vector:result.vectors[j],origin:'actual-node-fp32'};});i=end;calls++;
  if(calls%50===0){writeFileSync(file,JSON.stringify(pool));console.log(JSON.stringify({completed:i,total:list.length,calls}));}
 }
}finally{await provider.close();writeFileSync(file,JSON.stringify(pool));}
writeFileSync(path.join(output,'preparation.json'),JSON.stringify({manifest,modelCalls:calls,createdInputs:needed.size,referenceVectorFileBytes:readFileSync(path.join(referenceDirectory,'reference-inputs.json.reference.json')).length},null,2));
console.log(JSON.stringify({complete:true,calls,entries:Object.keys(pool.entries).length}));
