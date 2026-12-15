import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scheduleSemanticIndex} from '../lib/embeddings/scheduling.ts';
import {searchSemanticCandidates,semanticIndexStatus} from '../lib/embeddings/candidates.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {vectorSpaceId} from '../lib/embeddings/provider.ts';
import {indexingPolicy} from '../lib/embeddings/persistence.ts';
import {executeIndexJob} from '../lib/embeddings/indexer.ts';
import {createEmbeddingProvider} from '../lib/embeddings/provider.ts';
import {configuredEmbeddingProvider} from '../lib/embeddings/config.ts';
import {configuredEmbeddingIdentity} from '../lib/embeddings/settings.ts';
import {createClient} from '@supabase/supabase-js';

test('disabled ingestion does no DB or model work, including invalid unused configuration',async()=>{
  const db={rpc:()=>{throw Error('DB must not be reached');}};
  for(const env of [{},{EMBEDDING_MODE:'disabled',EMBEDDING_INDEXING_ENABLED:'true'},
    {EMBEDDING_MODE:'local',EMBEDDING_MODEL:'invalid',EMBEDDING_INDEXING_ENABLED:'false'}])
    await scheduleSemanticIndex(db,'org','analysis',env);
});
test('enabled local scheduling is a bounded durable enqueue with complete model identity',async()=>{
  const calls=[];await scheduleSemanticIndex({rpc:(name,args)=>({abortSignal:async signal=>{assert(signal instanceof AbortSignal);calls.push({name,args});return {error:null};}})},'org','analysis',
    {EMBEDDING_MODE:'local',EMBEDDING_INDEXING_ENABLED:'true',EMBEDDING_MODEL_DIR:'missing-test-model'});
  assert.equal(calls.length,1);assert.equal(calls[0].name,'enqueue_semantic_index');
  assert.equal(calls[0].args.p_space,vectorSpaceId(codeRankFp32.identity));assert.equal(calls[0].args.p_policy,indexingPolicy('local'));
  assert.equal(calls[0].args.p_org,'org');assert.equal(calls[0].args.p_analysis,'analysis');
});
test('enqueue identity exactly matches local and endpoint/prefix-specific API inference identities',async()=>{
  const api={EMBEDDING_MODE:'api',EMBEDDING_REMOTE_AUTHORIZED:'true',EMBEDDING_PROVIDER:'openai',EMBEDDING_ENDPOINT:'https://example.invalid/v1/embeddings',
    EMBEDDING_API_KEY:'never-transmitted',EMBEDDING_MODEL:'test-model',EMBEDDING_MODEL_REVISION:'1',EMBEDDING_DIMENSIONS:'3',
    EMBEDDING_TOKENIZER:'test',EMBEDDING_PREPROCESSING:'raw',EMBEDDING_POOLING:'test',EMBEDDING_NORMALIZATION:'none',EMBEDDING_ARTIFACT_REVISION:'1'};
  for(const env of [{EMBEDDING_MODE:'local'},api,{...api,EMBEDDING_QUERY_PREFIX:'query: ',EMBEDDING_DOCUMENT_PREFIX:'document: '},
    {...api,EMBEDDING_ENDPOINT:'https://another.invalid/embeddings'},{...api,EMBEDDING_PROVIDER:'voyage'}]) {
    const provider=configuredEmbeddingProvider(env);
    try{assert.deepEqual(configuredEmbeddingIdentity(env),provider.identity);}finally{await provider.close();}
  }
  assert.notEqual(vectorSpaceId(configuredEmbeddingIdentity(api)),vectorSpaceId(configuredEmbeddingIdentity({...api,EMBEDDING_QUERY_PREFIX:'changed'})));
});
test('optional enqueue failure cannot fail ingestion or log raw source/provider/DB errors',async()=>{
  const original=console.error,logs=[];console.error=v=>logs.push(v);
  try {await scheduleSemanticIndex({rpc:()=>({abortSignal:async()=>({error:{message:'SECRET password and repository source'}})})},'org','analysis',
    {EMBEDDING_MODE:'local',EMBEDDING_INDEXING_ENABLED:'true'});}finally{console.error=original;}
  assert.equal(logs.length,1);assert(!logs[0].includes('SECRET'));assert.equal(JSON.parse(logs[0]).event,'semantic_index_enqueue_failed');
});
test('optional enqueue aborts a stalled transport within its five-second deadline',async()=>{
  let aborted=false;const logs=[],original=console.error;console.error=v=>logs.push(v);
  const db=createClient('https://example.invalid','test-key',{global:{fetch:async(_url,init)=>new Promise((_,reject)=>{
    init.signal.addEventListener('abort',()=>{aborted=true;reject(new DOMException('request aborted','AbortError'));},{once:true});
  })},auth:{persistSession:false,autoRefreshToken:false}});
  const started=performance.now();
  const keepAlive=setTimeout(()=>{},6500);
  try {await scheduleSemanticIndex(db,'org','analysis',{EMBEDDING_MODE:'local',EMBEDDING_INDEXING_ENABLED:'true'});}
  finally {clearTimeout(keepAlive);console.error=original;}
  assert(aborted);assert(performance.now()-started<6500);assert.equal(logs.length,1);
});
const pin={organizationId:'org',analysisId:'analysis',publicationId:'publication',identity:{...codeRankFp32.identity,dimensions:3},mode:'local'};
test('candidate service rejects invalid vectors and top-K before transport',async()=>{
  const db={rpc:()=>{throw Error('transport not expected');}};
  for(const vector of [[],[0,0,0],[1,2],[NaN,2,3],[Infinity,2,3]])await assert.rejects(searchSemanticCandidates(db,pin,vector));
  for(const k of [0,101,1.5])await assert.rejects(searchSemanticCandidates(db,pin,[1,2,3],k));
});
test('candidate service pins every request and keeps unavailable distinct from an empty ready index',async()=>{
  const calls=[],db={rpc:async(name,args)=>{calls.push({name,args});return {data:{status:'unavailable'},error:null};}};
  assert.deepEqual(await searchSemanticCandidates(db,pin,[1,2,3]),{status:'unavailable'});
  assert.deepEqual(await semanticIndexStatus(db,pin),{status:'unavailable'});
  for(const c of calls){assert.equal(c.args.p_org,pin.organizationId);assert.equal(c.args.p_publication,pin.publicationId);assert.equal(c.args.p_space,vectorSpaceId(pin.identity));}
});
test('candidate errors remain infrastructure errors rather than repository relevance decisions',async()=>{
  await assert.rejects(searchSemanticCandidates({rpc:async()=>({data:null,error:{message:'SECRET'}})},pin,[1,2,3]),/^Error: Semantic candidate lookup failed$/);
});
test('cancelled executor skips source reads and leaves a resumable durable failure',async()=>{
  const identity={...codeRankFp32.identity,dimensions:3},provider=createEmbeddingProvider({identity,maxBatch:2,maxInputBytes:1024,embed:async()=>{throw Error('inference not expected');}});
  const controller=new AbortController();controller.abort();const actions=[];
  try {
    await assert.rejects(executeIndexJob({load:()=>{throw Error('source read not expected');},control:async(...args)=>actions.push(args)},
      {id:'job',lease:'lease',space_id:vectorSpaceId(identity),mode:'local',policy:indexingPolicy('local')},provider,
      {signal:controller.signal,tokenCount:()=>2}),e=>e.code==='cancelled');
    assert.equal(actions[0][1],'retry');assert.equal(actions[0][2],'cancelled');
  } finally {await provider.close();}
});
