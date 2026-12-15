import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {qaHarness} from './qa-performance-harness.mjs';
import {installEvaluationCorpus} from './embedding-lexical-evaluation.mjs';
import {selectCorpus,verifyEvaluationCorpus,cosine,readJson} from './embedding-evaluation.mjs';
import {digest} from '../lib/embeddings/chunks.ts';

const job=readJson(process.argv[2]),freeze=readJson(job.freezeFile),output=process.argv[3];
const sha=text=>createHash('sha256').update(text).digest('hex');
const check=()=>{for(const [file,hash]of Object.entries({...freeze.hashes,...freeze.instrumentationHashes}))assert.equal(sha(readFileSync(path.resolve(job.root,file))),hash,'Frozen production/evaluation source changed');};
check();assert.equal(process.env.STAGE3D_LIVE_GENERATION,'free-tier-authorized');
const p=job.profile,corpus=selectCorpus(readJson(path.join(p.directory,'chunks.json')),p),envelope=readJson(path.join(p.directory,'analysis.json'));
verifyEvaluationCorpus(corpus,envelope);assert.equal(digest(corpus.map(c=>[c.path,c.contentHash,c.extent.startByte,c.extent.endByte])),p.sourceDigest);
const pool=readJson(path.join(job.dataDirectory,'vectors.json'));assert.equal(pool.spaceId,freeze.embeddingSpace);
const rankStarted=performance.now(),query=pool.entries[digest(['query',job.question.q])]?.vector;assert(query);
const ranked=corpus.filter(c=>c.text.trim()).map(chunk=>({chunk,score:cosine(pool.entries[digest(['document',chunk.text])].vector,query)})).sort((a,b)=>b.score-a.score||(a.chunk.id<b.chunk.id?-1:1)).slice(0,40).map(d=>d.chunk);
const cachedRankingMs=performance.now()-rankStarted;
process.env.EMBEDDING_QUERY_ENABLED=job.mode==='hybrid'?'true':'false';
const h=await qaHarness(job.root,{strictEdgeFocus:true,generation:'configured',cachedSemanticTransport:true});
// Install app/auth boundaries before loading any publication-dependent modules.
const {sourceMap}=await h.importModule('scripts/hybrid-quality-scoring.mjs');
const {sliceLines}=await h.importModule('lib/content/read.ts');
const sources=sourceMap(corpus);
const {fileId}=installEvaluationCorpus(h,envelope,corpus,{revision:p.revision,includeSemantics:true});
h.state.semanticRequest=(original,db,pin,question,options)=>{
 const actual=original(db,pin,question,options);let pending;
 return {...actual,discover:()=>pending??=Promise.resolve({status:'ready',candidates:ranked.map(c=>({unit_id:digest(['evaluation-unit',c.id]),chunk_id:c.id,file_id:fileId(c.path),path:c.path,content_hash:c.contentHash,start_byte:c.extent.startByte,end_byte:c.extent.endByte,distance:0,metadata:{extent:c.extent,coordinates:c.coordinates,declaration:c.declaration,scope:{...c.scope,organizationId:pin.organizationId,analysisId:pin.analysisId,publicationId:pin.publicationId,revision:pin.revision}}}))})};
};
const client=await h.importModule('lib/ai/client.ts'),tasks=await h.importModule('lib/ai/tasks.ts');
assert.equal(client.MODELS.question,freeze.generation.model);const endpoint=new URL(client.resolveBaseUrl());assert.equal(endpoint.hostname,freeze.generation.providerHost);assert.equal(endpoint.pathname,freeze.generation.endpointPath);
const originalFetch=globalThis.fetch,requests=[],telemetry=[],events=[],deltas=[];let actualTransmissions=0;
const removeTelemetry=tasks.onTaskTelemetry(usage=>telemetry.push(usage));
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
 assert.equal(url.hostname,endpoint.hostname,'Evaluation forbids additional external hosts');
 assert(actualTransmissions<(job.allowGeneration?1:0),'Provider-call cap reached or deterministic control fell back');
 const body=typeof init?.body==='string'?JSON.parse(init.body):null;assert(body?.messages,'Exact generation payload must be observable');
 assert.equal(body.model,freeze.generation.model);actualTransmissions++;
 // Headers and credentials are never read, copied to artifacts or logged.
 const request={model:body.model,messages:body.messages,parameters:Object.fromEntries(Object.entries(body).filter(([k])=>k!=='messages')),sentAt:new Date().toISOString()};requests.push(request);
 const started=performance.now(),response=await originalFetch(input,init);request.responseHeadersMs=performance.now()-started;request.status=response.status;
 return response;
};
const report={questionId:job.question.id,question:job.question.q,mode:job.mode,repeat:job.repeat??false,snapshot:{repository:p.repository,revision:p.revision,sourceDigest:p.sourceDigest,files:p.files,chunks:p.chunks,publication:{kind:'mock-managed',analysisId:'analysis-a',publicationId:h.state.publication,revision:p.revision}},capabilities:{actualGenerationAPI:true,authenticatedApplication:false,actualPostgres:false,authTransport:'mock',dbTransport:'mock',semanticTransport:job.mode==='hybrid'?'cached exact top40 with production admission':'disabled',liveQueryEmbeddingCalls:0,liveVectorSearchCalls:0},model:freeze.generation,requests,telemetry,cachedRankingMs,sourceErrors:[],startedAt:new Date().toISOString(),memoryBefore:process.memoryUsage().rss};
try {
 const run=await h.ask(job.question.q,{onDelta:text=>deltas.push(text),onRetrievalTrace:event=>events.push(event)});
 report.metrics={...run.stages,mockDbQueries:run.queries,byTable:run.counts,requestMs:run.ms,actualGenerationRequests:actualTransmissions};
 report.outcome=run.result.ok?run.result:{ok:false,error:'Request failed; raw error omitted to protect credentials',failedAt:run.stages?.failedAt};
 report.provisionalBody=deltas.join('');
 const final=events.findLast(e=>e.stage==='coverage-final')??events.findLast(e=>e.stage==='final');
 const windows=(final?.candidates??[]).filter(c=>c.startLine>0).map(w=>({...w,totalLines:sources.get(w.path).starts.length,text:sliceLines(sources.get(w.path).raw.toString('utf8'),w.startLine,w.endLine)}));
 report.finalSourceWindows=windows;
 for(const w of windows)if(w.text===null)report.sourceErrors.push({path:w.path,startLine:w.startLine,endLine:w.endLine});
 report.events=events;report.evidenceLabelsNotProvidedToService=true;
 // No relevance labels are present in a worker job. Scoring is separate.
 report.rawSemantic=ranked.map(c=>({chunkId:c.id,path:c.path,extent:c.extent}));
 report.promptHashes=requests.map(r=>r.messages.map(m=>({role:m.role,sha256:sha(m.content)})));
 report.cached=run.result.ok?run.result.cached:null;
 report.providerFailure=requests.some(r=>r.status>=400);
 report.generationUsage=telemetry.length?telemetry:null;
 report.usageAvailability=telemetry.length?'production telemetry':'streaming path does not expose usage telemetry; not estimated as actual';
 check();
}catch(error){report.harnessFailure=error?.name??'Error';report.failure='Evaluation stopped; raw exception omitted';}
finally{
 report.memoryAfter=process.memoryUsage().rss;report.peakRssKilobytes=process.resourceUsage().maxRSS;report.actualGenerationRequests=actualTransmissions;
  report.capabilities.actualGenerationAPI=actualTransmissions>0;
 globalThis.fetch=originalFetch;removeTelemetry();h.close();report.finishedAt=new Date().toISOString();writeFileSync(output,JSON.stringify(report,null,2));
}
console.log(JSON.stringify({questionId:job.question.id,mode:job.mode,actualGenerationRequests:actualTransmissions,ok:report.outcome?.ok??false,providerFailure:report.providerFailure??false,harnessFailure:report.harnessFailure??null}));
if(report.harnessFailure)process.exitCode=1;
