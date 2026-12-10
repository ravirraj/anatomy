import assert from "node:assert/strict";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseRepositoryEnvelope } from "../lib/parser/index.ts";
import { createChunker } from "../lib/embeddings/chunks.ts";

const scope={organizationId:"benchmark-org",analysisId:"benchmark-analysis",publicationId:"benchmark-publication",repositoryKey:"fixture:chunks",revision:"fixed"};
const target=Number(process.argv[2]??384);
for(const entry of readdirSync("fixtures",{withFileTypes:true}).filter(x=>x.isDirectory())){
  const root=path.resolve("fixtures",entry.name,"repo");if(!existsSync(root))continue;
  const envelope=parseRepositoryEnvelope(root,{repositoryKey:scope.repositoryKey,revision:scope.revision});
  const snapshotStart=performance.now(),chunker=createChunker(scope,envelope,target),snapshotMs=performance.now()-snapshotStart;
  const cpu=process.cpuUsage(),start=performance.now();const sizes=[];let bytes=0,windows=0,declarations=0;
  for(const file of envelope.base.files){
    const raw=readFileSync(path.join(root,file.path));
    const result=chunker.chunk({...scope,fileId:file.path,path:file.path,contentHash:file.hash,raw,status:"eligible"});
    assert.equal(result.ok,true);assert.deepEqual(Buffer.concat(result.chunks.map(c=>Buffer.from(c.text))),raw);
    for(const chunk of result.chunks){sizes.push(Buffer.byteLength(chunk.text));if(chunk.declaration)declarations++;else windows++;}bytes+=raw.length;
  }
  const cpuUsed=process.cpuUsage(cpu);
  console.log(JSON.stringify({fixture:entry.name,targetTokensEstimate:target,files:envelope.base.files.length,bytes,chunks:sizes.length,declarationChunks:declarations,sourceWindows:windows,maxChunkBytes:Math.max(0,...sizes),meanChunkBytes:sizes.length?+(bytes/sizes.length).toFixed(1):0,snapshotMs:+snapshotMs.toFixed(2),chunkMs:+(performance.now()-start).toFixed(2),cpuMs:+((cpuUsed.user+cpuUsed.system)/1000).toFixed(2),rssBytes:process.memoryUsage().rss}));
}
