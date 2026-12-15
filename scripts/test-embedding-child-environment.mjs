import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createLocalBackend} from '../lib/embeddings/local.ts';
import {createEmbeddingProvider} from '../lib/embeddings/provider.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';

if(process.argv[2]==='--probe'){
  const directory=process.argv[3],backend=createLocalBackend({modelDirectory:path.join(directory,'missing-model'),runtimeDirectory:path.join(directory,'missing-runtime'),threads:1,batchSize:1,manifest:codeRankFp32});
  const provider=createEmbeddingProvider(backend,{timeoutMs:2000});
  try{assert.equal((await provider.embed({kind:'query',inputs:['sentinel test']})).code,'missing-model');}finally{await provider.close();}
}else test('native child does not reload parent env files or execute parent preloads',()=>{
  const directory=mkdtempSync(path.join(tmpdir(),'anatomy-child-env-'));
  try{
    const env=path.join(directory,'sentinel.env'),hook=path.join(directory,'preload.mjs'),proof=path.join(directory,'child-proof.json');
    writeFileSync(env,'ANATOMY_EMBEDDING_SENTINEL=harmless-test-only\n');
    writeFileSync(hook,`import {writeFileSync} from 'node:fs'; if(typeof process.send==='function')writeFileSync(${JSON.stringify(proof)},JSON.stringify({sentinelPresent:process.env.ANATOMY_EMBEDDING_SENTINEL!==undefined}));`);
    const result=spawnSync(process.execPath,['--env-file='+env,'--import',pathToFileURL(hook).href,fileURLToPath(import.meta.url),'--probe',directory],{encoding:'utf8',timeout:10000});
    assert.equal(result.status,0,result.stderr);
    const observed=existsSync(proof)?JSON.parse(readFileSync(proof)):null;
    assert.equal(observed,null,'Native child must not inherit --env-file or --import');
  }finally{rmSync(directory,{recursive:true,force:true});}
});
