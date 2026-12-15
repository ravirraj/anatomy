import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import net from "node:net";
import path from "node:path";
import {createLocalBackend} from "../lib/embeddings/local.ts";
import {createEmbeddingProvider} from "../lib/embeddings/provider.ts";
import {codeRankFp32} from "../lib/embeddings/model-manifest.ts";

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=="true"||!process.env.EMBEDDING_EXPORT_DIR)throw Error("Explicit local acceptance and verified model directory required");
const reserve=net.createServer();await new Promise((resolve,reject)=>{reserve.once("error",reject);reserve.listen(0,"127.0.0.1",resolve);});
const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
const require=createRequire(path.resolve("package.json"));
const server=spawn(process.execPath,[require.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{stdio:"ignore",env:{...process.env,EMBEDDING_MODE:"disabled"}});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const route=process.env.EMBEDDING_IMPACT_ROUTE??"/favicon.ico";
if(!route.startsWith("/")||route.startsWith("//"))throw Error("Use a local application route");
const url=`http://127.0.0.1:${port}${route}`;
let lastStatus=null;
const request=async()=>{const start=performance.now(),response=await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(2000)});lastStatus=response.status;assert.equal(response.status,200);await response.arrayBuffer();return performance.now()-start;};
const summarize=values=>{const sorted=[...values].sort((a,b)=>a-b);return {samples:values.length,p50Ms:sorted[Math.floor(sorted.length*.5)],p95Ms:sorted[Math.floor(sorted.length*.95)]};};
const measure=async()=>{const values=[];for(let i=0;i<30;i++)values.push(await request());return summarize(values);};
const backend=createLocalBackend({modelDirectory:process.env.EMBEDDING_EXPORT_DIR,runtimeDirectory:process.env.EMBEDDING_RUNTIME_DIR??"tools/embeddings/runtime",threads:2,batchSize:4,manifest:codeRankFp32});
const provider=createEmbeddingProvider(backend,{timeoutMs:120000});let running=false,load;
try{
  let ready=false,attempts=0,lastFailure=null;const readinessStart=performance.now();while(performance.now()-readinessStart<15000){try{attempts++;await request();ready=true;break;}catch(error){lastFailure=error.name;await sleep(100);}}
  if(!ready)console.log(JSON.stringify({liveApplication:true,route,ready:false,attempts,lastStatus,lastFailure,inferenceStarted:false}));
  assert.equal(ready,true,"production server readiness");for(let i=0;i<5;i++)await request();
  const before=await measure();assert.equal((await provider.embed({kind:"query",inputs:["Find source integrity validation"]})).ok,true);
  running=true;let completed=0;
  load=(async()=>{while(running){const result=await provider.embed({kind:"document",inputs:Array(4).fill("value ".repeat(1022))});assert.equal(result.ok,true);completed++;}})();
  await sleep(100);const during=await measure();running=false;await load;await provider.close();const after=await measure();
  console.log(JSON.stringify({liveApplication:true,route,authenticatedQaMeasured:false,before,duringInference:during,after,inferenceBatches:completed,threads:2,batchSize:4,tokens:1024}));
}finally{running=false;await load?.catch(()=>{});await provider.close();server.kill();await new Promise(resolve=>{if(server.exitCode!==null||server.signalCode!==null)resolve();else server.once("exit",resolve);});}
