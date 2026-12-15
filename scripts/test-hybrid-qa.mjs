import assert from 'node:assert/strict';
import path from 'node:path';
import {qaHarness} from './qa-performance-harness.mjs';
import {createSourceIndex} from '../lib/semantic/coordinates.ts';
import {sourceId} from '../lib/semantic/identity.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {vectorSpaceId} from '../lib/embeddings/provider.ts';
import {closeQueryEmbeddingOwner} from '../lib/embeddings/query-owner.ts';

const h=await qaHarness(process.argv[2]??process.cwd());let passed=0,ready=false,statusCalls=0,searchCalls=0;
const check=async(name,body)=>{await body();passed++;h.log('PASS hybrid Q&A '+name);};
const oldRpc=h.state.db.rpc;
const file=h.state.tables.files.find(f=>f.path.includes('auth-service'))??h.state.tables.files[0];
const raw=h.state.tables.file_contents.find(c=>c.content_hash===file.hash).payload;
const repositoryKey='https://github.com/mock/fixture';
const extent=createSourceIndex({id:sourceId(repositoryKey,file.path,file.hash),path:file.path,sha256:file.hash,bytes:raw.length,generated:false},raw).span(0,raw.length);
h.state.db.rpc=(name,args)=>{
  if(!['semantic_index_status','search_semantic_candidates'].includes(name))return oldRpc(name,args);
  return {abortSignal:async signal=>{
    signal.throwIfAborted();await h.state.query(name);
    if(!h.state.allowed)return {data:null,error:{code:'42501'}};
    if(name==='semantic_index_status'){statusCalls++;return {data:ready?{status:'ready',id:'index-a',identity:codeRankFp32.identity,publicationId:h.state.publication,discoveryComplete:true,expectedFiles:1,filesComplete:1}:{status:'pending'},error:null};}
    searchCalls++;
    return {data:{status:'ready',indexId:'index-a',publicationId:h.state.publication,spaceId:vectorSpaceId(codeRankFp32.identity),candidates:[{
      unit_id:'unit-a',chunk_id:'chunk-a',file_id:file.id,path:file.path,content_hash:file.hash,start_byte:0,end_byte:raw.length,distance:0.2,
      metadata:{extent,coordinates:'utf8-bytes-half-open/lines-1/columns-byte-0',scope:{organizationId:h.state.orgId,analysisId:'analysis-a',publicationId:h.state.publication,revision:'revision-a',repositoryKey}}
    }]},error:null};
  }};
};
Object.assign(process.env,{EMBEDDING_QUERY_ENABLED:'true',EMBEDDING_MODE:'local',EMBEDDING_QUERY_TOPOLOGY:'single-host-shared-lock',EMBEDDING_RESOURCE_LOCK:path.resolve('.cache/stage3c/test.lock'),EMBEDDING_QUERY_MODULE:path.resolve('scripts/fixtures/hybrid-provider.mjs')});
try {
  await check('successful indexed routing never initializes embeddings or checks semantic status',async()=>{
    const run=await h.ask('Where is AuthService defined?');assert.equal(run.result.ok,true);assert.equal(run.result.answerSource,'indexed');
    assert.equal(statusCalls,0);assert.equal(globalThis.__hybridProviderCalls??0,0);assert.equal(run.providerCalls,0);
  });
  await check('pending index falls back and cannot cache away future hybrid retrieval',async()=>{
    const q='How does AuthService revoke authentication?';
    const first=await h.ask(q);assert.equal(first.result.ok,true);assert.equal(globalThis.__hybridProviderCalls??0,0);
    ready=true;const second=await h.ask(q);assert.equal(second.result.ok,true);assert.equal(second.stages.earlyHit,false);
    assert.equal(second.stages.queryEmbeddingCalls,1);assert.equal(second.stages.semanticSearchCalls,1);assert.equal(second.result.cached,false);
    const third=await h.ask(q);assert.equal(third.stages.queryEmbeddingCalls,1);assert.equal(third.result.cached,false);
  });
  await check('arbitrary wording reaches existing grounded generation with verified semantic source',async()=>{
    const run=await h.ask('How are signed credentials invalidated?');assert.equal(run.result.ok,true,JSON.stringify(run.result));
    assert(run.result.retrieval.files.some(f=>f.path===file.path));assert(run.result.citations.length>0);assert.equal(run.providerCalls,1);
  });
  await check('caller revocation during inference prevents search and final answer',async()=>{
    const before=searchCalls;globalThis.__hybridBeforeEmbedding=()=>{h.state.allowed=false;};
    const run=await h.ask('How are credentials rotated and expired?');assert.equal(run.result.ok,false);assert.equal(searchCalls,before);
    h.state.allowed=true;globalThis.__hybridBeforeEmbedding=undefined;
  });
  h.log(JSON.stringify({passed,failed:0,modelFree:true,mockGeneration:true,statusCalls,searchCalls,embeddingCalls:globalThis.__hybridProviderCalls}));
} finally {await closeQueryEmbeddingOwner();h.close();}
