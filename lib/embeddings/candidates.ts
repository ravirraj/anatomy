import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../supabase/database.types.ts';
import type { EmbeddingIdentity } from './provider.ts';
import { validateVectors, vectorSpaceId } from './provider.ts';
import { indexingPolicy, type IndexMode } from './persistence.ts';

export type SemanticCandidate = {unit_id:string;chunk_id:string;file_id:string;path:string;content_hash:string;
  start_byte:number;end_byte:number;metadata:Record<string,unknown>;distance:number};
export type SemanticCandidateResult = {status:'unavailable'} | {status:'ready';indexId:string;publicationId:string;spaceId:string;candidates:SemanticCandidate[]};
export type SemanticIndexStatus = {status:'unavailable'} | {id:string;status:string;expectedFiles:number;filesExamined:number;filesComplete:number;
  expectedInputs:number;persistedOccurrences:number;reusedInputs:number;newInputs:number;whitespaceChunks:number;
  identity:EmbeddingIdentity;publicationId:string;coverageDigest:string;failure:string|null;failurePath:string|null;attempts:number;discoveryComplete:boolean;remoteAuthorized?:boolean};
type Pin = {organizationId:string;analysisId:string;publicationId:string;identity:EmbeddingIdentity;mode:IndexMode};
const args = (pin:Pin) => ({p_org:pin.organizationId,p_analysis:pin.analysisId,p_publication:pin.publicationId,
  p_space:vectorSpaceId(pin.identity),p_policy:indexingPolicy(pin.mode)});
/** Internal future TargetWindow seed seam only. Similarity is not evidence;
 * Stage 3C must re-read current source, verify spans and use existing citations. */
export async function searchSemanticCandidates(db: Pick<SupabaseClient<Database>,'rpc'>, pin: Pin, vector: readonly number[], topK=10, signal?:AbortSignal): Promise<SemanticCandidateResult> {
  if (!Number.isSafeInteger(topK) || topK<1 || topK>100) throw Error('Invalid semantic top-K');
  validateVectors([[...vector]],1,pin.identity.dimensions,pin.identity.normalization);
  const call=db.rpc('search_semantic_candidates',{...args(pin),p_vector:JSON.stringify(vector),p_top_k:topK});
  const {data,error} = await (signal?call.abortSignal(signal):call);
  if(error?.code==='42501')throw new SemanticAccessError();
  if (error || !data || typeof data !== 'object' || Array.isArray(data) || !['ready','unavailable'].includes(String(data.status))) throw Error('Semantic candidate lookup failed');
  return data as unknown as SemanticCandidateResult;
}
export class SemanticAccessError extends Error {constructor(){super('Semantic access denied');}}
export async function semanticIndexStatus(db: Pick<SupabaseClient<Database>,'rpc'>, pin: Pin, signal?:AbortSignal): Promise<SemanticIndexStatus> {
  const call=db.rpc('semantic_index_status',args(pin));
  const {data,error} = await (signal?call.abortSignal(signal):call);
  if(error?.code==='42501')throw new SemanticAccessError();
  if (error || !data || typeof data !== 'object' || Array.isArray(data) || typeof data.status !== 'string') throw Error('Semantic status lookup failed');
  return data as unknown as SemanticIndexStatus;
}
