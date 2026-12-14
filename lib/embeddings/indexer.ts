import { setImmediate } from 'node:timers/promises';
import { createChunker } from './chunks.ts';
import { documentBatches } from './batches.ts';
import { EmbeddingError, vectorSpaceId, type createEmbeddingProvider } from './provider.ts';
import { prepareEmbeddingUnits, planEmbeddingReuse } from './units.ts';
import { SemanticIndexStore, IndexSourceError, indexingPolicy, type IndexJob } from './persistence.ts';

type Provider = ReturnType<typeof createEmbeddingProvider>;
type Phase = 'loadMs'|'sourceReadMs'|'preparationMs'|'reuseLookupMs'|'providerMs'|'persistMs'|'progressMs';
export type IndexingStats = {files:number;reused:number;embedded:number;batches:number;milliseconds:number} & Record<Phase,number>;
/** One owned provider, one active batch, no inference transaction. A caller may
 * admit future interactive work at betweenBatches; no Q&A scheduling yet. */
export async function executeIndexJob(store: SemanticIndexStore, job: IndexJob, provider: Provider, options: {
  tokenCount:(text:string)=>number; batchSize?:number; signal?:AbortSignal; betweenBatches?:()=>Promise<void>;
}): Promise<IndexingStats> {
  if (!provider.identity || vectorSpaceId(provider.identity) !== job.space_id || indexingPolicy(job.mode) !== job.policy) throw Error('Incompatible indexing provider');
  if (!Number.isSafeInteger(options.batchSize??2) || (options.batchSize??2)<1 || (options.batchSize??2)>provider.maxBatch) throw new EmbeddingError('configuration');
  const started = performance.now(), stats:IndexingStats = {files:0,reused:0,embedded:0,batches:0,milliseconds:0,
    loadMs:0,sourceReadMs:0,preparationMs:0,reuseLookupMs:0,providerMs:0,persistMs:0,progressMs:0};
  const measure = async <T>(phase:Phase,body:()=>Promise<T>) => {
    const at=performance.now();try{return await body();}finally{stats[phase]+=performance.now()-at;}
  };
  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort',abort,{once:true});
  if (options.signal?.aborted) abort();
  // Heartbeats also observe cancellation, remote permission revocation and
  // publication replacement while a native batch is in flight.
  let heartbeat:Promise<void>|undefined;
  let currentPath:string|null = null;
  const timer = setInterval(() => {
    if (!heartbeat) heartbeat = store.control(job,'heartbeat').catch(abort).finally(() => {heartbeat=undefined;});
  },15000);
  try {
    controller.signal.throwIfAborted();
    const {envelope,scope} = await measure('loadMs',()=>store.load(job));
    controller.signal.throwIfAborted();
    const chunker = createChunker(scope,envelope,job.mode === 'local' ? 384 : 64);
    for (const file of envelope.base.files) {
      currentPath = file.path;
      controller.signal.throwIfAborted();
      const source = await measure('sourceReadMs',()=>store.source(job,file.path,file.hash));
      const preparationAt = performance.now();
      const result = chunker.chunk({...scope,...source,path:file.path,contentHash:file.hash,status:'eligible'});
      if (!result.ok || result.invalidExtents) throw new EmbeddingError('invalid-input');
      const units = prepareEmbeddingUnits(result.chunks,{tokenCount:options.tokenCount,group:false});
      stats.preparationMs+=performance.now()-preparationAt;
      const complete = await measure('progressMs',()=>store.plan(job,source.fileId,source.raw.length,units,result.chunks.length-units.length));
      if (complete) {stats.files++;continue;}
      for (let offset=0;offset<units.length;offset+=64) {
        const window = units.slice(offset,offset+64);
        const planned = planEmbeddingReuse(window,await measure('reuseLookupMs',()=>store.reuse(job,window)),job.organization_id,job.space_id,job.dimensions);
        // Reuse is still a fenced batch write: GC may collect an unreferenced
        // vector after lookup. Sending its validated value permits atomic reinsertion.
        for (const batch of documentBatches(planned,u => u.unit.tokens,{batchSize:options.batchSize??2,maxBatch:provider.maxBatch,lengthAware:true,signal:controller.signal})) {
          await measure('progressMs',()=>store.control(job,'heartbeat'));
          const missing = [...new Map(batch.filter(b => !b.item.vector).map(b => [b.item.unit.inputId,b.item.unit])).values()];
          let generated:number[][] = [];
          if (missing.length) {
            const response = await measure('providerMs',()=>provider.embed({kind:'document',inputs:missing.map(u => u.text),signal:controller.signal,timeoutMs:120000}));
            if (!response.ok) throw new EmbeddingError(response.code);
            if (response.spaceId !== job.space_id) throw new EmbeddingError('invalid-response');
            generated = response.vectors;
          }
          controller.signal.throwIfAborted();
          const vectors = new Map(missing.map((u,i) => [u.inputId,generated[i]]));
          const commits = batch.map(({item}) => ({unit:item.unit,vector:item.vector??vectors.get(item.unit.inputId)!,reused:!!item.vector}));
          for (let i = 0; i < commits.length; i += 4) await measure('persistMs',()=>store.commit(job,commits.slice(i, i + 4)));
          stats.reused += batch.filter(b => b.item.vector).length;stats.embedded += missing.length;stats.batches++;
          for (const p of planned) if (!p.vector && vectors.has(p.unit.inputId)) p.vector = vectors.get(p.unit.inputId)!;
          await options.betweenBatches?.();await setImmediate();
        }
      }
      await measure('progressMs',()=>store.finish(job,source.fileId));stats.files++;
    }
    controller.signal.throwIfAborted();await measure('progressMs',()=>store.finish(job));
    stats.milliseconds=performance.now()-started;return stats;
  } catch (error) {
    const dbCode = typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
    const code = error instanceof EmbeddingError || error instanceof IndexSourceError ? error.code : controller.signal.aborted ? 'cancelled'
      : dbCode === 'SI001' ? 'fence-lost' : dbCode === 'P0002' ? 'source-unavailable'
        : dbCode === 'P0001' || dbCode.startsWith('23') ? 'storage-integrity' : 'storage';
    const retry = ['timeout','rate-limit','provider','queue-full','initialization','storage','cancelled'].includes(code);
    // A lost fence must never be reacquired implicitly. Failure reporting is
    // best-effort; an expired claim is recoverable by a later executor.
    await store.control(job,retry?'retry':'fail',code,currentPath).catch(() => {});
    const failure = new EmbeddingError(error instanceof EmbeddingError ? error.code : controller.signal.aborted?'cancelled':'provider');
    failure.cause = error;throw failure;
  } finally {
    clearInterval(timer);await heartbeat;options.signal?.removeEventListener('abort',abort);
  }
}
