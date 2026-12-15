import assert from 'node:assert/strict';
import fs from 'node:fs';
import {qaHarness} from './qa-performance-harness.mjs';
import {installEvaluationCorpus} from './embedding-lexical-evaluation.mjs';

// Public source and physical SemanticFacts from the sealed imported publication.
// Revision-specific expectations belong here, never in retrieval policy.
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/p-limit-evidence/snapshot.json',import.meta.url)));
const h=await qaHarness(process.cwd(),{strictEdgeFocus:true});
process.env.EMBEDDING_QUERY_ENABLED='false';
const originalFetch=globalThis.fetch;
let externalRequests=0;
globalThis.fetch=async()=>{externalRequests++;throw new Error('Evidence regressions forbid network inference or source fetches');};
try {
  installEvaluationCorpus(h,fixture.envelope,fixture.corpus,{revision:fixture.revision,includeSemantics:true});
  const {retrieveWithCoverageLoop}=await h.importModule('lib/ai/retrieval-loop.ts');
  const {resolveQuestionEvidenceBudget}=await h.importModule('lib/ai/retrieval-model.ts');
  const {formatRetrievedContext}=await h.importModule('lib/ai/retrieval.ts');
  const {estimateCodeTokens}=await h.importModule('lib/ai/budget.ts');
  const {qaConfiguration,earlyAnswerKey,QaAnswerCache}=await h.importModule('lib/analysis/qa-cache.ts');
  const cachePin={organizationId:h.state.orgId,analysisId:'analysis-a',publicationId:h.state.publication,revision:fixture.revision};
  const configuration=qaConfiguration(fixture.question);
  const priorKey=earlyAnswerKey('user-a',cachePin,fixture.question,{}, {...configuration,retrieval:'stage-r3-package-1'});
  const currentKey=earlyAnswerKey('user-a',cachePin,fixture.question,{},configuration);
  assert.notEqual(currentKey,priorKey,'packing correction invalidates the old early answer identity');
  const answerCache=new QaAnswerCache();answerCache.set(priorKey,{insufficient:true});
  assert.equal(answerCache.get(currentKey),undefined,'old insufficient answer cannot mask corrected retrieval');
  const budget=resolveQuestionEvidenceBudget('gemini-3.5-flash-lite',fixture.question,{
    AI_CONTEXT_WINDOW_TOKENS:'32768',AI_MAX_OUTPUT_TOKENS:'1500',AI_EVIDENCE_TARGET_TOKENS:'2048',EMBEDDING_QUERY_ENABLED:'false',
  });
  const trace=[]; const started=performance.now();
  const loop=await retrieveWithCoverageLoop(h.state.db,'analysis-a',fixture.question,budget,{
    publication:{organizationId:h.state.orgId,analysisId:'analysis-a',publicationId:h.state.publication,revision:fixture.revision,startedAt:'start',finishedAt:'finish'},
    semantics:fixture.envelope.semantics.facts,observer:{onRetrievalTrace:event=>trace.push(event)},
  });
  const result=loop.result,rendered=formatRetrievedContext(result,{numberLines:true});
  const survival=fixture.required.flatMap(f=>f.regions.map(([start,end])=>({path:f.path,start,end,retained:result.windows.some(w=>w.path===f.path&&w.startLine<=start&&w.endLine>=end)})));
  const report={revision:fixture.revision,budget,survival,latencyMs:performance.now()-started,dbOperations:h.state.queries,result,loop,trace,rendered};
  if(process.env.EVIDENCE_REPORT)fs.writeFileSync(process.env.EVIDENCE_REPORT,JSON.stringify(report,null,2));
  console.log(JSON.stringify({survival,characters:rendered.length,tokens:result.totalTokens,windows:result.windows.map(w=>[w.path,w.startLine,w.endLine]),dbOperations:h.state.queries}));
  assert(survival.every(r=>r.retained),'required executable implementation must survive final packaging');
  assert(rendered.length<=budget.maxCharacters);assert(result.totalTokens<=budget.maxTokens);
  assert(estimateCodeTokens(rendered)<=budget.maxTokens);
  for(const w of result.windows){const text=fixture.corpus.find(c=>c.path===w.path).text;assert.equal(w.text,text.split('\n').slice(w.startLine-1,w.endLine).join('\n'));}
  const {resolveExecutableOwner}=await h.importModule('lib/ai/retrieval-owner.ts');
  const {supportFilePenalty,evictLowestPriorityWindow}=await h.importModule('lib/ai/retrieval-windows.ts');
  const facts=fixture.envelope.semantics.facts,raw=fixture.corpus.find(c=>c.path==='index.js').text;
  const parameter=facts.declarations.find(d=>d.kind==='parameter'&&d.name==='concurrency');
  const span=parameter.origin.sites[0].extent;
  const owner=resolveExecutableOwner(facts,parameter,span,raw);
  assert.equal(owner.name,'pLimit');assert.equal(owner.matchId,parameter.id);assert.equal(owner.complete,false);
  assert(owner.endLine-owner.startLine<80);assert(raw.split('\n').slice(owner.startLine-1,owner.endLine).join('\n').length<=2400);
  assert.equal(resolveExecutableOwner(facts,parameter,span,raw+' '),undefined,'changed physical hash fails closed');
  assert.equal(resolveExecutableOwner(facts,{...parameter,owner:null},span,raw),undefined);
  assert.equal(resolveExecutableOwner(facts,{...parameter,owner:parameter.id},span,raw),undefined);
  assert.equal(resolveExecutableOwner(facts,parameter,{...span,start:{...span.start,column:0}},raw),undefined);
  const duplicate=structuredClone(facts);duplicate.declarations.push({...duplicate.declarations.find(d=>d.id===parameter.owner),id:'ambiguous'});
  assert.equal(resolveExecutableOwner(duplicate,parameter,span,raw),undefined,'equal owner extents are ambiguous');
  // Use real physical spans to exercise smaller nested ownership and reject a
  // declaration that claims an outer owner while a smaller executable contains it.
  const nested=structuredClone(facts),inner=nested.declarations.find(d=>d.name==='run'&&d.kind==='constant');
  inner.kind='function';
  const nestedParameter={...parameter,owner:inner.id};
  const innerSpan=inner.origin.sites[0].extent;
  const {createSourceIndex}=await h.importModule('lib/semantic/coordinates.ts');
  const index=createSourceIndex(facts.sources.find(s=>s.id===span.source),Buffer.from(raw));
  const nestedSpan=index.span(innerSpan.startByte+1,innerSpan.startByte+2);
  nestedParameter.origin={kind:'repository',sites:[{extent:nestedSpan,name:nestedSpan,role:'declaration'}]};
  assert.equal(resolveExecutableOwner(nested,nestedParameter,nestedSpan,raw).ownerId,inner.id);
  assert.equal(resolveExecutableOwner(nested,{...nestedParameter,owner:parameter.owner},nestedSpan,raw),undefined,'incorrect outer owner rejected');
  inner.kind='constant';assert.equal(resolveExecutableOwner(nested,nestedParameter,nestedSpan,raw),undefined,'unknown callable never skips to outer function');
  for(const p of ['test.js','index.test-d.ts','index.test-d.mts','unit.spec.ts']) {
    assert(supportFilePenalty(p)>0,p);
  }
  assert.equal(supportFilePenalty('src/contest.js'),0);assert.equal(supportFilePenalty('src/index.d.ts'),0);
  const shape={fileId:'f',path:'src/core.js',contentHash:'a'.repeat(64),totalLines:10,startLine:1,endLine:10,reason:'indexed',score:100};
  const retained=[{...shape,path:'scripts/helper.js',score:22},{...shape}];
  assert.equal(evictLowestPriorityWindow(retained).path,'scripts/helper.js');assert.equal(retained[0].path,'src/core.js');
  const {selectEvidence}=await h.importModule('lib/ai/retrieval-evidence.ts');
  const {planQuestion}=await h.importModule('lib/ai/planner.ts');
  const query={analysisId:'analysis-a',rawQuery:'How do the dispatcher and worker coordinate execution?',tokens:['dispatcher','worker'],plan:planQuestion('How do the dispatcher and worker coordinate execution?')};
  const cross=[{...shape,fileId:'dispatcher',path:'src/dispatcher.js',startLine:2,endLine:4,coreStart:2,coreEnd:4}, {...shape,fileId:'worker',path:'src/worker.js',startLine:2,endLine:4,coreStart:2,coreEnd:4,score:95}];
  const {createRetrievalSource}=await h.importModule('lib/ai/retrieval-source.ts');
  const source=createRetrievalSource(h.state.db,'analysis-a',{publication:undefined},{});
  source.readWindow=async()=> 'function execute() {\n  dispatch();\n}';
  const selected=await selectEvidence(query,{maxCharacters:1400,maxTokens:500},source,{mergedWindows:cross,apiBlockByPath:new Map(),hasExplicitFileMatch:false},()=>{});
  assert.deepEqual(selected.windows.map(w=>w.path).sort(),cross.map(w=>w.path).sort(),'legitimate cross-file implementation remains');
  // Oversized optional enrichment must lose to a verified line-1 owner core.
  h.state.tables.symbols.push({...h.state.tables.symbols[0],file_id:'dispatcher',name:'dispatch',kind:'function',line:1,exported:true,signature:'dispatch('+'argument,'.repeat(200)+')',documentation:'x'.repeat(10000)});
  const appendixSource=createRetrievalSource(h.state.db,'analysis-a',{publication:undefined},{});
  appendixSource.readWindow=source.readWindow;
  const withAppendix=await selectEvidence(query,{maxCharacters:440,maxTokens:150},appendixSource,{
    mergedWindows:[{...cross[0],startLine:1,endLine:3,coreStart:1,coreEnd:3,executableOwner:{...owner,startLine:1,endLine:3}}],apiBlockByPath:new Map(),hasExplicitFileMatch:false,
  },()=>{});
  assert.equal(withAppendix.windows.length,1);assert(!formatRetrievedContext(withAppendix).includes('[API surface]'));
  assert.equal(withAppendix.windows[0].omitApiSurface,true);
  const reloaded={...withAppendix,symbols:[{fileId:'dispatcher',path:cross[0].path,name:'dispatch',kind:'function',line:1,exported:true,signature:'dispatch()',documentation:'x'.repeat(10000)}]};
  assert(!formatRetrievedContext(reloaded).includes('[API surface]'),'later metadata reload cannot resurrect an omitted appendix');
  assert(formatRetrievedContext(withAppendix,{numberLines:true}).length<=440);
  const crossFile=await retrieveWithCoverageLoop(h.state.db,'analysis-a','How do benchmark.js and scripts/benchmarker.js execute a benchmark?',budget,{
    publication:{organizationId:h.state.orgId,analysisId:'analysis-a',publicationId:h.state.publication,revision:fixture.revision},semantics:facts,
  });
  for(const path of ['benchmark.js','scripts/benchmarker.js'])assert(crossFile.result.windows.some(w=>w.path===path),path);
  const tests=await retrieveWithCoverageLoop(h.state.db,'analysis-a','How do the tests verify clearQueue rejects pending tasks?',budget,{
    publication:{organizationId:h.state.orgId,analysisId:'analysis-a',publicationId:h.state.publication,revision:fixture.revision},semantics:facts,
  });
  assert(tests.result.windows.some(w=>w.path==='test.js'),'tests remain retrievable when asked');
  const {evaluateCoverage}=await h.importModule('lib/ai/coverage.ts');
  const negative={...result,windows:[['index.js',144,148],['test.js',184,215]].map(([path,startLine,endLine])=>({...shape,path,startLine,endLine,text:fixture.corpus.find(c=>c.path===path).text.split('\n').slice(startLine-1,endLine).join('\n')}))};
  const coverage=evaluateCoverage(planQuestion(fixture.question),negative);
  const hits=coverage.concepts.flatMap(c=>c.categories).filter(c=>c.status==='found');
  assert(hits.length>0,'negative control still has superficial vocabulary hits');
  for(const c of hits){assert.match(c.reason,/matches vocabulary/);assert.match(c.reason,/implementation behavior is unverified/);assert(!c.reason.includes('establishes'));}
  // Test-only vocabulary hits must enter partial, never verified.
  const testOnly={...result,windows:[['test.js',184,215]].map(([path,startLine,endLine])=>({...shape,path,startLine,endLine,text:fixture.corpus.find(c=>c.path===path).text.split('\n').slice(startLine-1,endLine).join('\n')}))};
  const testOnlyCov=evaluateCoverage(planQuestion(fixture.question),testOnly);
  const {groundedQuestionInput}=await h.importModule('lib/analysis/qa-request.ts');
  const testOnlyInput=groundedQuestionInput(fixture.question,'',testOnly,testOnlyCov);
  assert.equal(testOnlyInput.coverage.verified.length,0,'test-only hits never enter verified');
  assert(testOnlyInput.coverage.partial.length>0,'test-only hits enter partial');
  // Packaging overhead (~1500 chars) must not drop the primary implementation file in favor of tests.
  {
    const { selectEvidence: selectEv } = await h.importModule('lib/ai/retrieval-evidence.ts');
    const { createRetrievalSource } = await h.importModule('lib/ai/retrieval-source.ts');
    const { planQuestion: planQ } = await h.importModule('lib/ai/planner.ts');
    const pkgQuery = 'How does p-limit schedule queued tasks, enforce the concurrency limit, and continue processing when a task rejects?';
    const pkgBudget = resolveQuestionEvidenceBudget('gemini-3.5-flash-lite', pkgQuery, {
      AI_CONTEXT_WINDOW_TOKENS: '32768', AI_MAX_OUTPUT_TOKENS: '1500', AI_EVIDENCE_TARGET_TOKENS: '2048', EMBEDDING_QUERY_ENABLED: 'false',
    });
    const { data: dbFiles } = await h.state.db.from('files').select('id, path, hash, lines').eq('analysis_id', 'analysis-a');
    const byPath = new Map((dbFiles || []).map(f => [f.path, f]));
    const fImpl = byPath.get('index.js'), fTest = byPath.get('test.js'), fType = byPath.get('index.test-d.ts');
    const pkgDeps = Array.from({ length: 20 }, (_, i) => ({ name: `dependency-${i}`, version: '1.0.0', kind: 'runtime', manifest_path: 'package.json', dir: '.', imported_by: 1 }));
    const src = createRetrievalSource(h.state.db, 'analysis-a', { publication: { organizationId: h.state.orgId, analysisId: 'analysis-a', publicationId: h.state.publication, revision: fixture.revision } }, {});
    const pkgEvidence = await selectEv({ analysisId: 'analysis-a', rawQuery: pkgQuery, tokens: ['limit', 'schedule', 'queued', 'tasks', 'concurrency', 'rejects'], plan: planQ(pkgQuery) }, { ...pkgBudget, isIterativePass: false }, { ...src, listDependencies: async () => pkgDeps }, {
      mergedWindows: [
        { fileId: fImpl.id, path: 'index.js', contentHash: fImpl.hash, totalLines: fImpl.lines, startLine: 1, endLine: 148, coreStart: 3, coreEnd: 148, score: 140, reason: 'symbol "default" matches' },
        { fileId: fTest.id, path: 'test.js', contentHash: fTest.hash, totalLines: fTest.lines, startLine: 182, endLine: 222, coreStart: 197, coreEnd: 197, score: 107, reason: 'symbol "testClearQueueRejects" matches' },
        { fileId: fType.id, path: 'index.test-d.ts', contentHash: fType.hash, totalLines: fType.lines, startLine: 1, endLine: 30, coreStart: 4, coreEnd: 5, score: 97, reason: 'symbol "limit" matches' },
      ],
      apiBlockByPath: new Map([['index.js', 'API index.js: export default function pLimit(concurrency)']]),
      hasExplicitFileMatch: false,
    }, () => {});
    const implWin = pkgEvidence.windows.find(w => w.path === 'index.js');
    assert(implWin && implWin.endLine - implWin.startLine + 1 >= 120, 'primary implementation file retains bounded subregion under packaging pressure');
  }
  assert.equal(externalRequests,0);assert.equal(h.state.providerCalls,0);
  h.log('VERDICT: PASS — real evidence, bounded owners, priority eviction, cross-file, explicit tests and coverage limitation captured');
} finally {globalThis.fetch=originalFetch;h.close();}
