import assert from 'node:assert/strict';
import {test} from 'node:test';
import {selectCorpus,validateQuestions,scoreCandidates,summarizeScores,rankUnits} from './embedding-evaluation.mjs';
import {digest} from '../lib/embeddings/chunks.ts';
import {matchesEdgeFocus,qaHarness} from './qa-performance-harness.mjs';
const c={id:'a',path:'unfamiliar/Κλάση.FUTURE',contentHash:'hash',text:'abcdefghij',extent:{startByte:0,endByte:10},declaration:{id:'decl'}};
const evidence={path:c.path,sourceHash:'hash',startByte:2,endByte:6,spanHash:digest([...Buffer.from('cdef')]),declarationId:'decl'};
const q={id:'q',split:'heldout',q:'An unfamiliar repository question',evidence:[evidence]};
test('offline graph transport applies the exact seed-focus OR filter',()=>{
 const expression='source_file_id.in.(seed),target_file_id.in.(seed)';assert.equal(matchesEdgeFocus(expression,{source_file_id:'seed',target_file_id:'a'}),true);assert.equal(matchesEdgeFocus(expression,{source_file_id:'a',target_file_id:'seed'}),true);assert.equal(matchesEdgeFocus(expression,{source_file_id:'a',target_file_id:'b'}),false);assert.throws(()=>matchesEdgeFocus('unsupported',{}));
});
test('strict graph transport excludes disconnected rows while legacy benchmark mode stays compatible',async()=>{
 for(const strictEdgeFocus of [false,true]){
  const h=await qaHarness(process.cwd(),{strictEdgeFocus});
  try{h.state.tables.edges=[{source_file_id:'seed',target_file_id:'a'},{source_file_id:'unrelated',target_file_id:'other'}];
   const {data}=await h.state.db.from('edges').select('*').or('source_file_id.in.(seed),target_file_id.in.(seed)');
   assert.equal(data.length,strictEdgeFocus?1:2);
  }finally{h.close();}
 }
});
test('generic corpus admission defaults to all verified paths, including future and case-sensitive paths',()=>{
 assert.deepEqual(selectCorpus([c]),[c]);assert.equal(selectCorpus([c],{includePrefixes:['unfamiliar/']}).length,1);assert.equal(selectCorpus([c],{includePrefixes:['Unfamiliar/']}).length,0);
});
test('pinned source-span labels reject nonexistent paths, stale hashes and altered evidence',()=>{
 validateQuestions([q],[c]);for(const change of [{path:'wrong'},{sourceHash:'old'},{spanHash:'wrong'},{endByte:11},{declarationId:'stale-context'}])assert.throws(()=>validateQuestions([{...q,evidence:[{...evidence,...change}]}],[c]));
});
test('retrieval ranking cannot depend on expected labels',()=>{
 const units=[{id:'a',occurrences:[c]},{id:'b',occurrences:[{...c,path:'irrelevant'}]}],vectors=[[1,0],[0,1]];
 const before=rankUnits(units,vectors,[1,0]);scoreCandidates({...q,evidence:[]},before.map(x=>x.unit));assert.deepEqual(rankUnits(units,vectors,[1,0]),before);assert.equal(before[0].unit.id,'a');
 const candidates=before.map(x=>x.unit),normal=scoreCandidates(q,candidates),relabeled=scoreCandidates({...q,evidence:[{...evidence,path:'irrelevant'}]},candidates);
 for(const key of ['files','candidates','evidenceBytes'])assert.deepEqual(normal[key],relabeled[key]);
});
test('span overlap, complete evidence, declarations and matched budgets are measured separately',()=>{
 const partial={occurrences:[{...c,text:'cd',extent:{startByte:2,endByte:4}}]};let r=scoreCandidates(q,[partial]);assert.equal(r.spanRecall,1);assert.equal(r.completeEvidence,false);assert.equal(r.declarationRecall,1);
 r=scoreCandidates(q,[{occurrences:[c]}]);assert.equal(r.completeEvidence,true);assert.equal(r['recall@1'],1);assert.equal(r.labelPrecision,1);
 assert.equal(scoreCandidates(q,[{occurrences:[c]}],{candidateLimit:10,evidenceBytes:5}).candidates,0);
 const multi={...q,evidence:[evidence,{...evidence,path:'another'}]};assert.equal(scoreCandidates(multi,[{occurrences:[c]}]).spanRecall,.5);
});
test('unknown questions are excluded from positive recall and are not automatically classified unrelated',()=>{
 const unknown=scoreCandidates({...q,evidence:[]},[{occurrences:[c]}]);assert.equal(unknown.unknown,true);assert.equal(unknown.candidates,1);assert.equal(unknown.spanRecall,null);const s=summarizeScores([unknown,scoreCandidates(q,[{occurrences:[c]}])]);assert.equal(s.unknown,1);assert.equal(s.positive,1);assert.equal(s['recall@10'],1);
});
