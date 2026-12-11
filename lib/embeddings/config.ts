import { createEmbeddingProvider, EmbeddingError, type EmbeddingIdentity } from "./provider.ts";
import { createRemoteBackend } from "./remote.ts";
import path from "node:path";
import { codeRankCandidate,codeRankFp32 } from "./model-manifest.ts";
import { createLocalBackend } from "./local.ts";

type Env=Readonly<Record<string,string|undefined>>;
const number=(env:Env,key:string,fallback:number)=>{const n=env[key]===undefined?fallback:Number(env[key]);if(!Number.isSafeInteger(n)||n<1)throw new EmbeddingError("configuration");return n;};
/** No automatic initialization at import time. No answer-generation credentials
 * are read, and local failures can never trigger an external API fallback. */
export function configuredEmbeddingProvider(env:Env=process.env){
  const mode=env.EMBEDDING_MODE??"disabled";
  if(mode==="disabled")return createEmbeddingProvider(null);
  const batch=number(env,"EMBEDDING_BATCH_SIZE",mode==="local"?2:4),threads=number(env,"EMBEDDING_THREADS",2);
  if(batch>16||threads>4)throw new EmbeddingError("configuration");
  if(mode==="local"){
    if(env.EMBEDDING_MODEL===codeRankCandidate.id)return createEmbeddingProvider({identity:codeRankCandidate.identity,maxBatch:batch,maxInputBytes:4096,
      embed:async()=>{throw new EmbeddingError("unverified-model");}});
    if((env.EMBEDDING_MODEL??codeRankFp32.id)!==codeRankFp32.id||batch>4)throw new EmbeddingError("configuration");
    const directory=path.join(env.EMBEDDING_MODEL_DIR??".cache/anatomy-embeddings",`${codeRankFp32.id}-${codeRankFp32.revision}`);
    return createEmbeddingProvider(createLocalBackend({modelDirectory:directory,runtimeDirectory:env.EMBEDDING_RUNTIME_DIR??"tools/embeddings/runtime",
      threads,batchSize:batch,manifest:codeRankFp32}),{timeoutMs:30000});
  }
  if(mode!=="api")throw new EmbeddingError("configuration");
  const protocol=env.EMBEDDING_PROVIDER;
  if(protocol!=="openai"&&protocol!=="voyage")throw new EmbeddingError("configuration");
  const required=(key:string)=>{const v=env[key];if(!v?.trim())throw new EmbeddingError("configuration");return v;};
  const normalization=required("EMBEDDING_NORMALIZATION");if(normalization!=="none"&&normalization!=="l2")throw new EmbeddingError("configuration");
  const identity:EmbeddingIdentity={model:required("EMBEDDING_MODEL"),revision:required("EMBEDDING_MODEL_REVISION"),dimensions:number(env,"EMBEDDING_DIMENSIONS",0),
    tokenizer:required("EMBEDDING_TOKENIZER"),preprocessing:required("EMBEDDING_PREPROCESSING"),pooling:required("EMBEDDING_POOLING"),normalization,
    artifact:required("EMBEDDING_ARTIFACT_REVISION")};
  return createEmbeddingProvider(createRemoteBackend({endpoint:required("EMBEDDING_ENDPOINT"),apiKey:required("EMBEDDING_API_KEY"),identity,protocol,
    authorized:env.EMBEDDING_REMOTE_AUTHORIZED==="true",maxBatch:batch,maxInputBytes:number(env,"EMBEDDING_MAX_INPUT_BYTES",4096),
    queryPrefix:env.EMBEDDING_QUERY_PREFIX,documentPrefix:env.EMBEDDING_DOCUMENT_PREFIX}));
}
