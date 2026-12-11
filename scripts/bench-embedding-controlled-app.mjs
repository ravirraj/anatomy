import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import path from 'node:path';
import {createLocalBackend} from '../lib/embeddings/local.ts';
import {createEmbeddingProvider} from '../lib/embeddings/provider.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';
import {selectCorpus,readJson} from './embedding-evaluation.mjs';
if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local acceptance required');
const config=readJson(process.argv[2]),profile=config.corpora.find(c=>c.id==='anatomy'),corpus=selectCorpus(readJson(path.join(profile.directory,'chunks.json')),profile),lexical=await lexicalEvaluator(readJson(path.join(profile.directory,'analysis.json')),corpus);
const server=createServer(async(req,res)=>{try{if(req.url==='/static'){res.end('ready');return;}const result=await lexical.retrieve('How is stored source content verified?');res.setHeader('content-type','application/json');res.end(JSON.stringify({windows:result.length}));}catch{res.statusCode=500;res.end('controlled retrieval failed');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}`;
const summarize=values=>{const sorted=[...values].sort((a,b)=>a-b);return {samples:sorted.length,p50Ms:sorted[Math.floor(sorted.length*.5)],p95Ms:sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*.95)-1)]};};
const measure=async()=>{const routes={};for(const route of ['/static','/representative']){const values=[];for(let i=0;i<30;i++){const at=performance.now(),r=await fetch(base+route,{signal:AbortSignal.timeout(10000)});assert.equal(r.status,200);await r.text();values.push(performance.now()-at);}routes[route]=summarize(values);}return routes;};
const threads=Number(process.env.EMBEDDING_IMPACT_THREADS??2),batchSize=Number(process.env.EMBEDDING_IMPACT_BATCH??2);
const backend=createLocalBackend({modelDirectory:process.env.EMBEDDING_EXPORT_DIR,runtimeDirectory:path.resolve('tools/embeddings/runtime'),threads,batchSize,manifest:codeRankFp32}),provider=createEmbeddingProvider(backend,{timeoutMs:30000});
let running=false,load,queries,report;const histogram=monitorEventLoopDelay({resolution:10});
try{
 await measure();const before=await measure();assert.equal((await provider.embed({kind:'query',inputs:['Find source verification']})).ok,true);
 let batches=0;running=true;histogram.enable();const cpu=process.cpuUsage(),start=performance.now();
 load=(async()=>{while(running){const r=await provider.embed({kind:'document',inputs:Array(batchSize).fill('value '.repeat(510))});assert.equal(r.ok,true);batches++;}})();
 queries=(async()=>{const values=[];for(let i=0;i<12;i++){const at=performance.now(),r=await provider.embed({kind:'query',inputs:['Find source verification']});assert.equal(r.ok,true);values.push(performance.now()-at);}return summarize(values);})();
 const during=await measure(),interactiveQueries=await queries;running=false;await load;const duringMs=performance.now()-start,used=process.cpuUsage(cpu),resources=backend.diagnostics();histogram.disable();const after=await measure();
 const controller=new AbortController(),interrupted=provider.embed({kind:'document',inputs:Array(batchSize).fill('value '.repeat(1022)),signal:controller.signal});const cancelAt=performance.now();setTimeout(()=>controller.abort(),25);assert.equal((await interrupted).code,'cancelled');const cancellationMs=performance.now()-cancelAt;assert.equal((await provider.embed({kind:'query',inputs:['Find source verification']})).ok,true);
 report={controlled:true,actualNextSsr:false,liveAuthenticatedQa:false,actualLexicalRetrieval:true,mockedDatabase:true,threads,batchSize,before,during,after,batches,duringMs,interactiveQueries,eventLoopP95Ms:histogram.percentile(95)/1e6,eventLoopMaxMs:histogram.max/1e6,parentCpuMs:(used.user+used.system)/1000,parentRssBytes:process.memoryUsage().rss,resources,cancellationMs,recovery:true};
}finally{running=false;await load?.catch(()=>{});await queries?.catch(()=>{});await provider.close();await new Promise(resolve=>server.close(resolve));lexical.close();}
console.log(JSON.stringify(report));
