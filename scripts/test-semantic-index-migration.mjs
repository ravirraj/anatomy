import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isolatedDatabase} from './embedding-db-test-support.mjs';
import {publishSealed} from './semantic-index-db-fixture.mjs';

// Missing-package negative acceptance against the dedicated network-none DB.
const name='anatomy-stage3b-no-vector',info=JSON.parse(execFileSync('docker',['inspect',name],{encoding:'utf8'}))[0];
assert.equal(info.Config.Labels['anatomy.stage'],'3b');assert.equal(info.Config.Labels['anatomy.owner'],'codex');
assert.equal(info.HostConfig.NetworkMode,'none');
const args=['exec','-i',name,'psql','-X','-U','postgres','-At','-v','ON_ERROR_STOP=1'];
const sql=readFileSync('supabase/migrations/20261211092055_semantic_embedding_index.sql','utf8');
const negative=spawnSync('docker',args,{input:'begin;\n'+sql+'\ncommit;',encoding:'utf8'});
assert.notEqual(negative.status,0);assert.match(negative.stderr,/extension "vector" is not available/);
const unchanged=execFileSync('docker',args,{input:"select to_regnamespace('semantic_indexing') is null and to_regnamespace('extensions') is null;",encoding:'utf8'}).trim();
assert.equal(unchanged,'t');console.log('PASS missing pgvector fails explicitly with transactional schema rollback');

if(process.argv.includes('--baseline')) {
  assert(process.env.ANATOMY_STAGE3B_TEST_DATABASE?.includes('baseline'));
  const db=await isolatedDatabase(),org='org_stage3b_baseline_'+randomUUID(),project=randomUUID(),analysis=randomUUID();
  const directory=await mkdtemp(path.join(tmpdir(),'anatomy-stage3b-baseline-'));
  try {
    await writeFile(path.join(directory,'main.ts'),'export const answer = 42;\n');
    await db.query('insert into public.organizations(id) values($1)',[org]);
    await db.query('insert into public.projects(id,organization_id,repo_owner,repo_name) values($1,$2,$3,$4)',[project,org,'test','baseline']);
    await db.query('insert into public.analyses(id,organization_id,project_id) values($1,$2,$3)',[analysis,org,project]);
    await publishSealed(db,{organizationId:org,analysisId:analysis,directory,revision:'baseline'});
    await assert.rejects(db.query('delete from public.organizations where id=$1',[org]),e=>e.code==='23503');
    console.log('CONFIRMED baseline owner deletion regression: attestation FK blocks sealed repository cascade (23503)');
    await assert.rejects(db.query('select public.enqueue_semantic_index(null,null,null,null,null,null)'),e=>e.code==='42883');
    console.log('CONFIRMED persistence acceptance fails on baseline: semantic enqueue does not exist (42883)');
    if(process.argv.includes('--upgrade')) {
      const snapshot=async()=> (await db.query(`select jsonb_build_object(
        'analyses',(select jsonb_agg(to_jsonb(x) order by id) from public.analyses x),
        'files',(select jsonb_agg(to_jsonb(x) order by id) from public.files x),
        'publications',(select jsonb_agg(to_jsonb(x) order by publication_id) from public.analysis_publications x),
        'attestations',(select jsonb_agg(to_jsonb(x) order by id) from public.analysis_publication_attestations x)) data`)).rows[0].data;
      const before=await snapshot();await db.query('begin');
      try {await db.query(sql);await db.query('commit');}catch(error){await db.query('rollback');throw error;}
      assert.deepEqual(await snapshot(),before);await db.query('delete from public.organizations where id=$1',[org]);
      console.log('PASS populated upgrade preserves authoritative rows exactly and fixes owner deletion');
    }
  } finally {await db.end();await rm(directory,{recursive:true,force:true});}
}
