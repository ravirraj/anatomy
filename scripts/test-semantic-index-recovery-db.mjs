import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {isolatedDatabase} from './embedding-db-test-support.mjs';
import {publishSealed} from './semantic-index-db-fixture.mjs';
import {SemanticIndexStore} from '../lib/embeddings/persistence.ts';
import {createEmbeddingProvider,EmbeddingError} from '../lib/embeddings/provider.ts';
import {executeIndexJob} from '../lib/embeddings/indexer.ts';

const admin=await isolatedDatabase(),db=await isolatedDatabase(),store=new SemanticIndexStore(db);
const org='org_stage3b_recovery_'+randomUUID(),project=randomUUID(),analysis=randomUUID();
const directory=await mkdtemp(path.join(tmpdir(),'anatomy-semantic-recovery-'));
const identity={model:'recovery-test',revision:'1',dimensions:3,tokenizer:'bytes',preprocessing:'raw',pooling:'test',normalization:'none',artifact:'test'};
let mode='blocked',aborted=false,started;
const entered=new Promise(resolve=>{started=resolve;});
const provider=createEmbeddingProvider({identity,maxBatch:2,maxInputBytes:4096,embed:async(_kind,texts,signal)=>{
  if(mode==='blocked')return new Promise((_,reject)=>{started();signal.addEventListener('abort',()=>{aborted=true;reject(new EmbeddingError('cancelled'));},{once:true});});
  if(mode!=='success')throw new EmbeddingError(mode);
  return texts.map(()=>[1,2,3]);
}});
let passed=0;
const check=async(name,body)=>{await body();passed++;console.log('PASS recovery DB '+name);};
const execute=(job,extra={})=>executeIndexJob(store,job,provider,{tokenCount:t=>2+Buffer.byteLength(t),...extra});
const claim=()=>store.claim(identity,'api');
try {
  await admin.query('insert into public.organizations(id) values($1)',[org]);
  await admin.query('insert into public.projects(id,organization_id,repo_owner,repo_name) values($1,$2,$3,$4)',[project,org,'test','recovery']);
  await admin.query('insert into public.analyses(id,organization_id,project_id) values($1,$2,$3)',[analysis,org,project]);
  await writeFile(path.join(directory,'main.js'),"console.log('semantic recovery');\n");
  await publishSealed(admin,{organizationId:org,analysisId:analysis,directory,revision:'recovery-test'});
  await db.query('set role anatomy_embedding_worker');
  await db.query('select semantic_indexing.authorize_remote($1,$2,true)',[org,project]);
  const id=await store.enqueue(org,analysis,identity,'api');let job=await claim();
  await check('durable cancellation aborts an in-flight provider and discards all results',async()=>{
    const running=execute(job);const outcome=running.then(()=>null,error=>error);await entered;
    await store.control(job,'cancel');const result=await outcome;
    assert.equal(result.code,'cancelled');assert(aborted);
    assert.equal((await admin.query('select status from semantic_indexing.indexes where id=$1',[id])).rows[0].status,'cancelled');
    assert.equal(Number((await admin.query('select count(*) from semantic_indexing.occurrences where index_id=$1',[id])).rows[0].count),0);
  });
  await check('transient failures back off and stop automatically after three attempts',async()=>{
    await store.control(job,'resume');
    for(const failure of ['rate-limit','timeout','provider']) {
      job=await claim();assert(job);mode=failure;await assert.rejects(execute(job),e=>e.code===failure);
      const state=(await admin.query('select status,failure,attempts from semantic_indexing.indexes where id=$1',[id])).rows[0];
      assert.equal(state.failure,failure);assert.equal(state.status,state.attempts<3?'retryable':'failed');
      assert.equal(await claim(),null,'retry backoff / terminal state prevents immediate retry');
      await admin.query("update semantic_indexing.indexes set retry_at=clock_timestamp()-interval '1 second' where id=$1",[id]);
    }
    assert.equal(await claim(),null,'attempt limit requires explicit operator resume');
  });
  await check('committed progress survives interruption and completion proves the exact planned manifest',async()=>{
    mode='success';await store.control(job,'resume');job=await claim();
    await assert.rejects(execute(job,{betweenBatches:async()=>{throw Error('stop after committed batch');}}));
    await store.control(job,'resume');job=await claim();
    const {rows}=await admin.query('select unit_id,file_id from semantic_indexing.occurrences where index_id=$1',[id]);assert.equal(rows.length,1);
    await admin.query('update semantic_indexing.occurrences set unit_id=$1 where index_id=$2',['f'.repeat(64),id]);
    await assert.rejects(store.finish(job,rows[0].file_id),/Incomplete source coverage/);
    await admin.query('update semantic_indexing.occurrences set unit_id=$1 where index_id=$2',[rows[0].unit_id,id]);
    await store.finish(job,rows[0].file_id);await store.finish(job);
    assert.equal((await admin.query('select status from semantic_indexing.indexes where id=$1',[id])).rows[0].status,'ready');
  });
  await check('SQL connection loss releases deployment-wide executor ownership',async()=>{
    const temporary=await isolatedDatabase(),owner=new SemanticIndexStore(temporary);
    try {await temporary.query('set role anatomy_embedding_worker');assert.equal(await owner.acquireExecutor(),true);assert.equal(await store.acquireExecutor(),false);}
    finally{await temporary.end();}
    assert.equal(await store.acquireExecutor(),true);await store.releaseExecutor();
  });
  console.log(JSON.stringify({passed,failed:0,actualPostgres:true,provider:'deterministic cancellation/failure mock'}));
} finally {
  await provider.close();await admin.query('delete from public.organizations where id=$1',[org]);
  await Promise.all([admin.end(),db.end()]);await rm(directory,{recursive:true,force:true});
}
