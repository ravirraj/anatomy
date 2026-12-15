// Model-free boundary fixture, used only by explicitly configured test ownership.
import {createEmbeddingProvider} from '../../lib/embeddings/provider.ts';
import {codeRankFp32} from '../../lib/embeddings/model-manifest.ts';
export function configuredEmbeddingProvider(){
  return createEmbeddingProvider({identity:codeRankFp32.identity,maxBatch:1,maxInputBytes:4096,
    embed:async()=>{globalThis.__hybridProviderCalls=(globalThis.__hybridProviderCalls??0)+1;globalThis.__hybridBeforeEmbedding?.();return [Array.from({length:768},()=>1)];}});
}
