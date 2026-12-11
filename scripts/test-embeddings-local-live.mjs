import assert from "node:assert/strict";
import { readFile,mkdtemp,symlink,unlink,rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { createLocalBackend } from "../lib/embeddings/local.ts";
import { createEmbeddingProvider } from "../lib/embeddings/provider.ts";
import { codeRankFp32 } from "../lib/embeddings/model-manifest.ts";

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=="true")throw Error("Explicit EMBEDDING_LOCAL_ACCEPTANCE=true is required; no model downloaded");
const directory=process.env.EMBEDDING_EXPORT_DIR;if(!directory)throw Error("Set EMBEDDING_EXPORT_DIR to the verified export bundle");
const runtime=path.resolve(process.env.EMBEDDING_RUNTIME_DIR??"tools/embeddings/runtime"),require=createRequire(path.join(runtime,"package.json"));
const {Tokenizer}=require("@huggingface/tokenizers");
const tokenizer=new Tokenizer(JSON.parse(await readFile(path.join(directory,"tokenizer.json"),"utf8")),JSON.parse(await readFile(path.join(directory,"tokenizer_config.json"),"utf8")));
const reference=JSON.parse(await readFile(path.join(directory,"reference-parity.json"),"utf8"));
assert.equal(reference.summary.graphSha256,codeRankFp32.identity.artifact);
const backend=createLocalBackend({modelDirectory:directory,runtimeDirectory:runtime,threads:2,batchSize:4,manifest:codeRankFp32});
const provider=createEmbeddingProvider(backend,{timeoutMs:120000});
let maxError=0,sumError=0,values=0,minCosine=1,cases=0,maxPaddingError=0;const norms=[];
const compare=(a,b)=>{
  assert.equal(a.length,768);assert.ok(a.every(Number.isFinite));let dot=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);maxError=Math.max(maxError,d);sumError+=d;values++;dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}
  minCosine=Math.min(minCosine,dot/Math.sqrt(aa*bb));
  norms.push(Math.sqrt(aa));
};
try{
  assert.equal(backend.state(),"idle");
  for(const record of reference.records){
    const ids=record.inputs.map(text=>tokenizer.encode(record.kind==="query"?"Represent this query for searching relevant code: "+text:text).ids);
    ids.forEach((tokens,i)=>assert.deepEqual(tokens,record.tokens.input_ids[i].slice(0,tokens.length),"tokenizer parity"));
    if(record.inputs.some(text=>!text.trim())){assert.equal((await provider.embed({kind:record.kind,inputs:record.inputs})).code,"invalid-input");continue;}
    const result=await provider.embed({kind:record.kind,inputs:record.inputs});assert.equal(result.ok,true,JSON.stringify(result));
    result.vectors.forEach((v,i)=>compare(v,record.reference[i]));
    for(let i=0;i<record.inputs.length;i++){
      const single=await provider.embed({kind:record.kind,inputs:[record.inputs[i]]});assert.equal(single.ok,true);
      maxPaddingError=Math.max(maxPaddingError,...single.vectors[0].map((x,j)=>Math.abs(x-result.vectors[i][j])));
    }
    cases++;
  }
  assert.ok(maxError<=.002);assert.ok(sumError/values<=.0002);assert.ok(minCosine>=.99999);assert.ok(maxPaddingError<=.002);
  assert.equal((await provider.embed({kind:"document",inputs:["value ".repeat(1023)]})).code,"invalid-input");
  const controller=new AbortController();const interrupted=provider.embed({kind:"document",inputs:Array(4).fill("value ".repeat(1022)),signal:controller.signal});
  setTimeout(()=>controller.abort(),10);assert.equal((await interrupted).code,"cancelled");
  assert.equal((await provider.embed({kind:"query",inputs:["Find source integrity validation"]})).ok,true,"worker recovers after native cancellation");
  assert.equal((await provider.embed({kind:"query",inputs:["Find source integrity validation"],timeoutMs:1})).code,"timeout");
  console.log(JSON.stringify({live:true,passed:true,cases,dimensions:768,maxAbsoluteError:maxError,meanAbsoluteError:sumError/values,minimumCosine:minCosine,maxPaddingError,norms:{min:Math.min(...norms),max:Math.max(...norms),mean:norms.reduce((a,b)=>a+b,0)/norms.length},tokenizerParity:true,oversizeRejected:true,cancellationRecovery:true,deadline:true,normalization:"none"}));
}finally{await provider.close();assert.equal(backend.state(),"closed");}

const temporary=await mkdtemp(path.join(tmpdir(),"anatomy-model-recovery-")),alias=path.join(temporary,"bundle");
const recoveryBackend=createLocalBackend({modelDirectory:alias,runtimeDirectory:runtime,threads:2,batchSize:4,manifest:codeRankFp32});
const recovery=createEmbeddingProvider(recoveryBackend,{timeoutMs:120000});let linked=false;
try{
  assert.equal((await recovery.embed({kind:"query",inputs:["find code"]})).code,"missing-model");
  await symlink(path.resolve(directory),alias,"junction");linked=true;
  assert.equal((await recovery.embed({kind:"query",inputs:["find code"]})).ok,true);
}finally{await recovery.close();if(linked)await unlink(alias);await rmdir(temporary);}
for(const [change,expected]of [[{runtimeDirectory:path.join(temporary,"missing-runtime")},"runtime-unavailable"],[{manifest:{...codeRankFp32,files:codeRankFp32.files.map((f,i)=>i?f:{...f,bytes:f.bytes+1})}},"unverified-model"]]){
  const backend=createLocalBackend({modelDirectory:directory,runtimeDirectory:runtime,threads:2,batchSize:4,manifest:codeRankFp32,...change});
  const provider=createEmbeddingProvider(backend,{timeoutMs:120000});
  try{assert.equal((await provider.embed({kind:"query",inputs:["find code"]})).code,expected);}finally{await provider.close();}
}
console.log(JSON.stringify({live:true,missingArtifactRecovery:true,corruptArtifactRejected:true,missingRuntimeRejected:true}));
