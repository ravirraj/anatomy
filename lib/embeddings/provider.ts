import { digest } from "./chunks.ts";

export type EmbeddingIdentity = {
  model: string; revision: string; dimensions: number; tokenizer: string; preprocessing: string;
  pooling: string; normalization: "none" | "l2"; artifact: string;
};
export const vectorSpaceId = (m: EmbeddingIdentity): string => digest(["embedding-space-1",m.model,m.revision,m.dimensions,m.tokenizer,m.preprocessing,m.pooling,m.normalization,m.artifact]);
export type FailureCode = "disabled" | "configuration" | "unverified-model" | "missing-model" | "initialization" | "invalid-input" |
  "invalid-vector" | "invalid-response" | "cancelled" | "timeout" | "queue-full" | "closed" | "rate-limit" | "provider" | "runtime-unavailable" | "unsupported-platform";
export class EmbeddingError extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode, detail?: string) {
    super(detail ? `Embedding operation failed: ${code} (${detail})` : `Embedding operation failed: ${code}`);
    this.code = code;
  }
}
export type EmbeddingResult = {ok:true; vectors:number[][]; spaceId:string} | {ok:false; code:FailureCode};
export type EmbeddingRequest = { kind:"query"|"document"; inputs:readonly string[]; signal?:AbortSignal; timeoutMs?:number };
export type EmbeddingBackend = { identity:EmbeddingIdentity; maxInputBytes:number; maxBatch:number;
  embed(kind:EmbeddingRequest["kind"],inputs:readonly string[],signal:AbortSignal):Promise<unknown>;
  close?():Promise<void> };

export function validateVectors(value:unknown, count:number, dimensions:number, normalization:EmbeddingIdentity["normalization"]="none"):number[][] {
  if(!Array.isArray(value) || value.length!==count)throw new EmbeddingError("invalid-response");
  // Materialize holes: Array#map alone silently skips a missing response row.
  return Array.from(value).map(v=>{
    if(!Array.isArray(v) || v.length!==dimensions || !v.every(x=>typeof x==="number" && Number.isFinite(x)) || !v.some(x=>x!==0))throw new EmbeddingError("invalid-vector");
    const norm=Math.hypot(...v);if(!Number.isFinite(norm)||(normalization==="l2" && Math.abs(norm-1)>0.001))throw new EmbeddingError("invalid-vector");
    return [...v];
  });
}

/** Lazy and bounded. Backends must settle after abort; a non-cooperative
 * operation keeps its slot until it settles instead of oversubscribing CPU. */
export function createEmbeddingProvider(backend:EmbeddingBackend|null, limits:{concurrency?:number;queue?:number;timeoutMs?:number}={}) {
  const concurrency=limits.concurrency??1, queueLimit=limits.queue??4, timeout=limits.timeoutMs??15000;
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>4||!Number.isInteger(queueLimit)||queueLimit<0||queueLimit>32||!Number.isInteger(timeout)||timeout<1||timeout>120000)throw new EmbeddingError("configuration");
  if(backend && (!Number.isSafeInteger(backend.identity.dimensions)||backend.identity.dimensions<1||backend.identity.dimensions>8192 ||
    Object.values(backend.identity).some(v=>v==="") || !Number.isSafeInteger(backend.maxInputBytes)||backend.maxInputBytes<1||backend.maxInputBytes>32768 ||
    !Number.isSafeInteger(backend.maxBatch)||backend.maxBatch<1||backend.maxBatch>16))throw new EmbeddingError("configuration");
  const identity=backend?Object.freeze({...backend.identity}):null;
  let active=0,closed=false;
  const controllers=new Set<AbortController>();
  const queue:Array<{start:()=>void;cancel:()=>void}>=[];
  const drain=()=>{while(!closed && active<concurrency && queue.length)queue.shift()!.start();};
  return {
    identity,
    maxBatch:backend?.maxBatch??4,
    async embed(request:EmbeddingRequest):Promise<EmbeddingResult>{
      if(closed)return {ok:false,code:"closed"};
      if(request.signal?.aborted)return {ok:false,code:"cancelled"};
      if(!backend||!identity)return {ok:false,code:"disabled"};
      const ms=request.timeoutMs??timeout;
      if(!Number.isSafeInteger(ms)||ms<1||ms>120000)return {ok:false,code:"configuration"};
      if(!["query","document"].includes(request.kind)||!Array.isArray(request.inputs)||!request.inputs.length||request.inputs.length>backend.maxBatch||
        (request.kind==="query" && request.inputs.length!==1)||Array.from(request.inputs).some(x=>typeof x!=="string"||!x.isWellFormed()||!x.trim()||Buffer.byteLength(x)>backend.maxInputBytes) ||
        request.inputs.reduce((n,x)=>n+Buffer.byteLength(x),0)>262144)return {ok:false,code:"invalid-input"};
      if(active>=concurrency && queue.length>=queueLimit)return {ok:false,code:"queue-full"};
      const inputs=[...request.inputs];
      return await new Promise<EmbeddingResult>(resolve=>{
        const controller=new AbortController();controllers.add(controller);
        let settled=false,started=false;let abortCode:FailureCode="cancelled";
        const finish=(value:EmbeddingResult)=>{if(settled)return;settled=true;clearTimeout(timer);controllers.delete(controller);request.signal?.removeEventListener("abort",cancel);resolve(value);};
        const cancel=()=>{controller.abort();if(!started){const i=queue.indexOf(job);if(i>=0)queue.splice(i,1);}finish({ok:false,code:closed?"closed":abortCode});};
        const timer=setTimeout(()=>{abortCode="timeout";cancel();},ms);
        controller.signal.addEventListener("abort",()=>{if(!settled)finish({ok:false,code:closed?"closed":abortCode});},{once:true});
        const job={cancel,start:()=>{
          if(settled)return;started=true;active++;
          void (async()=>{try{
            const vectors=validateVectors(await backend.embed(request.kind,inputs,controller.signal),inputs.length,identity.dimensions,identity.normalization);
            if(!controller.signal.aborted)finish({ok:true,vectors,spaceId:vectorSpaceId(identity)});
          }catch(error){finish({ok:false,code:error instanceof EmbeddingError?error.code:"provider"});}
          finally{active--;drain();}})();
        }};
        request.signal?.addEventListener("abort",cancel,{once:true});
        if(request.signal?.aborted)cancel();else if(active<concurrency)job.start();else queue.push(job);
      });
    },
    async close(){closed=true;for(const c of controllers)c.abort();for(const job of queue.splice(0))job.cancel();await backend?.close?.();},
    stats:()=>({active,queued:queue.length,closed}),
  };
}
