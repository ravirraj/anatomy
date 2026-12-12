import pg from 'pg';
import path from 'node:path';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {configuredEmbeddingProvider} from '../lib/embeddings/config.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {SemanticIndexStore} from '../lib/embeddings/persistence.ts';
import {executeIndexJob} from '../lib/embeddings/indexer.ts';
import {EmbeddingError} from '../lib/embeddings/provider.ts';

// Explicit CLI, no timers/worker started by Next imports. No connection string,
// provider body, source or raw database error is logged.
const [command,...args]=process.argv.slice(2), controller=new AbortController();
process.once('SIGINT',()=>controller.abort());process.once('SIGTERM',()=>controller.abort());
const url=process.env.ANATOMY_EMBEDDING_DATABASE_URL;
if(!url)throw Error('Set dedicated ANATOMY_EMBEDDING_DATABASE_URL; see docs/STAGE3B_IMPLEMENTATION.md');
const client=new pg.Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:30000,query_timeout:35000});
client.on('error',()=>controller.abort());
let provider,locked=false,claimedJob,executorStore;
try {
  await client.connect();await client.query('set role anatomy_embedding_worker');
  const store=new SemanticIndexStore(client);executorStore=store;
  if(command==='authorize-remote') {
    if(args.length!==3||!['allow','revoke'].includes(args[2]))throw Error('configuration');
    await client.query('select semantic_indexing.authorize_remote($1,$2,$3)',[args[0],args[1],args[2]==='allow']);
    console.log(JSON.stringify({event:'semantic_remote_scope_updated'}));
  } else if(command==='cancel'||command==='resume') {
    if(args.length!==1)throw Error('configuration');
    await store.control({id:args[0],lease:null},command);console.log(JSON.stringify({event:'semantic_job_'+command}));
  } else if(command==='gc') {
    if(args.length<2||args.length>3||args[2]&&args[2]!=='--execute')throw Error('configuration');
    const {rows}=await client.query('select semantic_indexing.gc($1,$2,$3,100) result',[args[0],args[1],args[2]==='--execute']);console.log(JSON.stringify(rows[0].result));
  } else if(command==='enqueue'||command==='run') {
    const mode=process.env.EMBEDDING_MODE;
    if(!['local','api'].includes(mode))throw Error('disabled');
    // Acquire before constructing even a lazy provider. All models and modes
    // share this deployment-wide limit; a lost SQL connection aborts inference.
    if(command==='run'){locked=await store.acquireExecutor();if(!locked)throw Error('executor-busy');}
    provider=configuredEmbeddingProvider();
    if(!provider.identity)throw Error('disabled');
    if(command==='enqueue') {
      if(args.length!==2)throw Error('configuration');
      console.log(JSON.stringify({event:'semantic_enqueued',id:await store.enqueue(args[0],args[1],provider.identity,mode)}));
    } else {
      if(args.length)throw Error('configuration');
      const claimAt=performance.now(),job=await store.claim(provider.identity,mode),claimMs=performance.now()-claimAt;claimedJob=job;
      if(job) {
        let tokenCount=text=>2+Buffer.byteLength(text);
        if(mode==='local') {
          const directory=path.resolve(process.env.EMBEDDING_MODEL_DIR??'.cache/anatomy-embeddings',codeRankFp32.id+'-'+codeRankFp32.revision);
          const files={};
          // Verify tokenizer files before parsing; the isolated backend verifies
          // the complete model independently before inference.
          for(const name of ['tokenizer.json','tokenizer_config.json']) {
            const bytes=await readFile(path.join(directory,name)).catch(()=>{throw new EmbeddingError('missing-model');}),entry=codeRankFp32.files.find(f=>f.path===name);
            if(bytes.length!==entry.bytes||createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('unverified-model');
            files[name]=JSON.parse(bytes.toString('utf8'));
          }
          const require=createRequire(path.resolve(process.env.EMBEDDING_RUNTIME_DIR??'tools/embeddings/runtime','package.json'));
          let Tokenizer;try{({Tokenizer}=require('@huggingface/tokenizers'));}catch{throw new EmbeddingError('runtime-unavailable');}
          const tokenizer=new Tokenizer(files['tokenizer.json'],files['tokenizer_config.json']);
          tokenCount=text=>tokenizer.encode(text).ids.length;
        }
        const stats=await executeIndexJob(store,job,provider,{tokenCount,batchSize:Number(process.env.EMBEDDING_BATCH_SIZE??2),signal:controller.signal});
        console.log(JSON.stringify({event:'semantic_index_completed',jobId:job.id,claimMs,...stats}));
      } else console.log(JSON.stringify({event:'semantic_no_pending_job'}));
    }
  } else throw Error('configuration');
} catch(error) {
  const codes=['configuration','disabled','executor-busy','unverified-model'];
  const code=error instanceof EmbeddingError?error.code:codes.includes(error?.message)?error.message:'operation-failed';
  if(claimedJob)await executorStore.control(claimedJob,'fail',code).catch(()=>{});
  console.error(JSON.stringify({event:'semantic_executor_failed',code}));
  process.exitCode=1;
} finally {
  await provider?.close();
  if(locked)await client.query('select pg_advisory_unlock(734219,1)').catch(()=>{});
  await client.end().catch(()=>{});
}
