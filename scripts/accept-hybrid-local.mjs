import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {isolatedDatabase} from './embedding-db-test-support.mjs';
import {publishSealed} from './semantic-index-db-fixture.mjs';
import {hybridDbClient} from './hybrid-db-client.mjs';
import {SemanticIndexStore} from '../lib/embeddings/persistence.ts';
import {executeIndexJob} from '../lib/embeddings/indexer.ts';
import {configuredEmbeddingProvider} from '../lib/embeddings/config.ts';
import {createSemanticRequest} from '../lib/embeddings/query.ts';
import {queryEmbeddingProvider,closeQueryEmbeddingOwner} from '../lib/embeddings/query-owner.ts';
import {retrieveWithCoverageLoop} from '../lib/ai/retrieval-loop.ts';
import {pinQuestionPublication} from '../lib/analysis/question-publication.ts';
import {buildConceptIndexForAnalysis} from '../lib/ai/concepts/loader.ts';
import {createRetrievalSource} from '../lib/ai/retrieval-source.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {scoreCandidates,summarizeScores} from './embedding-evaluation.mjs';
import {sliceLines} from '../lib/content/read.ts';
import {formatRetrievedContext} from '../lib/ai/retrieval.ts';

if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local model/isolated DB acceptance required');
const directory=path.resolve(process.argv[2]),output=process.argv[3];assert(output);
const coveragePasses=process.argv.includes('--coverage-loop')?3:0;
Object.assign(process.env,{EMBEDDING_MODE:'local',EMBEDDING_QUERY_ENABLED:'true',EMBEDDING_QUERY_TOPOLOGY:'single-host-shared-lock',EMBEDDING_QUERY_MODULE:path.resolve('lib/embeddings/config.ts')});
process.env.EMBEDDING_RESOURCE_LOCK=path.resolve('.cache/anatomy-embeddings/inference.lock');
const {Tokenizer}=createRequire(path.resolve('tools/embeddings/runtime/package.json'))('@huggingface/tokenizers');
const model=path.join('.cache/anatomy-embeddings',codeRankFp32.id+'-'+codeRankFp32.revision);
const tokenizer=new Tokenizer(JSON.parse(await readFile(path.join(model,'tokenizer.json'))),JSON.parse(await readFile(path.join(model,'tokenizer_config.json'))));
const admin=await isolatedDatabase(),worker=await isolatedDatabase(),caller=await isolatedDatabase();
const org='org_stage3c_'+randomUUID(),project=randomUUID(),analysis=randomUUID(),store=new SemanticIndexStore(worker);
const report={actualPostgres:true,actualOfficialFp32:true,transport:'test SQL adapter under authenticated RLS; hosted PostgREST/Clerk untested',coveragePasses,scoring:'actual final served windows; no second selection; source-coordinate assertions and explicit total-budget failures',budgetViolations:[],runs:[],indexing:[]};
const counts={};const db=hybridDbClient(caller,counts);
const backfill={writer:hybridDbClient(admin),cache:null};
const tokenCount=t=>tokenizer.encode(t).ids.length;
function resources(){
  if(process.platform!=='win32')return {parentRssBytes:process.memoryUsage().rss,nativeProcesses:'not measured on this platform'};
  const command=`@(Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${process.pid}' | Where-Object Name -eq 'node.exe' | ForEach-Object { $taskProcess=Get-Process -Id $_.ProcessId; @{pid=$taskProcess.Id;rssBytes=$taskProcess.WorkingSet64;peakRssBytes=$taskProcess.PeakWorkingSet64} }) | ConvertTo-Json -Compress`;
  const children=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true})||'[]');
  return {parentRssBytes:process.memoryUsage().rss,nativeProcesses:Array.isArray(children)?children:[children]};
}
const questions=JSON.parse(await readFile('scripts/fixtures/embedding-generalization.json')).corpora.find(c=>c.id==='p-limit').questions;
async function index(name){
  await closeQueryEmbeddingOwner();
  const p=await publishSealed(admin,{organizationId:org,analysisId:analysis,directory,revision:'stage3c-'+name});
  const provider=configuredEmbeddingProvider();
  try {
    await store.enqueue(org,analysis,provider.identity,'local');
    assert(await store.acquireExecutor());
    const job=await store.claim(provider.identity,'local');assert(job);
    let probed=false;
    const stats=await executeIndexJob(store,job,provider,{tokenCount,batchSize:2,betweenBatches:async()=>{
      if(probed||name!=='initial')return;probed=true;
      const queryProvider=await queryEmbeddingProvider();assert(queryProvider);
      const at=performance.now(),blocked=await queryProvider.embed({kind:'query',inputs:['Locate queued work'],timeoutMs:4000});
      assert.equal(blocked.ok,false);assert.equal(blocked.code,'queue-full');
      report.contention={outcome:blocked.code,milliseconds:performance.now()-at,secondNativeSessionAdmitted:false};
      report.indexingResources=resources();
      await closeQueryEmbeddingOwner();
    }});report.indexing.push({name,...stats});
    return p;
  } finally {await provider.close();await store.releaseExecutor();}
}
try {
  await admin.query('insert into public.organizations(id) values($1)',[org]);
  await admin.query('insert into public.projects(id,organization_id,repo_owner,repo_name) values($1,$2,$3,$4)',[project,org,'sindresorhus','p-limit']);
  await admin.query('insert into public.analyses(id,organization_id,project_id) values($1,$2,$3)',[analysis,org,project]);
  await worker.query('set role anatomy_embedding_worker');
  await caller.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'stage3c-caller',org_id:org})]);
  await caller.query('set role authenticated');
  await index('initial');
  const pin=await pinQuestionPublication(db,analysis),conceptIndex=await buildConceptIndexForAnalysis(createRetrievalSource(db,analysis,{publication:pin},{}));
  for(const q of questions){
    const modes={};
    for(const enabled of [false,true]){
      const metrics={};const semantic=enabled?createSemanticRequest(db,pin,q.q,{provider:queryEmbeddingProvider,assertCaller:async()=>{},backfill,metric:(k,v)=>{metrics[k]=(metrics[k]??0)+v;}}):undefined;
      const at=performance.now();
      const result=await retrieveWithCoverageLoop(db,analysis,q.q,{maxPasses:coveragePasses,conceptIndex,maxCharacters:8192,maxTokens:2730,maxFiles:10},{publication:pin,semantic,backfill});
      const candidates=[];
      for(const w of result.result.windows){
        const raw=Buffer.from(await readFile(path.join(directory,w.path))),starts=[0];for(let i=0;i<raw.length;i++)if(raw[i]===10)starts.push(i+1);
        assert.equal(w.text,sliceLines(raw.toString('utf8'),w.startLine,w.endLine));
        const startByte=starts[w.startLine-1],endByte=starts[w.endLine]??raw.length;
        candidates.push({id:w.path+':'+startByte,occurrences:[{path:w.path,text:raw.subarray(startByte,endByte).toString(),extent:{startByte,endByte}}]});
      }
      const renderedCharacters=formatRetrievedContext(result.result).length;
      if(renderedCharacters>8192||result.result.totalTokens>2730)report.budgetViolations.push({questionId:q.id,mode:enabled?'hybrid':'lexical',renderedCharacters,characterLimit:8192,estimatedTokens:result.result.totalTokens,tokenLimit:2730,ledgerCharacters:result.result.renderedCharacters,packagingCharacters:result.result.packaging?.length??0});
      modes[enabled?'hybrid':'lexical']={...scoreCandidates(q,candidates,{candidateLimit:Number.MAX_SAFE_INTEGER,evidenceBytes:Infinity}),renderedCharacters,estimatedTokens:result.result.totalTokens,latencyMs:performance.now()-at,metrics,files:result.result.files.map(f=>f.path)};
      if(enabled){const discovery=await semantic.discover();assert.equal(discovery.status,'ready');assert.equal(metrics.queryEmbeddingCalls,1);assert.equal(metrics.semanticSearchCalls,1);assert(result.result.windows.length>0,'Actual semantic source admission required');}
    }
    report.runs.push({id:q.id,split:q.split,...modes});
  }
  report.scores=Object.fromEntries(['lexical','hybrid'].map(mode=>[mode,summarizeScores(report.runs.map(r=>r[mode]))]));
  report.queryResources=resources();assert.equal(report.queryResources.nativeProcesses.length,1);
  const concurrent=await Promise.all(['queue admission','query ownership','bounded processing','query lifecycle'].map(async input=>{
    const provider=await queryEmbeddingProvider();return provider.embed({kind:'query',inputs:[input],timeoutMs:4000});
  }));assert(concurrent.every(r=>r.ok));report.concurrentQueries=concurrent.length;
  const cancel=new AbortController();
  const cancelled=createSemanticRequest(db,pin,'How does pending work resume?',{provider:queryEmbeddingProvider,assertCaller:async()=>{},signal:cancel.signal});
  const cancellation=cancelled.discover();setTimeout(()=>cancel.abort(),10);await assert.rejects(cancellation);
  const recoveryAt=performance.now(),recovered=await createSemanticRequest(db,pin,'How does pending work resume?',{provider:queryEmbeddingProvider,assertCaller:async()=>{}}).discover();
  assert.equal(recovered.status,'ready');report.actualCancellationRecoveryMs=performance.now()-recoveryAt;
  const traversals=[];
  await retrieveWithCoverageLoop(db,analysis,'How is queued work started?',{seedLimit:1,maxPasses:0,conceptIndex},{publication:pin,backfill,
    semantic:createSemanticRequest(db,pin,'How is queued work started?',{provider:queryEmbeddingProvider,assertCaller:async()=>{},backfill}),
    observer:{onActivity:event=>{if(event.type==='traversal')traversals.push(event);}}});
  assert(traversals.length>0,'Actual graph expansion must consume fused seeds');report.actualGraphTraversals=traversals;
  await index('identical');assert.equal(report.indexing.at(-1).embedded,0);
  const stale=createSemanticRequest(db,pin,'Where is a concurrency limiter constructed?',{provider:queryEmbeddingProvider,assertCaller:async()=>{}});
  await assert.rejects(stale.discover());report.publicationTurnoverRejected=true;
  const fresh=await pinQuestionPublication(db,analysis);
  const ready=await createSemanticRequest(db,fresh,'Where is a concurrency limiter constructed?',{provider:queryEmbeddingProvider,assertCaller:async()=>{}}).discover();assert.equal(ready.status,'ready');
  report.counts=counts;
  await writeFile(output,JSON.stringify(report,null,2));console.log(JSON.stringify({indexing:report.indexing,scores:report.scores,publicationTurnoverRejected:true}));
  assert.equal(report.budgetViolations.length,0,'Actual final evidence must fit the total budget; see saved budgetViolations');
} finally {
  await closeQueryEmbeddingOwner();await admin.query('delete from public.organizations where id=$1',[org]);
  await Promise.all([admin.end(),worker.end(),caller.end()]);
}
