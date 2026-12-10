import { configuredEmbeddingProvider } from "../lib/embeddings/config.ts";

// Not part of tests/build/startup. Only built-in public synthetic input is sent.
if(process.env.EMBEDDING_LIVE_ACCEPTANCE!=="true"){
  console.error("Set EMBEDDING_LIVE_ACCEPTANCE=true and explicitly configure a provider. No live embedding was run.");process.exitCode=1;
}else{
  let provider;
  try{
    const start=performance.now(),before=process.memoryUsage(),cpu=process.cpuUsage();
    provider=configuredEmbeddingProvider();
    const configuredMs=performance.now()-start,queryStart=performance.now();
    const query=await provider.embed({kind:"query",inputs:["Find a function that adds two numbers"]});
    if(!query.ok)throw Error(query.code);
    const queryMs=performance.now()-queryStart,batchStart=performance.now();
    const documents=await provider.embed({kind:"document",inputs:["function add(a, b) { return a + b; }","function subtract(a, b) { return a - b; }"]});
    if(!documents.ok)throw Error(documents.code);
    const cpuUsed=process.cpuUsage(cpu);
    console.log(JSON.stringify({live:true,spaceId:query.spaceId,configuredMs,queryMs,batchMs:performance.now()-batchStart,cpuMs:(cpuUsed.user+cpuUsed.system)/1000,rssBefore:before.rss,rssAfter:process.memoryUsage().rss,peakRssKb:process.resourceUsage().maxRSS,qualityEvaluated:false}));
  }catch{console.error("Live embedding acceptance failed. Check configured mode, model approval and provider credentials. No inference benchmark is claimed.");process.exitCode=1;}
  finally{await provider?.close();}
}
