// Shared configuration/identity only. Safe for bounded application enqueue:
// no local backend import, model path resolution, filesystem or child process.
import { EmbeddingError, type EmbeddingIdentity } from './provider.ts';
import { codeRankCandidate, codeRankFp32, type ModelManifest } from './model-manifest.ts';
import { createRemoteBackend } from './remote.ts';

type Env = Readonly<Record<string,string|undefined>>;
type LocalProvider = 'cpu'|'dml'|'auto';
type Settings = {mode:'disabled'} | {mode:'local';batch:number;threads:number;provider:LocalProvider;deviceId?:number;manifest:ModelManifest}
  | {mode:'api';remote:Parameters<typeof createRemoteBackend>[0]};
const number = (env:Env,key:string,fallback:number) => {
  const n=env[key]===undefined?fallback:Number(env[key]);
  if(!Number.isSafeInteger(n)||n<1)throw new EmbeddingError('configuration');return n;
};
export function embeddingSettings(env:Env=process.env):Settings {
  const mode=env.EMBEDDING_MODE??'disabled';
  if(mode==='disabled')return {mode};
  const batch=number(env,'EMBEDDING_BATCH_SIZE',mode==='local'?2:4),threads=number(env,'EMBEDDING_THREADS',2);
  if(batch>16||threads>4)throw new EmbeddingError('configuration');
  if(mode==='local') {
    const providerRaw=env.EMBEDDING_LOCAL_PROVIDER??'cpu';
    if(providerRaw!=='cpu'&&providerRaw!=='dml'&&providerRaw!=='auto')throw new EmbeddingError('configuration');
    const provider:LocalProvider=providerRaw;
    let deviceId:number|undefined;
    if(env.EMBEDDING_DML_DEVICE_ID!==undefined&&env.EMBEDDING_DML_DEVICE_ID.trim()!==''){
      const parsed=Number(env.EMBEDDING_DML_DEVICE_ID);
      if(!Number.isSafeInteger(parsed)||parsed<0)throw new EmbeddingError('configuration');
      deviceId=parsed;
    }
    if(env.EMBEDDING_MODEL===codeRankCandidate.id)return {mode,batch,threads,provider,deviceId,manifest:codeRankCandidate};
    const maxBatch=provider==='dml'?16:4;
    if((env.EMBEDDING_MODEL??codeRankFp32.id)!==codeRankFp32.id||batch>maxBatch)throw new EmbeddingError('configuration');
    return {mode,batch,threads,provider,deviceId,manifest:codeRankFp32};
  }
  if(mode!=='api')throw new EmbeddingError('configuration');
  const protocol=env.EMBEDDING_PROVIDER;
  if(protocol!=='openai'&&protocol!=='voyage')throw new EmbeddingError('configuration');
  const required=(key:string)=>{const value=env[key];if(!value?.trim())throw new EmbeddingError('configuration');return value;};
  const normalization=required('EMBEDDING_NORMALIZATION');
  if(normalization!=='none'&&normalization!=='l2')throw new EmbeddingError('configuration');
  const dimensions=number(env,'EMBEDDING_DIMENSIONS',0),maxInputBytes=number(env,'EMBEDDING_MAX_INPUT_BYTES',4096);
  if(dimensions>8192||maxInputBytes>32768)throw new EmbeddingError('configuration');
  const identity:EmbeddingIdentity={model:required('EMBEDDING_MODEL'),revision:required('EMBEDDING_MODEL_REVISION'),dimensions,
    tokenizer:required('EMBEDDING_TOKENIZER'),preprocessing:required('EMBEDDING_PREPROCESSING'),pooling:required('EMBEDDING_POOLING'),
    normalization,artifact:required('EMBEDDING_ARTIFACT_REVISION')};
  return {mode,remote:{endpoint:required('EMBEDDING_ENDPOINT'),apiKey:required('EMBEDDING_API_KEY'),identity,protocol,
    authorized:env.EMBEDDING_REMOTE_AUTHORIZED==='true',maxBatch:batch,maxInputBytes,
    queryPrefix:env.EMBEDDING_QUERY_PREFIX,documentPrefix:env.EMBEDDING_DOCUMENT_PREFIX}};
}
export function configuredEmbeddingIdentity(env:Env=process.env):EmbeddingIdentity|null {
  const settings=embeddingSettings(env);
  if(settings.mode==='disabled')return null;
  if(settings.mode==='local') {
    if(settings.manifest.status!=='reviewed')throw new EmbeddingError('unverified-model');
    return {...settings.manifest.identity};
  }
  // Remote construction is pure and lazy; use the same endpoint/prefix-derived
  // identity as inference, never a second approximation of that contract.
  return {...createRemoteBackend(settings.remote).identity};
}
