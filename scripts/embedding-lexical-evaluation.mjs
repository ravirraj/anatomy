import {qaHarness} from './qa-performance-harness.mjs';
import {digest} from '../lib/embeddings/chunks.ts';

/** Existing lexical/graph implementation; only DB transport is replaced. This
 * receives the corpus/analysis, never expected answers or relevance labels. */
export function installEvaluationCorpus(h,envelope,corpus,options={}) {
 const base=structuredClone(envelope.base),allowed=new Set(corpus.map(c=>c.path));
 base.files=base.files.filter(f=>allowed.has(f.path));base.symbols=base.symbols.filter(s=>allowed.has(s.file));base.edges=base.edges.filter(e=>allowed.has(e.source)&&allowed.has(e.target));base.routes=base.routes.filter(r=>allowed.has(r.file));
 const owner={organization_id:h.state.orgId,analysis_id:'analysis-a',publication_id:h.state.publication},original=h.state.tables.files[0];
 const fileId=file=>digest(['offline-file',file]);
 const files=base.files.map(f=>({...original,...f,...owner,id:fileId(f.path),file_roles:f.role?[{role:f.role,source:'convention'}]:[],skip_reason:null,content_status:'stored'}));
 const source=new Map();for(const c of corpus)source.set(c.path,(source.get(c.path)??'')+c.text);
 h.state.parsed=base;h.state.queryDelayMs=0;h.state.tables={files,symbols:base.symbols.map(s=>({...s,...owner,file_id:fileId(s.file),end_line:s.endLine})),routes:base.routes.map(r=>({...r,...owner,file_id:fileId(r.file),path:r.pattern})),edges:base.edges.map(e=>({...e,...owner,source_file_id:fileId(e.source),target_file_id:fileId(e.target)})),file_contents:files.map(f=>({organization_id:h.state.orgId,content_hash:f.hash,payload:Buffer.from(source.get(f.path)??''),size:f.bytes}))};
 if(options.revision){h.state.revision=options.revision;for(const f of files)f.analysis={...f.analysis,commit_sha:options.revision};}
 if(options.includeSemantics)h.state.servingSemantics=envelope.semantics;
 return {base,files,fileId,source};
}
export async function lexicalEvaluator(envelope, corpus, runtime={}) {
 const h=await qaHarness(runtime.root??process.cwd(),{strictEdgeFocus:true});
 const {base,files,fileId,source}=installEvaluationCorpus(h,envelope,corpus);
 const {retrieveGroundedContext}=await h.importModule('lib/ai/retrieval.ts'),{buildConceptIndex}=await h.importModule('lib/ai/concepts/discovery.ts');
 const {createSemanticRequest}=await h.importModule('lib/embeddings/query.ts');
 const {retrieveWithCoverageLoop}=await h.importModule('lib/ai/retrieval-loop.ts');
 const {FUSION_POLICY}=await h.importModule('lib/ai/hybrid-fusion.ts');
 const concepts=buildConceptIndex({analysisId:'analysis-a',files:files.map(f=>({id:f.id,path:f.path,role:f.role??null})),symbols:base.symbols.map(s=>({fileId:fileId(s.file),name:s.name,kind:s.kind,exported:s.exported})),routes:base.routes.map(r=>({fileId:fileId(r.file),pattern:r.pattern,method:r.method})),edges:base.edges.map(e=>({sourceFileId:fileId(e.source),targetFileId:fileId(e.target)}))});
 const edges=h.state.tables.edges;
 let lastMetrics={};
 return {policy:FUSION_POLICY,close:()=>h.close(),metrics:()=>lastMetrics,retrieve:async (question,options={})=>{
  const queriesBefore=h.state.queries;
  const countsBefore={...h.state.counts};
  h.state.tables.edges=options.graph===false?[]:edges;
  const pin={organizationId:h.state.orgId,analysisId:'analysis-a',publicationId:h.state.publication,revision:'revision-a',startedAt:'start',finishedAt:'finish'};
  const admission=createSemanticRequest(h.state.db,pin,question,{env:{},provider:async()=>null,assertCaller:async()=>{}});
  const semantic=options.semanticChunks?{admit:admission.admit,discover:async()=>({status:'ready',candidates:options.semanticChunks.map(c=>({
    unit_id:digest(['evaluation-unit',c.id]),chunk_id:c.id,file_id:fileId(c.path),path:c.path,content_hash:c.contentHash,
    start_byte:c.extent.startByte,end_byte:c.extent.endByte,distance:0,
    metadata:{extent:c.extent,coordinates:c.coordinates,declaration:c.declaration,scope:{...c.scope,organizationId:pin.organizationId,analysisId:pin.analysisId,publicationId:pin.publicationId,revision:pin.revision}}
  }))})}:undefined;
  const loop=options.loop?await retrieveWithCoverageLoop(h.state.db,'analysis-a',question,{...options.budget,conceptIndex:concepts},{publication:pin,semantic,observer:options.observer}):undefined;
  const result=loop?.result??await retrieveGroundedContext(h.state.db,'analysis-a',question,options.budget??{},concepts,{},undefined,options.observer??{},undefined,semantic);
  lastMetrics={dbQueries:h.state.queries-queriesBefore,byTable:Object.fromEntries(Object.entries(h.state.counts).map(([table,count])=>[table,count-(countsBefore[table]??0)]).filter(([,count])=>count>0))};
  if(options.raw)return {result,loop,source};
  return result.windows.map(w=>{const raw=Buffer.from(source.get(w.path)),starts=[0];for(let i=0;i<raw.length;i++)if(raw[i]===10)starts.push(i+1);const start=starts[w.startLine-1],end=starts[w.endLine]??raw.length;
   const occurrences=corpus.filter(c=>c.path===w.path&&c.extent.startByte<end&&c.extent.endByte>start).map(c=>{const begin=Math.max(start,c.extent.startByte),finish=Math.min(end,c.extent.endByte);return {...c,text:raw.subarray(begin,finish).toString('utf8'),extent:{...c.extent,startByte:begin,endByte:finish}};});
   return {id:`${w.path}:${start}:${end}`,occurrences};
  });
 }};
}
