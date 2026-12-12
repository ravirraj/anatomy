import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {isolatedDatabase} from './embedding-db-test-support.mjs';
import {publishSealed} from './semantic-index-db-fixture.mjs';
import {hybridDbClient} from './hybrid-db-client.mjs';
import {SemanticIndexStore} from '../lib/embeddings/persistence.ts';
import {executeIndexJob} from '../lib/embeddings/indexer.ts';
import {createEmbeddingProvider} from '../lib/embeddings/provider.ts';
import {configuredEmbeddingIdentity} from '../lib/embeddings/settings.ts';
import {createSemanticRequest} from '../lib/embeddings/query.ts';
import {pinQuestionPublication} from '../lib/analysis/question-publication.ts';

const admin=await isolatedDatabase(),worker=await isolatedDatabase(),caller=await isolatedDatabase();
const directory=await mkdtemp(path.join(tmpdir(),'anatomy-hybrid-db-'));
const org='org_stage3c_'+randomUUID(),project=randomUUID(),analysis=randomUUID(),store=new SemanticIndexStore(worker);
const env={EMBEDDING_QUERY_ENABLED:'true',EMBEDDING_MODE:'api',EMBEDDING_REMOTE_AUTHORIZED:'true',EMBEDDING_PROVIDER:'openai',EMBEDDING_ENDPOINT:'https://example.invalid/v1/embeddings',
  EMBEDDING_API_KEY:'not-transmitted',EMBEDDING_MODEL:'test',EMBEDDING_MODEL_REVISION:'1',EMBEDDING_DIMENSIONS:'3',EMBEDDING_TOKENIZER:'bytes',EMBEDDING_PREPROCESSING:'raw',
  EMBEDDING_POOLING:'test',EMBEDDING_NORMALIZATION:'none',EMBEDDING_ARTIFACT_REVISION:'test'};
const identity=configuredEmbeddingIdentity(env),provider=createEmbeddingProvider({identity,maxBatch:2,maxInputBytes:4096,embed:async(_kind,texts)=>texts.map(()=>[1,2,3])});
let passed=0,embed=0,acquired=0;const check=async(name,body)=>{await body();passed++;console.log('PASS hybrid DB '+name);};
const authorize=allow=>worker.query('select semantic_indexing.authorize_remote($1,$2,$3)',[org,project,allow]);
try {
  await writeFile(path.join(directory,'main.ts'),'export const value = 42;\n');
  await admin.query('insert into public.organizations(id) values($1)',[org]);
  await admin.query('insert into public.projects(id,organization_id,repo_owner,repo_name) values($1,$2,$3,$4)',[project,org,'public','fixture']);
  await admin.query('insert into public.analyses(id,organization_id,project_id) values($1,$2,$3)',[analysis,org,project]);
  await worker.query('set role anatomy_embedding_worker');await authorize(true);
  await publishSealed(admin,{organizationId:org,analysisId:analysis,directory,revision:'revision'});
  await store.enqueue(org,analysis,identity,'api');const job=await store.claim(identity,'api');assert(job);
  await executeIndexJob(store,job,provider,{tokenCount:t=>2+Buffer.byteLength(t)});
  await caller.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'caller',org_id:org})]);await caller.query('set role authenticated');
  const db=hybridDbClient(caller),pin=await pinQuestionPublication(db,analysis);
  const queryProvider={identity,embed:async()=>{embed++;return provider.embed({kind:'query',inputs:['exact question']});}};
  const request=acquire=>createSemanticRequest(db,pin,'exact question',{env,provider:async()=>{acquired++;await acquire?.();return queryProvider;},assertCaller:async()=>{}});
  await check('ready API index does not authorize a new remote query after revocation',async()=>{
    await authorize(false);assert.equal((await request().discover()).status,'remote-unauthorized');assert.equal(acquired,0);assert.equal(embed,0);
  });
  await check('revocation during lazy provider acquisition is rechecked before transmission',async()=>{
    await authorize(true);assert.equal((await request(()=>authorize(false)).discover()).status,'remote-unauthorized');assert.equal(embed,0);
  });
  await check('explicit provider permission is rechecked before transmission',async()=>{
    await authorize(true);const r=request(async()=>{env.EMBEDDING_REMOTE_AUTHORIZED='false';});assert.equal((await r.discover()).status,'remote-unauthorized');assert.equal(embed,0);env.EMBEDDING_REMOTE_AUTHORIZED='true';
  });
  await check('authorized query uses actual caller-scoped search and rejects foreign ownership',async()=>{
    const result=await request().discover();assert.equal(result.status,'ready');assert(result.candidates.length>0);assert.equal(embed,1);
    await caller.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:'caller',org_id:'foreign'})]);
    await assert.rejects(request().discover());
  });
  console.log(JSON.stringify({passed,failed:0,actualPostgres:true,embedding:'deterministic mock; no external requests'}));
} finally {
  await provider.close();await admin.query('delete from public.organizations where id=$1',[org]);
  await Promise.all([admin.end(),worker.end(),caller.end()]);await rm(directory,{recursive:true,force:true});
}
