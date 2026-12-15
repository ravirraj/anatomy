import assert from 'node:assert/strict';
import {test} from 'node:test';
import {explicitSymbolAnchor,fuseSeedWindows} from '../lib/ai/hybrid-fusion.ts';
import {createSemanticRequest,SemanticAuthorizationError} from '../lib/embeddings/query.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {vectorSpaceId} from '../lib/embeddings/provider.ts';
import {createHash} from 'node:crypto';
import {createSourceIndex} from '../lib/semantic/coordinates.ts';
import {sourceId} from '../lib/semantic/identity.ts';
import {mergeCandidateWindows} from '../lib/ai/retrieval.ts';
import {selectEvidence} from '../lib/ai/retrieval-evidence.ts';
import {planQuestion} from '../lib/ai/planner.ts';
import {RETRIEVAL_VERSION} from '../lib/analysis/qa-cache.ts';
import {createInMemoryScopedAnalysisReader} from './fixtures/in-memory-scoped-analysis-reader.ts';

const sha256=(text)=>createHash('sha256').update(text,'utf8').digest('hex');

const pin={organizationId:'org-a',analysisId:'analysis-a',publicationId:'pub-a',revision:'revision-a',startedAt:null,finishedAt:null};
function fixture({status='ready',failure,revoked=false,env={}}={}) {
  const calls={status:0,search:0,embed:0,owner:0};
  const identity=codeRankFp32.identity;
  const db={from:()=>({select(){return this;},eq(){return this;},async maybeSingle(){return {data:{organization_id:pin.organizationId,status:'complete',active_publication_id:pin.publicationId,commit_sha:pin.revision,started_at:null,finished_at:null},error:null};}}),
    rpc(name){return {abortSignal:async signal=>{
      signal.throwIfAborted();
      if(failure)throw Error('private transport body');
      if(name==='semantic_index_status'){calls.status++;return {data:{id:'idx',status,identity,publicationId:pin.publicationId,discoveryComplete:true,expectedFiles:1,filesComplete:1},error:null};}
      calls.search++;return {data:{status:'ready',indexId:'idx',publicationId:pin.publicationId,spaceId:vectorSpaceId(identity),candidates:[]},error:null};
    }};}};
  const provider={identity,embed:async()=>{calls.embed++;return {ok:true,spaceId:vectorSpaceId(identity),vectors:[Array.from({length:768},()=>1)]};}};
  const options={env:{EMBEDDING_QUERY_ENABLED:'true',EMBEDDING_MODE:'local',...env},provider:async()=>{calls.owner++;return provider;},assertCaller:async()=>{if(revoked)throw Error('Authorization changed');}};
  return {request:createSemanticRequest(db,pin,'arbitrary question',options),calls,db,options};
}

const w=(id,start=1,end=8,extra={})=>({fileId:id,path:id+'.ts',contentHash:'a'.repeat(64),totalLines:100,startLine:start,endLine:end,score:80,reason:'test',...extra});
test('RRF handles empty channels without altering lexical fallback',()=>{
  const a=[w('a'),w('b')];assert.deepEqual(fuseSeedWindows(a,[]),a);
  assert.equal(fuseSeedWindows([],a).length,2);
});
test('RRF duplicate votes, overlap and stable ties',()=>{
  const a=w('a'),b=w('b');
  const one=fuseSeedWindows([a,b],[b,a]);
  assert.deepEqual(fuseSeedWindows([a,a,b],[b,b,a]),one);
  assert.equal(one[0].fileId,'a');
  const merged=fuseSeedWindows([w('a',1,8)],[w('a',4,12)]);
  assert.equal(merged.length,1);assert.equal(merged[0].endLine,12);
});
test('exact source anchors survive disjoint semantic ranks and bounded admission',()=>{
  const anchor=w('anchor',1,8,{strategies:['explicit-path']});
  const semantic=Array.from({length:100},(_,i)=>w('s'+i));
  const result=fuseSeedWindows([anchor],semantic,10);
  assert.equal(result[0].fileId,'anchor');assert(result.length<=10);
});
test('one exact query and candidate result are reused across concurrent coverage passes',async()=>{
  const {request,calls}=fixture();
  const results=await Promise.all([request.discover(),request.discover(),request.discover()]);
  assert(results.every(r=>r.status==='ready'));assert.equal(calls.embed,1);assert.equal(calls.search,1);assert.equal(calls.status,1);
});
test('disabled mode and unavailable indexes never initialize the optional provider',async()=>{
  for(const status of ['unavailable','pending','running','failed','superseded']){
    const {request,calls}=fixture({status});assert.equal((await request.discover()).status,'index-unavailable');assert.equal(calls.owner,0);
  }
  const {request,calls}=fixture({env:{EMBEDDING_QUERY_ENABLED:'false',EMBEDDING_MODEL:'invalid'}});
  assert.equal((await request.discover()).status,'disabled');assert.deepEqual(calls,{status:0,search:0,embed:0,owner:0});
});
test('optional failure is retained without retry amplification or sensitive diagnostics',async()=>{
  const {request,calls}=fixture({failure:true});
  assert.deepEqual(await request.discover(),{status:'status-failure',candidates:[]});
  await request.discover();assert.equal(calls.owner,0);
});
test('caller revocation and cancellation fail closed',async()=>{
  await assert.rejects(fixture({revoked:true}).request.discover(),SemanticAuthorizationError);
  const {db,options}=fixture();const controller=new AbortController();controller.abort();
  await assert.rejects(createSemanticRequest(db,pin,'question',{...options,signal:controller.signal}).discover());
});
test('physical UTF-8 spans, scope, hash and quarantine are verified before semantic admission',async()=>{
  const raw=Buffer.from('\ufeffexport const café = 1;\r\nexport const other = 2;\r\n');
  const hash=createHash('sha256').update(raw).digest('hex'),file={id:'f',path:'f.ts',hash,lines:2};
  const repositoryKey='https://github.com/public/example';
  const extent=createSourceIndex({id:sourceId(repositoryKey,file.path,hash),path:file.path,sha256:hash,bytes:raw.length,generated:false},raw).span(0,raw.length);
  let state='stored',reads=0;
  const db={from:table=>({select(){return this;},eq(){return this;},async maybeSingle(){reads++;return {error:null,data:table==='files'?{...file,organization_id:pin.organizationId,content_status:state,analysis:{commit_sha:pin.revision}}:{payload:raw,size:raw.length}};}})};
  const candidate={unit_id:'u',chunk_id:'c',file_id:file.id,path:file.path,content_hash:hash,start_byte:0,end_byte:raw.length,distance:0.3,
    metadata:{extent,coordinates:'utf8-bytes-half-open/lines-1/columns-byte-0',scope:{...pin,repositoryKey}}};
  const request=()=>createSemanticRequest(db,pin,'question',{env:{},provider:async()=>null,assertCaller:async()=>{},backfill:{cache:null}});
  const admitted=await request().admit(candidate,file);assert.equal(admitted.endLine,2);assert.equal(admitted.startLine,1);assert.equal(admitted.semanticOccurrences[0].chunkId,'c');
  for(const key of ['organizationId','analysisId','publicationId','revision']){
    const bad=structuredClone(candidate);bad.metadata.scope[key]='foreign';const before=reads;assert.equal(await request().admit(bad,file),null);assert.equal(reads,before);
  }
  for(const change of [c=>{c.metadata.extent.start.column=1;},c=>{c.metadata.extent.source='source_'+'0'.repeat(64);},c=>{c.content_hash='f'.repeat(64);},c=>{c.start_byte=4;}]){
    const bad=structuredClone(candidate);change(bad);assert.equal(await request().admit(bad,file),null);
  }
  state='excluded';assert.equal(await request().admit(candidate,file),null);
});
test('window merging never combines different source hashes under one file identifier',()=>{
  const a=w('same'),b={...a,contentHash:'b'.repeat(64)};
  assert.equal(mergeCandidateWindows([a,b]).length,2);
});
test('malformed search and incompatible identity preserve lexical fallback',async()=>{
  const {db,options}=fixture();
  db.rpc=()=>({abortSignal:async()=>({error:null,data:{status:'ready',identity:{...codeRankFp32.identity,preprocessing:'changed'},publicationId:pin.publicationId}})});
  assert.equal((await createSemanticRequest(db,pin,'question',options).discover()).status,'incompatible-index');
});
test('caller cancellation immediately escapes a noncooperative optional status transport',async()=>{
  const {db,options}=fixture();db.rpc=()=>({abortSignal:()=>new Promise(()=>{})});
  const controller=new AbortController();const request=createSemanticRequest(db,pin,'question',{...options,signal:controller.signal});
  const work=request.discover();setTimeout(()=>controller.abort(),10);const start=performance.now();await assert.rejects(work);assert(performance.now()-start<500);
});
test('explicitSymbolAnchor protects dotted lowercase qualified symbols without matching bare prose',()=>{
  assert.equal(explicitSymbolAnchor('How does Express resolve req.ip, req.ips, and req.protocol?','req.ip'),true);
  assert.equal(explicitSymbolAnchor('How does Express resolve req.ip, req.ips, and req.protocol?','req.ips'),true);
  assert.equal(explicitSymbolAnchor('How does Express resolve req.ip, req.ips, and req.protocol?','req.protocol'),true);
  assert.equal(explicitSymbolAnchor('How does Express resolve req.ip, req.ips, and req.protocol?','trust'),false);
  assert.equal(explicitSymbolAnchor('How does Express resolve req.ip, req.ips, and req.protocol?','resolve'),false);
});
test('fuseSeedWindows preserves union coreStart..coreEnd alongside a narrower semanticCore',()=>{
  const lex1={...w('a',10,30),coreStart:12,coreEnd:22,exactAnchor:true};
  const lex2={...w('a',25,45),coreStart:28,coreEnd:38,exactAnchor:true};
  const sem={...w('a',20,27),semanticCore:{startLine:21,endLine:24,rank:1},strategies:['semantic']};
  const fused=fuseSeedWindows([lex1,lex2],[sem]);
  assert.equal(fused.length,1);
  assert.equal(fused[0].coreStart,12);
  assert.equal(fused[0].coreEnd,38);
  assert.equal(fused[0].exactAnchor,true);
});
test('selectEvidence keeps strong same-directory hits ahead of weak cross-directory tail and omits oversized optional API appendices',async()=>{
  assert.equal(RETRIEVAL_VERSION,'verified-executable-evidence-9');
  const owner={organizationId:pin.organizationId,analysisId:'a',publicationId:pin.publicationId};
  const symRows=Array.from({length:12},(_,i)=>({...owner,id:`s${i}`,file_id:'f1',name:`exportedFn_${i}_${'a'.repeat(30)}`,kind:'function',line:i+1,end_line:i+2,exported:true,export_kind:'named',signature:`exportedFn_${i}(arg: string)`,return_type:'Promise<void>',documentation:'doc'}));
  const filesData=[
    {id:'f1',path:'lib/content/cache.ts'},
    {id:'f2',path:'lib/content/read.ts'},
    {id:'f3',path:'lib/other/tail.ts'},
  ].map(f=>{const content=`export function fn_${f.id}() { return 1; }\n`.repeat(75).trim();return {...owner,...f,hash:sha256(content),lines:75,content_status:'stored',content};});
  const source=createInMemoryScopedAnalysisReader({analysisId:'a',publication:{...pin,analysisId:'a'},files:filesData,symbols:symRows});
  const makeWin=(id,path,fusionRank,score=90)=>({
    fileId:id,path,contentHash:filesData.find(f=>f.id===id).hash,totalLines:75,startLine:1,endLine:75,
    score,fusionRank,strategies:['semantic'],semanticCore:{startLine:1,endLine:15,rank:0},reason:'test',
  });
  const candidates=[
    makeWin('f1','lib/content/cache.ts',0,90),
    makeWin('f2','lib/content/read.ts',1,90),
    makeWin('f3','lib/other/tail.ts',20,89),
  ];
  const apiBlockByPath=new Map();
  const res=await selectEvidence({analysisId:'a',rawQuery:'How does cache read verify integrity?',tokens:['cache','read'],plan:planQuestion('How does cache read verify integrity?')},{maxCharacters:4200,maxTokens:1200,maxFiles:2},source,{mergedWindows:candidates,apiBlockByPath:new Map(apiBlockByPath),hasExplicitFileMatch:false},()=>{});
  assert.deepEqual(res.windows.map(x=>x.path),['lib/content/cache.ts','lib/content/read.ts']);
  assert.equal(res.windows[0].omitApiSurface,true);
  const apiRes=await selectEvidence({analysisId:'a',rawQuery:'What API exports does cache expose?',tokens:['api','exports','cache'],plan:planQuestion('What API exports does cache expose?')},{maxCharacters:4200,maxTokens:1200,maxFiles:2},source,{mergedWindows:candidates,apiBlockByPath:new Map(apiBlockByPath),hasExplicitFileMatch:false},()=>{});
  assert.equal(apiRes.windows[0].omitApiSurface,undefined);
});
test('selectEvidence keeps omitted API appendix state when a subsequent window fallback fails for the same file',async()=>{
  const owner={organizationId:pin.organizationId,analysisId:'a',publicationId:pin.publicationId};
  const symRows=Array.from({length:12},(_,i)=>({...owner,id:`s${i}`,file_id:'f1',name:`exportedFn_${i}_${'a'.repeat(30)}`,kind:'function',line:i+1,end_line:i+2,exported:true,export_kind:'named',signature:`exportedFn_${i}(arg: string)`,return_type:'Promise<void>',documentation:'doc'}));
  const content=Array.from({length:250},(_,i)=>i+1>=100?`const veryLongLine = "${'x'.repeat(220)}";`:'export function fn() { return 1; }').join('\n');
  const contentHash=sha256(content);
  const source=createInMemoryScopedAnalysisReader({
    analysisId:'a',publication:{...pin,analysisId:'a'},
    files:[{...owner,id:'f1',path:'lib/content/cache.ts',hash:contentHash,lines:250,content_status:'stored',content}],
    symbols:symRows,
  });
  const candidates=[
    {fileId:'f1',path:'lib/content/cache.ts',contentHash,totalLines:250,startLine:1,endLine:75,score:95,fusionRank:0,strategies:['semantic'],semanticCore:{startLine:1,endLine:15,rank:0},reason:'test'},
    {fileId:'f1',path:'lib/content/cache.ts',contentHash,totalLines:250,startLine:100,endLine:250,score:90,fusionRank:1,strategies:['semantic'],executableOwner:'hugeFn',reason:'test'},
  ];
  const res=await selectEvidence({analysisId:'a',rawQuery:'How does cache read verify integrity?',tokens:['cache','read'],plan:planQuestion('How does cache read verify integrity?')},{maxCharacters:4200,maxTokens:1200,maxFiles:2,maxWindowsPerFile:2},source,{mergedWindows:candidates,apiBlockByPath:new Map(),hasExplicitFileMatch:false},()=>{});
  assert.equal(res.windows.length,1);
  assert.equal(res.windows[0].omitApiSurface,true);
});
test('Phase D rescue respects maxWindowsPerFile + 2 for exactAnchor windows',async()=>{
  const owner={organizationId:pin.organizationId,analysisId:'a',publicationId:pin.publicationId};
  const contentA=Array.from({length:100},(_,i)=>`export function f1_${i+1}() { return ${i+1}; }`).join('\n');
  const contentB=Array.from({length:100},(_,i)=>`export function f2_${i+1}() { return ${i+1}; }`).join('\n');
  const hashA=sha256(contentA),hashB=sha256(contentB);
  const source=createInMemoryScopedAnalysisReader({
    analysisId:'a',publication:{...pin,analysisId:'a'},
    files:[
      {...owner,id:'f1',path:'src/a.ts',hash:hashA,lines:100,content_status:'stored',content:contentA},
      {...owner,id:'f2',path:'src/b.ts',hash:hashB,lines:100,content_status:'stored',content:contentB},
    ],
  });
  const candidates=[
    {fileId:'f1',path:'src/a.ts',contentHash:hashA,totalLines:100,startLine:1,endLine:12,score:95,exactAnchor:true,strategies:['symbol'],reason:'test'},
    {fileId:'f2',path:'src/b.ts',contentHash:hashB,totalLines:100,startLine:1,endLine:12,score:70,strategies:['semantic'],reason:'test'},
    {fileId:'f1',path:'src/a.ts',contentHash:hashA,totalLines:100,startLine:20,endLine:31,score:92,exactAnchor:true,strategies:['symbol'],reason:'test'},
    {fileId:'f2',path:'src/b.ts',contentHash:hashB,totalLines:100,startLine:20,endLine:35,score:65,strategies:['semantic'],reason:'test'},
    {fileId:'f1',path:'src/a.ts',contentHash:hashA,totalLines:100,startLine:50,endLine:61,score:90,exactAnchor:true,strategies:['symbol'],reason:'test'},
  ];
  const res=await selectEvidence({analysisId:'a',rawQuery:'How does a.fn work?',tokens:['a','fn'],plan:planQuestion('How does a.fn work?')},{maxCharacters:2350,maxTokens:900,maxFiles:2,maxWindowsPerFile:2},source,{mergedWindows:candidates,apiBlockByPath:new Map(),hasExplicitFileMatch:false},()=>{});
  assert.ok(res.windows.some(w=>w.fileId==='f1'&&w.startLine===50),`expected Phase D rescue to admit third exactAnchor window for f1, got ${JSON.stringify(res.windows.map(w=>({f:w.fileId,s:w.startLine,e:w.endLine})))}`);
});
