import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { mkdir, lstat, open, rename, unlink, rmdir } from "node:fs/promises";
import path from "node:path";
import { EmbeddingError } from "./provider.ts";
import type { ModelManifest } from "./model-manifest.ts";

async function verified(file:string, expected:ModelManifest["files"][number]):Promise<boolean>{
  try{const stat=await lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==expected.bytes)return false;
    const hash=createHash("sha256");for await(const part of createReadStream(file))hash.update(part);return hash.digest("hex")===expected.sha256;
  }catch{return false;}
}
/** Explicit CLI only. Staged files are never activated until every hash passes.
 * Test transports are injectable; the CLI only uses the bundled manifest. */
export async function setupModel(manifest:ModelManifest,directory:string,signal:AbortSignal,transport:typeof fetch=fetch,sourceDirectory?:string):Promise<{directory:string;reused:boolean}>{
  if(manifest.status!=="reviewed"||!manifest.compatibility.verified)throw new EmbeddingError("unverified-model");
  if(manifest.version!==1||!/^[-a-z0-9]+$/.test(manifest.id)||!/^\w[\w-]*\/[-\w.]+$/.test(manifest.repository)||!/^[a-f0-9]{40}$/.test(manifest.revision)||
    !manifest.files.length||manifest.files.length>16||new Set(manifest.files.map(f=>f.path)).size!==manifest.files.length||manifest.files.some(f=>!/^[-\w.]+$/.test(f.path)||f.path==="."||f.path===".."||!Number.isSafeInteger(f.bytes)||f.bytes<1||f.bytes>1024*1024*1024||!/^[a-f0-9]{64}$/.test(f.sha256)))throw new EmbeddingError("configuration");
  if(signal.aborted)throw new EmbeddingError("cancelled");
  const root=path.resolve(directory),destination=path.join(root,manifest.id+"-"+manifest.revision);
  await mkdir(root,{recursive:true});
  if((await lstat(root)).isSymbolicLink())throw new EmbeddingError("configuration");
  try{if((await lstat(destination)).isSymbolicLink())throw new EmbeddingError("configuration");}catch(e){if(e instanceof EmbeddingError)throw e;if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  if(await Promise.all(manifest.files.map(f=>verified(path.join(destination,f.path),f))).then(x=>x.every(Boolean)))return {directory:destination,reused:true};
  if(manifest.distribution?.kind==="local-build"&&!sourceDirectory)throw new EmbeddingError("missing-model");
  // Never overwrite an existing, corrupt active directory automatically.
  try{await lstat(destination);throw new EmbeddingError("missing-model");}catch(e){if(e instanceof EmbeddingError)throw e;if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  const staging=path.join(root,`.setup-${randomUUID()}`);await mkdir(staging);
  try{
    for(const file of manifest.files){
      const response=sourceDirectory
        ? {ok:true,body:Readable.toWeb(createReadStream(path.join(path.resolve(sourceDirectory),file.path))) as ReadableStream<Uint8Array>}
        : await transport(`https://huggingface.co/${manifest.repository}/resolve/${manifest.revision}/${file.path}`,{signal,redirect:"follow"});
      if(!response.ok||!response.body)throw new EmbeddingError("missing-model");
      const handle=await open(path.join(staging,file.path),"wx"),hash=createHash("sha256");let size=0;
      const reader=response.body.getReader();
      try{for(;;){if(signal.aborted)throw new EmbeddingError("cancelled");const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;if(size>file.bytes)throw new EmbeddingError("unverified-model");hash.update(value);await handle.writeFile(value);}
        if(size!==file.bytes||hash.digest("hex")!==file.sha256)throw new EmbeddingError("unverified-model");await handle.sync();
      }finally{await reader.cancel();reader.releaseLock();await handle.close();}
    }
    if(signal.aborted)throw new EmbeddingError("cancelled");
    await rename(staging,destination);return {directory:destination,reused:false};
  }finally{
    // Only remove this invocation's known files and its private staging folder.
    for(const f of manifest.files)await unlink(path.join(staging,f.path)).catch(()=>{});
    await rmdir(staging).catch(()=>{});
  }
}
