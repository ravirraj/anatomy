import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {configuredEmbeddingIdentity} from './settings.ts';
import {vectorSpaceId,type createEmbeddingProvider} from './provider.ts';
import {digest} from './chunks.ts';

type Provider=ReturnType<typeof createEmbeddingProvider>;
type Owner={provider?:Provider;space?:string;configuration?:string;loading?:Promise<Provider|null>;timer?:ReturnType<typeof setTimeout>;closing?:Promise<void>};
declare global { var anatomyQueryEmbeddingOwner:Owner|undefined; }
const owner=()=>globalThis.anatomyQueryEmbeddingOwner??={};

export async function closeQueryEmbeddingOwner():Promise<void> {
  const state=owner();clearTimeout(state.timer);
  if(state.closing)return state.closing;
  state.closing=(async()=>{await state.loading?.catch(()=>{});await state.provider?.close();state.provider=undefined;state.space=undefined;state.configuration=undefined;})()
    .finally(()=>{state.closing=undefined;});
  return state.closing;
}

/** Optional native factory is deployed explicitly outside the ordinary Next
 * bundle. Its absolute path is operator configuration, never request input.
 * Node 24's native TS loader runs that existing config/provider implementation.
 * globalThis survives Next module duplication/HMR; filesystem ownership also
 * prevents independent processes or bundles from opening another native session. */
export async function queryEmbeddingProvider():Promise<Provider|null> {
  const state=owner();
  if(state.closing)return null;
  const identity=configuredEmbeddingIdentity();
  if(!identity)return null;
  if(process.env.EMBEDDING_MODE==='local'&&(process.env.EMBEDDING_QUERY_TOPOLOGY!=='single-host-shared-lock'
    ||!process.env.EMBEDDING_RESOURCE_LOCK||!path.isAbsolute(process.env.EMBEDDING_RESOURCE_LOCK)))return null;
  const modulePath=process.env.EMBEDDING_QUERY_MODULE;
  if(!modulePath||!path.isAbsolute(modulePath))return null;
  const space=vectorSpaceId(identity);
  const configuration=digest(Object.entries(process.env).filter(([key])=>key.startsWith('EMBEDDING_')).sort(([a],[b])=>a.localeCompare(b)));
  if((state.space&&state.space!==space)||(state.configuration&&state.configuration!==configuration))return null;
  clearTimeout(state.timer);
  if(!state.loading&&!state.provider) {
    state.space=space;
    state.configuration=configuration;
    const env={...process.env,EMBEDDING_QUERY_INTERACTIVE:'true'};
    state.loading=(async()=>{
      const factory=await import(/* webpackIgnore: true */ pathToFileURL(modulePath).href) as {configuredEmbeddingProvider:(env:Readonly<Record<string,string|undefined>>)=>Provider};
      const provider=factory.configuredEmbeddingProvider(env);
      if(!provider.identity||vectorSpaceId(provider.identity)!==space){await provider.close();return null;}
      state.provider=provider;return provider;
    })().catch(error=>{
      // A failed module load has no idle timer/provider. Retaining its fingerprint
      // would permanently reject corrected configuration until process restart.
      state.space=undefined;state.configuration=undefined;throw error;
    }).finally(()=>{state.loading=undefined;});
  }
  const provider=state.provider??await state.loading!;
  // Idle close gives indexing another bounded opportunity; active operations
  // are never closed by the idle timer. No preemption of native work is assumed.
  const idle=()=>{state.timer=setTimeout(()=>{
    if(state.provider?.stats().active||state.provider?.stats().queued)idle();
    else void closeQueryEmbeddingOwner().catch(()=>{});
  },10000);state.timer.unref();};
  idle();return provider;
}
