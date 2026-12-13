import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {createHash,randomUUID,randomInt} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const argv=process.argv.slice(2),command=argv[0],read=f=>JSON.parse(readFileSync(f)),sha=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
const option=(key,fallback)=>argv.find(a=>a.startsWith(key+'='))?.slice(key.length+1)??fallback;
const write=(f,value)=>writeFileSync(f,JSON.stringify(value,null,2));
const checkFreeze=(freeze,root)=>{for(const [f,h]of Object.entries({...freeze.hashes,...freeze.instrumentationHashes}))assert.equal(sha(path.resolve(root,f)),h,'Frozen production/evaluation source changed: '+f);};
if(!command||command==='--help'){
 console.log('Offline plan: node scripts/hybrid-quality-answers.mjs plan DATA QUESTIONS OUTPUT --configuration=METADATA\nAuthorized run: STAGE3D_LIVE_GENERATION=free-tier-authorized node --env-file=.env.local scripts/hybrid-quality-answers.mjs run OUTPUT --execute-live [--limit=1]\nAnonymize outputs: node scripts/hybrid-quality-answers.mjs judge OUTPUT\nScore annotations: node scripts/hybrid-quality-answers.mjs summarize OUTPUT RATINGS.json\nConfigured generation is actual API; auth/DB are explicit mock transport and semantic search uses cached verified top40. Never an authenticated application benchmark.');
}else if(command==='plan'){
 const [dataDirectory,questionFile,directory]=argv.slice(1,4);assert(dataDirectory&&questionFile&&directory);assert(!existsSync(path.join(directory,'plan.json')),'Use a new evaluation directory');mkdirSync(directory,{recursive:true});
 const configuration=read(option('--configuration','')),manifest=read(path.join(dataDirectory,'manifest.json')),spec=read(questionFile),root=path.resolve(option('--root',process.cwd()));
 const sourceFiles=['lib/analysis/answer-question.ts','lib/ai/retrieval.ts','lib/ai/retrieval-loop.ts','lib/ai/hybrid-fusion.ts','lib/ai/planner.ts','lib/ai/deterministic.ts','lib/ai/prompts.ts','lib/ai/tasks.ts','lib/ai/client.ts','lib/ai/budget.ts','lib/embeddings/query.ts','lib/embeddings/query-owner.ts','lib/embeddings/model-manifest.ts','lib/analysis/question-publication.ts','lib/content/read.ts'];
 // Refactoring must not leave stage implementations outside a new policy freeze.
 sourceFiles.push('lib/analysis/qa-cache.ts','lib/ai/coverage.ts','lib/ai/retrieval-owner.ts','lib/ai/retrieval-model.ts','lib/ai/retrieval-query.ts','lib/ai/retrieval-windows.ts',
  'lib/ai/retrieval-source.ts','lib/ai/retrieval-discovery.ts','lib/ai/retrieval-expansion.ts',
  'lib/ai/retrieval-evidence.ts','lib/ai/retrieval-coverage.ts','lib/analysis/qa-request.ts',
  'lib/ai/packaging.ts','lib/ai/concepts/discovery.ts','lib/ai/concepts/mapping.ts','lib/qa/retrieval-trace.ts');
 const instrumentation=['scripts/qa-performance-harness.mjs','scripts/embedding-lexical-evaluation.mjs','scripts/hybrid-quality-answer-worker.mjs','scripts/hybrid-quality-answers.mjs'];
 const freeze={baseline:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),evaluationRevision:option('--revision','r0'),generation:configuration.generation,embedding:configuration.embedding,embeddingSpace:manifest.spaceId,hashes:Object.fromEntries(sourceFiles.map(f=>[f,sha(path.join(root,f))])),instrumentationHashes:Object.fromEntries(instrumentation.map(f=>[f,sha(path.join(root,f))])),createdAt:new Date().toISOString()};
 const freezeFile=path.resolve(directory,'policy-freeze.json');write(freezeFile,freeze);
 const questions=spec.questions.filter(q=>q.kind!=='factual-control');assert(questions.length>0&&questions.length<=6,'At most six distinct paired questions');
 const paired=questions.map(q=>({q,repeat:false}));if(paired.length<6)paired.push({q:questions[0],repeat:true});
 const jobs=[];for(const [index,pair]of paired.entries())for(const mode of index%2?['hybrid','lexical']:['lexical','hybrid'])jobs.push({question:pair.q,mode,repeat:pair.repeat,pairId:'pair-'+String(index+1).padStart(2,'0'),allowGeneration:true});
 for(const q of spec.questions.filter(q=>q.kind==='factual-control'))jobs.push({question:q,mode:'lexical',repeat:false,pairId:'factual',allowGeneration:false});
 const safeId=q=>assert(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(q.id));for(const q of spec.questions)safeId(q);
 const plan={runId:randomUUID(),root,dataDirectory:path.resolve(dataDirectory),freezeFile,questionFile:path.resolve(questionFile),authorship:spec.authorship,independentAcceptance:false,maxGenerationRequests:12,completed:false,capabilities:{actualGenerationAPI:'opt-in only',authenticatedApp:false,actualPostgres:false,authAndDb:'mock',semantic:'cached exact top40; production source admission'},jobs:[]};
 for(const [i,item]of jobs.entries()){
  const profile=manifest.corpora.find(p=>p.id===item.question.corpus);assert(profile);
  const profileInput=Object.fromEntries(['id','repository','revision','directory','includePrefixes','sourceDigest','files','chunks'].map(k=>[k,profile[k]]));
  const name=String(i+1).padStart(2,'0')+'-'+item.question.id+'-'+item.mode,jobFile=path.resolve(directory,name+'.job.json'),output=path.resolve(directory,name+'.json');
  // Expected labels, categories and rubrics are deliberately not worker inputs.
  write(jobFile,{root,dataDirectory:plan.dataDirectory,freezeFile,profile:profileInput,question:{id:item.question.id,q:item.question.q},mode:item.mode,repeat:item.repeat,allowGeneration:item.allowGeneration});
  plan.jobs.push({name,jobFile,output,pairId:item.pairId,questionId:item.question.id,mode:item.mode,repeat:item.repeat,allowGeneration:item.allowGeneration});
 }
 write(path.join(directory,'plan.json'),plan);console.log(JSON.stringify({plannedPairs:paired.length,deterministicControls:jobs.length-paired.length*2,maxGenerationRequests:12,authorship:spec.authorship,liveRequestsMade:0}));
}else if(command==='run'){
 const directory=argv[1],planFile=path.join(directory,'plan.json'),plan=read(planFile),freeze=read(plan.freezeFile);
 assert(argv.includes('--execute-live'),'Live API execution must be explicitly requested');assert.equal(process.env.STAGE3D_LIVE_GENERATION,'free-tier-authorized');
 checkFreeze(freeze,plan.root);const limit=Number(option('--limit','100'));let executed=0;
 for(const job of plan.jobs){
  if(existsSync(job.output)){const prior=read(job.output);assert(!prior.providerFailure&&!prior.harnessFailure&&!(prior.outcome?.ok===false&&prior.metrics?.failedAt==='provider'),'Previous blocker requires a separately identified revision, not retry');continue;}
  if(executed>=limit)break;
  const previous=plan.jobs.filter(j=>existsSync(j.output)).map(j=>read(j.output));
  const calls=previous.reduce((n,r)=>n+(r.actualGenerationRequests??0),0);assert(calls+(job.allowGeneration?1:0)<=plan.maxGenerationRequests,'Authorized generation cap');
  const latest=previous.filter(r=>r.actualGenerationRequests>0).map(r=>Date.parse(r.finishedAt)).sort((a,b)=>b-a)[0];
  const delay=latest?Math.max(0,16000-(Date.now()-latest)):0;if(delay)await new Promise(r=>setTimeout(r,delay));
  checkFreeze(freeze,plan.root);
  const worker=path.join(path.dirname(fileURLToPath(import.meta.url)),'hybrid-quality-answer-worker.mjs');
  const code=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[worker,job.jobFile,job.output],{cwd:plan.root,env:process.env,windowsHide:true,stdio:['ignore','pipe','pipe']});let summary='';child.stdout.on('data',b=>summary+=b);child.stderr.on('data',()=>{});child.on('error',reject);child.on('exit',n=>{if(summary.trim())console.log(summary.trim());resolve(n);});});
  executed++;const result=existsSync(job.output)?read(job.output):null;
  if(code||!result||result.harnessFailure||result.providerFailure||(result.outcome?.ok===false&&['provider','authorization','serving'].includes(result.metrics?.failedAt))){plan.blocked={job:job.name,reason:result?.providerFailure?'provider rejected request':'workflow/provider failure',statuses:result?.requests?.map(r=>r.status??null)??[]};write(planFile,plan);process.exitCode=1;break;}
 }
 checkFreeze(freeze,plan.root);plan.completed=plan.jobs.every(j=>existsSync(j.output))&&!plan.blocked;write(planFile,plan);
}else if(command==='judge'){
 const directory=argv[1],plan=read(path.join(directory,'plan.json')),mapping=[],items=[];
 for(const job of plan.jobs.filter(j=>existsSync(j.output))){const r=read(job.output),blindId=randomUUID();mapping.push({blindId,...job});items.push({blindId,question:r.question,answer:r.outcome?.ok?r.outcome.body:r.provisionalBody??'',returnedAsFinal:r.outcome?.ok??false,citations:r.outcome?.citations??[],sourceWindows:r.finalSourceWindows,requestFailed:!r.outcome?.ok});}
 for(let i=items.length-1;i>0;i--){const j=randomInt(i+1);[items[i],items[j]]=[items[j],items[i]];}
 write(path.join(directory,'judge-map.json'),mapping);write(path.join(directory,'judge-packet.json'),{rubric:{factual:[0,4],completeness:[0,3],citations:[0,2],clarity:[0,1]},instructions:'Judge verified source; material unsupported/fabricated claims veto grounded success. Do not infer quality from file overlap. No independent human/model identity is implied.',items});console.log(JSON.stringify({answers:items.length,independentJudging:false}));
}else if(command==='summarize'){
 const directory=argv[1],ratings=read(argv[2]),mapping=read(path.join(directory,'judge-map.json')),plan=read(path.join(directory,'plan.json')),scored=[];
 for(const rating of ratings.ratings){const item=mapping.find(m=>m.blindId===rating.blindId);assert(item);for(const [key,max]of Object.entries({factual:4,completeness:3,citations:2,clarity:1}))assert(Number.isInteger(rating[key])&&rating[key]>=0&&rating[key]<=max);
  const veto=Boolean(rating.materialFabrication)||(rating.unsupportedMaterialClaims?.length??0)>0||(rating.inventedMaterialFeatures?.length??0)>0;
  const result=read(item.output);scored.push({...rating,questionId:item.questionId,pairId:item.pairId,mode:item.mode,repeat:item.repeat,total:rating.factual+rating.completeness+rating.citations+rating.clarity,materialVeto:veto,successfulGrounded:Boolean(rating.successfulGrounded)&&!veto&&Boolean(result.outcome?.ok)});
 }
 const pairs=[];for(const pairId of [...new Set(scored.filter(s=>s.pairId!=='factual').map(s=>s.pairId))]){const a=scored.find(s=>s.pairId===pairId&&s.mode==='lexical'),b=scored.find(s=>s.pairId===pairId&&s.mode==='hybrid');if(!a||!b)continue;const difference=a.materialVeto!==b.materialVeto?(b.materialVeto?-1:1):b.total-a.total;pairs.push({pairId,questionId:a.questionId,repeat:a.repeat,lexical:a.total,hybrid:b.total,outcome:difference>0?'hybrid-win':difference<0?'lexical-win':'tie'});}
 const report={judge:ratings.judge,independentAcceptance:false,planCompleted:plan.completed,blocked:plan.blocked??null,ratings:scored,pairs,wins:pairs.filter(p=>p.outcome==='hybrid-win').length,ties:pairs.filter(p=>p.outcome==='tie').length,losses:pairs.filter(p=>p.outcome==='lexical-win').length};write(path.join(directory,'answer-scores.json'),report);console.log(JSON.stringify({scored:scored.length,pairs:pairs.length,wins:report.wins,ties:report.ties,losses:report.losses}));
}else throw Error('Unknown command; use --help');
