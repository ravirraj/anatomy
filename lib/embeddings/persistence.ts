import type { Client } from 'pg';
import { scopedPublicationReader, type PublicationQuery } from '../semantic/publication-reader.ts';
import { validateFrozenPublication } from '../semantic/publication-validation.ts';
import { decodeJ } from '../semantic/storage-codec.ts';
import { verifiedContent } from '../content/store.ts';
import { IntegrityError } from '../content/types.ts';
import { vectorSpaceId, validateVectors, type EmbeddingIdentity } from './provider.ts';
import { CHUNK_POLICY, digest } from './chunks.ts';
import { UNIT_POLICY, planEmbeddingReuse, type EmbeddingUnit, type ReusableVector } from './units.ts';

export type IndexMode = 'local' | 'api';
export const indexingPolicy = (mode: IndexMode) => `${CHUNK_POLICY}/target-${mode === 'local' ? 384 : 64}/${UNIT_POLICY}/single/512/${mode === 'local' ? 'model-tokenizer' : 'utf8-byte-ceiling'}-1`;
export type IndexJob = {
  id: string; organization_id: string; project_id: string; analysis_id: string; publication_id: string;
  space_id: string; identity: EmbeddingIdentity; dimensions: number; policy: string; coverage_digest: string;
  mode: IndexMode; status: 'pending'|'running'|'retryable'|'ready'|'failed'|'cancelled'|'superseded';
  expected_files: number; attempts: number; lease: string; lease_until: string; failure: string|null;
};
export type PersistedInput = {unit: EmbeddingUnit; vector: readonly number[]|null; reused: boolean};
export class IndexSourceError extends Error {
  readonly code: 'source-unavailable'|'source-integrity'|'publication-validation';
  constructor(code: IndexSourceError['code']) {super(code);this.code=code;}
}

/** Dedicated worker SQL connection only. Never constructed by Q&A. Mutations
 * run through narrow functions; the worker role has no table DML grants. */
export class SemanticIndexStore {
  readonly db: Client;
  constructor(db: Client) { this.db = db; }
  async enqueue(org: string, analysis: string, identity: EmbeddingIdentity, mode: IndexMode) {
    const {rows} = await this.db.query('select public.enqueue_semantic_index($1,$2,$3,$4,$5,$6) id',
      [org,analysis,identity,vectorSpaceId(identity),indexingPolicy(mode),mode]);
    return rows[0].id as string;
  }
  async claim(identity: EmbeddingIdentity, mode: IndexMode): Promise<IndexJob|null> {
    const {rows} = await this.db.query('select to_jsonb(j) job from semantic_indexing.claim($1,$2,$3) j',
      [vectorSpaceId(identity),indexingPolicy(mode),mode]);
    const job = rows[0]?.job as IndexJob|null;
    if (!job?.id) return null;
    if (job.space_id !== vectorSpaceId(identity) || vectorSpaceId(job.identity) !== vectorSpaceId(identity) || job.mode !== mode
      || job.policy !== indexingPolicy(mode)) throw Error('Semantic model identity mismatch');
    return job;
  }
  async control(job: Pick<IndexJob,'id'|'lease'>, action: 'heartbeat'|'retry'|'fail'|'cancel'|'resume', failure: string|null = null, path: string|null = null) {
    await this.db.query('select semantic_indexing.control($1,$2,$3,$4,$5)',[job.id,job.lease,action,failure,path]);
  }
  async acquireExecutor() {
    // Database-wide conservative limit, shared by all workers/modes/models.
    const {rows} = await this.db.query('select pg_try_advisory_lock(734219,1) locked');
    return rows[0].locked === true;
  }
  async releaseExecutor() { await this.db.query('select pg_advisory_unlock(734219,1)'); }
  publicationQuery: PublicationQuery = async (sql, parameters, cap) => {
    // JSON text is size-checked before parsing. Existing reader also bounds
    // row counts, individual records and aggregate SQL response sizes.
    const {rows} = await this.db.query(`select row_to_json(q)::text serialized from (${sql}) q`,[...parameters]);
    if (rows.reduce((n,r) => n + Buffer.byteLength(r.serialized),0) > cap) throw Error('Semantic source read budget');
    return rows.map(r => JSON.parse(r.serialized));
  };
  async load(job: IndexJob) {
    await this.control(job,'heartbeat');
    const {rows} = await this.db.query(`select p.attempt,p.envelope_digest,p.revision_j,r.repo_owner,r.repo_name
      from public.analysis_publications p join public.analyses a on a.id=p.analysis_id and a.organization_id=p.organization_id
      join public.projects r on r.id=a.project_id and r.organization_id=a.organization_id
      where p.organization_id=$1 and p.analysis_id=$2 and p.publication_id=$3 and a.project_id=$4
        and a.active_publication_id=p.publication_id and a.status='complete' and p.state='sealed'`,
      [job.organization_id,job.analysis_id,job.publication_id,job.project_id]);
    if (rows.length !== 1 || rows[0].envelope_digest !== job.coverage_digest) throw new IndexSourceError('publication-validation');
    const scope = {organizationId:job.organization_id,analysisId:job.analysis_id,publicationId:job.publication_id,
      attempt:Number(rows[0].attempt)};
    const validated = await validateFrozenPublication(scopedPublicationReader(this.publicationQuery,'current-sealed'),scope);
    if (validated.status !== 'validated' || validated.envelopeDigest !== job.coverage_digest) throw new IndexSourceError('publication-validation');
    const revision = decodeJ(validated.revisionJ);
    if (!revision) throw Error('Semantic revision unavailable');
    return {envelope:validated.envelope,scope:{...scope,repositoryKey:`https://github.com/${rows[0].repo_owner}/${rows[0].repo_name}`,revision}};
  }
  async source(job: IndexJob, path: string, hash: string) {
    const {rows} = await this.db.query(`select f.id,f.hash,c.payload,c.size::integer size from public.files f
      join public.file_contents c on c.organization_id=f.organization_id and c.content_hash=f.hash
      where f.organization_id=$1 and f.analysis_id=$2 and f.publication_id=$3 and f.path=$4
        and f.skip_reason is null and f.content_status in ('stored','absent')`,[job.organization_id,job.analysis_id,job.publication_id,path]);
    if (rows.length !== 1 || rows[0].hash !== hash) throw new IndexSourceError('source-unavailable');
    try {return {fileId:rows[0].id as string,raw:verifiedContent({organizationId:job.organization_id,contentHash:hash},rows[0])};}
    catch(error) {if(error instanceof IntegrityError)throw new IndexSourceError('source-integrity');throw error;}
  }
  async plan(job: IndexJob, fileId: string, bytes: number, units: readonly EmbeddingUnit[], whitespace: number) {
    const plan = digest(units.map(u => [u.id,u.inputId,u.occurrences[0].id,u.occurrences[0].extent.startByte,u.occurrences[0].extent.endByte])
      .sort((a,b) => String(a[0])<String(b[0])?-1:1));
    const {rows} = await this.db.query('select semantic_indexing.plan_file($1,$2,$3,$4,$5,$6,$7,$8) complete',
      [job.id,job.lease,fileId,plan,bytes,units.reduce((n,u) => n+Buffer.byteLength(u.text),0),units.length,whitespace]);
    return rows[0].complete === true;
  }
  async reuse(job: IndexJob, units: readonly EmbeddingUnit[]): Promise<ReusableVector[]> {
    if (!units.length || units.length > 64) throw Error('Invalid semantic reuse window');
    const {rows} = await this.db.query(`select input_id,value::text from semantic_indexing.vectors
      where organization_id=$1 and project_id=$2 and space_id=$3 and policy=$4 and dimensions=$5 and input_id=any($6::text[])`,
      [job.organization_id,job.project_id,job.space_id,job.policy,job.dimensions,units.map(u => u.inputId)]);
    return rows.map(r => ({organizationId:job.organization_id,spaceId:job.space_id,inputId:r.input_id,
      policy:units[0].policy,vector:JSON.parse(r.value)}));
  }
  async commit(job: IndexJob, inputs: readonly PersistedInput[]) {
    planEmbeddingReuse(inputs.map(i => i.unit),[],job.organization_id,job.space_id,job.dimensions);
    for (const input of inputs) if (input.vector) validateVectors([[...input.vector]],1,job.dimensions,job.identity.normalization);
    const batch = inputs.map(({unit,vector,reused}) => {
      if (unit.occurrences.length !== 1) throw Error('Unsupported semantic occurrence grouping');
      const c = unit.occurrences[0];
      if (unit.id !== digest([unit.policy,[c.id]]) || unit.policy !== `${UNIT_POLICY}/single/512`) throw Error('Semantic unit identity mismatch');
      if (c.scope.organizationId !== job.organization_id || c.scope.analysisId !== job.analysis_id
        || c.scope.publicationId !== job.publication_id) throw Error('Semantic occurrence scope mismatch');
      return {unitId:unit.id,chunkId:c.id,inputId:unit.inputId,fileId:c.fileId,path:c.path,contentHash:c.contentHash,
        startByte:c.extent.startByte,endByte:c.extent.endByte,vector,reused,
        metadata:{extent:c.extent,coordinates:c.coordinates,language:c.language,type:c.type,declaration:c.declaration,
          context:c.context,provenance:c.provenance,scope:c.scope,unitPolicy:unit.policy}};
    });
    await this.db.query('select semantic_indexing.commit_batch($1,$2,$3)',[job.id,job.lease,JSON.stringify(batch)]);
  }
  async finish(job: IndexJob, fileId: string|null = null) {
    await this.db.query('select semantic_indexing.finish($1,$2,$3)',[job.id,job.lease,fileId]);
  }
}
