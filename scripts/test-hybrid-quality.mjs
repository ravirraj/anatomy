import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mergeIterationWindows} from '../lib/ai/retrieval-loop.ts';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseRepositoryEnvelope} from '../lib/parser/index.ts';
import {createChunker} from '../lib/embeddings/chunks.ts';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';
import {formatRetrievedContext} from '../lib/ai/retrieval.ts';
import {sourceMap,scoreServed} from './hybrid-quality-scoring.mjs';
import {readFileSync} from 'node:fs';
import {explicitSymbolAnchor,fuseSeedWindows,fusionPriority} from '../lib/ai/hybrid-fusion.ts';

test('explicit syntax anchors stay protected and unranked graph context cannot outrank a fused seed',()=>{
 assert(explicitSymbolAnchor('How does `queue` work?','queue'));
 assert(explicitSymbolAnchor('Explain UserStore.save','UserStore.save'));
 assert(explicitSymbolAnchor('queue','queue'));
 assert(!explicitSymbolAnchor('How is queued work stored in a file?','file'));
 assert(!explicitSymbolAnchor('Explain userstore.save','UserStore.save'));
 const anchor={fileId:'a',path:'a.ts',contentHash:'a'.repeat(64),startLine:1,endLine:2,score:5,exactAnchor:true};
 const other={...anchor,fileId:'b',path:'b.ts',exactAnchor:false,score:1000};
 const fused=fuseSeedWindows([anchor],[other]);assert.equal(fused[0].fileId,'a');
 assert(fusionPriority(fused[0],{score:1000})<0);
});

async function fixture(files,body){
 const directory=await mkdtemp(path.join(tmpdir(),'anatomy-quality-'));
 try {
  for(const [file,text] of Object.entries(files)){await mkdir(path.dirname(path.join(directory,file)),{recursive:true});await writeFile(path.join(directory,file),text);}
  const scope={organizationId:'offline',analysisId:'snapshot',publicationId:'frozen',repositoryKey:'https://github.com/example/fixture',revision:'test'};
  const envelope=parseRepositoryEnvelope(directory,scope),chunker=createChunker(scope,envelope),chunks=[];
  for(const f of envelope.base.files){const result=chunker.chunk({...scope,fileId:f.path,path:f.path,contentHash:f.hash,raw:Buffer.from(files[f.path]),status:'eligible'});assert(result.ok);chunks.push(...result.chunks);}
  const evaluator=await lexicalEvaluator(envelope,chunks,{root:process.env.HYBRID_QUALITY_TEST_ROOT??process.cwd()});
  try {await body(evaluator,chunks);}finally{evaluator.close();}
 }finally{await rm(directory,{recursive:true,force:true});}
}

test('coverage compaction preserves leading blank lines and reported source coordinates',()=>{
 const lines=['','function work() {',...Array.from({length:30},(_,i)=>'  // body line '+i+' with implementation context'),'}'];
 const candidate={fileId:'f',path:'f.ts',contentHash:'a'.repeat(64),totalLines:lines.length,startLine:1,endLine:lines.length,text:lines.join('\n'),score:80,reason:'direct source'};
 const result=mergeIterationWindows({windows:[],totalCharacters:0,totalTokens:0},[candidate],{maxFiles:2,maxWindowsPerFile:2,maxCharacters:650,maxTokens:300,scoreFloor:0});
 assert.equal(result.windows.length,1);const served=result.windows[0];assert(served.endLine<lines.length);
 assert.equal(served.text,lines.slice(served.startLine-1,served.endLine).join('\n'));
});
test('a single exported source window cannot exceed the total rendered evidence cap',async()=>{
 const args=Array.from({length:22},(_,i)=>'argument'+i+': number').join(', ');
 await fixture({'src/large.ts':'export function verbose('+args+') { return argument0; }\n'},async(e)=>{
  const {result}=await e.retrieve('src/large.ts',{raw:true,budget:{maxCharacters:750,maxTokens:1000,maxFiles:1}});
  assert(formatRetrievedContext(result).length<=750,'API metadata cannot leave one oversized final window');
 });
});
test('offline relevance labels change scores without changing production evidence',async()=>{
 const production=['lib/ai/hybrid-fusion.ts','lib/ai/retrieval.ts','lib/ai/retrieval-loop.ts','lib/embeddings/query.ts'];
 const spec=JSON.parse(readFileSync('scripts/fixtures/hybrid-quality-development.json'));
 for(const file of production){const text=readFileSync(file,'utf8');assert(!text.includes('hybrid-quality-development'));for(const q of spec.questions)assert(!text.includes(q.q));}
 await fixture({'src/a.ts':'export const alpha = 1;\n','src/b.ts':'export const beta = 2;\n'},async(e,chunks)=>{
  const options={raw:true,semanticChunks:chunks,budget:{maxCharacters:8192,maxTokens:2730,maxFiles:1}};
  const before=await e.retrieve('How is pending capacity enforced?',options),sources=sourceMap(chunks);
  const question={evidence:[{path:before.result.files[0].path,startByte:0,endByte:5}]};
  const hit=scoreServed(question,before.result,sources);question.evidence[0].path='missing.ts';
  const miss=scoreServed(question,before.result,sources);assert(hit.spanRecall>miss.spanRecall);
  const after=await e.retrieve('How is pending capacity enforced?',options);assert.deepEqual(after.result.windows,before.result.windows);
 });
});
test('downstream support penalties cannot reverse the explicit fused seed ranking',async()=>{
 await fixture({'tests/precise.ts':'export const specific = 42;\n','src/fallback.ts':'export const fallback = 0;\n'},async(e,chunks)=>{
  const semanticChunks=['tests/precise.ts','src/fallback.ts'].map(p=>chunks.find(c=>c.path===p));assert(semanticChunks.every(Boolean));
  const events=[];
  const {result}=await e.retrieve('What prevents pending work from starting without capacity?',{raw:true,semanticChunks,budget:{maxFiles:1,maxCharacters:1600,maxTokens:500},observer:{onRetrievalTrace:e=>events.push(e)}});
  assert.equal(result.files[0]?.path,'tests/precise.ts',JSON.stringify(events.filter(e=>['admitted','fused','ordered','final'].includes(e.stage))));
 });
});
test('a late verified semantic core survives an oversized enclosing lexical window',async()=>{
 const lines=['export function execute() {',...Array.from({length:150},(_,i)=>'  // contextual padding '+i+' with deliberately long unrelated details'),'  const result = 42;','  return result;','}'];
 const target=lines.findIndex(l=>l.includes('const result'))+1;
 await fixture({'src/large.ts':lines.join('\n')+'\n'},async(e,chunks)=>{
  const c=chunks.find(c=>c.extent.start.line<=target&&c.extent.end.line>=target);assert(c);
  const {result}=await e.retrieve('Explain execute behavior',{raw:true,semanticChunks:[c],budget:{maxFiles:1,maxCharacters:1600,maxTokens:500}});
  assert(result.windows.some(w=>w.startLine<=target&&w.endLine>=target),'Relevant core must not become a beginning-of-file slice');
  for(const w of result.windows)assert.equal(w.text,lines.slice(w.startLine-1,w.endLine).join('\n'));
 });
});
