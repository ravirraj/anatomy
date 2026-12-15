import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {qaHarness} from './qa-performance-harness.mjs';

test('configured generation is denied before setup without explicit free-tier authorization',async()=>{
 const previous=process.env.STAGE3D_LIVE_GENERATION;delete process.env.STAGE3D_LIVE_GENERATION;
 try{await assert.rejects(qaHarness(process.cwd(),{generation:'configured'}),/explicit free-tier/);}
 finally{if(previous===undefined)delete process.env.STAGE3D_LIVE_GENERATION;else process.env.STAGE3D_LIVE_GENERATION=previous;}
});

test('evaluation plans balance order, strip labels and block unauthorized or stale execution',async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'anatomy-answer-plan-'));
 try {
  const data=path.join(directory,'data'),out=path.join(directory,'run');await (await import('node:fs/promises')).mkdir(data);
  await writeFile(path.join(data,'manifest.json'),JSON.stringify({spaceId:'synthetic',corpora:[{id:'fixture',repository:'example/fixture',revision:'frozen',directory:data,sourceDigest:'fixture',files:1,chunks:1}]}));
  const spec=path.join(directory,'questions.json'),configuration=path.join(directory,'configuration.json');
  await writeFile(spec,JSON.stringify({authorship:'synthetic contract test, not an answer benchmark',questions:[{id:'unfamiliar-1',corpus:'fixture',q:'Any unfamiliar prose can be asked',evidence:[{path:'NEVER_FORWARD_LABELS'}],expected:['NEVER_FORWARD_EXPECTATIONS']}]}));
  await writeFile(configuration,JSON.stringify({generation:{providerHost:'invalid.test',model:'test-only'},embedding:{}}));
  const cli='scripts/hybrid-quality-answers.mjs',env={...process.env,STAGE3D_LIVE_GENERATION:''};
  const result=execFileSync(process.execPath,[cli,'plan',data,spec,out,'--configuration='+configuration],{env,encoding:'utf8'});assert.equal(JSON.parse(result).liveRequestsMade,0);
  const plan=JSON.parse(await readFile(path.join(out,'plan.json')));
  assert.deepEqual(plan.jobs.map(j=>j.mode),['lexical','hybrid','hybrid','lexical']);assert.equal(plan.maxGenerationRequests,12);
  for(const job of plan.jobs){const raw=await readFile(job.jobFile,'utf8');assert(!raw.includes('NEVER_FORWARD'));assert.deepEqual(Object.keys(JSON.parse(raw).question).sort(),['id','q']);}
  assert.notEqual(spawnSync(process.execPath,[cli,'run',out,'--execute-live'],{env}).status,0);
  const freeze=JSON.parse(await readFile(plan.freezeFile)),stage='lib/ai/retrieval-evidence.ts';
  assert.match(freeze.hashes[stage]??'',/^[a-f0-9]{64}$/,'Extracted evidence selection must be frozen');
  const original=freeze.hashes[stage];freeze.hashes[stage]='0'.repeat(64);await writeFile(plan.freezeFile,JSON.stringify(freeze));
  assert.notEqual(spawnSync(process.execPath,[cli,'run',out,'--execute-live'],{env:{...env,STAGE3D_LIVE_GENERATION:'free-tier-authorized'}}).status,0);
  freeze.hashes[stage]=original;await writeFile(plan.freezeFile,JSON.stringify(freeze));
  // Synthetic records exercise judging mechanics only; no answer is generated.
  for(const job of plan.jobs)await writeFile(job.output,JSON.stringify({question:'Unscored plumbing record',outcome:{ok:true,body:'Synthetic input to rubric validation',citations:[]},finalSourceWindows:[]}));
  execFileSync(process.execPath,[cli,'judge',out],{env});const mapping=JSON.parse(await readFile(path.join(out,'judge-map.json')));
  const ratings={judge:{kind:'synthetic test only'},ratings:mapping.map(m=>({blindId:m.blindId,factual:4,completeness:3,citations:2,clarity:1,successfulGrounded:true,unsupportedMaterialClaims:m.mode==='hybrid'?['invented material feature']:[]}))};
  const ratingsFile=path.join(directory,'ratings.json');await writeFile(ratingsFile,JSON.stringify(ratings));execFileSync(process.execPath,[cli,'summarize',out,ratingsFile],{env});
  const scored=JSON.parse(await readFile(path.join(out,'answer-scores.json')));assert.equal(scored.pairs.length,2);assert.equal(scored.losses,2);assert(scored.ratings.filter(r=>r.mode==='hybrid').every(r=>r.total===10&&!r.successfulGrounded&&r.materialVeto));
 }finally{await rm(directory,{recursive:true,force:true});}
});
