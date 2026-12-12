import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {isolatedDatabase} from './embedding-db-test-support.mjs';

const output=process.argv[2];assert(output,'Explicit local output path required');
const db=await isolatedDatabase(),org='org_stage3b_storage_'+randomUUID(),project=randomUUID(),space='b'.repeat(64),policy='synthetic-storage-benchmark-1';
const queryVector=JSON.stringify(Array.from({length:768},(_,i)=>Math.sin(i+1)+.1));
const times={},count=8600,dimensions=768;
const timed=async(name,body,repetitions=1)=>{
  const values=[];for(let i=0;i<repetitions;i++){const start=performance.now();await body();values.push(performance.now()-start);}
  values.sort((a,b)=>a-b);times[name]={count:values.length,p50Ms:values[Math.floor((values.length-1)*.5)],p95Ms:values[Math.floor((values.length-1)*.95)]};
};
const size=async()=> (await db.query(`select c.relname,pg_table_size(c.oid)::bigint table_bytes,pg_indexes_size(c.oid)::bigint index_bytes,
  pg_total_relation_size(c.oid)::bigint total_bytes from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='semantic_indexing' and c.relkind='r' order by c.relname`)).rows;
try {
  await db.query('insert into public.organizations(id) values($1)',[org]);
  await db.query('insert into public.projects(id,organization_id,repo_owner,repo_name) values($1,$2,$3,$4)',[project,org,'synthetic','storage-only']);
  const before=await size();
  await timed('bulkInsert8600',()=>db.query(`insert into semantic_indexing.vectors(organization_id,project_id,space_id,policy,input_id,dimensions,value)
    select $1,$2,$3,$4,lpad(to_hex(i),64,'0'),768,
      (array(select (sin((i*769+d)*0.01)+0.1)::real from generate_series(1,768) d))::extensions.vector
    from generate_series(1,8600) i`,[org,project,space,policy]));
  await db.query('analyze semantic_indexing.vectors');
  const after=await size();
  assert.equal(Number((await db.query('select count(*) from semantic_indexing.vectors where organization_id=$1',[org])).rows[0].count),count);
  const exactSql=`select input_id,value operator(extensions.<=>) $5::extensions.vector as distance from semantic_indexing.vectors
    where organization_id=$1 and project_id=$2 and space_id=$3 and policy=$4 order by distance,input_id limit 10`;
  const params=[org,project,space,policy,queryVector];
  await timed('exactCosine8600',()=>db.query(exactSql,params),30);
  const plan=(await db.query('explain (analyze,buffers,format json) '+exactSql,params)).rows[0]['QUERY PLAN'];
  const ids=Array.from({length:64},(_,i)=>(i+1).toString(16).padStart(64,'0'));
  await timed('reuseLookup64',()=>db.query(`select input_id,value::text from semantic_indexing.vectors
    where organization_id=$1 and project_id=$2 and space_id=$3 and policy=$4 and input_id=any($5::text[])`,[org,project,space,policy,ids]),30);
  const batch=Array.from({length:2},(_,i)=>({input:(count+i+1).toString(16).padStart(64,'0'),vector:JSON.parse(queryVector)}));
  // Round-trip bounded batch insertion without a model; separate from bulk fill.
  await timed('batchInsert2',()=>db.query(`insert into semantic_indexing.vectors(organization_id,project_id,space_id,policy,input_id,dimensions,value)
    select $1,$2,$3,$4,e->>'input',768,(e->'vector')::text::extensions.vector from jsonb_array_elements($5::jsonb) e
    on conflict do nothing`,[org,project,space,policy,JSON.stringify(batch)]),20);
  await db.query("update semantic_indexing.vectors set last_used_at=clock_timestamp()-interval '2 days' where organization_id=$1",[org]);
  await timed('gcDryRun100',()=>db.query('select semantic_indexing.gc($1,$2,false,100)',[org,project]),10);
  await timed('gcExecute100',()=>db.query('select semantic_indexing.gc($1,$2,true,100)',[org,project]));
  await timed('projectCascadeRemaining',()=>db.query('delete from public.projects where id=$1 and organization_id=$2',[project,org]));
  await writeFile(output,JSON.stringify({actualPostgres:true,syntheticVectors:true,sourceOrRetrievalQualityClaim:false,count,dimensions,numericalPayloadBytes:count*dimensions*4,
    before,after,times,plan},null,2));console.log(JSON.stringify({count,dimensions,times,before,after}));
} finally {await db.query('delete from public.organizations where id=$1',[org]);await db.end();}
