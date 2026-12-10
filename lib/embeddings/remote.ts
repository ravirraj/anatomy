import { setTimeout as delay } from "node:timers/promises";
import { digest } from "./chunks.ts";
import { EmbeddingError, type EmbeddingBackend, type EmbeddingIdentity } from "./provider.ts";

type RemoteConfig = { endpoint:string; apiKey:string; identity:EmbeddingIdentity; protocol:"openai"|"voyage";
  authorized:boolean; maxInputBytes?:number; maxBatch?:number; retries?:number; queryPrefix?:string; documentPrefix?:string };
const record=(v:unknown):Record<string,unknown>|null=>v!==null && typeof v==="object" && !Array.isArray(v)?v as Record<string,unknown>:null;
export function createRemoteBackend(config:RemoteConfig, transport:typeof fetch=fetch):EmbeddingBackend {
  let url:URL;try{url=new URL(config.endpoint);}catch{throw new EmbeddingError("configuration");}
  if(!config.authorized||!config.apiKey||url.protocol!=="https:"||url.username||url.password||url.search||url.hash||
    !["openai","voyage"].includes(config.protocol))throw new EmbeddingError("configuration");
  const retries=config.retries??1;
  if(!Number.isSafeInteger(retries)||retries<0||retries>2)throw new EmbeddingError("configuration");
  // Credentials and endpoint are captured, never included in identity/errors/logs.
  const queryPrefix=config.queryPrefix??"",documentPrefix=config.documentPrefix??"";
  if(config.protocol==="voyage" && (queryPrefix||documentPrefix))throw new EmbeddingError("configuration");
  const identity=Object.freeze({...config.identity,
    preprocessing:digest(["remote-preprocessing-1",config.protocol,config.identity.preprocessing,queryPrefix,documentPrefix]),
    artifact:digest([url.href,config.protocol,config.identity.artifact])}),apiKey=config.apiKey,protocol=config.protocol,endpoint=url.href;
  const maxInputBytes=config.maxInputBytes??4096;
  return {identity,maxInputBytes,maxBatch:config.maxBatch??4,
    async embed(kind,inputs,signal){
      const prepared=inputs.map(text=>(kind==="query"?queryPrefix:documentPrefix)+text);
      if(prepared.some(text=>Buffer.byteLength(text)>maxInputBytes))throw new EmbeddingError("invalid-input");
      for(let attempt=0;;attempt++){
        if(signal.aborted)throw new EmbeddingError("cancelled");
        let response:Response;
        try{response=await transport(endpoint,{method:"POST",redirect:"error",signal,headers:{"Content-Type":"application/json",Authorization:`Bearer ${apiKey}`},
          body:JSON.stringify({model:identity.model,input:prepared,...(protocol==="voyage"?{input_type:kind,truncation:false,output_dimension:identity.dimensions,output_dtype:"float"}:{encoding_format:"float",dimensions:identity.dimensions})})});}
        catch{throw new EmbeddingError(signal.aborted?"cancelled":"provider");}
        if(!response.ok){
          await response.body?.cancel();
          if((response.status===429||response.status>=500)&&attempt<retries){
            const retry=response.headers.get("retry-after");
            const seconds=retry===null?NaN:Number(retry);
            const date=retry===null?NaN:Date.parse(retry);
            const wait=Number.isFinite(seconds)?Math.max(0,seconds*1000):Number.isFinite(date)?Math.max(0,date-Date.now()):250*(attempt+1);
            // Do not retry sooner than the provider asks when it exceeds our bound.
            if(wait<=2000){await delay(wait,undefined,{signal});continue;}
          }
          throw new EmbeddingError(response.status===429?"rate-limit":"provider");
        }
        if(!response.body)throw new EmbeddingError("invalid-response");
        const reader=response.body.getReader();let size=0;const parts:Uint8Array[]=[];
        const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener("abort",abort,{once:true});
        if(signal.aborted)abort();
        try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;
          if(size>8*1024*1024)throw new EmbeddingError("invalid-response");parts.push(value);}}
        finally{signal.removeEventListener("abort",abort);await reader.cancel();reader.releaseLock();}
        let body:Record<string,unknown>|null;try{body=record(JSON.parse(Buffer.concat(parts).toString("utf8")));}catch{throw new EmbeddingError("invalid-response");}
        if(!body||!Array.isArray(body.data)||body.data.length!==inputs.length|| (body.model!==undefined && body.model!==identity.model))throw new EmbeddingError("invalid-response");
        const vectors:unknown[]=Array(inputs.length);const seen=new Set<number>();
        for(const item of body.data){const row=record(item),i=row?.index;
          if(typeof i!=="number"||!Number.isInteger(i)||i<0||i>=inputs.length||seen.has(i)||!row)throw new EmbeddingError("invalid-response");
          seen.add(i);vectors[i]=row.embedding;}
        return vectors;
      }
    }};
}
