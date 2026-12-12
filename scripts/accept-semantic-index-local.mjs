import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {cp,mkdtemp,readFile,writeFile,rename,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {isolatedDatabase} from './embedding-db-test-support.mjs';
import {publishSealed,databaseRpc} from './semantic-index-db-fixture.mjs';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {vectorSpaceId} from '../lib/embeddings/provider.ts';
import {indexingPolicy} from '../lib/embeddings/persistence.ts';

if(process.env.EMBEDDING_PERSISTENCE_LOCAL!=='true')throw Error('Explicit EMBEDDING_PERSISTENCE_LOCAL=true and public source directory required');
const source=process.argv[2],output=process.argv[3];assert(source&&output);
const db=await isolatedDatabase(),org='org_stage3b_local_'+randomUUID(),project=randomUUID(),analysis=randomUUID();
const login='stage3b_worker_'+randomUUID().replaceAll('-',''),password=randomUUID(),directory=await mkdtemp(path.join(tmpdir(),'anatomy-stage3b-local-'));
const results=[];
async function command(...args) {
  const connection=new URL('postgresql://127.0.0.1');connection.username=login;connection.password=password;
  connection.port=String(db.connectionParameters.port);connection.pathname='/'+db.connectionParameters.database;
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['scripts/semantic-index-worker.mjs',...args],{env:{...process.env,ANATOMY_EMBEDDING_DATABASE_URL:connection.href,EMBEDDING_MODE:'local',EMBEDDING_THREADS:'2',EMBEDDING_BATCH_SIZE:'2'},stdio:['ignore','pipe','pipe']});
    let out='',err='';child.stdout.on('data',s=>{out+=s;});child.stderr.on('data',s=>{err+=s;});
    child.on('error',reject);child.on('close',code=>code===0?resolve(out.trim().split('\n').filter(Boolean).map(JSON.parse)):reject(Error('Worker acceptance failed: '+err)));
  });
}
try {
  await cp(source,directory,{recursive:true});
  await db.query(`create role ${login} login noinherit password '${password}'; grant anatomy_embedding_worker to ${login}`);
  await db.query('insert into public.organizations(id) values($1)',[org]);
  await db.query('insert into public.projects(id,organization_id,repo_owner,repo_name) values($1,$2,$3,$4)',[project,org,'sindresorhus','p-limit']);
  await db.query('insert into public.analyses(id,organization_id,project_id) values($1,$2,$3)',[analysis,org,project]);
  const run=async(name)=>{
    const publication=await publishSealed(db,{organizationId:org,analysisId:analysis,directory,revision:'stage3b-acceptance-'+name});
    const enqueueAt=performance.now();await command('enqueue',org,analysis);const enqueueProcessMs=performance.now()-enqueueAt;
    const started=performance.now(),logs=await command('run'),stats=logs.find(x=>x.event==='semantic_index_completed');assert(stats);
    const elapsedMs=performance.now()-started;
    await db.query('begin');await db.query('set local role authenticated');
    await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:'local-acceptance',org_id:org})]);
    const status=await databaseRpc(db,'semantic_index_status',{p_org:org,p_analysis:analysis,p_publication:publication.publicationId,p_space:vectorSpaceId(codeRankFp32.identity),p_policy:indexingPolicy('local')});
    assert.equal(status.status,'ready');assert.equal(status.filesComplete,status.expectedFiles);await db.query('commit');
    const row={case:name,enqueueProcessMs,workerProcessMs:elapsedMs,...stats,status};results.push(row);console.log(JSON.stringify({case:name,embedded:stats.embedded,reused:stats.reused,workerMs:elapsedMs}));return row;
  };
  const first=await run('initial');assert(first.embedded>0);
  const identical=await run('identical');assert.equal(identical.embedded,0);assert(identical.reused>0);
  const file=path.join(directory,'index.js'),original=await readFile(file,'utf8');
  await writeFile(file,original+'\n// Stage 3B persistence acceptance edit.\n');const edit=await run('small-edit');assert(edit.embedded>0);assert(edit.reused>0);
  await rename(file,path.join(directory,'renamed.js'));const renamed=await run('rename');assert(renamed.reused>0);
  await writeFile(path.join(directory,'added.js'),'export const stage3bAdded = 1;\n');await run('added-file');
  await rm(path.join(directory,'added.js'));await run('deleted-file');
  const {rows:sizes}=await db.query(`select c.relname,pg_total_relation_size(c.oid)::bigint total_bytes,
    pg_table_size(c.oid)::bigint table_bytes,pg_indexes_size(c.oid)::bigint index_bytes
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='semantic_indexing' and c.relkind='r' order by c.relname`);
  await writeFile(output,JSON.stringify({actualLocalInference:true,actualPostgres:true,source:path.basename(source),
    originalRevision:'7d14b3f04aa990f621a853e24e2a4b796baf1ec9',threads:2,batchSize:2,results,sizes},null,2));
} finally {
  await db.query('rollback').catch(()=>{});await db.query('delete from public.organizations where id=$1',[org]);
  await db.query(`drop role if exists ${login}`);await db.end();await rm(directory,{recursive:true,force:true});
}
