import assert from 'node:assert/strict';
import {execFile,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream,readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local acceptance required');
const model=process.env.EMBEDDING_EXPORT_DIR;
if(process.argv[2]!=='--child'){
 const configs=[];for(const threads of [1,2,4])for(const batch of [1,2,4])configs.push({threads,batch,graph:'all',mode:'sequential',ep:'cpu'});
 for(const graph of ['disabled','basic','extended'])configs.push({threads:2,batch:2,graph,mode:'sequential',ep:'cpu'});
 configs.push({threads:2,batch:2,graph:'all',mode:'parallel',ep:'cpu'});
 if(process.platform==='win32')configs.push({threads:2,batch:2,graph:'all',mode:'sequential',ep:'dml'});
 const gpuOnly=process.argv.includes('--gpu-only'),device=process.argv.find(a=>a.startsWith('--device='));
 const selected=gpuOnly?configs.filter(c=>c.ep==='dml').map(c=>({...c,deviceId:Number(device?.slice(9)??0)})):configs;
 const env={NODE_ENV:'production',EMBEDDING_LOCAL_ACCEPTANCE:'true',EMBEDDING_EXPORT_DIR:model,EMBEDDING_BENCH_CORPUS:process.env.EMBEDDING_BENCH_CORPUS};for(const key of ['PATH','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramW6432'])if(process.env[key])env[key]=process.env[key];
 for(const config of selected){const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--child',JSON.stringify(config)],{encoding:'utf8',env,timeout:180000,maxBuffer:1024*1024});if(r.status===0)process.stdout.write(r.stdout);else console.log(JSON.stringify({config,failed:true,exit:r.status,signal:r.signal,errorCode:r.error?.code??null}));}
}else{
 const config=JSON.parse(process.argv[3]),hash=createHash('sha256');for await(const b of createReadStream(path.join(model,'model.onnx')))hash.update(b);assert.equal(hash.digest('hex'),'83c6af49fe1e5bbc1ea25a6897a7d6485e8af14b884510415318d721e81dfe9d');
 const require=createRequire(path.resolve('tools/embeddings/runtime/package.json')),ort=require('onnxruntime-node'),{Tokenizer}=require('@huggingface/tokenizers');assert.equal(ort.env.versions.node,'1.23.2');
 const tokenizer=new Tokenizer(JSON.parse(readFileSync(path.join(model,'tokenizer.json'))),JSON.parse(readFileSync(path.join(model,'tokenizer_config.json'))));
 const gpuRows=[];let gpuTimer,gpuPending=Promise.resolve(),sampling=false;
 if(config.ep==='dml'){const sample=()=>{if(sampling)return gpuPending;sampling=true;gpuPending=new Promise(resolve=>execFile('nvidia-smi',['--query-gpu=memory.used,utilization.gpu','--format=csv,noheader,nounits'],{encoding:'utf8',timeout:2000},(_error,stdout)=>{const row=stdout?.trim().split(',').map(Number);if(row?.length===2&&row.every(Number.isFinite))gpuRows.push(row);sampling=false;resolve();}));return gpuPending;};await sample();gpuTimer=setInterval(()=>{void sample();},500);gpuTimer.unref();}
 const ep=config.ep==='dml'&&config.deviceId!==undefined?{name:'dml',deviceId:config.deviceId}:config.ep;
 const available=ort.listSupportedBackends();const at=performance.now(),session=await ort.InferenceSession.create(path.join(model,'model.onnx'),{executionProviders:[ep],intraOpNumThreads:config.threads,interOpNumThreads:1,executionMode:config.mode,graphOptimizationLevel:config.graph,enableMemPattern:config.ep!=='dml'}),initializationMs=performance.now()-at;
 const chunks=JSON.parse(readFileSync(process.env.EMBEDDING_BENCH_CORPUS)).filter(c=>c.text.trim()),docs=Array.from({length:32},(_,i)=>chunks[Math.floor(i*chunks.length/32)].text);
 async function run(inputs){const e=inputs.map(t=>tokenizer.encode(t).ids),w=Math.max(...e.map(t=>t.length));assert.ok(w<=1024);const ids=new BigInt64Array(inputs.length*w),mask=new BigInt64Array(ids.length);e.forEach((t,i)=>t.forEach((v,j)=>{ids[i*w+j]=BigInt(v);mask[i*w+j]=1n;}));const shape=[inputs.length,w],r=await session.run({input_ids:new ort.Tensor('int64',ids,shape),attention_mask:new ort.Tensor('int64',mask,shape),token_type_ids:new ort.Tensor('int64',new BigInt64Array(ids.length),shape)});assert.equal(r.embeddings.type,'float32');assert.equal(r.embeddings.data.length,inputs.length*768);const v=Array.from(r.embeddings.data);assert.ok(v.every(Number.isFinite)&&v.some(x=>x!==0));for(const value of Object.values(r))value.dispose();return v;}
 const ref=JSON.parse(readFileSync(path.join(model,'reference-parity.json'))),record=ref.records.find(r=>r.kind==='query'),prefix='Represent this query for searching relevant code: ';
 const v=await run(record.inputs.map(t=>prefix+t));let maxError=0;v.forEach((x,i)=>{maxError=Math.max(maxError,Math.abs(x-record.reference[Math.floor(i/768)][i%768]));});
 const cpu=process.cpuUsage(),start=performance.now();for(let i=0;i<docs.length;i+=config.batch)await run(docs.slice(i,i+config.batch));const elapsedMs=performance.now()-start,used=process.cpuUsage(cpu);
 const latencies=[];for(let i=0;i<12;i++){const t=performance.now();await run([prefix+'Find source integrity checks']);latencies.push(performance.now()-t);}latencies.sort((a,b)=>a-b);
 let referenceParity=null;
 if(config.ep==='dml'&&config.deviceId!==undefined){let cases=0,absolute=0,total=0,n=0,minimumCosine=1,paddingMax=0;
  for(const record of ref.records){if(record.inputs.some(t=>!t.trim()))continue;const inputs=record.inputs.map(t=>record.kind==='query'?prefix+t:t),actual=await run(inputs);
   for(let row=0;row<inputs.length;row++){const single=await run([inputs[row]]);let dot=0,aa=0,bb=0;for(let column=0;column<768;column++){const value=actual[row*768+column],expected=record.reference[row][column],error=Math.abs(value-expected);absolute=Math.max(absolute,error);total+=error;n++;dot+=value*expected;aa+=value*value;bb+=expected*expected;paddingMax=Math.max(paddingMax,Math.abs(value-single[column]));}minimumCosine=Math.min(minimumCosine,dot/Math.sqrt(aa*bb));}cases++;}
  referenceParity={cases,maxAbsoluteError:absolute,meanAbsoluteError:total/n,minimumCosine,paddingMax,passed:absolute<=.002&&total/n<=.0002&&minimumCosine>=.99999&&paddingMax<=.002};
 }
 clearInterval(gpuTimer);
 await gpuPending;
 console.log(JSON.stringify({config,available,documents:docs.length,initializationMs,elapsedMs,documentsPerSecond:docs.length*1000/elapsedMs,cpuMs:(used.user+used.system)/1000,peakRssKb:process.resourceUsage().maxRSS,rssBytes:process.memoryUsage().rss,queryP50Ms:latencies[6],queryP95Ms:latencies[11],maxReferenceError:maxError,referenceParity,gpu:gpuRows.length?{samples:gpuRows.length,initialMemoryMiB:gpuRows[0][0],peakMemoryMiB:Math.max(...gpuRows.map(r=>r[0])),peakUtilizationPercent:Math.max(...gpuRows.map(r=>r[1])),systemWide:true,asynchronousSampling:true,peakIncludesReferenceStress:referenceParity!==null}:null}));await session.release();
}
