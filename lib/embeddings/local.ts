import path from "node:path";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { EmbeddingError, type EmbeddingBackend } from "./provider.ts";
import type { ModelManifest } from "./model-manifest.ts";

export type LocalState = "idle" | "initializing" | "ready" | "failed" | "closing" | "closed";
export type LocalProvider = "cpu" | "dml" | "auto";
type WorkerPort = {on(event:"message"|"error"|"exit",handler:(value:unknown)=>void):unknown;postMessage(message:unknown):void;terminate():Promise<number>};
type LocalOptions = { modelDirectory:string; runtimeDirectory:string; threads:number; batchSize:number; manifest:ModelManifest; provider?:LocalProvider; deviceId?:number };
type Dependencies = { worker?:(data:LocalOptions)=>WorkerPort };
type LocalMetrics = Partial<Record<"initializationMs"|"rssBytes"|"peakRssKb"|"cpuUserMicros"|"cpuSystemMicros"|"lastInferenceMs"|"artifactVerificationMs"|"tokenizationMs"|"tensorPreparationMs"|"executionMs"|"collectionMs"|"modelTokens"|"paddedTokens"|"roundTripMs",number>>;

/** A process boundary contains native faults. Terminating an ORT worker thread
 * during native execution can crash the host on Windows; never do that here. */
export function createLocalBackend(options:LocalOptions, dependencies:Dependencies={}):EmbeddingBackend & { state:()=>LocalState;diagnostics:()=>LocalMetrics;providerState:()=>{executionProvider?:"cpu"|"dml";fallbackReason?:string} } {
  const provider=options.provider??"cpu";
  if(provider!=="cpu"&&provider!=="dml"&&provider!=="auto")throw new EmbeddingError("configuration");
  if(options.deviceId!==undefined&&(!Number.isSafeInteger(options.deviceId)||options.deviceId<0))throw new EmbeddingError("configuration");
  const maxBatch=provider==="dml"?16:4;
  if(!Number.isSafeInteger(options.threads)||options.threads<1||options.threads>4||!Number.isSafeInteger(options.batchSize)||options.batchSize<1||options.batchSize>maxBatch)throw new EmbeddingError("configuration");
  const data={...options,provider,modelDirectory:path.resolve(options.modelDirectory),runtimeDirectory:path.resolve(options.runtimeDirectory),manifest:structuredClone(options.manifest)};
  let state:LocalState="idle",worker:WorkerPort|null=null,sequence=0,requestActive=false;
  let pending:{id:number;resolve:(value:unknown)=>void;reject:(error:EmbeddingError)=>void}|null=null;
  let initialization:Promise<void>|null=null,ready:(()=>void)|null=null,initReject:((error:EmbeddingError)=>void)|null=null;
  let termination:Promise<unknown>=Promise.resolve();
  let metrics:LocalMetrics={};
  let executionProvider:"cpu"|"dml"|undefined;
  let fallbackReason:string|undefined;
  let sentAt=0;
  const spawn=():WorkerPort=>{
    const env:NodeJS.ProcessEnv={NODE_ENV:"production"};
    for(const key of ["PATH","SystemRoot","SYSTEMROOT","WINDIR","TEMP","TMP"])if(process.env[key])env[key]=process.env[key];
    const child=fork(fileURLToPath(new URL("./local-worker.mjs",import.meta.url)),[],{serialization:"advanced",env,
      // --env-file can reload secrets after env filtering; --import/--require
      // can execute parent-only code. This plain-MJS worker needs no preloads.
      execArgv:[],stdio:["ignore","ignore","ignore","ipc"]});
    child.send({type:"initialize",data});
    return {on:(event,handler)=>child.on(event,handler),
      postMessage:(message:unknown)=>{child.send(message as object);},
      terminate:()=>new Promise<number>(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve(0);
        else{child.once("exit",()=>resolve(0));child.kill("SIGKILL");}})};
  };

  const stop=(code:"cancelled"|"closed"|"initialization"|"provider")=>{
    const previous=worker;worker=null;
    state=code==="closed"?"closing":"failed";
    pending?.reject(new EmbeddingError(code));pending=null;
    initReject?.(new EmbeddingError(code));ready=null;initReject=null;initialization=null;
    if(previous)termination=previous.terminate().catch(()=>{});
  };
  const initialize=async(signal:AbortSignal)=>{
    if(state==="ready")return;
    if(initialization)return initialization;
    await termination;
    if(signal.aborted)throw new EmbeddingError("cancelled");
    if(state==="closing"||state==="closed")throw new EmbeddingError("closed");
    state="initializing";
    initialization=new Promise<void>((resolve,reject)=>{ready=resolve;initReject=reject;});
    // Install rejection observers before a worker can report an initialization error.
    const flight=initialization;
    try{
      const current=dependencies.worker?.(data)??spawn();worker=current;
      current.on("message",(message:unknown)=>{
        if(worker!==current||message===null||typeof message!=="object")return;
        const m=message as {type?:string;id?:number;vectors?:unknown;code?:string;executionProvider?:unknown;fallbackReason?:unknown;metrics?:LocalMetrics};
        if(m.metrics){const safe:LocalMetrics={};for(const key of ["initializationMs","rssBytes","peakRssKb","cpuUserMicros","cpuSystemMicros","lastInferenceMs","artifactVerificationMs","tokenizationMs","tensorPreparationMs","executionMs","collectionMs","modelTokens","paddedTokens"] as const){const value=m.metrics[key];if(typeof value==="number"&&Number.isFinite(value)&&value>=0)safe[key]=value;}metrics={...metrics,...safe};}
        if(m.type==="ready"){executionProvider=m.executionProvider==="dml"?"dml":m.executionProvider==="cpu"?"cpu":undefined;fallbackReason=typeof m.fallbackReason==="string"?m.fallbackReason:undefined;state="ready";ready?.();ready=null;initReject=null;initialization=null;}
        else if(m.type==="result"&&pending&&pending.id===m.id){metrics.roundTripMs=performance.now()-sentAt;const p=pending;pending=null;p.resolve(m.vectors);}
        else if(m.type==="failure"){
          const code=m.code==="invalid-input"?"invalid-input":m.code==="missing-model"?"missing-model":m.code==="unverified-model"?"unverified-model":m.code==="configuration"?"configuration":state==="initializing"?"initialization":"provider";
          const cause=m.code==="runtime-unavailable"?"runtime-unavailable":m.code==="unsupported-platform"?"unsupported-platform":code;
          if(pending&&pending.id===m.id){const p=pending;pending=null;p.reject(new EmbeddingError(cause));if(cause!=="invalid-input")stop("provider");}
          else if(state==="initializing"){initReject?.(new EmbeddingError(cause));stop("initialization");}
        }
      });
      current.on("error",()=>{if(worker===current)stop(state==="initializing"?"initialization":"provider");});
      current.on("exit",()=>{if(worker===current)stop(state==="initializing"?"initialization":"provider");});
    }catch{stop("initialization");}
    return flight;
  };

  return {identity:data.manifest.identity,maxInputBytes:32768,maxBatch:data.batchSize,state:()=>state,diagnostics:()=>({...metrics}),providerState:()=>({executionProvider,fallbackReason}),
    async embed(kind,inputs,signal){
      if(state==="closing"||state==="closed")throw new EmbeddingError("closed");
      if(signal.aborted)throw new EmbeddingError("cancelled");
      if(requestActive)throw new EmbeddingError("queue-full");requestActive=true;
      const abort=()=>stop("cancelled");signal.addEventListener("abort",abort,{once:true});
      try{
        await initialize(signal);
        if(signal.aborted)throw new EmbeddingError("cancelled");
        if(pending)throw new EmbeddingError("queue-full");
        const id=++sequence;
        return await new Promise<unknown>((resolve,reject)=>{pending={id,resolve,reject};try{sentAt=performance.now();worker!.postMessage({type:"embed",id,kind,inputs:[...inputs]});}catch{stop("provider");}});
      }finally{requestActive=false;signal.removeEventListener("abort",abort);}
    },
    async close(){if(state==="closed")return;stop("closed");await termination;state="closed";},
  };
}
