import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile,lstat } from "node:fs/promises";
import path from "node:path";

// No network imports/downloads. A child process contains native faults and
// permits hard cancellation without terminating an ORT thread inside the host.
const parentPort={postMessage:message=>process.send?.(message),on:(event,handler)=>process.on(event,handler),close:()=>process.disconnect()};
const initial=await new Promise(resolve=>process.once("message",resolve));
const workerData=initial?.type==="initialize"?initial.data:{};
const PREFIX="Represent this query for searching relevant code: ";
const CAP=1024;
async function verify(directory,manifest){
  if(manifest.status!=="reviewed"||!manifest.compatibility.verified)throw {code:"unverified-model"};
  for(const file of manifest.files){
    if(!/^[-\w.]+$/.test(file.path)||file.path==="."||file.path==="..")throw {code:"unverified-model"};
    const target=path.join(directory,file.path);let stat;try{stat=await lstat(target);}catch{throw {code:"missing-model"};}
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==file.bytes)throw {code:"unverified-model"};
    const hash=createHash("sha256");for await(const bytes of createReadStream(target))hash.update(bytes);
    if(hash.digest("hex")!==file.sha256)throw {code:"unverified-model"};
  }
}
try{
  const initializationStart=performance.now();
  const {manifest,modelDirectory,runtimeDirectory,threads,batchSize,provider="cpu",deviceId}=workerData;
  if(!["win32-x64","linux-x64"].includes(`${process.platform}-${process.arch}`))throw {code:"unsupported-platform"};
  await verify(modelDirectory,manifest);
  const artifactVerificationMs=performance.now()-initializationStart;
  const require=createRequire(path.join(runtimeDirectory,"package.json"));
  let ort,Tokenizer;
  try{
    const tokenEntry=require.resolve("@huggingface/tokenizers");
    const tokenizerPackage=JSON.parse(await readFile(path.resolve(path.dirname(tokenEntry),"../package.json"),"utf8"));
    if(tokenizerPackage.version!=="0.2.0")throw Error();
    ({Tokenizer}=require("@huggingface/tokenizers"));ort=require("onnxruntime-node");
    if(ort.env.versions.node!=="1.23.2")throw Error();
  }catch{throw {code:"runtime-unavailable"};}
  const tokenizer=new Tokenizer(JSON.parse(await readFile(path.join(modelDirectory,"tokenizer.json"),"utf8")),JSON.parse(await readFile(path.join(modelDirectory,"tokenizer_config.json"),"utf8")));
  const modelPath=path.join(modelDirectory,"model.onnx");
  const createCpuSession=()=>ort.InferenceSession.create(modelPath,{executionProviders:["cpu"],intraOpNumThreads:threads,interOpNumThreads:1,executionMode:"sequential",graphOptimizationLevel:"all"});
  let session,executionProvider="cpu",fallbackReason;
  const dmlSupported=process.platform==="win32"&&process.arch==="x64"&&(typeof ort.listSupportedBackends!=="function"||ort.listSupportedBackends().some(b=>b.name==="dml"));
  if((provider==="dml"||provider==="auto")&&dmlSupported){
    try{
      const ep=Number.isSafeInteger(deviceId)&&deviceId>=0?{name:"dml",deviceId}:"dml";
      session=await ort.InferenceSession.create(modelPath,{executionProviders:[ep],executionMode:"sequential",enableMemPattern:false,graphOptimizationLevel:"all"});
      executionProvider="dml";
    }catch{
      fallbackReason="dml-unavailable";
      session=await createCpuSession();
    }
  }else{
    if(provider==="dml")fallbackReason="dml-unsupported-platform";
    session=await createCpuSession();
  }
  if(session.inputNames.join(",")!=="input_ids,attention_mask,token_type_ids"||session.outputNames.join(",")!=="embeddings")throw {code:"unverified-model"};
  const effectiveBatchLimit=executionProvider==="cpu"?Math.min(batchSize,4):batchSize;
  let active=false;
  const metrics=()=>({rssBytes:process.memoryUsage().rss,peakRssKb:process.resourceUsage().maxRSS,cpuUserMicros:process.cpuUsage().user,cpuSystemMicros:process.cpuUsage().system});
  parentPort.on("message",async message=>{
    if(message?.type!=="embed")return;
    const {id,kind,inputs}=message;
    const start=performance.now();
    try{
      if(active)throw {code:"provider"};active=true;
      if(!["query","document"].includes(kind)||!Array.isArray(inputs)||!inputs.length||inputs.length>batchSize||inputs.some(x=>typeof x!=="string"||!x.trim()||!x.isWellFormed()||Buffer.byteLength(x)>32768))throw {code:"invalid-input"};
      const encoded=inputs.map(text=>tokenizer.encode(kind==="query"?PREFIX+text:text));
      const tokenizationMs=performance.now()-start;
      if(encoded.some(e=>e.ids.length>CAP||e.ids.length<2))throw {code:"invalid-input"};
      const vectors=[];
      let tensorPreparationMs=0,executionMs=0,collectionMs=0,paddedTokens=0;
      for(let offset=0;offset<encoded.length;offset+=effectiveBatchLimit){
        const slice=encoded.slice(offset,offset+effectiveBatchLimit);
        const prepStart=performance.now();
        const width=Math.max(...slice.map(e=>e.ids.length)),size=width*slice.length;
        const ids=new BigInt64Array(size),masks=new BigInt64Array(size),types=new BigInt64Array(size);
        slice.forEach((e,row)=>e.ids.forEach((token,column)=>{ids[row*width+column]=BigInt(token);masks[row*width+column]=1n;}));
        const shape=[slice.length,width];
        const executionStart=performance.now();
        tensorPreparationMs+=executionStart-prepStart;
        const result=await session.run({input_ids:new ort.Tensor("int64",ids,shape),attention_mask:new ort.Tensor("int64",masks,shape),token_type_ids:new ort.Tensor("int64",types,shape)});
        const execEnd=performance.now();
        executionMs+=execEnd-executionStart;
        const output=result.embeddings;
        if(output.type!=="float32"||output.dims[0]!==slice.length||output.dims[1]!==768||output.data.length!==slice.length*768)throw {code:"unverified-model"};
        for(let i=0;i<slice.length;i++)vectors.push(Array.from(output.data.subarray(i*768,(i+1)*768)));
        for(const value of Object.values(result))value.dispose();
        collectionMs+=performance.now()-execEnd;
        paddedTokens+=size;
      }
      parentPort.postMessage({type:"result",id,vectors,metrics:{...metrics(),lastInferenceMs:performance.now()-start,tokenizationMs,tensorPreparationMs,executionMs,collectionMs,modelTokens:encoded.reduce((n,e)=>n+e.ids.length,0),paddedTokens}});
    }catch(error){parentPort.postMessage({type:"failure",id,code:error?.code??"provider"});}
    finally{active=false;}
  });
  parentPort.postMessage({type:"ready",executionProvider,fallbackReason,metrics:{...metrics(),initializationMs:performance.now()-initializationStart,artifactVerificationMs}});
}catch(error){parentPort.postMessage({type:"failure",code:error?.code??"initialization"});parentPort.close();}
