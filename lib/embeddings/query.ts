import type { Db, TargetWindow } from '../ai/retrieval.ts';
import type { QuestionPublication } from '../analysis/question-publication.ts';
import { checkQuestionPublication } from '../analysis/question-publication.ts';
import { getFileContent, type BackfillDeps } from '../content/read.ts';
import { createSourceIndex, type SourceIndex } from '../semantic/coordinates.ts';
import { sourceId } from '../semantic/identity.ts';
import type { Span } from '../semantic/types.ts';
import { configuredEmbeddingIdentity } from './settings.ts';
import { semanticIndexStatus, searchSemanticCandidates, SemanticAccessError, type SemanticCandidate } from './candidates.ts';
import { vectorSpaceId, type createEmbeddingProvider } from './provider.ts';

export type SemanticOutcome = {status:string; candidates:SemanticCandidate[]};
export type SemanticRequest = { discover():Promise<SemanticOutcome>; admit(candidate:SemanticCandidate, file:{id:string;path:string;hash:string;lines:number}, readFile?:(file:{id:string;path:string;hash:string;lines:number})=>Promise<string|null>):Promise<TargetWindow|null> };
type Env=Readonly<Record<string,string|undefined>>;
type Provider=ReturnType<typeof createEmbeddingProvider>;
export class SemanticAuthorizationError extends Error {}
export const semanticQueriesEnabled=(env:Env=process.env)=>env.EMBEDDING_QUERY_ENABLED==='true';

/** One discovery promise (including failure) for the original exact question.
 * Coverage refinements reuse original-question candidates, never amplify queries.
 * The host supplies a retained, explicitly owned provider, never worker credentials. */
export function createSemanticRequest(db:Db, pin:QuestionPublication, query:string, options:{
  provider:()=>Promise<Provider|null>; assertCaller:()=>Promise<void>; signal?:AbortSignal;
  env?:Env; backfill?:Omit<BackfillDeps,'publication'>; metric?:(name:string,value:number)=>void;
}):SemanticRequest {
  const env=options.env??process.env;
  let pending:Promise<SemanticOutcome>|undefined;
  let embedMs=0,searchMs=0,totalMs=0;
  const sources=new Map<string,Promise<SourceIndex|null>>();
  let sourceBytes=0,sourceBudgetExhausted=false;
  const fatalCheck=async()=>{
    options.signal?.throwIfAborted();
    try{await options.assertCaller();await checkQuestionPublication(db,pin);}
    catch(error){options.signal?.throwIfAborted();throw new SemanticAuthorizationError(error instanceof Error?error.message:'Semantic authorization changed');}
  };
  const discover=async():Promise<SemanticOutcome>=>{
    if(!semanticQueriesEnabled(env)||!pin.publicationId)return {status:'disabled',candidates:[]};
    const controller=new AbortController();
    const cancel=()=>controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort',cancel,{once:true});
    if(options.signal?.aborted)cancel();
    const started=performance.now();
    let failure='status-failure';
    let rejectCancellation:((reason:unknown)=>void)|undefined;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      const work=async():Promise<SemanticOutcome>=>{
        const identity=configuredEmbeddingIdentity(env),mode=env.EMBEDDING_MODE;
        if(!identity||(mode!=='local'&&mode!=='api'))return {status:'provider-unavailable',candidates:[]};
        const scope={organizationId:pin.organizationId,analysisId:pin.analysisId,publicationId:pin.publicationId!,identity,mode:mode as 'local'|'api'};
        await fatalCheck();controller.signal.throwIfAborted();
        options.metric?.('semanticStatusCalls',1);
        const status=await semanticIndexStatus(db,scope,controller.signal);
        if(status.status!=='ready')
          return {status:'index-unavailable',candidates:[]};
        if(!('identity' in status)||status.publicationId!==pin.publicationId||vectorSpaceId(status.identity)!==vectorSpaceId(identity)
          ||!status.discoveryComplete||status.filesComplete!==status.expectedFiles)return {status:'incompatible-index',candidates:[]};
        // A ready API index is not permission to transmit a new question.
        if(mode==='api') {
          await fatalCheck();controller.signal.throwIfAborted();
          options.metric?.('semanticStatusCalls',1);
          const current=await semanticIndexStatus(db,scope,controller.signal);
          if(current.status!=='ready'||!('remoteAuthorized' in current)||current.remoteAuthorized!==true)
            return {status:'remote-unauthorized',candidates:[]};
        }
        controller.signal.throwIfAborted();
        failure='provider-unavailable';const provider=await options.provider();
        controller.signal.throwIfAborted();
        if(!provider?.identity||vectorSpaceId(provider.identity)!==vectorSpaceId(identity))return {status:'provider-unavailable',candidates:[]};
        // No await between the fresh authorization above and transmission other
        // than lazy owner acquisition; recheck after acquisition for API mode.
        if(mode==='api') {
          await fatalCheck();
          const current=await semanticIndexStatus(db,scope,controller.signal);
          if(!('remoteAuthorized' in current)||current.remoteAuthorized!==true)return {status:'remote-unauthorized',candidates:[]};
        }
        controller.signal.throwIfAborted();
        if(mode==='api'&&(env.EMBEDDING_REMOTE_AUTHORIZED!=='true'
          ||vectorSpaceId(configuredEmbeddingIdentity(env)!)!==vectorSpaceId(identity)))return {status:'remote-unauthorized',candidates:[]};
        const embedAt=performance.now();options.metric?.('queryEmbeddingCalls',1);
        const embedTimeoutMs=mode==='local'?20_000:4_000;
        const vector=await provider.embed({kind:'query',inputs:[query],signal:controller.signal,timeoutMs:embedTimeoutMs});
        embedMs=Math.round(performance.now()-embedAt);
        options.metric?.('queryEmbeddingMs',embedMs);
        if(!vector.ok)return {status:vector.code,candidates:[]};
        if(vector.spaceId!==vectorSpaceId(identity))return {status:'invalid-vector',candidates:[]};
        await fatalCheck();controller.signal.throwIfAborted();
        const searchAt=performance.now();options.metric?.('semanticSearchCalls',1);
        failure='vector-search-failure';
        const result=await searchSemanticCandidates(db,scope,vector.vectors[0],40,controller.signal);
        searchMs=Math.round(performance.now()-searchAt);
        options.metric?.('semanticSearchMs',searchMs);
        await fatalCheck();controller.signal.throwIfAborted();
        if(result.status!=='ready'||result.indexId!==status.id||result.publicationId!==pin.publicationId
          ||result.spaceId!==vector.spaceId||!Array.isArray(result.candidates)||result.candidates.length>40)
          return {status:'invalid-search',candidates:[]};
        options.metric?.('semanticCandidates',result.candidates.length);
        return {status:'ready',candidates:result.candidates};
      };
      const abort=()=>rejectCancellation?.(options.signal?.reason??new Error('Question cancelled'));
      controller.signal.addEventListener('abort',abort,{once:true});
      const discoveryTimeoutMs=env.EMBEDDING_MODE==='local'?25_000:5_000;
      return await Promise.race([work(),new Promise<never>((_,reject)=>{rejectCancellation=reject;}),new Promise<SemanticOutcome>(resolve=>{
        timer=setTimeout(()=>{controller.abort();resolve({status:'timeout',candidates:[]});},discoveryTimeoutMs);
      })]);
    } catch(error) {
      options.signal?.throwIfAborted();
      if(error instanceof SemanticAuthorizationError||error instanceof SemanticAccessError)throw error;
      return {status:controller.signal.aborted?'timeout':failure,candidates:[]};
    } finally {
      clearTimeout(timer);options.signal?.removeEventListener('abort',cancel);
      totalMs=Math.round(performance.now()-started);
      options.metric?.('semanticDiscoveryMs',totalMs);
    }
  };
  return {
    discover(){
      if(pending)options.metric?.('semanticDiscoveryReuse',1);
      return pending??=discover().then(outcome=>{
        options.metric?.(outcome.status==='ready'?'semanticReady':'semanticFallback',1);
        console.log('[Semantic retrieval]',JSON.stringify({status:outcome.status,candidates:outcome.candidates.length,queryEmbeddingMs:embedMs,semanticSearchMs:searchMs,totalMs}));
        return outcome;
      });
    },
    async admit(candidate,file,readFile){
      options.signal?.throwIfAborted();
      try {
        const c=candidate,m=c.metadata,scope=m?.scope as Record<string,unknown>|undefined;
        if(!scope||scope.organizationId!==pin.organizationId||scope.analysisId!==pin.analysisId
          ||scope.publicationId!==pin.publicationId||scope.revision!==pin.revision||typeof scope.repositoryKey!=='string'
          ||c.file_id!==file.id||c.path!==file.path||c.content_hash!==file.hash||!Number.isFinite(c.distance)
          ||typeof c.chunk_id!=='string'||typeof c.unit_id!=='string'
          ||m.coordinates!=='utf8-bytes-half-open/lines-1/columns-byte-0')return null;
        const extent=m.extent as Span;
        if(!extent||extent.startByte!==c.start_byte||extent.endByte!==c.end_byte||c.end_byte<=c.start_byte)return null;
        let source=sources.get(file.id);
        if(!source){
          if(sourceBudgetExhausted||sources.size>=16)return null;
          source=(async()=>{
            const content=readFile?await readFile(file):await getFileContent(db,file.id,{...options.backfill,publication:pin,expectedHash:file.hash});
            if(content===null)return null;
            const raw=Buffer.from(content,'utf8');sourceBytes+=raw.length;
            if(sourceBytes>8*1024*1024){sourceBudgetExhausted=true;return null;}
            return createSourceIndex({id:sourceId(scope.repositoryKey as string,file.path,file.hash),path:file.path,sha256:file.hash,bytes:raw.length,generated:false},raw);
          })();sources.set(file.id,source);
        }
        const index=await source;options.signal?.throwIfAborted();
        if(!index)return null;
        index.validate(extent);
        const end=extent.end.column===0&&extent.end.line>extent.start.line?extent.end.line-1:extent.end.line;
        if(end>file.lines||end<extent.start.line)return null;
        return {fileId:file.id,path:file.path,contentHash:file.hash,totalLines:file.lines,
          startLine:extent.start.line,endLine:end,score:80,strategies:['semantic'],
          semanticCore:{startLine:extent.start.line,endLine:end,rank:0},
          semanticOccurrences:[{unitId:c.unit_id,chunkId:c.chunk_id,
            declarationId:typeof (m.declaration as {id?:unknown}|null)?.id==='string'?(m.declaration as {id:string}).id:null,extent:structuredClone(extent)}],
          reason:'Semantic source occurrence; hash and physical span verified'};
      } catch {options.signal?.throwIfAborted();options.metric?.('semanticCandidateRejected',1);return null;}
    },
  };
}
