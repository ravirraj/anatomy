import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp,readFile,readdir,rm,writeFile,mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createEmbeddingProvider,validateVectors,vectorSpaceId,EmbeddingError } from "../lib/embeddings/provider.ts";
import { createRemoteBackend } from "../lib/embeddings/remote.ts";
import { configuredEmbeddingProvider } from "../lib/embeddings/config.ts";
import { codeRankCandidate } from "../lib/embeddings/model-manifest.ts";
import { setupModel } from "../lib/embeddings/setup.ts";
const identity={model:"test-model",revision:"1",dimensions:3,tokenizer:"byte-fixture-1",preprocessing:"raw-1",pooling:"fixture",normalization:"none",artifact:"fixture-sha"};
const backend=(embed=async(_kind,inputs)=>inputs.map(()=>[1,2,3]))=>({identity,maxInputBytes:20,maxBatch:4,embed});
const request={kind:"document",inputs:["code"]};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test("disabled is default; no transport, initialization or answer credentials used",async()=>{
  const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error();};
  try{const p=configuredEmbeddingProvider({AI_API_KEY:"never-read"});assert.deepEqual(await p.embed(request),{ok:false,code:"disabled"});assert.equal(calls,0);await p.close();}finally{globalThis.fetch=original;}
});
test("blocked local initialization is lazy, repeatable, isolated from API fallback",async()=>{
  const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error();};
  try{const p=configuredEmbeddingProvider({EMBEDDING_MODE:"local",EMBEDDING_MODEL:"coderankembed-int8"});
    assert.deepEqual(p.stats(),{active:0,queued:0,closed:false});for(let i=0;i<2;i++)assert.equal((await p.embed(request)).code,"unverified-model");assert.equal(calls,0);await p.close();
  }finally{globalThis.fetch=original;}
});
test("every relevant model identity field separates vector spaces",()=>{
  for(const key of Object.keys(identity))assert.notEqual(vectorSpaceId(identity),vectorSpaceId({...identity,[key]:key==="dimensions"?4:"other"}),key);
});
test("invalid dimensions, non-finite, empty, zero and inconsistent vectors reject",()=>{
  for(const vectors of [[],Array(1),[[1,2]],[[NaN,1,2]],[[Infinity,1,2]],[[0,0,0]],[null],[[1,2,3],[1,2,3]]])assert.throws(()=>validateVectors(vectors,1,3),EmbeddingError);
  assert.throws(()=>validateVectors([[1,2,3]],1,3,"l2"));assert.deepEqual(validateVectors([[1,0,0]],1,3,"l2"),[[1,0,0]]);
});

test("missing sparse response rows fail closed and do not poison the next request",async()=>{
  let calls=0;const p=createEmbeddingProvider(backend(async()=>++calls===1?Array(1):[[1,2,3]]));
  try{assert.equal((await p.embed(request)).code,"invalid-vector");assert.deepEqual((await p.embed(request)).vectors,[[1,2,3]]);assert.equal(calls,2);}finally{await p.close();}
});
test("input bounds reject before backend; stable ordering and retry after backend failure",async()=>{
  let calls=0;const p=createEmbeddingProvider(backend(async(_k,inputs)=>{if(++calls===1)throw new EmbeddingError("initialization");return inputs.map((_,i)=>[i+1,0,0]);}));
  for(const inputs of [[],[""],["x".repeat(21)],Array(5).fill("x"),Array(1)])assert.equal((await p.embed({...request,inputs})).code,"invalid-input");
  assert.equal(calls,0);assert.equal((await p.embed(request)).code,"initialization");assert.deepEqual((await p.embed({...request,inputs:["a","b"]})).vectors,[[1,0,0],[2,0,0]]);await p.close();
});
test("timeouts and cancellation include queue wait, and queues/concurrency stay bounded",async()=>{
  let inFlight=0,peak=0;const p=createEmbeddingProvider(backend(async(_k,inputs,signal)=>{inFlight++;peak=Math.max(peak,inFlight);try{await new Promise((resolve,reject)=>{const t=setTimeout(resolve,60);signal.addEventListener("abort",()=>{clearTimeout(t);reject(new EmbeddingError("cancelled"));},{once:true});});return inputs.map(()=>[1,0,0]);}finally{inFlight--;}}),{concurrency:1,queue:1});
  const a=p.embed(request),controller=new AbortController(),b=p.embed({...request,signal:controller.signal});
  assert.equal((await p.embed(request)).code,"queue-full");controller.abort();assert.equal((await b).code,"cancelled");
  assert.equal((await p.embed({...request,timeoutMs:5})).code,"timeout");assert.equal((await a).ok,true);
  assert.equal((await p.embed({...request,timeoutMs:5})).code,"timeout");await sleep(1);assert.equal(peak,1);await p.close();assert.equal((await p.embed(request)).code,"closed");
});
test("close cancels active and queued work without retaining work",async()=>{
  const p=createEmbeddingProvider(backend(async(_k,_i,signal)=>await new Promise((_r,reject)=>signal.addEventListener("abort",()=>reject(new EmbeddingError("cancelled")),{once:true}))));
  const a=p.embed(request),b=p.embed(request);await p.close();assert.equal((await a).code,"closed");assert.equal((await b).code,"closed");await sleep(0);assert.equal(p.stats().queued,0);
});
test("API needs explicit authorization, HTTPS and separate credentials",()=>{
  const config={identity,endpoint:"https://embedding.example/v1/embeddings",apiKey:"secret",protocol:"openai",authorized:true};
  for(const change of [{authorized:false},{apiKey:""},{endpoint:"http://embedding.example"},{endpoint:"https://user:secret@embedding.example"}])assert.throws(()=>createRemoteBackend({...config,...change}));
  assert.throws(()=>configuredEmbeddingProvider({EMBEDDING_MODE:"api",AI_API_KEY:"not-an-embedding-key"}));
});
const remote=(respond,protocol="openai",extra={})=>createEmbeddingProvider(createRemoteBackend({identity,endpoint:"https://embedding.example/v1/embeddings",apiKey:"secret",protocol,authorized:true,...extra},respond));
const response=data=>new Response(JSON.stringify({model:identity.model,data}),{headers:{"Content-Type":"application/json"}});
test("remote reorders by indices and selects query/document preprocessing without leaking credentials",async()=>{
  let body,headers;const p=remote(async(_url,options)=>{body=JSON.parse(options.body);headers=options.headers;return response([{index:1,embedding:[2,0,0]},{index:0,embedding:[1,0,0]}]);},"voyage");
  const result=await p.embed({...request,inputs:["a","b"]});assert.deepEqual(result.vectors,[[1,0,0],[2,0,0]]);assert.equal(body.truncation,false);assert.equal(body.input_type,"document");assert.equal(headers.Authorization,"Bearer secret");assert.doesNotMatch(JSON.stringify(result),/secret|embedding.example|"a"/);await p.close();
});
test("malformed, partial, duplicate, mismatched model and invalid indexed API responses fail closed",async()=>{
  for(const data of [[],[{index:1,embedding:[1,0,0]}],[{index:0,embedding:[1,0,0]},{index:0,embedding:[2,0,0]}],[{embedding:[1,0,0]}],[{index:0,embedding:[1,2]}]]){
    const p=remote(async()=>response(data));assert.equal((await p.embed(request)).ok,false);await p.close();
  }
  const p=remote(async()=>new Response('{"model":"wrong","data":[{"index":0,"embedding":[1,0,0]}]}'));assert.equal((await p.embed(request)).code,"invalid-response");await p.close();
});
test("rate limits retry boundedly and respect excessive Retry-After without early retry",async()=>{
  let calls=0;const p=remote(async()=>++calls<2?new Response("secret error",{status:429,headers:{"retry-after":"0"}}):response([{index:0,embedding:[1,0,0]}]));assert.equal((await p.embed(request)).ok,true);assert.equal(calls,2);await p.close();
  calls=0;const q=remote(async()=>{calls++;return new Response("secret",{status:429,headers:{"retry-after":"30"}});});assert.deepEqual(await q.embed(request),{ok:false,code:"rate-limit"});assert.equal(calls,1);await q.close();
});
test("HTTP-date Retry-After, server retries and cancellation are bounded",async()=>{
  let calls=0;const p=remote(async()=>{calls++;return new Response("private",{status:429,headers:{"retry-after":new Date(Date.now()+60000).toUTCString()}});});
  assert.equal((await p.embed(request)).code,"rate-limit");assert.equal(calls,1);await p.close();
  calls=0;const q=remote(async()=>{calls++;return new Response("private",{status:503,headers:{"retry-after":"0"}});});assert.equal((await q.embed(request)).code,"provider");assert.equal(calls,2);await q.close();
  let cancelled=false;const r=remote(async()=>new Response(new ReadableStream({cancel(){cancelled=true;}})));
  assert.equal((await r.embed({...request,timeoutMs:5})).code,"timeout");await sleep(1);assert.equal(cancelled,true);await r.close();
});
test("query prefixes are explicit, space-bound and counted against the input ceiling",async()=>{
  let sent;const p=remote(async(_url,options)=>{sent=JSON.parse(options.body);return response([{index:0,embedding:[1,0,0]}]);},"openai",{queryPrefix:"query: ",maxInputBytes:20});
  assert.equal((await p.embed({kind:"query",inputs:["find"]})).ok,true);assert.deepEqual(sent.input,["query: find"]);
  assert.equal((await p.embed({kind:"query",inputs:["a".repeat(18)]})).code,"invalid-input");
  const q=remote(async()=>response([{index:0,embedding:[1,0,0]}]));assert.notEqual(vectorSpaceId(p.identity),vectorSpaceId(q.identity));await p.close();await q.close();
});
test("artifact setup refuses unverified candidate before any network or filesystem activation",async()=>{
  let calls=0;await assert.rejects(setupModel(codeRankCandidate,"unused",new AbortController().signal,async()=>{calls++;throw Error();}),e=>e.code==="unverified-model");assert.equal(calls,0);
});
test("artifact hashes, interrupted setup, verified reuse and retry are atomic",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"anatomy-model-test-")),raw=Buffer.from("fixture-only");
  const manifest={...codeRankCandidate,id:"fixture",status:"reviewed",compatibility:{runtime:"mock",platforms:[],verified:true},files:[{path:"model.onnx",bytes:raw.length,sha256:createHash("sha256").update(raw).digest("hex")}]};
  let calls=0;const fetcher=async()=>{calls++;return new Response(raw);};
  try{
    await assert.rejects(setupModel(manifest,directory,new AbortController().signal,async()=>new Response("bad")),e=>e.code==="unverified-model");assert.deepEqual(await readdir(directory),[]);
    const controller=new AbortController();await assert.rejects(setupModel(manifest,directory,controller.signal,async()=>{controller.abort();return new Response(raw);}));assert.deepEqual(await readdir(directory),[]);
    const first=await setupModel(manifest,directory,new AbortController().signal,fetcher);assert.equal(first.reused,false);assert.deepEqual(await readFile(path.join(first.directory,"model.onnx")),raw);
    assert.equal((await setupModel(manifest,directory,new AbortController().signal,fetcher)).reused,true);assert.equal(calls,1);
    await assert.rejects(setupModel({...manifest,files:[{...manifest.files[0],path:"../escape"}]},directory,new AbortController().signal,fetcher));
  }finally{await rm(directory,{recursive:true,force:true});}
});
test("unpublished local bundles import without network and require exact artifact integrity",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"anatomy-bundle-test-")),source=path.join(directory,"source"),cache=path.join(directory,"cache"),raw=Buffer.from("reviewed-fixture");
  const manifest={...codeRankCandidate,id:"local-fixture",status:"reviewed",compatibility:{runtime:"mock",platforms:[],verified:true},distribution:{kind:"local-build",published:false,procedure:"fixture"},files:[{path:"model.onnx",bytes:raw.length,sha256:createHash("sha256").update(raw).digest("hex")}]};
  const noNetwork=async()=>{throw Error("Local setup must not invoke network");};
  try{
    await assert.rejects(setupModel(manifest,cache,new AbortController().signal,noNetwork),e=>e.code==="missing-model");
    await mkdir(source);await writeFile(path.join(source,"model.onnx"),"bad");
    await assert.rejects(setupModel(manifest,cache,new AbortController().signal,noNetwork,source),e=>e.code==="unverified-model");
    assert.deepEqual(await readdir(cache),[]);await writeFile(path.join(source,"model.onnx"),raw);
    assert.equal((await setupModel(manifest,cache,new AbortController().signal,noNetwork,source)).reused,false);
    assert.equal((await setupModel(manifest,cache,new AbortController().signal,noNetwork)).reused,true);
  }finally{await rm(directory,{recursive:true,force:true});}
});
