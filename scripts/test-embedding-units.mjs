import assert from 'node:assert/strict';
import {test} from 'node:test';
import {prepareEmbeddingUnits,planEmbeddingReuse} from '../lib/embeddings/units.ts';
import {documentBatches} from '../lib/embeddings/batches.ts';
import {digest} from '../lib/embeddings/chunks.ts';
import {vectorSpaceId} from '../lib/embeddings/provider.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
const scope={organizationId:'a',analysisId:'analysis',publicationId:'pub',repositoryKey:'repo',revision:'sha'};
const chunk=(text,start=0,change={})=>({id:digest([text,start]),embeddingInputId:digest(text),scope:{...scope},fileId:'f',path:'Case/Κλάση.ts',contentHash:'hash',extent:{source:'source',startByte:start,endByte:start+Buffer.byteLength(text),start:{line:1,column:start},end:{line:1,column:start+Buffer.byteLength(text)}},coordinates:'utf8-bytes-half-open/lines-1/columns-byte-0',language:'future-ir',type:'source-window',declaration:null,text,context:{path:'Case/Κλάση.ts',name:null,scope:[]},provenance:{policy:'test',producer:'future',coverage:'partial',basis:'bounded-window'},...change});
const count=s=>[...s].length+2,options={tokenCount:count,maxTokens:32};
test('adjacent compatible fragments preserve exact Unicode bytes, occurrences and deterministic identity',()=>{
 const a=chunk('α🙂'),b=chunk('tail',Buffer.byteLength(a.text)),input=[a,b];const units=prepareEmbeddingUnits(input,options);
 assert.equal(units.length,1);assert.equal(units[0].text,'α🙂tail');assert.deepEqual(units[0].occurrences,input);assert.deepEqual(units,prepareEmbeddingUnits(input,options));assert.deepEqual(units[0].context,{basis:'source-only',synthetic:false});a.text='mutated';assert.equal(units[0].occurrences[0].text,'α🙂');
});
test('files, case, tenant, publication, revision, declaration, provenance and source gaps are never merged',()=>{
 const a=chunk('aa');for(const change of [{fileId:'other'},{path:'case/Κλάση.ts'},{contentHash:'other'},{scope:{...scope,organizationId:'b'}},{scope:{...scope,analysisId:'b'}},{scope:{...scope,publicationId:'b'}},{scope:{...scope,revision:'b'}},{extent:{...a.extent,startByte:3,endByte:5}},{declaration:{id:'another'}},{provenance:{...a.provenance,producer:'changed'}}]){
 const b=chunk('bb',2,change);assert.equal(prepareEmbeddingUnits([a,b],options).length,2,JSON.stringify(change));}
});
test('exact model limit rejects oversized chunks; grouping target keeps large verified chunks whole',()=>{
 assert.equal(prepareEmbeddingUnits([chunk('a'.repeat(1022))],options)[0].tokens,1024);assert.throws(()=>prepareEmbeddingUnits([chunk('a'.repeat(1023))],options));
 const units=prepareEmbeddingUnits([chunk('a'.repeat(600)),chunk('b'.repeat(600),600)],{tokenCount:count,maxTokens:1024});assert.equal(units.length,2);assert.ok(units.every(u=>u.tokens<=1024));
 for(const bad of [0,1025,NaN,2.5])assert.throws(()=>prepareEmbeddingUnits([],{tokenCount:count,maxTokens:bad}));
});
test('whitespace provenance remains supplied while meaningless standalone embeddings are omitted',()=>{
 const a=chunk(' \r\n'),b=chunk('implementation',3);assert.equal(prepareEmbeddingUnits([a],options).length,0);const u=prepareEmbeddingUnits([a,b],options);assert.equal(u[0].text,a.text+b.text);assert.equal(u[0].occurrences.length,2);
});
test('source corruption and invalid token counters fail explicitly',()=>{
 assert.throws(()=>prepareEmbeddingUnits([chunk('α',0,{extent:{startByte:0,endByte:1}})],options));
 for(const n of [0,NaN,2.5])assert.throws(()=>prepareEmbeddingUnits([chunk('a')],{tokenCount:()=>n}));
});
test('grouping also bounds UTF-8 bytes when a tokenizer encodes long text sparsely',()=>{
 const chunks=Array.from({length:20},(_,i)=>chunk('x'.repeat(2048),i*2048));
 const units=prepareEmbeddingUnits(chunks,{tokenCount:()=>2,maxTokens:512});assert.equal(units.length,2);assert.ok(units.every(u=>Buffer.byteLength(u.text)<=32768));assert.equal(units.flatMap(u=>u.occurrences).length,20);
 assert.throws(()=>prepareEmbeddingUnits([chunk('x'.repeat(32769))],{tokenCount:()=>2}));
});
test('length scheduling preserves a stable complete result association within bounded windows',()=>{
 const docs=Array.from({length:137},(_,i)=>({i,tokens:2+(i*71)%1000})),seen=[];
 for(const batch of documentBatches(docs,d=>d.tokens,{batchSize:4,windowSize:16,lengthAware:true})){assert.ok(batch.length<=4);for(const b of batch){assert.equal(b.item,docs[b.index]);seen.push(b.index);}assert.ok(batch.every(b=>Math.floor(b.index/16)===Math.floor(batch[0].index/16)));}
 assert.deepEqual([...seen].sort((a,b)=>a-b),docs.map((_,i)=>i));assert.equal(new Set(seen).size,docs.length);
 const vectors=[];for(const b of documentBatches(docs,d=>d.tokens,{batchSize:4,lengthAware:true}))for(const row of b)vectors[row.index]=row.item.i*2;
 assert.deepEqual(vectors,docs.map(d=>d.i*2));
 const order=[...documentBatches(docs,()=>2,{batchSize:2,lengthAware:true})].flat().map(b=>b.index);assert.deepEqual(order,docs.map((_,i)=>i));
});
test('bounded scheduler does not consume an unbounded iterator and cancellation stops between batches',()=>{
 let consumed=0;function* source(){while(true){consumed++;yield {tokens:2};}}
 const controller=new AbortController(),it=documentBatches(source(),x=>x.tokens,{windowSize:8,batchSize:2,lengthAware:true,signal:controller.signal});assert.equal(it.next().value.length,2);assert.equal(consumed,8);controller.abort();assert.throws(()=>it.next(),{name:'AbortError'});
 for(const change of [{batchSize:5},{windowSize:257},{windowSize:1,batchSize:2}])assert.throws(()=>[...documentBatches([],()=>2,change)]);
});
test('length-aware grouping reduces padding without changing any input identity',()=>{
 const docs=Array.from({length:64},(_,i)=>({tokens:i%2?512:8}));const padded=lengthAware=>[...documentBatches(docs,x=>x.tokens,{lengthAware})].reduce((n,b)=>n+Math.max(...b.map(x=>x.tokens))*b.length,0);assert.ok(padded(true)<padded(false));
});
const units=prepareEmbeddingUnits([chunk('original')],options),space=vectorSpaceId(codeRankFp32.identity),records=units.map(u=>({organizationId:'a',spaceId:space,inputId:u.inputId,policy:u.policy,vector:[1,2]}));
test('identical snapshots reuse supplied vectors and keep new occurrence identity',()=>{
 const changed=prepareEmbeddingUnits([chunk('original',0,{scope:{...scope,publicationId:'new'},id:'new-occurrence',contentHash:'new-hash'})],options);const result=planEmbeddingReuse(changed,records,'a',space,2);assert.deepEqual(result[0].vector,[1,2]);assert.equal(result[0].unit.occurrences[0].id,'new-occurrence');assert.equal(planEmbeddingReuse(units,records,'a',space,2)[0].vector.length,2);
});
test('reuse rejects stale or forged input identities and does not expose mutable prior vectors',()=>{
 assert.throws(()=>planEmbeddingReuse([{...units[0],text:'changed but stale identity'}],records,'a',space,2));
 assert.throws(()=>planEmbeddingReuse([{...units[0],inputId:'forged'}],records,'a',space,2));
 const result=planEmbeddingReuse(units,records,'a',space,2);result[0].vector[0]=99;assert.deepEqual(records[0].vector,[1,2]);
});
test('changed implementation, declarations, files and policies reuse only exact compatible inputs',()=>{
 for(const text of ['changed implementation','function changed(){}'])assert.equal(planEmbeddingReuse(prepareEmbeddingUnits([chunk(text)],options),records,'a',space,2)[0].vector,null);
 const renamed=prepareEmbeddingUnits([chunk('original',0,{path:'Renamed.ts',fileId:'new'})],options);assert.deepEqual(planEmbeddingReuse(renamed,records,'a',space,2)[0].vector,[1,2]);
 assert.deepEqual(planEmbeddingReuse([],records,'a',space,2),[]);
 assert.equal(planEmbeddingReuse(prepareEmbeddingUnits([chunk('original')],{...options,maxTokens:64}),records,'a',space,2)[0].vector,null);
 assert.equal(planEmbeddingReuse(prepareEmbeddingUnits([chunk('original',0,{provenance:{policy:'changed-chunk-policy'}})],options),records,'a',space,2)[0].vector,null);
 const added=prepareEmbeddingUnits([chunk('original'),chunk('new',0,{fileId:'added',path:'added.ts'})],options);assert.equal(planEmbeddingReuse(added,records,'a',space,2).filter(r=>r.vector).length,1);
 const context=prepareEmbeddingUnits([chunk('context template\noriginal')],{...options,maxTokens:64});assert.equal(planEmbeddingReuse(context,records,'a',space,2)[0].vector,null);
});
test('tenant and FP32/INT8 spaces isolate reuse; invalid supplied vectors cannot be reused',()=>{
 const int8=vectorSpaceId({...codeRankFp32.identity,artifact:'distinct-int8'});assert.notEqual(int8,space);assert.equal(planEmbeddingReuse(units,records,'a',int8,2)[0].vector,null);
 assert.throws(()=>planEmbeddingReuse(units,records,'b',space,2));for(const vector of [[0,0],[1,NaN],[1],Array(2)])assert.equal(planEmbeddingReuse(units,[{...records[0],vector}],'a',space,2)[0].vector,null);
 assert.equal(planEmbeddingReuse(units,[{...records[0],organizationId:'b'}],'a',space,2)[0].vector,null);
 assert.throws(()=>planEmbeddingReuse(units,[...records,{...records[0],vector:[2,3]}],'a',space,2));
});
