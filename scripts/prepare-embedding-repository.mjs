import assert from "node:assert/strict";
import { readFileSync,mkdirSync,writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { parseRepositoryEnvelope } from "../lib/parser/index.ts";
import { createChunker } from "../lib/embeddings/chunks.ts";

const root=path.resolve(process.argv[2]??"."),output=process.argv[3];if(!output)throw Error("Provide repository root and local output directory");
const require=createRequire(path.resolve(process.env.EMBEDDING_RUNTIME_DIR??"tools/embeddings/runtime","package.json"));
const {Tokenizer}=require("@huggingface/tokenizers");const model=process.env.EMBEDDING_EXPORT_DIR;if(!model)throw Error("Set EMBEDDING_EXPORT_DIR; no download occurs");
const tokenizer=new Tokenizer(JSON.parse(readFileSync(path.join(model,"tokenizer.json"))),JSON.parse(readFileSync(path.join(model,"tokenizer_config.json"))));
const scope={organizationId:"offline-evaluation",analysisId:"local-corpus",publicationId:"frozen",repositoryKey:"offline:"+path.basename(root),revision:"source-snapshot"};
const parseStart=performance.now(),envelope=parseRepositoryEnvelope(root,{repositoryKey:scope.repositoryKey,revision:scope.revision}),parseMs=performance.now()-parseStart;
const start=performance.now(),cpu=process.cpuUsage(),chunker=createChunker(scope,envelope),chunks=[];
let bytes=0,files=0;
for(const file of envelope.base.files){
  const raw=readFileSync(path.join(root,file.path));
  const result=chunker.chunk({...scope,fileId:file.path,path:file.path,contentHash:file.hash,raw,status:"eligible"});
  assert.equal(result.ok,true,`${file.path}: ${result.code}`);assert.deepEqual(Buffer.concat(result.chunks.map(c=>Buffer.from(c.text))),raw);
  files++;bytes+=raw.length;chunks.push(...result.chunks.map(c=>({...c,tokens:tokenizer.encode(c.text).ids.length})));
}
const quantile=(values,p)=>values.length?[...values].sort((a,b)=>a-b)[Math.floor((values.length-1)*p)]:0;
const lengths=chunks.map(c=>Buffer.byteLength(c.text)),tokens=chunks.map(c=>c.tokens),used=process.cpuUsage(cpu);
const summary={files,bytes,chunks:chunks.length,meanBytes:lengths.reduce((a,b)=>a+b,0)/Math.max(1,chunks.length),medianBytes:quantile(lengths,.5),minBytes:quantile(lengths,0),maxBytes:quantile(lengths,1),p95Bytes:quantile(lengths,.95),medianTokens:quantile(tokens,.5),p95Tokens:quantile(tokens,.95),maxTokens:quantile(tokens,1),under32Bytes:lengths.filter(n=>n<32).length,sourceWindows:chunks.filter(c=>c.type==="source-window").length,declarationWindows:chunks.filter(c=>c.type==="declaration-window").length,completeDeclarations:chunks.filter(c=>c.type==="declaration").length,overTokenLimit:tokens.filter(n=>n>1024).length,fp32VectorBytes:chunks.length*768*4,parseMs,chunkMs:performance.now()-start,cpuMs:(used.user+used.system)/1000,rssBytes:process.memoryUsage().rss};
mkdirSync(output,{recursive:true});writeFileSync(path.join(output,"chunks.json"),JSON.stringify(chunks));writeFileSync(path.join(output,"analysis.json"),JSON.stringify(envelope));writeFileSync(path.join(output,"summary.json"),JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
