// Actual managed publication writer/validator/seal, shared only by DB acceptance.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {parseRepositoryEnvelope} from '../lib/parser/index.ts';
import {projectDurableEnvelope} from '../lib/semantic/storage-profile.ts';
import {semanticWriter} from '../lib/semantic/writer.ts';
import {scopedPublicationReader} from '../lib/semantic/publication-reader.ts';
import {publicationAttestor} from '../lib/semantic/publication-attestation.ts';
import {SemanticIndexStore} from '../lib/embeddings/persistence.ts';

export async function databaseRpc(client,name,args) {
  assert(/^[a-z_]+$/.test(name));
  const values=Object.values(args).map(v=>typeof v==='object'&&v!==null?JSON.stringify(v):v);
  const sql=Object.keys(args).map((k,i)=>{assert(/^[a-z_]+$/.test(k));return `${k}=>$${i+1}`;}).join(',');
  return (await client.query(`select public.${name}(${sql}) result`,values)).rows[0].result;
}
export async function publishSealed(client,{organizationId,analysisId,directory,revision}) {
  const {rows}=await client.query('select p.repo_owner,p.repo_name from public.projects p join public.analyses a on a.project_id=p.id and a.organization_id=p.organization_id where a.id=$1 and a.organization_id=$2',[analysisId,organizationId]);
  assert.equal(rows.length,1);
  const {envelope}=projectDurableEnvelope(parseRepositoryEnvelope(directory,{repositoryKey:`https://github.com/${rows[0].repo_owner}/${rows[0].repo_name}`,revision}));
  for(const f of envelope.base.files) {
    const bytes=await readFile(path.join(directory,f.path));
    await client.query('insert into public.file_contents(organization_id,content_hash,payload,size) values($1,$2,$3,$4) on conflict do nothing',[organizationId,f.hash,bytes,bytes.length]);
  }
  const rpc=(name,args)=>databaseRpc(client,name,args),claim=await rpc('claim_managed_ingestion',{p_analysis:analysisId});
  await rpc('begin_managed_ingestion',{p_org:organizationId,p_analysis:analysisId,p_run:claim.runId});
  const writer=semanticWriter(async(name,args)=>({data:await rpc(name==='create_analysis_publication'?'create_managed_ingestion_publication':name,args),error:null}));
  const p=await writer.create({organizationId,analysisId},envelope,{revision,validationPolicy:{id:'anatomy-physical-readback',version:'1'}},claim.runId);
  const staged=await writer.write(p,envelope);await writer.freeze(p,staged.manifestDigest);
  const attestor=publicationAttestor(scopedPublicationReader(new SemanticIndexStore(client).publicationQuery),rpc);
  const result=await attestor.validateAndAttest(p);assert.equal(result.status,'attested',JSON.stringify(result));
  await attestor.seal(p,result.receipt);return p;
}
