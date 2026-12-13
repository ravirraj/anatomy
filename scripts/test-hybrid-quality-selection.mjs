import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {createHash} from 'node:crypto';
import {qaHarness} from './qa-performance-harness.mjs';
const h=await qaHarness();
const {identifyEvidence,groupedPresentation,createSelectionExperiment}=await h.importModule('scripts/hybrid-quality-selection.ts');
const {sourceId,semanticId}=await h.importModule('lib/semantic/identity.ts');
const {createSourceIndex}=await h.importModule('lib/semantic/coordinates.ts');
const {planQuestion}=await h.importModule('lib/ai/planner.ts');
const {formatRetrievedContext}=await h.importModule('lib/ai/retrieval-model.ts');
const fixture=(name='example.lang',lines=12)=>{
 const text=Array.from({length:lines},(_,i)=>`line ${i+1}: λ implementation`).join('\n')+'\n';
 const hash=createHash('sha256').update(text).digest('hex'),id=sourceId('fixture',name,hash);
 const source={id,path:name,sha256:hash,bytes:Buffer.byteLength(text),generated:false},index=createSourceIndex(source,Buffer.from(text));
 const declaration=semanticId('declaration',name);
 const facts={semanticVersion:1,sources:[source],contexts:[],containers:[],memberships:[],declarations:[{id:declaration,kind:'function',name:'operation',owner:null,origin:{kind:'repository',sites:[{extent:index.span(0,source.bytes),name:null,role:'definition'}]}}],occurrences:[],relations:[],assessments:[],diagnostics:[]};
 const file={id:name,path:name,hash,lines,role:null};
 const window=(line,rank=1)=>({fileId:name,path:name,contentHash:hash,totalLines:lines,startLine:line,endLine:line,coreStart:line,coreEnd:line,score:100-rank,strategies:['symbol'],reason:'fixture declaration'});
 return {text,file,facts,index,window};
};
const input=(f,source,lexical=[f.window(4)],budget={maxCharacters:1800,maxTokens:600})=>({db:h.state.db,query:{analysisId:'analysis-a',rawQuery:'Explain operation behavior',tokens:['operation'],plan:planQuestion('Explain operation behavior')},budget,source,fileMap:new Map([[f.file.id,f.file]]),lexical,semantic:[],semantics:f.facts,observer:{}});
try{
 test('overlapping semantic occurrences remain independently identified before presentation',()=>{
  const f=fixture(),one={...f.window(4),semanticOccurrences:[{unitId:'a',chunkId:'a',declarationId:null,extent:f.index.span(0,10)}]},two={...one,semanticOccurrences:[{unitId:'b',chunkId:'b',declarationId:null,extent:f.index.span(0,10)}]};
  const units=identifyEvidence([], [one,two],f.facts);assert.equal(units.length,2);assert.notEqual(units[0].id,units[1].id);assert.deepEqual(units.map(u=>u.occurrenceIds[0]),['a','b']);
 });
 test('multiple occurrences share a declaration packet before consuming a presentation slot',async()=>{
  const f=fixture(),policy=createSelectionExperiment(),source={publication:undefined,readMetadata:(_k,load)=>load(),readWindow:async()=>null,readContent:async()=>f.text};
  const result=await policy.select(input(f,source,[f.window(2),f.window(6),f.window(10)],{maxCharacters:1800,maxTokens:600,maxWindowsPerFile:1}));
  assert.equal(result.windows.length,1);assert.equal(result.windows[0].startLine,1);assert.equal(result.windows[0].endLine,12);assert.equal(policy.records[0].selected.length,3);
 });
 test('large definitions retain verified partial context and strict rendered costs',async()=>{
  const f=fixture('large.lang',100),policy=createSelectionExperiment(),source={publication:undefined,readMetadata:(_k,load)=>load(),readWindow:async()=>null,readContent:async()=>f.text};
  const result=await policy.select(input(f,source,[f.window(50)],{maxCharacters:800,maxTokens:267,maxWindowsPerFile:2}));
  assert(result.windows.some(w=>w.startLine===1));assert(result.windows.some(w=>w.startLine<=50&&w.endLine>=50));assert(!result.windows.some(w=>w.startLine===1&&w.endLine===100));
  assert(formatRetrievedContext(result).length<=800);assert(result.totalTokens<=267);
 });
 test('presentation gap coalescing preserves each selected region and counts real source',()=>{
  const f=fixture(),units=identifyEvidence([f.window(2),f.window(6),f.window(10)],[],f.facts),files=new Map([[f.file.id,{file:f.file,text:f.text}]]);
  const windows=groupedPresentation(units.map(unit=>({unit,region:unit.region})),files,2);assert.equal(windows.length,2);
  for(const unit of units)assert(windows.some(w=>w.startLine<=unit.region.startLine&&w.endLine>=unit.region.endLine));
  assert.equal(groupedPresentation([{unit:units[0],region:units[0].region}],files,0),null);
 });
 test('focused merge cannot replace initial evidence using a larger synthetic score',async()=>{
  const a=fixture('first.lang'),b=fixture('second.lang'),policy=createSelectionExperiment();
  const texts=new Map([[a.file.id,a.text],[b.file.id,b.text]]),source={publication:undefined,readMetadata:(_k,load)=>load(),readWindow:async()=>null,readContent:async w=>texts.get(w.fileId)};
  const first=await policy.select(input(a,source));const next=await policy.select(input(b,source,[{...b.window(4),score:999}]));
  const result=policy.merge(first,next.windows,{maxCharacters:first.renderedCharacters,maxTokens:first.totalTokens,maxFiles:16,maxWindowsPerFile:2});
  assert.equal(result.replacedFiles,0);assert.equal(result.added,0);assert.deepEqual(result.windows,first.windows);
 });
 test('foreign-hash structural metadata cannot expand a source occurrence',()=>{
  const f=fixture();f.facts.sources[0].sha256='0'.repeat(64);const units=identifyEvidence([f.window(4)],[],f.facts);assert.equal(units[0].context,undefined);
 });
 test('verified source failures are rechecked and cancellation is authoritative',async()=>{
  const f=fixture(),policy=createSelectionExperiment();let calls=0;
  const source={publication:undefined,readMetadata:(_k,load)=>load(),readWindow:async()=>null,readContent:async()=>{calls++;if(calls>1)throw Error('Authorization changed');return f.text;}};
  await policy.select(input(f,source));await assert.rejects(policy.select(input(f,source)),/Authorization changed/);
  const abort=new AbortController();abort.abort();await assert.rejects(createSelectionExperiment().select({...input(f,source),observer:{signal:abort.signal}}));
 });
 test('R1 original-byte source access rechecks eligibility after a successful read',async()=>{
  const {createRetrievalSource}=await h.importModule('lib/ai/retrieval-source.ts');
  const {pinQuestionPublication}=await h.importModule('lib/analysis/question-publication.ts');
  const pin=await pinQuestionPublication(h.state.db,'analysis-a'),file=h.state.tables.files[0];
  const source=createRetrievalSource(h.state.db,'analysis-a',{publication:pin},{}),w={fileId:file.id,path:file.path,contentHash:file.hash};
  const original=await source.readContent(w);assert.equal(createHash('sha256').update(original).digest('hex'),file.hash);
  file.content_status='excluded';let after;try{after=await source.readContent(w);}catch{after=null;}finally{file.content_status='stored';}
  assert.equal(after,null);
 });
 test('resolved static-call context retains its fact identity without claiming a stored graph edge',async()=>{
  const a=fixture('caller.lang'),b=fixture('target.lang',4),policy=createSelectionExperiment();
  const facts={...a.facts,sources:[...a.facts.sources,...b.facts.sources],declarations:[...a.facts.declarations,...b.facts.declarations],occurrences:[{
   id:semanticId('occurrence','call'),kind:'call',enclosingDeclaration:a.facts.declarations[0].id,span:a.index.span(0,4),staticTarget:{status:'resolved',target:b.facts.declarations[0].id}
  }]};
  const texts=new Map([[a.file.id,a.text],[b.file.id,b.text]]),source={publication:undefined,readMetadata:(_k,load)=>load(),readWindow:async()=>null,readContent:async w=>texts.get(w.fileId)};
  const result=await policy.select({...input(a,source),fileMap:new Map([[a.file.id,a.file],[b.file.id,b.file]]),semantics:facts});
  const target=result.windows.find(w=>w.path===b.file.path);assert(target);assert.equal(target.provenance,undefined);
  const unit=policy.records[0].units.find(u=>u.channel==='structural');assert.equal(unit.relationship.kind,'resolved-static-call');assert.equal(unit.relationship.to,b.facts.declarations[0].id);
 });
}finally{
 after(()=>h.close());
}
