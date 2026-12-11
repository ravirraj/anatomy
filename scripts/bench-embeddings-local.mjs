import assert from "node:assert/strict";
import { createLocalBackend } from "../lib/embeddings/local.ts";
import { createEmbeddingProvider } from "../lib/embeddings/provider.ts";
import { codeRankFp32 } from "../lib/embeddings/model-manifest.ts";

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=="true"||!process.env.EMBEDDING_EXPORT_DIR)throw Error("Explicit local acceptance and model export directory required");
const quantile=(v,p)=>[...v].sort((a,b)=>a-b)[Math.min(v.length-1,Math.ceil(v.length*p)-1)];
for(const threads of [1,2])for(const batchSize of [1,2,4]){
  const before=process.memoryUsage().rss,backend=createLocalBackend({modelDirectory:process.env.EMBEDDING_EXPORT_DIR,runtimeDirectory:process.env.EMBEDDING_RUNTIME_DIR??"tools/embeddings/runtime",threads,batchSize,manifest:codeRankFp32}),provider=createEmbeddingProvider(backend,{timeoutMs:120000});
  let maxEventLoopDelayMs=0,lastTick=performance.now();const timer=setInterval(()=>{const now=performance.now();maxEventLoopDelayMs=Math.max(maxEventLoopDelayMs,now-lastTick-10);lastTick=now;},10);
  const start=performance.now();let coldMs,queryLatencies=[],documents=[];
  try{
    const cold=await provider.embed({kind:"query",inputs:["Where is source integrity validated?"]});assert.equal(cold.ok,true);coldMs=performance.now()-start;
    const idle=backend.diagnostics();
    for(let i=0;i<20;i++){const at=performance.now();const q=await provider.embed({kind:"query",inputs:["How are repository source hashes verified?"]});assert.equal(q.ok,true);queryLatencies.push(performance.now()-at);}
    for(const tokens of [128,256,512,1024]){
      const latencies=[];for(let sample=0;sample<3;sample++){const at=performance.now();const result=await provider.embed({kind:"document",inputs:Array(batchSize).fill("value ".repeat(tokens-2))});assert.equal(result.ok,true);latencies.push(performance.now()-at);}
      const median=quantile(latencies,.5);documents.push({tokens,batchSize,medianMs:median,documentsPerSecond:1000*batchSize/median});
    }
    const final=backend.diagnostics(),elapsed=performance.now()-start;
    await provider.close();await new Promise(resolve=>setTimeout(resolve,20));
    console.log(JSON.stringify({live:true,threads,batchSize,coldRequestMs:coldMs,initializationMs:idle.initializationMs,idleChildRssBytes:idle.rssBytes,peakChildRssKb:final.peakRssKb,queryP50Ms:quantile(queryLatencies,.5),queryP95Ms:quantile(queryLatencies,.95),documents,parentRssBefore:before,parentRssAfterShutdown:process.memoryUsage().rss,maxEventLoopDelayMs,childCpuPercentOfOneCore:100*((final.cpuUserMicros??0)+(final.cpuSystemMicros??0))/1000/elapsed,elapsedMs:elapsed,closed:backend.state()==="closed"}));
  }finally{clearInterval(timer);await provider.close();}
}
