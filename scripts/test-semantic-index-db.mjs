import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {isolatedDatabase} from './embedding-db-test-support.mjs';
import {parseRepositoryEnvelope} from '../lib/parser/index.ts';
import {semanticWriter} from '../lib/semantic/writer.ts';
import {projectDurableEnvelope} from '../lib/semantic/storage-profile.ts';
import {scopedPublicationReader} from '../lib/semantic/publication-reader.ts';
import {publicationAttestor} from '../lib/semantic/publication-attestation.ts';
import {SemanticIndexStore,indexingPolicy} from '../lib/embeddings/persistence.ts';
import {executeIndexJob} from '../lib/embeddings/indexer.ts';
import {createEmbeddingProvider,vectorSpaceId} from '../lib/embeddings/provider.ts';
import {createChunker} from '../lib/embeddings/chunks.ts';
import {prepareEmbeddingUnits} from '../lib/embeddings/units.ts';

const admin=await isolatedDatabase(),worker=await isolatedDatabase(),other=await isolatedDatabase();
const store=new SemanticIndexStore(worker),second=new SemanticIndexStore(other),directory=await mkdtemp(path.join(tmpdir(),'anatomy-stage3b-'));
const org='org_stage3b_'+randomUUID(),project=randomUUID(),analysis=randomUUID(),orgB='org_stage3b_'+randomUUID(),projectB=randomUUID(),analysisB=randomUUID();
const identity={model:'deterministic-test',revision:'1',dimensions:3,tokenizer:'byte-ceiling',preprocessing:'raw-1',pooling:'test',normalization:'none',artifact:'test-1'};
let passed=0,calls=0,inputs=0;
const provider=createEmbeddingProvider({identity,maxBatch:4,maxInputBytes:4096,embed:async(_kind,texts)=>{
  const activity=(await admin.query('select state,xact_start from pg_stat_activity where pid=$1',[worker.processID])).rows[0];
  assert.equal(activity.state,'idle');assert.equal(activity.xact_start,null,'no transaction may span inference');
  calls++;inputs+=texts.length;return texts.map(t=>{const h=createHash('sha256').update(t).digest();return [h[0]+1,h[1]+1,h[2]+1];});}});
const check=async(name,body)=>{await body();passed++;console.log('PASS semantic DB '+name);};
const rpc=async(name,args,client=admin)=>{
  assert(/^[a-z_]+$/.test(name));
  const values=Object.values(args).map(v=>typeof v==='object'&&v!==null?JSON.stringify(v):v);
  const sql=Object.keys(args).map((k,i)=>{assert(/^[a-z_]+$/.test(k));return `${k}=>$${i+1}`;}).join(',');
  return (await client.query(`select public.${name}(${sql}) result`,values)).rows[0].result;
};
async function publish({owner=org,aid=analysis,revision='revision-1',repoDirectory=directory}={}) {
  const {envelope}=projectDurableEnvelope(parseRepositoryEnvelope(repoDirectory,{repositoryKey:`https://github.com/test/${owner}`,revision}));
  for(const f of envelope.base.files) {
    const bytes=await readFile(path.join(repoDirectory,f.path));
    await admin.query('insert into public.file_contents(organization_id,content_hash,payload,size) values($1,$2,$3,$4) on conflict do nothing',[owner,f.hash,bytes,bytes.length]);
  }
  const claim=await rpc('claim_managed_ingestion',{p_analysis:aid});
  await rpc('begin_managed_ingestion',{p_org:owner,p_analysis:aid,p_run:claim.runId});
  const writer=semanticWriter(async(name,args)=>({data:await rpc(name==='create_analysis_publication'?'create_managed_ingestion_publication':name,args),error:null}));
  const p=await writer.create({organizationId:owner,analysisId:aid},envelope,{revision,validationPolicy:{id:'anatomy-physical-readback',version:'1'}},claim.runId);
  const staged=await writer.write(p,envelope);await writer.freeze(p,staged.manifestDigest);
  const reader=scopedPublicationReader(new SemanticIndexStore(admin).publicationQuery);
  const attestor=publicationAttestor(reader,(name,args)=>rpc(name,args));
  const result=await attestor.validateAndAttest(p);assert.equal(result.status,'attested',JSON.stringify(result));
  await attestor.seal(p,result.receipt);return p;
}
const execute=async(job)=>executeIndexJob(store,job,provider,{tokenCount:t=>2+Buffer.byteLength(t),batchSize:2});
const claim=async()=>store.claim(identity,'api');
const search=(p,vector='[1,2,3]',extra={})=>rpc('search_semantic_candidates',{p_org:org,p_analysis:analysis,p_publication:p.publicationId,
  p_space:vectorSpaceId(identity),p_policy:indexingPolicy('api'),p_vector:vector,p_top_k:10,...extra},other);
const setCaller=async(claims,role='authenticated')=>{
  await other.query('reset role');await other.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);await other.query('set role '+role);
};
try {
  await admin.query('insert into public.organizations(id) values($1),($2)',[org,orgB]);
  await admin.query('insert into public.projects(id,organization_id,repo_owner,repo_name) values($1,$2,$3,$2),($4,$5,$3,$5)',[project,org,'test',projectB,orgB]);
  await admin.query('insert into public.analyses(id,organization_id,project_id) values($1,$2,$3),($4,$5,$6)',[analysis,org,project,analysisB,orgB,projectB]);
  await worker.query('set role anatomy_embedding_worker');await other.query('set role anatomy_embedding_worker');
  await writeFile(path.join(directory,'main.ts'),'export function answer() { return 42; }\n');
  let p=await publish();let id,job;
  await check('remote processing requires project-specific operator permission',async()=>{
    await assert.rejects(store.enqueue(org,analysis,identity,'api'),e=>e.code==='42501');
    await worker.query('select semantic_indexing.authorize_remote($1,$2,true)',[org,project]);
    id=await store.enqueue(org,analysis,identity,'api');assert.equal(await store.enqueue(org,analysis,identity,'api'),id);
  });
  await check('atomic simultaneous claims and global model resource ownership',async()=>{
    assert.equal(await store.acquireExecutor(),true);assert.equal(await second.acquireExecutor(),false);await store.releaseExecutor();
    const jobs=await Promise.all([claim(),second.claim(identity,'api')]);assert.equal(jobs.filter(Boolean).length,1);job=jobs.find(Boolean);
  });
  await check('expired lease takeover fences old progress and completion',async()=>{
    await admin.query("update semantic_indexing.indexes set lease_until=clock_timestamp()-interval '1 second' where id=$1",[id]);
    const next=await claim();assert(next);assert.notEqual(next.lease,job.lease);
    await assert.rejects(store.finish(job),e=>e.code==='SI001');job=next;
    await assert.rejects(store.finish(job),/Incomplete semantic index/);
    await assert.rejects(executeIndexJob(store,job,provider,{tokenCount:t=>2+Buffer.byteLength(t),betweenBatches:async()=>{throw Error('simulated process stop after commit');}}));
    const committedInputs=inputs;assert(committedInputs>0);
    await admin.query("update semantic_indexing.indexes set retry_at=clock_timestamp()-interval '1 second' where id=$1",[id]);
    job=await claim();assert(job);await execute(job);assert.equal(inputs,committedInputs,'committed vectors survive restart without inference');
    assert.equal((await admin.query('select status from semantic_indexing.indexes where id=$1',[id])).rows[0].status,'ready');
  });
  await check('caller identity, organization, anonymous and stale publication restrictions',async()=>{
    await setCaller({sub:'user-a',org_id:org});assert.equal((await search(p)).status,'ready');
    await setCaller({sub:'user-a',o:{id:org}});assert.equal((await search(p)).status,'ready');
    await setCaller({org_id:org});await assert.rejects(search(p),e=>e.code==='42501');
    await setCaller({sub:'b',org_id:orgB});await assert.rejects(search(p),e=>e.code==='42501');
    await setCaller({sub:'a',org_id:org},'anon');await assert.rejects(search(p),e=>e.code==='42501');
    await setCaller({sub:'a',org_id:org});
    await assert.rejects(other.query('select * from semantic_indexing.vectors'),e=>e.code==='42501');
    await assert.rejects(other.query('select public.enqueue_semantic_index($1,$2,$3,$4,$5,$6)',[org,analysis,identity,vectorSpaceId(identity),indexingPolicy('api'),'api']),e=>e.code==='42501');
  });
  await check('invalid query vectors, dimensions, model spaces and top-K',async()=>{
    for(const v of ['[]','[0,0,0]','[1,2]','[NaN,2,3]','[Infinity,2,3]'])await assert.rejects(search(p,v));
    await assert.rejects(search(p,'[1,2,3]',{p_top_k:101}));
    assert.equal((await search(p,'[1,2,3]',{p_space:vectorSpaceId({...identity,revision:'2'})})).status,'unavailable');
    const a=await search(p),b=await search(p);assert.deepEqual(a,b);assert(a.candidates.length>0);
    assert.equal(a.candidates[0].content_hash,createHash('sha256').update(await readFile(path.join(directory,'main.ts'))).digest('hex'));
  });
  const initialInputs=inputs;
  await check('identical reimport and rename reuse persisted vectors with current occurrences',async()=>{
    const old=p;p=await publish({revision:'revision-2'});id=await store.enqueue(org,analysis,identity,'api');await execute(await claim());assert.equal(inputs,initialInputs);
    await assert.rejects(search(old),e=>e.code==='42501');
    await writeFile(path.join(directory,'renamed.ts'),await readFile(path.join(directory,'main.ts')));await rm(path.join(directory,'main.ts'));
    p=await publish({revision:'revision-3'});id=await store.enqueue(org,analysis,identity,'api');await execute(await claim());assert.equal(inputs,initialInputs);
    assert((await search(p)).candidates.every(c=>c.path==='renamed.ts'));
  });
  await check('small edits, added/deleted files rebuild current occurrence coverage',async()=>{
    await writeFile(path.join(directory,'added.ts'),'export const added = 1;\n');p=await publish({revision:'revision-4'});
    id=await store.enqueue(org,analysis,identity,'api');await execute(await claim());assert(inputs>initialInputs);const addedInputs=inputs;
    await writeFile(path.join(directory,'added.ts'),'export const added = 2;\n');p=await publish({revision:'revision-5'});
    id=await store.enqueue(org,analysis,identity,'api');await execute(await claim());assert(inputs>addedInputs);
    await rm(path.join(directory,'added.ts'));p=await publish({revision:'revision-6'});id=await store.enqueue(org,analysis,identity,'api');await execute(await claim());
    assert((await search(p)).candidates.every(c=>c.path==='renamed.ts'));
  });
  await check('cancellation and permission revocation fence in-flight writes; resume retains progress',async()=>{
    p=await publish({revision:'revision-7'});id=await store.enqueue(org,analysis,identity,'api');job=await claim();
    await store.control(job,'cancel');await assert.rejects(store.finish(job),e=>e.code==='SI001');
    await store.control(job,'resume');job=await claim();
    await worker.query('select semantic_indexing.authorize_remote($1,$2,false)',[org,project]);await assert.rejects(store.finish(job),e=>e.code==='SI001');
    await worker.query('select semantic_indexing.authorize_remote($1,$2,true)',[org,project]);await execute(job);
  });
  await check('publication replacement prevents stale readiness and subsequent search',async()=>{
    p=await publish({revision:'revision-8'});id=await store.enqueue(org,analysis,identity,'api');job=await claim();
    const next=await publish({revision:'revision-9'});await assert.rejects(store.finish(job),e=>e.code==='SI001');
    await assert.rejects(search(p),e=>e.code==='42501');id=await store.enqueue(org,analysis,identity,'api');await execute(await claim());p=next;
  });
  await check('worker cannot bypass write functions; composite ownership prevents cross-tenant references',async()=>{
    await assert.rejects(worker.query("update semantic_indexing.indexes set status='ready'"),e=>e.code==='42501');
    const row=(await admin.query('select * from semantic_indexing.occurrences where index_id=$1 limit 1',[id])).rows[0];
    await assert.rejects(admin.query('update semantic_indexing.occurrences set organization_id=$1 where index_id=$2',[orgB,id]),e=>e.code==='23503');
    assert(row);
  });
  await check('batch round-trip, duplicate/conflicting writes and invalid vectors',async()=>{
    p=await publish({revision:'revision-10'});id=await store.enqueue(org,analysis,identity,'api');job=await claim();
    const loaded=await store.load(job),file=loaded.envelope.base.files[0],source=await store.source(job,file.path,file.hash);
    const chunks=createChunker(loaded.scope,loaded.envelope,64).chunk({...loaded.scope,...source,path:file.path,contentHash:file.hash,status:'eligible'});
    assert(chunks.ok);const units=prepareEmbeddingUnits(chunks.chunks,{tokenCount:t=>2+Buffer.byteLength(t),group:false});
    await store.plan(job,source.fileId,source.raw.length,units,chunks.chunks.length-units.length);
    const unit=units[0],stored=(await store.reuse(job,[unit]))[0],vector=stored?.vector??[1,2,3];
    await assert.rejects(store.commit(job,[{unit:{...unit,inputId:'a'.repeat(64)},vector,reused:true}]),/Embedding input identity mismatch/);
    const commit=v=>store.commit(job,[{unit,vector:v,reused:true}]);
    let entered=false;const notice=n=>{if(n.message==='semantic_test_insertion_entered')entered=true;};worker.on('notice',notice);
    await admin.query(`create function semantic_indexing.test_delay() returns trigger language plpgsql set search_path='' as $$
      begin raise notice 'semantic_test_insertion_entered';perform pg_catalog.pg_sleep(0.4);return new;end $$;
      create trigger semantic_test_delay before insert on semantic_indexing.vectors for each row execute function semantic_indexing.test_delay()`);
    try {
      await admin.query("update semantic_indexing.indexes set lease_until=clock_timestamp()+interval '0.2 seconds' where id=$1",[id]);
      await assert.rejects(commit(vector),e=>e.code==='SI001');assert(entered,'lease expired after entering persistence');
      assert.equal(Number((await admin.query('select count(*) from semantic_indexing.occurrences where index_id=$1',[id])).rows[0].count),0);
    } finally {
      worker.off('notice',notice);await admin.query('drop trigger semantic_test_delay on semantic_indexing.vectors;drop function semantic_indexing.test_delay()');
      await admin.query("update semantic_indexing.indexes set lease_until=clock_timestamp()+interval '90 seconds' where id=$1",[id]);
    }
    await commit(vector);await commit(vector);
    const count=Number((await admin.query('select count(*) from semantic_indexing.occurrences where index_id=$1',[id])).rows[0].count);assert.equal(count,1);
    for(const v of [[0,0,0],[1,2],[1,2,Infinity],[...vector].map(n=>n+1)])await assert.rejects(commit(v));
    await assert.rejects(store.finish(job),/Incomplete semantic index/);
    await execute(job);assert((await search(p)).candidates.length>0);
  });
  await check('real GC versus vector reuse race serializes references and allows safe reinsertion',async()=>{
    p=await publish({revision:'revision-11'});id=await store.enqueue(org,analysis,identity,'api');job=await claim();
    const loaded=await store.load(job),file=loaded.envelope.base.files[0],source=await store.source(job,file.path,file.hash);
    const chunks=createChunker(loaded.scope,loaded.envelope,64).chunk({...loaded.scope,...source,path:file.path,contentHash:file.hash,status:'eligible'});
    assert(chunks.ok);const units=prepareEmbeddingUnits(chunks.chunks,{tokenCount:t=>2+Buffer.byteLength(t),group:false});
    await store.plan(job,source.fileId,source.raw.length,units,chunks.chunks.length-units.length);
    const unit=units[0],vector=(await store.reuse(job,[unit]))[0].vector;
    // Remove only fixture historical indexes, then age the now-unreferenced vector.
    await admin.query('delete from semantic_indexing.indexes where organization_id=$1 and id<>$2',[org,id]);
    await admin.query("update semantic_indexing.vectors set last_used_at=clock_timestamp()-interval '2 days' where organization_id=$1",[org]);
    await other.query('reset role');await other.query('set role anatomy_embedding_worker');
    const otherStore=new SemanticIndexStore(other);
    await admin.query('begin');await admin.query('select id from public.projects where id=$1 for update',[project]);
    const gc=worker.query('select semantic_indexing.gc($1,$2,true,100)',[org,project]);
    const persist=otherStore.commit(job,[{unit,vector,reused:true}]);
    await admin.query('commit');await Promise.all([gc,persist]);
    assert.equal((await store.reuse(job,[unit])).length,1);await execute(job);
    await setCaller({sub:'a',org_id:org});assert((await search(p)).candidates.length>0);
  });
  await check('source corruption/unavailability never publishes a complete index',async()=>{
    const pB=await publish({owner:orgB,aid:analysisB,revision:'revision-b'});
    const idB=await store.enqueue(orgB,analysisB,identity,'local'),jobB=await store.claim(identity,'local');assert.equal(jobB.id,idB);
    // Tamper in a rolled-back test transaction using superuser privileges only.
    await admin.query('begin');await admin.query('alter table public.file_contents disable trigger user');
    await admin.query("update public.file_contents set payload=decode('00','hex') where organization_id=$1",[orgB]);await admin.query('commit');
    await assert.rejects(execute(jobB));
    const status=(await admin.query('select status,failure from semantic_indexing.indexes where id=$1',[idB])).rows[0];
    assert.equal(status.status,'failed');assert.equal(status.failure,'source-integrity');
    await admin.query('alter table public.file_contents enable trigger user');assert(pB);
  });
  await check('different model dimensions persist and search only their own compatible space',async()=>{
    const identity4={...identity,model:'other-test-model',dimensions:4},provider4=createEmbeddingProvider({identity:identity4,maxBatch:2,maxInputBytes:4096,embed:async(_kind,texts)=>texts.map(()=>[1,2,3,4])});
    try {
      await store.enqueue(org,analysis,identity4,'api');const job4=await store.claim(identity4,'api');assert(job4);
      await executeIndexJob(store,job4,provider4,{tokenCount:t=>2+Buffer.byteLength(t)});
      assert.equal((await search(p,'[1,2,3,4]',{p_space:vectorSpaceId(identity4)})).status,'ready');
      await assert.rejects(search(p,'[1,2,3]',{p_space:vectorSpaceId(identity4)}),/Invalid query vector/);
      const disposable=await store.enqueue(org,analysis,{...identity,revision:'cancelled-model'},'api');
      await store.control({id:disposable,lease:null},'cancel');
    } finally {await provider4.close();}
  });
  await check('bounded dry-run and execute retention keep referenced vectors; organization deletion cascades',async()=>{
    await admin.query("update semantic_indexing.indexes set updated_at=clock_timestamp()-interval '8 days' where organization_id=$1 and id<>$2",[org,id]);
    await admin.query("update semantic_indexing.vectors set last_used_at=clock_timestamp()-interval '2 days' where organization_id=$1",[org]);
    const count=async()=>Number((await admin.query('select count(*) from semantic_indexing.indexes where organization_id=$1',[org])).rows[0].count);
    const before=await count();await worker.query('select semantic_indexing.gc($1,$2,false,100)',[org,project]);assert.equal(await count(),before);
    await worker.query('select semantic_indexing.gc($1,$2,true,100)',[org,project]);assert.equal(await count(),2);assert((await search(p)).candidates.length>0);
    const hash=(await admin.query('select content_hash from semantic_indexing.occurrences where index_id=$1 limit 1',[id])).rows[0].content_hash;
    await admin.query(`insert into public.content_quarantine(organization_id,content_hash,fingerprint,hmac_key_version,classifier_version,reason_codes)
      values($1,$2,repeat('a',64),1,'test',array['test'])`,[org,hash]);
    assert.equal((await search(p)).status,'unavailable','quarantine revokes otherwise ready source candidates');
    await admin.query('delete from public.organizations where id=$1',[org]);
    for(const table of ['indexes','vectors','occurrences','remote_authorizations'])assert.equal(Number((await admin.query(`select count(*) from semantic_indexing.${table} where organization_id=$1`,[org])).rows[0].count),0);
    assert.equal(Number((await admin.query('select count(*) from public.organizations where id=$1',[orgB])).rows[0].count),1);
  });
  console.log(JSON.stringify({passed,failed:0,providerCalls:calls,embeddedInputs:inputs,actualPostgres:true}));
} finally {
  await provider.close();await admin.query('delete from public.organizations where id=any($1::text[])',[[org,orgB]]).catch(()=>{});
  await Promise.all([admin.end(),worker.end(),other.end()]);await rm(directory,{recursive:true,force:true});
}
