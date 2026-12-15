import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {exclusivelyOwnedBackend} from '../lib/embeddings/resource.ts';
import {createEmbeddingProvider} from '../lib/embeddings/provider.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {queryEmbeddingProvider,closeQueryEmbeddingOwner} from '../lib/embeddings/query-owner.ts';

test('independent provider owners cannot overlap native sessions and release follows close',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'anatomy-hybrid-owner-')),lock=path.join(directory,'inference.lock');
  const events=[];let active=0,maxActive=0;
  const backend=name=>({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:1024,
    embed:async()=>{active++;maxActive=Math.max(active,maxActive);events.push(name+' embed');return [Array(768).fill(1)];},
    close:async()=>{events.push(name+' close');active=Math.max(0,active-1);}});
  const a=createEmbeddingProvider(exclusivelyOwnedBackend(backend('a'),lock));
  const b=createEmbeddingProvider(exclusivelyOwnedBackend(backend('b'),lock));
  try {
    assert.equal((await a.embed({kind:'query',inputs:['question']})).ok,true);
    assert.deepEqual(await b.embed({kind:'query',inputs:['question']}),{ok:false,code:'queue-full'});
    await a.close();assert.equal((await b.embed({kind:'query',inputs:['question']})).ok,true);
    assert.equal(maxActive,1);assert.deepEqual(events,['a embed','a close','b embed']);
  } finally {await a.close();await b.close();await rm(directory,{recursive:true,force:true});}
});
test('crash residue is never stolen or deleted by a competing owner',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'anatomy-hybrid-residue-')),lock=path.join(directory,'inference.lock');
  await writeFile(lock,'existing-owner');
  const provider=createEmbeddingProvider(exclusivelyOwnedBackend({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:1024,embed:async()=>{throw Error('must not initialize');}},lock));
  try {assert.equal((await provider.embed({kind:'query',inputs:['question']})).code,'queue-full');await provider.close();assert.equal(await readFile(lock,'utf8'),'existing-owner');}
  finally {await provider.close();await rm(directory,{recursive:true,force:true});}
});
test('an independent Node process cannot bypass the shared ownership lock',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'anatomy-hybrid-process-')),lock=path.join(directory,'inference.lock');
  await writeFile(lock,'parent-owned');
  const source=`import {exclusivelyOwnedBackend} from ${JSON.stringify(pathToFileURL(path.resolve('lib/embeddings/resource.ts')).href)};
    const backend=exclusivelyOwnedBackend({embed:async()=>{throw Error('must not initialize');}},process.argv[1]);
    try{await backend.embed('query',['question'],new AbortController().signal);}catch(error){process.stdout.write(error.code);}finally{await backend.close();}`;
  try {
    const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e',source,lock],{env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH}});
    assert.equal(stdout,'queue-full');assert.equal(await readFile(lock,'utf8'),'parent-owned');
  }finally{await rm(directory,{recursive:true,force:true});}
});
test('query admission retains one active slot and bounded pending work after cancellation',async()=>{
  let release,started=0;
  const provider=createEmbeddingProvider({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:1024,
    embed:async(_kind,_inputs,signal)=>{started++;await new Promise(resolve=>{release=resolve;signal.addEventListener('abort',resolve,{once:true});});return [Array(768).fill(1)];}}, {queue:1,timeoutMs:10000});
  try {
    const controller=new AbortController();const a=provider.embed({kind:'query',inputs:['a'],signal:controller.signal});
    const b=provider.embed({kind:'query',inputs:['b']});
    assert.equal((await provider.embed({kind:'query',inputs:['c']})).code,'queue-full');
    controller.abort();assert.equal((await a).code,'cancelled');
    await new Promise(resolve=>setImmediate(resolve));assert.equal(started,2);release();assert.equal((await b).ok,true);
  }finally{await provider.close();}
});
test('failed query factory loading is evicted so corrected configuration can recover',async()=>{
  const keys=['EMBEDDING_MODE','EMBEDDING_QUERY_TOPOLOGY','EMBEDDING_QUERY_MODULE','EMBEDDING_RESOURCE_LOCK'];
  const before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  try {
    await closeQueryEmbeddingOwner();
    Object.assign(process.env,{EMBEDDING_MODE:'local',EMBEDDING_QUERY_TOPOLOGY:'single-host-shared-lock',EMBEDDING_RESOURCE_LOCK:path.resolve('.cache/stage3c/no-native.lock'),EMBEDDING_QUERY_MODULE:path.resolve('.cache/stage3c/missing-factory.ts')});
    await assert.rejects(queryEmbeddingProvider());
    process.env.EMBEDDING_QUERY_MODULE=path.resolve('scripts/fixtures/hybrid-provider.mjs');
    assert(await queryEmbeddingProvider(),'A failed import must not pin the old configuration forever');
  }finally{await closeQueryEmbeddingOwner();for(const key of keys)if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}
});
test('abrupt process termination is recovered while live-owner and cross-namespace locks fail closed',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'anatomy-hybrid-stale-')),lock=path.join(directory,'inference.lock');
  try {
    // 1. Abrupt child termination leaves lock on disk; dead same-namespace PID is recovered.
    const childCode=`import {exclusivelyOwnedBackend} from ${JSON.stringify(pathToFileURL(path.resolve('lib/embeddings/resource.ts')).href)};
      const backend=exclusivelyOwnedBackend({identity:{model:'m',revision:'r',dimensions:768,tokenizer:'t',preprocessing:'p',pooling:'cls',normalization:'none',artifact:'a'},maxBatch:1,maxInputBytes:1024,embed:async()=>[Array(768).fill(1)]},process.argv[1]);
      await backend.embed('query',['q'],new AbortController().signal);
      process.stdout.write('locked\\n');
      setTimeout(()=>process.exit(1),50);`;
    await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['--input-type=module','-e',childCode,lock],{stdio:['ignore','pipe','pipe']});
      child.on('exit',()=>resolve());
      child.on('error',reject);
    });
    const recovered=createEmbeddingProvider(exclusivelyOwnedBackend({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:1024,embed:async()=>[Array(768).fill(1)]},lock));
    assert.equal((await recovered.embed({kind:'query',inputs:['q']})).ok,true);
    await recovered.close();

    // 2. Live same-host PID is never stolen and surfaces actionable recovery instructions.
    const liveOwner={version:1,token:'live-tok',pid:process.pid,platform:process.platform,hostname:os.hostname(),bootId:null,bootApproxMs:Math.floor(Date.now()-os.uptime()*1000),startedAt:'2020-01-01T00:00:00.000Z'};
    await writeFile(lock,JSON.stringify(liveOwner));
    const liveBackend=exclusivelyOwnedBackend({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:1024,embed:async()=>{throw Error('must not run');}},lock);
    await assert.rejects(()=>liveBackend.embed('query',['q'],new AbortController().signal),(err)=>err.code==='queue-full'&&/confirm that process\/container has exited/.test(err.message));

    // 3. Cross-namespace lock (e.g. Linux Docker container vs Windows host) is never stolen even if timestamp is old.
    const crossNs={...liveOwner,token:'cross-tok',platform:process.platform==='win32'?'linux':'win32',hostname:'other-container-host'};
    await writeFile(lock,JSON.stringify(crossNs));
    const crossBackend=exclusivelyOwnedBackend({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:1024,embed:async()=>{throw Error('must not run');}},lock);
    await assert.rejects(()=>crossBackend.embed('query',['q'],new AbortController().signal),(err)=>err.code==='queue-full'&&/other-container-host/.test(err.message));
  } finally {await rm(directory,{recursive:true,force:true});}
});
test('host restart stale lock is recovered safely under simultaneous acquisition',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'anatomy-hybrid-race-')),lock=path.join(directory,'inference.lock');
  try {
    const rebooted={version:1,token:'old-boot',pid:process.pid,platform:process.platform,hostname:os.hostname(),bootId:null,bootApproxMs:Math.floor(Date.now()-os.uptime()*1000)-120_000,startedAt:'2020-01-01T00:00:00.000Z'};
    await writeFile(lock,JSON.stringify(rebooted));
    let active=0,maxActive=0;
    const make=(name)=>createEmbeddingProvider(exclusivelyOwnedBackend({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:1024,
      embed:async()=>{active++;maxActive=Math.max(active,maxActive);return [Array(768).fill(1)];},
      close:async()=>{active=Math.max(0,active-1);}},lock));
    const p1=make('1'),p2=make('2');
    const [r1,r2]=await Promise.all([p1.embed({kind:'query',inputs:['a']}),p2.embed({kind:'query',inputs:['b']})]);
    assert.equal([r1.ok,r2.ok].filter(Boolean).length,1);
    assert.equal(maxActive,1);
    await p1.close();await p2.close();
  } finally {await rm(directory,{recursive:true,force:true});}
});
