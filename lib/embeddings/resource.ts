import {mkdir,open,unlink} from 'node:fs/promises';
import path from 'node:path';
import type { EmbeddingBackend } from './provider.ts';
import { EmbeddingError } from './provider.ts';

/** Exclusive filesystem ownership spans the complete native session lifetime.
 * All application and worker processes on an accepted single host use the same
 * absolute lock path. Never steal an old lock: a crashed owner needs operator
 * confirmation that its child exited before removal. Other hosts are gated. */
export function exclusivelyOwnedBackend(backend:EmbeddingBackend,lockPath:string):EmbeddingBackend {
  let release:(()=>Promise<void>)|undefined;
  let acquiring:Promise<void>|undefined;
  let closed=false;
  const acquire=()=>acquiring??=(async()=>{
    await mkdir(path.dirname(lockPath),{recursive:true});
    let handle;
    try {handle=await open(lockPath,'wx',0o600);}
    catch {throw new EmbeddingError('queue-full');}
    release=async()=>{await handle.close();await unlink(lockPath);};
  })().catch(error=>{acquiring=undefined;throw error;});
  return {...backend,async embed(kind,inputs,signal){
    if(closed)throw new EmbeddingError('closed');
    await acquire();
    if(closed||signal.aborted)throw new EmbeddingError(closed?'closed':'cancelled');
    return backend.embed(kind,inputs,signal);
  },async close(){
    closed=true;
    await acquiring?.catch(()=>{});
    // Releasing before native exit could admit a second memory-heavy session.
    await backend.close?.();
    await release?.();release=undefined;
  }};
}
