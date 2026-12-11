import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {createLocalBackend} from '../lib/embeddings/local.ts';
import {createEmbeddingProvider} from '../lib/embeddings/provider.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {documentBatches} from '../lib/embeddings/batches.ts';

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local acceptance required');
const [input,output]=process.argv.slice(2);
const workloadStart=performance.now(),sourceChunks=JSON.parse(readFileSync(input));
const chunks=sourceChunks.filter(c=>c.text.trim());
// Evenly spaced source samples, independent of questions and labels.
const count=Math.min(chunks.length,Number(process.env.PROFILE_DOCUMENTS??128));
const docs=Array.from({length:count},(_,i)=>chunks[Math.floor(i*chunks.length/count)]);
const threads=Number(process.env.PROFILE_THREADS??2),batchSize=Number(process.env.PROFILE_BATCH??2);
const manifest=process.env.PROFILE_MANIFEST?JSON.parse(readFileSync(process.env.PROFILE_MANIFEST)):codeRankFp32;
if(manifest.status!=='reviewed'||!manifest.compatibility.verified){
  const result={skipped:true,code:'unverified-model',documents:docs.length,inferenceStarted:false};
  if(output)writeFileSync(output,JSON.stringify(result,null,2));console.log(JSON.stringify(result));process.exit(0);
}
const backend=createLocalBackend({modelDirectory:process.env.EMBEDDING_EXPORT_DIR,runtimeDirectory:path.resolve('tools/embeddings/runtime'),threads,batchSize,manifest});
const provider=createEmbeddingProvider(backend,{timeoutMs:120000}),rows=[];
const start=performance.now(),cpu=process.cpuUsage();let initial,indexingMs;
try{
  assert.equal((await provider.embed({kind:'query',inputs:['Locate source validation']})).ok,true);initial=backend.diagnostics();
  const indexStart=performance.now();
  for(const batch of documentBatches(docs,c=>c.tokens,{batchSize,lengthAware:process.env.PROFILE_LENGTH_AWARE==='true'})){const at=performance.now();const r=await provider.embed({kind:'document',inputs:batch.map(b=>b.item.text)});assert.equal(r.ok,true,JSON.stringify(r));rows.push({...backend.diagnostics(),totalMs:performance.now()-at});}
  indexingMs=performance.now()-indexStart;
}finally{await provider.close();}
const sum=key=>rows.reduce((n,r)=>n+(r[key]??0),0),used=process.cpuUsage(cpu);
assert.equal(sum('modelTokens'),docs.reduce((n,c)=>n+c.tokens,0),'Exact prepared/worker tokenizer counts');
const sourceBytes=sourceChunks.reduce((n,c)=>n+Buffer.byteLength(c.text),0);
const result={threads,batchSize,lengthAware:process.env.PROFILE_LENGTH_AWARE==='true',sourceChunks:sourceChunks.length,sourceBytes,documents:docs.length,embeddedBytes:docs.reduce((n,c)=>n+Buffer.byteLength(c.text),0),fullCorpus:docs.length===chunks.length,indexingMs,unitsPerSecond:docs.length*1000/indexingMs,sourceBytesPerSecond:docs.length===chunks.length?sourceBytes*1000/indexingMs:null,initial,elapsedMs:performance.now()-start,endToEndEmbeddingMs:performance.now()-workloadStart,parentCpuMs:(used.user+used.system)/1000,parentRssBytes:process.memoryUsage().rss,summary:Object.fromEntries(['tokenizationMs','tensorPreparationMs','executionMs','collectionMs','lastInferenceMs','roundTripMs','totalMs','modelTokens','paddedTokens'].map(k=>[k,sum(k)])),final:rows.at(-1),rows};
if(output)writeFileSync(output,JSON.stringify(result,null,2));console.log(JSON.stringify({...result,rows:undefined}));
