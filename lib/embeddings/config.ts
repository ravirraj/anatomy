import { createEmbeddingProvider, EmbeddingError } from "./provider.ts";
import { createRemoteBackend } from "./remote.ts";
import path from "node:path";
import { createLocalBackend } from "./local.ts";
import { embeddingSettings } from "./settings.ts";
import { exclusivelyOwnedBackend } from './resource.ts';

type Env=Readonly<Record<string,string|undefined>>;
/** No automatic initialization at import time. No answer-generation credentials
 * are read, and local failures can never trigger an external API fallback. */
export function configuredEmbeddingProvider(env:Env=process.env){
  const settings=embeddingSettings(env);
  if(settings.mode==="disabled")return createEmbeddingProvider(null);
  if(settings.mode==="local"){
    const {manifest,batch,threads,provider,deviceId}=settings;
    if(manifest.status!=="reviewed")return createEmbeddingProvider({identity:manifest.identity,maxBatch:batch,maxInputBytes:4096,
      embed:async()=>{throw new EmbeddingError("unverified-model");}});
    const directory=path.join(env.EMBEDDING_MODEL_DIR??".cache/anatomy-embeddings",`${manifest.id}-${manifest.revision}`);
    const backend=createLocalBackend({modelDirectory:directory,runtimeDirectory:env.EMBEDDING_RUNTIME_DIR??"tools/embeddings/runtime",
      threads,batchSize:batch,provider,deviceId,manifest});
    return createEmbeddingProvider(exclusivelyOwnedBackend(backend,path.resolve(env.EMBEDDING_RESOURCE_LOCK??'.cache/anatomy-embeddings/inference.lock')),{timeoutMs:30000});
  }
  return createEmbeddingProvider(createRemoteBackend({...settings.remote,retries:env.EMBEDDING_QUERY_INTERACTIVE==='true'?0:1}));
}
