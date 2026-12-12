import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../supabase/database.types.ts';
import { configuredEmbeddingIdentity } from './settings.ts';
import { vectorSpaceId } from './provider.ts';
import { indexingPolicy } from './persistence.ts';

/** Single bounded durable enqueue after seal, never inference. Failure must not
 * change ingestion success. Disabled mode touches no DB/provider/config factory. */
export async function scheduleSemanticIndex(db: Pick<SupabaseClient<Database>,'rpc'>, organizationId: string, analysisId: string,
  env: Readonly<Record<string,string|undefined>> = process.env): Promise<void> {
  if (env.EMBEDDING_INDEXING_ENABLED !== 'true' || !['local','api'].includes(env.EMBEDDING_MODE??'disabled')) return;
  try {
    const identity = configuredEmbeddingIdentity(env);
    if (!identity) return;
    const mode = env.EMBEDDING_MODE as 'local'|'api';
    const {error} = await db.rpc('enqueue_semantic_index',{p_org:organizationId,p_analysis:analysisId,
      p_identity:identity as unknown as Json,p_space:vectorSpaceId(identity),p_policy:indexingPolicy(mode),p_mode:mode})
      .abortSignal(AbortSignal.timeout(5000));
    if (error) throw Error('enqueue');
  } catch {
    console.error(JSON.stringify({event:'semantic_index_enqueue_failed',organizationId,analysisId}));
  }
}
