import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {fork} from "node:child_process";
import {EventEmitter} from "node:events";
import {mkdir,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {createLocalBackend} from "../lib/embeddings/local.ts";
import {createEmbeddingProvider} from "../lib/embeddings/provider.ts";
import {codeRankFp32} from "../lib/embeddings/model-manifest.ts";

const options={modelDirectory:"unused-model",runtimeDirectory:"unused-runtime",threads:2,batchSize:4,manifest:codeRankFp32};
function fixture(mode="success"){
  let starts=0,terminated=0;const ports=[];
  const worker=()=>{starts++;const events=new EventEmitter();const port={on:(...args)=>events.on(...args),postMessage:message=>{
    if(mode!=="hang")queueMicrotask(()=>events.emit("message",{type:"result",id:message.id,vectors:message.inputs.map(()=>Array(768).fill(.5))}));
  },terminate:async()=>{terminated++;return 0;}};ports.push(events);
  queueMicrotask(()=>events.emit("message",mode==="fail-first"&&starts===1?{type:"failure",code:"missing-model"}:{type:"ready"}));return port;};
  const backend=createLocalBackend(options,{worker});return {backend,provider:createEmbeddingProvider(backend,{timeoutMs:500}),starts:()=>starts,terminated:()=>terminated,ports};
}
test("official FP32 policy pins CLS, raw norms, revision and cap; initialization is lazy",async()=>{
  assert.equal(codeRankFp32.identity.dimensions,768);assert.equal(codeRankFp32.identity.normalization,"none");assert.match(codeRankFp32.compatibility.runtime,/1024/);
  const f=fixture();assert.equal(f.starts(),0);assert.equal(f.backend.state(),"idle");
  assert.equal((await f.provider.embed({kind:"query",inputs:["question"]})).ok,true);assert.equal(f.starts(),1);
  assert.equal((await f.provider.embed({kind:"document",inputs:["a","b"]})).vectors.length,2);assert.equal(f.starts(),1);await f.provider.close();assert.equal(f.terminated(),1);
});
test("failed initialization reports its cause and a later call retries",async()=>{
  const f=fixture("fail-first");assert.equal((await f.provider.embed({kind:"query",inputs:["q"]})).code,"missing-model");
  assert.equal((await f.provider.embed({kind:"query",inputs:["q"]})).ok,true);assert.equal(f.starts(),2);await f.provider.close();
});
test("deadline and cancellation terminate the isolate and preserve later recovery",async()=>{
  const f=fixture("hang");assert.equal((await f.provider.embed({kind:"query",inputs:["q"],timeoutMs:5})).code,"timeout");
  assert.equal(f.terminated(),1);const controller=new AbortController();const next=f.provider.embed({kind:"query",inputs:["q"],signal:controller.signal});setTimeout(()=>controller.abort(),5);
  assert.equal((await next).code,"cancelled");assert.equal(f.terminated(),2);await f.provider.close();assert.equal(f.backend.state(),"closed");
});
test("native process exit is isolated, pending request fails and next request reinitializes",async()=>{
  const f=fixture("hang");const first=f.provider.embed({kind:"query",inputs:["q"]});await new Promise(resolve=>setTimeout(resolve,1));f.ports[0].emit("exit",1);
  assert.equal((await first).code,"provider");assert.equal(f.backend.state(),"failed");const controller=new AbortController();const second=f.provider.embed({kind:"query",inputs:["q"],signal:controller.signal});setTimeout(()=>controller.abort(),5);await second;
  assert.equal(f.starts(),2);await f.provider.close();
});
test("queue bounds and shutdown settle pending calls and refuse new work",async()=>{
  const f=fixture("hang"),a=f.provider.embed({kind:"query",inputs:["q"]});const b=f.provider.embed({kind:"query",inputs:["b"]});
  await f.provider.close();assert.equal((await a).code,"closed");assert.equal((await b).code,"closed");assert.equal((await f.provider.embed({kind:"query",inputs:["q"]})).code,"closed");
});
test("resource settings reject unsupported values before spawning",()=>{
  for(const change of [{threads:0},{threads:5},{batchSize:0},{batchSize:5},{provider:"invalid"},{deviceId:-1},{provider:"dml",batchSize:17}])assert.throws(()=>createLocalBackend({...options,...change}));
  const dml=createLocalBackend({...options,provider:"dml",deviceId:1,batchSize:16},{worker:()=>({on(){},postMessage(){},terminate:async()=>0})});
  assert.equal(dml.maxBatch,16);
});

test("providerState records execution provider and CPU fallback reason",async()=>{
  const ports=[];
  const backend=createLocalBackend({...options,provider:"dml",deviceId:1,batchSize:8},{worker:()=>{
    const handlers={};
    const port={on:(e,h)=>handlers[e]=h,postMessage:m=>{if(m.type==="embed")queueMicrotask(()=>handlers.message?.({type:"result",id:m.id,vectors:[Array(768).fill(.25)]}));},terminate:async()=>0};
    ports.push({port,emit:(e,v)=>handlers[e]?.(v)});
    queueMicrotask(()=>handlers.message?.({type:"ready",executionProvider:"cpu",fallbackReason:"dml-unavailable"}));
    return port;
  }});
  await backend.embed("query",["hello"],new AbortController().signal);
  assert.deepEqual(backend.providerState(),{executionProvider:"cpu",fallbackReason:"dml-unavailable"});
  await backend.close();
});

test("profiling diagnostics admit only finite nonnegative numeric fields",async()=>{
  const f=fixture("hang"),call=f.provider.embed({kind:"query",inputs:["q"]});await new Promise(resolve=>setTimeout(resolve,1));
  f.ports[0].emit("message",{type:"result",id:1,vectors:[Array(768).fill(.5)],metrics:{tokenizationMs:2,executionMs:3,modelTokens:12,paddedTokens:14,collectionMs:Infinity,rssBytes:-1,source:"private source",credentials:"secret",initializationMs:"secret"}});
  assert.equal((await call).ok,true);const m=f.backend.diagnostics();assert.equal(m.executionMs,3);assert.equal(m.tokenizationMs,2);assert.equal(m.modelTokens,12);assert.equal(m.paddedTokens,14);assert.ok(m.roundTripMs>=0);for(const key of ["source","credentials","collectionMs","rssBytes","initializationMs"])assert.equal(m[key],undefined);await f.provider.close();
});
test("CPU fallback enforces sub-batch limit <= 4 for GPU batch sizes 8 and 16 while preserving output order",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"anatomy-dml-fallback-"));
  try{
    const modelDir=path.join(dir,"model"),runtimeDir=path.join(dir,"runtime");
    await mkdir(modelDir,{recursive:true});
    await mkdir(path.join(runtimeDir,"node_modules/@huggingface/tokenizers/dist"),{recursive:true});
    await mkdir(path.join(runtimeDir,"node_modules/onnxruntime-node"),{recursive:true});
    const modelFiles={"model.onnx":"fake-onnx","tokenizer.json":"{}","tokenizer_config.json":"{}"};
    const manifestFiles=[];
    for(const [name,body] of Object.entries(modelFiles)){
      await writeFile(path.join(modelDir,name),body,"utf8");
      manifestFiles.push({path:name,bytes:Buffer.byteLength(body),sha256:createHash("sha256").update(body).digest("hex")});
    }
    const manifest={status:"reviewed",compatibility:{verified:true},files:manifestFiles};
    await writeFile(path.join(runtimeDir,"package.json"),JSON.stringify({name:"rt",private:true}));
    await writeFile(path.join(runtimeDir,"node_modules/@huggingface/tokenizers/package.json"),JSON.stringify({name:"@huggingface/tokenizers",version:"0.2.0",main:"dist/index.js"}));
    await writeFile(path.join(runtimeDir,"node_modules/@huggingface/tokenizers/dist/index.js"),"exports.Tokenizer=class{encode(t){const n=Number(t.split(':')[1]);return {ids:[101,1000+n,102]};}};");
    await writeFile(path.join(runtimeDir,"node_modules/onnxruntime-node/package.json"),JSON.stringify({name:"onnxruntime-node",version:"1.23.2",main:"index.js"}));
    await writeFile(path.join(runtimeDir,"node_modules/onnxruntime-node/index.js"),`
      exports.env={versions:{node:"1.23.2"}};
      exports.listSupportedBackends=()=>[{name:"dml"},{name:"cpu"}];
      exports.Tensor=class{constructor(type,data,dims){this.type=type;this.data=data;this.dims=dims;}};
      exports.InferenceSession={create:async(_p,opts)=>{
        if(opts.executionProviders.some(e=>e==="dml"||e?.name==="dml"))throw new Error("no-dml");
        return {
          inputNames:["input_ids","attention_mask","token_type_ids"],
          outputNames:["embeddings"],
          run:async(feeds)=>{
            const [rows,width]=feeds.input_ids.dims;
            if(rows>4)throw new Error("cpu-batch-exceeded-4:"+rows);
            const data=new Float32Array(rows*768);
            for(let r=0;r<rows;r++){
              const tok=Number(feeds.input_ids.data[r*width+1])-1000;
              data[r*768]=tok+1;
            }
            return {embeddings:{type:"float32",dims:[rows,768],data,dispose(){}}};
          }
        };
      }};
    `);
    for(const batchSize of [8,16]){
      const child=fork(path.resolve("lib/embeddings/local-worker.mjs"),[],{stdio:["ignore","pipe","pipe","ipc"]});
      try{
        const ready=await new Promise((resolve,reject)=>{
          child.once("message",msg=>msg.type==="ready"?resolve(msg):reject(new Error(msg.code||"init-failed")));
          child.once("error",reject);
          child.send({type:"initialize",data:{manifest,modelDirectory:modelDir,runtimeDirectory:runtimeDir,threads:1,batchSize,provider:"dml",deviceId:0}});
        });
        assert.equal(ready.executionProvider,"cpu");
        assert.ok(["dml-unavailable","dml-unsupported-platform"].includes(ready.fallbackReason));
        const inputs=Array.from({length:batchSize},(_,i)=>`item:${i}`);
        const res=await new Promise((resolve,reject)=>{
          child.once("message",msg=>msg.type==="result"?resolve(msg):reject(new Error(msg.code||"embed-failed")));
          child.send({type:"embed",id:1,kind:"document",inputs});
        });
        assert.equal(res.vectors.length,batchSize);
        res.vectors.forEach((v,i)=>assert.equal(v[0],i+1));
      }finally{
        child.kill();
      }
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
