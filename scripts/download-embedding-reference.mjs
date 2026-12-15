import {createHash,randomUUID} from "node:crypto";
import {createReadStream} from "node:fs";
import {readFile,mkdir,open,rename,unlink,lstat} from "node:fs/promises";
import path from "node:path";

// Explicit development command only. Never execute downloaded Python here.
const manifest=JSON.parse(await readFile(new URL("../tools/embeddings/upstream-manifest.json",import.meta.url),"utf8"));
const directory=path.resolve(process.argv[2]??".cache/anatomy-embeddings/reference");
for(const f of manifest.files){
  if(!/^[\w./-]+$/.test(f.path)||f.path.split("/").some(x=>!x||x===".."||x==="."))throw Error("Invalid reviewed reference manifest");
  const target=path.join(directory,f.path);let existing=false;
  try{const s=await lstat(target);if(s.isSymbolicLink())throw Error("Reference artifact must not be a symlink");if(s.size===f.bytes){const h=createHash("sha256");for await(const b of createReadStream(target))h.update(b);existing=h.digest("hex")===f.sha256;}}catch(e){if(e.code!=="ENOENT")throw e;}
  if(existing){console.log(JSON.stringify({file:f.path,reused:true}));continue;}
  await mkdir(path.dirname(target),{recursive:true});const temporary=target+".part-"+randomUUID();
  try{
    const response=await fetch(`https://huggingface.co/${manifest.repository}/resolve/${manifest.revision}/${f.path}`,{signal:AbortSignal.timeout(600000)});
    if(!response.ok||!response.body)throw Error("Official reference download failed");
    const fd=await open(temporary,"wx"),hash=createHash("sha256");let bytes=0;
    try{for await(const b of response.body){bytes+=b.byteLength;if(bytes>f.bytes)throw Error("Reference artifact size mismatch");hash.update(b);await fd.writeFile(b);}await fd.sync();}finally{await fd.close();}
    if(bytes!==f.bytes||hash.digest("hex")!==f.sha256)throw Error("Reference artifact integrity mismatch");
    await rename(temporary,target);console.log(JSON.stringify({file:f.path,bytes,verified:true}));
  }finally{await unlink(temporary).catch(()=>{});}
}
