-- Read current operator permission through the existing caller/publication gate.
-- No new grants, raw query text, vectors, or privileged worker access.
create or replace function public.semantic_index_status(p_org text,p_analysis uuid,p_publication uuid,p_space text,p_policy text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare j semantic_indexing.indexes; stats jsonb;
begin
  if nullif(auth.jwt()->>'sub','') is null or not public.analysis_publication_visible(p_org,p_analysis,p_publication)
    then raise exception 'Semantic access denied' using errcode='42501'; end if;
  select * into j from semantic_indexing.indexes where organization_id=p_org and analysis_id=p_analysis
    and publication_id=p_publication and space_id=p_space and policy=p_policy;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  if j.status='ready' and not semantic_indexing.sources_eligible(j) then return jsonb_build_object('status','unavailable','reason','source-ineligible'); end if;
  select jsonb_build_object('filesExamined',count(*),'filesComplete',count(*) filter(where complete),
    'expectedInputs',coalesce(sum(expected_units),0),'whitespaceChunks',coalesce(sum(whitespace_chunks),0)) into stats
    from semantic_indexing.files where index_id=j.id;
  return stats||jsonb_build_object('id',j.id,'status',j.status,'expectedFiles',j.expected_files,'identity',j.identity,
    'publicationId',j.publication_id,'coverageDigest',j.coverage_digest,'failure',j.failure,'failurePath',j.failure_path,'attempts',j.attempts,
    'remoteAuthorized',j.mode='local' or exists(select 1 from semantic_indexing.remote_authorizations r
      where r.organization_id=j.organization_id and r.project_id=j.project_id),
    'discoveryComplete',(select count(*)=j.expected_files from semantic_indexing.files where index_id=j.id),
    'persistedOccurrences',(select count(*) from semantic_indexing.occurrences where index_id=j.id),
    'reusedInputs',(select count(*) from semantic_indexing.occurrences where index_id=j.id and reused),
    'newInputs',(select count(*) from semantic_indexing.occurrences where index_id=j.id and not reused));
end $$;
