import assert from "node:assert/strict";
import { readFileSync,writeFileSync } from "node:fs";
import path from "node:path";
import { createLocalBackend } from "../lib/embeddings/local.ts";
import { createEmbeddingProvider } from "../lib/embeddings/provider.ts";
import { codeRankFp32 } from "../lib/embeddings/model-manifest.ts";
import { qaHarness } from "./qa-performance-harness.mjs";

const directory=process.argv[2];if(!directory)throw Error("Provide prepared corpus directory");
// Legacy reference-parity evaluator. Corpus profiles are explicit; default to
// all parser-eligible source. Use run-embedding-evaluation for span comparisons.
const profileArgument=process.argv.find(a=>a.startsWith("--profile="));
const profile=profileArgument?JSON.parse(readFileSync(profileArgument.slice(10))):{};
const runtimePath=p=>!profile.includePrefixes?.length||profile.includePrefixes.some(prefix=>p.startsWith(prefix));
const corpus=JSON.parse(readFileSync(path.join(directory,"chunks.json"))).filter(c=>runtimePath(c.path)),chunks=corpus.filter(c=>c.text.trim());
const dataset=JSON.parse(readFileSync(profile.dataset??new URL("./fixtures/embedding-retrieval.json",import.meta.url))).questions;
const inputs=[...chunks.map(c=>({kind:"document",text:c.text})),...dataset.map(q=>({kind:"query",text:q.q}))];
const inputFile=path.join(directory,"reference-inputs.json");
if(process.argv.includes("--prepare")){writeFileSync(inputFile,JSON.stringify(inputs));console.log(JSON.stringify({referenceInputs:inputs.length,documents:chunks.length,whitespaceSourceChunks:corpus.length-chunks.length}));process.exit(0);}
if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=="true"||!process.env.EMBEDDING_EXPORT_DIR)throw Error("Explicit local acceptance and verified model directory required");
const reference=JSON.parse(readFileSync(inputFile+".reference.json"));assert.equal(reference.length,inputs.length);
const backend=createLocalBackend({modelDirectory:process.env.EMBEDDING_EXPORT_DIR,runtimeDirectory:process.env.EMBEDDING_RUNTIME_DIR??"tools/embeddings/runtime",threads:2,batchSize:4,manifest:codeRankFp32});
const provider=createEmbeddingProvider(backend,{timeoutMs:120000});const vectors=[];const started=performance.now();let indexingMs;
try{
  for(let i=0;i<inputs.length;){
    const kind=inputs[i].kind;let end=i+1;while(end<inputs.length&&end-i<4&&kind==="document"&&inputs[end].kind===kind)end++;
    const result=await provider.embed({kind,inputs:inputs.slice(i,end).map(x=>x.text)});assert.equal(result.ok,true,JSON.stringify(result));vectors.push(...result.vectors);i=end;
    if(i===chunks.length)indexingMs=performance.now()-started;
    if(i%400===0)console.log(JSON.stringify({embedded:i,total:inputs.length}));
  }
}finally{await provider.close();}
const totalInferenceMs=performance.now()-started;
const cosine=(a,b)=>{let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}return dot/Math.sqrt(aa*bb);};
const rank=(all,q)=>{
  const files=new Map();chunks.forEach((c,i)=>{const score=cosine(all[i],q);if(!files.has(c.path)||score>files.get(c.path))files.set(c.path,score);});
  return [...files].sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).map(([file,score])=>({file,score}));
};
// Reuse the existing lexical+graph engine, with only storage transport mocked.
const h=await qaHarness();const envelope=JSON.parse(readFileSync(path.join(directory,"analysis.json"))),base=envelope.base;
base.files=base.files.filter(f=>runtimePath(f.path));const allowed=new Set(base.files.map(f=>f.path));
base.symbols=base.symbols.filter(s=>allowed.has(s.file));base.edges=base.edges.filter(e=>allowed.has(e.source)&&allowed.has(e.target));base.routes=base.routes.filter(r=>allowed.has(r.file));
const owner={organization_id:h.state.orgId,analysis_id:"analysis-a",publication_id:h.state.publication};
const original=h.state.tables.files[0];const files=base.files.map(f=>({...original,...f,...owner,id:f.path,file_roles:f.role?[{role:f.role,source:"convention"}]:[],skip_reason:null,content_status:"stored"}));
const sourceByPath=new Map();for(const c of corpus)sourceByPath.set(c.path,(sourceByPath.get(c.path)??"")+c.text);
h.state.parsed=base;h.state.queryDelayMs=0;h.state.tables={files,symbols:base.symbols.map(s=>({...s,...owner,file_id:s.file,end_line:s.endLine})),routes:base.routes.map(r=>({...r,...owner,file_id:r.file,path:r.pattern})),edges:base.edges.map(e=>({...e,...owner,source_file_id:e.source,target_file_id:e.target})),file_contents:files.map(f=>({organization_id:h.state.orgId,content_hash:f.hash,payload:Buffer.from(sourceByPath.get(f.path)??""),size:f.bytes}))};
const {retrieveGroundedContext}=await h.importModule("lib/ai/retrieval.ts");
const {buildConceptIndex}=await h.importModule("lib/ai/concepts/discovery.ts");
const concepts=buildConceptIndex({analysisId:"analysis-a",files:files.map(f=>({id:f.id,path:f.path,role:f.role??null})),
  symbols:base.symbols.map(s=>({fileId:s.file,name:s.name,kind:s.kind,exported:s.exported})),
  routes:base.routes.map(r=>({fileId:r.file,pattern:r.pattern,method:r.method})),
  edges:base.edges.map(e=>({sourceFileId:e.source,targetFileId:e.target}))});
const scores=[];
try{
  for(let i=0;i<dataset.length;i++){
    const q=dataset[i],native=rank(vectors,vectors[chunks.length+i]),official=rank(reference,reference[chunks.length+i]);
    const lexical=await retrieveGroundedContext(h.state.db,"analysis-a",q.q,{},concepts);
    const relevantRank=list=>{const n=list.findIndex(f=>q.relevant.includes(typeof f==="string"?f:f.file));return n<0?null:n+1;};
    scores.push({...q,lexical:lexical.files.map(f=>f.path),reference:official.slice(0,10),onnx:native.slice(0,10),lexicalRank:relevantRank(lexical.files.map(f=>f.path)),referenceRank:relevantRank(official),onnxRank:relevantRank(native),rankingAgreement:official.slice(0,10).every((f,j)=>f.file===native[j]?.file)});
  }
}finally{h.close();}
const metrics=(rows,key)=>{
  const positive=rows.filter(r=>r.relevant.length);const ranks=positive.map(r=>r[key+"Rank"]??Infinity);
  const result={questions:positive.length,unknown:rows.length-positive.length,mrr:ranks.reduce((s,r)=>s+(Number.isFinite(r)?1/r:0),0)/positive.length};
  for(const k of [1,5,10])result["recall@"+k]=positive.reduce((sum,r)=>{const found=new Set(r[key].slice(0,k).map(x=>typeof x==="string"?x:x.file));return sum+r.relevant.filter(p=>found.has(p)).length/r.relevant.length;},0)/positive.length;
  result["precision@5"]=positive.reduce((sum,r)=>sum+r[key].slice(0,5).filter(x=>r.relevant.includes(typeof x==="string"?x:x.file)).length/5,0)/positive.length;return result;
};
assert.ok(scores.every(r=>r.rankingAgreement),"ONNX/reference top-10 ranking agreement");
const summary={corpusFiles:files.length,documents:chunks.length,whitespaceSourceChunks:corpus.length-chunks.length,indexingMs,totalInferenceMs,totalEvaluationMs:performance.now()-started,rankingAgreement:scores.filter(r=>r.rankingAgreement).length,questions:scores.length,metrics:{}};
for(const split of ["development","heldout"]){summary.metrics[split]={};for(const key of ["lexical","reference","onnx"])summary.metrics[split][key]=metrics(scores.filter(r=>r.split===split),key);}
writeFileSync(path.join(directory,"retrieval-results.json"),JSON.stringify({summary,cases:scores},null,2));console.log(JSON.stringify(summary));
