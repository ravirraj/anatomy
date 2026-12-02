-- Serving and candidate separation. Retire pre-manifest attempts on upgrade.
alter table public.analyses add column candidate_publication_id uuid;
alter table public.analyses add constraint analyses_candidate_publication_fk
 foreign key(organization_id,id,candidate_publication_id)
 references public.analysis_publications(organization_id,analysis_id,publication_id) deferrable initially immediate;
alter table public.analyses add constraint analyses_distinct_publications
 check(candidate_publication_id is null or candidate_publication_id is distinct from active_publication_id);
alter table public.analysis_publications
 add column request_id uuid,
 add column creation_parameters jsonb,
 add column expected_manifest jsonb,
 add column expected_manifest_digest text check(expected_manifest_digest ~ '^[0-9a-f]{64}$'),
 add constraint publications_request_identity unique(organization_id,analysis_id,request_id),
 add constraint publications_request_pair check((request_id is null)=(creation_parameters is null)),
 add constraint publications_manifest_pair check((expected_manifest is null)=(expected_manifest_digest is null));

update public.analyses a set active_publication_id=null,
 status=case when a.status='running' then 'failed'::public.analysis_status else a.status end,
 error=case when a.status='running' then 'PUBLICATION_UPGRADE_RETRY' else a.error end,
 finished_at=case when a.status='running' then clock_timestamp() else a.finished_at end
where exists(select 1 from public.analysis_publications p where p.publication_id=a.active_publication_id and p.state<>'sealed');
update public.analysis_publications set state='superseded' where state in ('staging','validating');

alter table public.analysis_publications drop constraint analysis_publications_state_check;
alter table public.analysis_publications add constraint analysis_publications_state_check
 check(state in ('staging','frozen','validating','sealed','failed','cancelled','superseded'));
alter table public.analysis_publications add constraint publications_frozen_commitment
 check(state<>'frozen' or (frozen_at is not null and manifest_digest is not null and expected_manifest_digest is not null));

create function public.check_analysis_publication_pointers() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.active_publication_id is not null and not exists(
   select 1 from public.analysis_publications p where p.publication_id=new.active_publication_id
   and p.analysis_id=new.id and p.organization_id=new.organization_id and p.state='sealed'
 ) then raise sqlstate 'PW001' using message='serving publication must be sealed'; end if;
 if new.candidate_publication_id is not null and not exists(
   select 1 from public.analysis_publications p where p.publication_id=new.candidate_publication_id
   and p.analysis_id=new.id and p.organization_id=new.organization_id and p.state in ('staging','frozen','validating')
 ) then raise sqlstate 'PW001' using message='candidate publication must be live'; end if;
 return new;
end $$;
revoke all on function public.check_analysis_publication_pointers() from public,anon,authenticated,service_role;
create trigger check_analysis_publication_pointers before insert or update of active_publication_id,candidate_publication_id
 on public.analyses for each row execute function public.check_analysis_publication_pointers();

create or replace function public.publication_writer_lock(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint)
returns public.analysis_publications language plpgsql security definer set search_path='' as $$
declare a public.analyses; p public.analysis_publications;
begin
 select * into a from public.analyses where id=p_analysis_id and organization_id=p_organization_id for update;
 if not found or a.candidate_publication_id is distinct from p_publication_id then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
 select * into p from public.analysis_publications where organization_id=p_organization_id and analysis_id=p_analysis_id and publication_id=p_publication_id for update;
 if not found or p.attempt is distinct from p_attempt or p.state<>'staging' then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
 return p;
end $$;

create function public.create_analysis_publication(p_organization_id text,p_analysis_id uuid,p_request_id uuid,p_metadata jsonb,p_counts jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.analyses; n bigint; pid uuid; k text; v jsonb; prior public.analysis_publications;
begin
 if p_request_id is null or p_metadata is null or pg_catalog.octet_length(p_metadata::text)>32768 or jsonb_typeof(p_metadata)<>'object'
 or p_counts is null or jsonb_typeof(p_counts)<>'object' or pg_catalog.octet_length(p_counts::text)>8192 then raise sqlstate 'PW002' using message='invalid publication metadata'; end if;
 if (p_metadata->>'envelopeVersion')::integer is distinct from 1 or (p_metadata->>'parserVersion')::integer is distinct from 7
 or p_metadata->>'semanticsStatus' not in ('present','absent') or p_metadata->>'semanticsStatus' is null then raise sqlstate 'PW002' using message='unsupported publication versions'; end if;
 if p_metadata->>'policyIdJ'='""' or p_metadata->>'policyVersionJ'='""' then raise sqlstate 'PW002' using message='validation policy identity required'; end if;
 select * into a from public.analyses where id=p_analysis_id and organization_id=p_organization_id for update;
 if not found then raise sqlstate 'PW001' using message='analysis ownership rejected'; end if;
 select * into prior from public.analysis_publications
 where organization_id=p_organization_id and analysis_id=p_analysis_id and request_id=p_request_id;
 if found then
   if prior.creation_parameters is distinct from jsonb_build_array(p_metadata,p_counts) then
     raise sqlstate 'PW004' using message='conflicting creation retry';
   end if;
   return jsonb_build_object('organizationId',p_organization_id,'analysisId',p_analysis_id,
     'publicationId',prior.publication_id,'attempt',prior.attempt,'state',prior.state);
 end if;
 select coalesce(max(attempt),0)+1 into n from public.analysis_publications where organization_id=p_organization_id and analysis_id=p_analysis_id;
 pid:=pg_catalog.gen_random_uuid();
 update public.analysis_publications set state='superseded' where organization_id=p_organization_id and analysis_id=p_analysis_id and publication_id=a.candidate_publication_id and state in ('staging','frozen','validating');
 if p_metadata->>'inputDigest' is null or p_metadata->>'inputDigest' !~ '^[a-f0-9]{64}$' then raise sqlstate 'PW002' using message='invalid input digest'; end if;
 insert into public.analysis_publications(organization_id,analysis_id,publication_id,attempt,state,semantics_status,absent_reason,envelope_version,parser_version,semantic_version,revision_j,validation_policy_id_j,validation_policy_version_j,envelope_digest,request_id,creation_parameters)
 values(p_organization_id,p_analysis_id,pid,n,'staging',p_metadata->>'semanticsStatus',p_metadata->>'absentReason',1,7,(p_metadata->>'semanticVersion')::smallint,p_metadata->>'revisionJ',p_metadata->>'policyIdJ',p_metadata->>'policyVersionJ',p_metadata->>'inputDigest',p_request_id,jsonb_build_array(p_metadata,p_counts));
 for k,v in select * from jsonb_each(p_counts) loop
   if jsonb_typeof(v)<>'number' or v::text !~ '^(0|[1-9][0-9]*)$' then raise sqlstate 'PW002' using message='invalid expected count'; end if;
   insert into public.analysis_publication_counts(organization_id,analysis_id,publication_id,collection,expected_count,actual_count) values(p_organization_id,p_analysis_id,pid,k,(v::text)::bigint,0);
 end loop;
 if p_metadata->>'semanticsStatus'='absent' and exists(select 1 from public.analysis_publication_counts where publication_id=pid and collection not in ('files','edges','routes','symbols','manifests','dependencies','configReferences','entryPoints') and expected_count<>0) then raise sqlstate 'PW002' using message='absent section has semantic counts'; end if;
 if a.status='complete' then
   update public.analyses set candidate_publication_id=pid where id=p_analysis_id;
 else
   update public.analyses set candidate_publication_id=pid,status='running',stage='store',
     started_at=clock_timestamp(),finished_at=null,error=null,coverage=null,detected_projects=null,commit_sha=null
   where id=p_analysis_id;
 end if;
 return jsonb_build_object('organizationId',p_organization_id,'analysisId',p_analysis_id,'publicationId',pid,'attempt',n,'state','staging');
end $$;
revoke all on function public.create_analysis_publication(text,uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.create_analysis_publication(text,uuid,uuid,jsonb,jsonb) to service_role;
drop function public.create_analysis_publication(text,uuid,jsonb,jsonb);

create function public.terminate_analysis_candidate(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint,p_state text,p_code text)
returns void language plpgsql security definer set search_path='' as $$
declare a public.analyses; p public.analysis_publications;
begin
 if p_code is null or octet_length(p_code)>64 or p_code !~ '^[A-Z0-9_.-]+$' then
   raise sqlstate 'PW002' using message='invalid bounded failure code';
 end if;
 select * into a from public.analyses where id=p_analysis_id and organization_id=p_organization_id for update;
 if not found then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
 select * into p from public.analysis_publications
 where organization_id=p_organization_id and analysis_id=p_analysis_id and publication_id=p_publication_id and attempt=p_attempt for update;
 if not found then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
 if p.state=p_state and p.failure_code=p_code then return; end if;
 if a.candidate_publication_id is distinct from p_publication_id or p.state not in ('staging','frozen') then
   raise sqlstate 'PW001' using message='publication fence rejected';
 end if;
 update public.analysis_publications set state=p_state,failure_code=p_code where publication_id=p_publication_id;
 if a.status='complete' then
   update public.analyses set candidate_publication_id=null where id=p_analysis_id;
 else
   update public.analyses set candidate_publication_id=null,status='failed',error=p_code,
     finished_at=clock_timestamp() where id=p_analysis_id;
 end if;
end $$;
revoke all on function public.terminate_analysis_candidate(text,uuid,uuid,bigint,text,text) from public,anon,authenticated,service_role;
create or replace function public.fail_analysis_publication(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint,p_code text)
returns void language sql security definer set search_path='' as $$
 select public.terminate_analysis_candidate(p_organization_id,p_analysis_id,p_publication_id,p_attempt,'failed',p_code)
$$;
create or replace function public.cancel_analysis_publication(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint)
returns void language sql security definer set search_path='' as $$
 select public.terminate_analysis_candidate(p_organization_id,p_analysis_id,p_publication_id,p_attempt,'cancelled','CANCELLED')
$$;
create or replace function public.guard_managed_compatibility()
returns trigger language plpgsql set search_path='' as $$
declare oldrow jsonb; newrow jsonb; r jsonb; aid uuid; pid uuid;
begin
 -- Trust the database function owner, not a client-set session flag.
 if current_user = pg_catalog.pg_get_userbyid((select proowner from pg_catalog.pg_proc where oid='public.write_analysis_publication_chunk(text,uuid,uuid,bigint,bigint,text,text)'::regprocedure)) then
   if tg_op='DELETE' then return old; else return new; end if;
 end if;
 -- Content quarantine must remain able to exclude bytes for preserved results.
 if tg_table_name='files' and tg_op='UPDATE' then
   if new.content_status='excluded' and (to_jsonb(old)-'content_status')=(to_jsonb(new)-'content_status')
     and exists(select 1 from public.content_quarantine q
       where q.organization_id=new.organization_id and q.content_hash=new.hash) then
     return new;
   end if;
 end if;
 if tg_op<>'INSERT' then oldrow:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then newrow:=to_jsonb(new); end if;
 for r in select x from jsonb_array_elements(jsonb_build_array(oldrow,newrow)) x where x<>'null'::jsonb loop
   if tg_table_name='file_roles' then select analysis_id,publication_id into aid,pid from public.files where id=(r->>'file_id')::uuid;
   elsif tg_table_name='analyses' then aid:=(r->>'id')::uuid; pid:=coalesce(r->>'active_publication_id',r->>'candidate_publication_id')::uuid;
   else aid:=(r->>'analysis_id')::uuid; pid:=(r->>'publication_id')::uuid; end if;
   perform 1 from public.analyses where id=aid for update;
   if pid is not null or exists(select 1 from public.analyses where id=aid and (active_publication_id is not null or candidate_publication_id is not null)) then raise sqlstate 'PW003' using message='legacy writes cannot mutate managed analysis'; end if;
 end loop;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;

-- The manifest records every physical row family, including rows not covered
-- by the historical logical count table. JSON arrays preserve receipt order.
create function public.install_publication_plan(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint,p_manifest jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.analysis_publications; entry jsonb; ordinal bigint; field text; total bigint:=0; commitment text;
begin
 p:=public.publication_writer_lock(p_organization_id,p_analysis_id,p_publication_id,p_attempt);
 if p_manifest is null or octet_length(p_manifest::text)>4194304 or jsonb_typeof(p_manifest) is distinct from 'object'
 or (select count(*) from jsonb_object_keys(p_manifest))<>3
 or p_manifest->'plannerVersion' is distinct from '1'::jsonb
 or jsonb_typeof(p_manifest->'chunks') is distinct from 'array'
 or jsonb_typeof(p_manifest->'counts') is distinct from 'object' then
   raise sqlstate 'PW002' using message='invalid publication manifest';
 end if;
 if p.expected_manifest is not null then
   if p.expected_manifest is distinct from p_manifest then raise sqlstate 'PW004' using message='conflicting publication manifest'; end if;
   return jsonb_build_object('manifestDigest',p.expected_manifest_digest);
 end if;
 if jsonb_array_length(p_manifest->'chunks') not between 1 and 100000 then raise sqlstate 'PW002' using message='invalid chunk count'; end if;
 for entry,ordinal in select value,ordinality from jsonb_array_elements(p_manifest->'chunks') with ordinality loop
   if jsonb_typeof(entry) is distinct from 'array' or jsonb_array_length(entry)<>5
   or entry->0 is distinct from '"files"'::jsonb or entry->1 is distinct from to_jsonb(ordinal-1)
   or jsonb_typeof(entry->2) is distinct from 'string' or entry->>2 !~ '^[0-9a-f]{64}$'
   or jsonb_typeof(entry->3) is distinct from 'number' or entry->>3 !~ '^[1-9][0-9]{0,2}$'
   or (entry->>3)::integer>500 or jsonb_typeof(entry->4) is distinct from 'number'
   or entry->>4 !~ '^[1-9][0-9]{0,5}$' or (entry->>4)::integer>524288 then
     raise sqlstate 'PW002' using message='invalid ordered chunk descriptor';
   end if;
   total:=total+(entry->>3)::integer;
 end loop;
 if total>100000 or (select count(*) from jsonb_object_keys(p_manifest->'counts'))<>43 then
   raise sqlstate 'PW002' using message='invalid physical collection counts';
 end if;
 foreach field in array array['file_roles','edges','routes','manifests','dependencies','symbols','config_references','entry_points','files','semantic_sources','semantic_contexts','semantic_containers','semantic_container_roots','semantic_memberships','semantic_spans','semantic_declarations','semantic_declaration_sites','semantic_synthetic_bases','semantic_type_uses','semantic_resolutions','semantic_resolution_targets','semantic_type_names','semantic_signatures','semantic_signature_parameters','semantic_signature_returns','semantic_evidence','semantic_evidence_spans','semantic_evidence_premises','semantic_occurrences','semantic_occurrence_type_arguments','semantic_occurrence_targets','semantic_relations','semantic_assessments','semantic_assessment_files','semantic_assessment_capabilities','semantic_capability_reasons','semantic_diagnostics','semantic_assessment_diagnostics','semantic_incomplete_targets','analysis_compatibility_metadata','analysis_compatibility_symbol_extras','analysis_compatibility_dependency_extras','analysis_compatibility_text_overrides'] loop
   entry:=p_manifest->'counts'->field;
   if jsonb_typeof(entry) is distinct from 'number' or entry::text !~ '^(0|[1-9][0-9]{0,5})$' then
     raise sqlstate 'PW002' using message='missing or invalid physical collection count';
   end if;
   total:=total-(entry::text)::bigint;
 end loop;
 if total<>0 or p_manifest->'counts'->'analysis_compatibility_metadata' is distinct from '1'::jsonb
 or (38)<>(select count(*) from public.analysis_publication_counts where publication_id=p_publication_id)
 or exists(select 1 from public.analysis_publication_counts c where c.publication_id=p_publication_id
    and to_jsonb(c.expected_count) is distinct from p_manifest->'counts'->(case c.collection
    when 'edges' then 'edges'
    when 'routes' then 'routes'
    when 'manifests' then 'manifests'
    when 'dependencies' then 'dependencies'
    when 'symbols' then 'symbols'
    when 'configReferences' then 'config_references'
    when 'entryPoints' then 'entry_points'
    when 'files' then 'files'
    when 'sources' then 'semantic_sources'
    when 'contexts' then 'semantic_contexts'
    when 'containers' then 'semantic_containers'
    when 'roots' then 'semantic_container_roots'
    when 'memberships' then 'semantic_memberships'
    when 'spans' then 'semantic_spans'
    when 'declarations' then 'semantic_declarations'
    when 'sites' then 'semantic_declaration_sites'
    when 'syntheticBases' then 'semantic_synthetic_bases'
    when 'typeUses' then 'semantic_type_uses'
    when 'resolutions' then 'semantic_resolutions'
    when 'resolutionTargets' then 'semantic_resolution_targets'
    when 'typeNames' then 'semantic_type_names'
    when 'signatures' then 'semantic_signatures'
    when 'signatureParameters' then 'semantic_signature_parameters'
    when 'signatureReturns' then 'semantic_signature_returns'
    when 'evidence' then 'semantic_evidence'
    when 'evidenceSpans' then 'semantic_evidence_spans'
    when 'evidencePremises' then 'semantic_evidence_premises'
    when 'occurrences' then 'semantic_occurrences'
    when 'typeArguments' then 'semantic_occurrence_type_arguments'
    when 'occurrenceTargets' then 'semantic_occurrence_targets'
    when 'relations' then 'semantic_relations'
    when 'assessments' then 'semantic_assessments'
    when 'assessmentFiles' then 'semantic_assessment_files'
    when 'capabilities' then 'semantic_assessment_capabilities'
    when 'capabilityReasons' then 'semantic_capability_reasons'
    when 'diagnostics' then 'semantic_diagnostics'
    when 'assessmentDiagnostics' then 'semantic_assessment_diagnostics'
    when 'incompleteTargets' then 'semantic_incomplete_targets'
    end)) then raise sqlstate 'PW002' using message='manifest collection counts disagree'; end if;
 commitment:=encode(extensions.digest(convert_to(
   jsonb_build_array('anatomy.publication.plan.v1',p_organization_id,p_analysis_id,p_publication_id,p_attempt,p.envelope_digest,p_manifest)::text,
   'UTF8'),'sha256'),'hex');
 update public.analysis_publications set expected_manifest=p_manifest,expected_manifest_digest=commitment
 where publication_id=p_publication_id;
 return jsonb_build_object('manifestDigest',commitment);
end $$;
revoke all on function public.install_publication_plan(text,uuid,uuid,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.install_publication_plan(text,uuid,uuid,bigint,jsonb) to service_role;
alter function public.write_analysis_publication_chunk(text,uuid,uuid,bigint,bigint,text,text)
 rename to write_publication_chunk_rows;
revoke all on function public.write_publication_chunk_rows(text,uuid,uuid,bigint,bigint,text,text) from public,anon,authenticated,service_role;

create function public.write_analysis_publication_chunk(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint,p_chunk_no bigint,p_payload text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.analysis_publications; descriptor jsonb;
begin
 if p_payload is null or octet_length(p_payload)>524288 or p_chunk_no is null or p_chunk_no not between 0 and 99999 then
   raise sqlstate 'PW002' using message='invalid chunk size or identity';
 end if;
 p:=public.publication_writer_lock(p_organization_id,p_analysis_id,p_publication_id,p_attempt);
 descriptor:=p.expected_manifest->'chunks'->p_chunk_no::integer;
 if descriptor is null then raise sqlstate 'PW002' using message='unexpected chunk or missing manifest'; end if;
 if descriptor->>2 is distinct from p_digest or (descriptor->>4)::integer<>octet_length(p_payload)
 or (descriptor->>3)::integer is distinct from jsonb_array_length(p_payload::jsonb->'operations') then
   raise sqlstate 'PW004' using message='chunk conflicts with installed manifest';
 end if;
 return public.write_publication_chunk_rows(p_organization_id,p_analysis_id,p_publication_id,p_attempt,p_chunk_no,p_payload,p_digest);
end $$;
revoke all on function public.write_analysis_publication_chunk(text,uuid,uuid,bigint,bigint,text,text) from public,anon,authenticated,service_role;
grant execute on function public.write_analysis_publication_chunk(text,uuid,uuid,bigint,bigint,text,text) to service_role;

create function public.freeze_publication(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint,p_manifest_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.analyses; p public.analysis_publications; actual jsonb; token text;
begin
 select * into a from public.analyses where id=p_analysis_id and organization_id=p_organization_id for update;
 if not found then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
 select * into p from public.analysis_publications
 where organization_id=p_organization_id and analysis_id=p_analysis_id and publication_id=p_publication_id and attempt=p_attempt for update;
 if not found or a.candidate_publication_id is distinct from p_publication_id or p.state not in ('staging','frozen') then
   raise sqlstate 'PW001' using message='publication fence rejected';
 end if;
 if p.expected_manifest_digest is null then raise sqlstate 'PW002' using message='manifest required'; end if;
 if p.expected_manifest_digest is distinct from p_manifest_digest then raise sqlstate 'PW004' using message='freeze manifest conflicts'; end if;
 if p.state='frozen' then return jsonb_build_object('freezeToken',p.manifest_digest,'frozenAt',p.frozen_at); end if;
 select coalesce(jsonb_agg(jsonb_build_array(collection,chunk_no,payload_digest,row_count,byte_count) order by chunk_no,collection),'[]'::jsonb)
 into actual from public.analysis_publication_chunks r
 where r.organization_id=p_organization_id and r.analysis_id=p_analysis_id and r.publication_id=p_publication_id;
 if actual is distinct from p.expected_manifest->'chunks' then raise sqlstate 'PW002' using message='missing or conflicting receipts'; end if;
 if (select count(*) from public.analysis_publication_counts c where c.publication_id=p_publication_id)<>38
 or exists(select 1 from public.analysis_publication_counts c where c.publication_id=p_publication_id and (
   c.actual_count is distinct from c.expected_count or to_jsonb(c.expected_count) is distinct from p.expected_manifest->'counts'->(case c.collection
    when 'edges' then 'edges'
    when 'routes' then 'routes'
    when 'manifests' then 'manifests'
    when 'dependencies' then 'dependencies'
    when 'symbols' then 'symbols'
    when 'configReferences' then 'config_references'
    when 'entryPoints' then 'entry_points'
    when 'files' then 'files'
    when 'sources' then 'semantic_sources'
    when 'contexts' then 'semantic_contexts'
    when 'containers' then 'semantic_containers'
    when 'roots' then 'semantic_container_roots'
    when 'memberships' then 'semantic_memberships'
    when 'spans' then 'semantic_spans'
    when 'declarations' then 'semantic_declarations'
    when 'sites' then 'semantic_declaration_sites'
    when 'syntheticBases' then 'semantic_synthetic_bases'
    when 'typeUses' then 'semantic_type_uses'
    when 'resolutions' then 'semantic_resolutions'
    when 'resolutionTargets' then 'semantic_resolution_targets'
    when 'typeNames' then 'semantic_type_names'
    when 'signatures' then 'semantic_signatures'
    when 'signatureParameters' then 'semantic_signature_parameters'
    when 'signatureReturns' then 'semantic_signature_returns'
    when 'evidence' then 'semantic_evidence'
    when 'evidenceSpans' then 'semantic_evidence_spans'
    when 'evidencePremises' then 'semantic_evidence_premises'
    when 'occurrences' then 'semantic_occurrences'
    when 'typeArguments' then 'semantic_occurrence_type_arguments'
    when 'occurrenceTargets' then 'semantic_occurrence_targets'
    when 'relations' then 'semantic_relations'
    when 'assessments' then 'semantic_assessments'
    when 'assessmentFiles' then 'semantic_assessment_files'
    when 'capabilities' then 'semantic_assessment_capabilities'
    when 'capabilityReasons' then 'semantic_capability_reasons'
    when 'diagnostics' then 'semantic_diagnostics'
    when 'assessmentDiagnostics' then 'semantic_assessment_diagnostics'
    when 'incompleteTargets' then 'semantic_incomplete_targets'
   end))) then
   raise sqlstate 'PW002' using message='unreconciled collection counters';
 end if;
 select jsonb_object_agg(name,n) into actual from (
 select 'file_roles' as name,count(*) as n from public.file_roles t where t.organization_id=p_organization_id and exists(select 1 from public.files f where f.id=t.file_id and f.organization_id=p_organization_id and f.analysis_id=p_analysis_id and f.publication_id=p_publication_id)
 union all
 select 'edges' as name,count(*) as n from public.edges t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'routes' as name,count(*) as n from public.routes t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'manifests' as name,count(*) as n from public.manifests t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'dependencies' as name,count(*) as n from public.dependencies t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'symbols' as name,count(*) as n from public.symbols t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'config_references' as name,count(*) as n from public.config_references t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'entry_points' as name,count(*) as n from public.entry_points t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'files' as name,count(*) as n from public.files t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_sources' as name,count(*) as n from public.semantic_sources t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_contexts' as name,count(*) as n from public.semantic_contexts t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_containers' as name,count(*) as n from public.semantic_containers t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_container_roots' as name,count(*) as n from public.semantic_container_roots t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_memberships' as name,count(*) as n from public.semantic_memberships t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_spans' as name,count(*) as n from public.semantic_spans t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_declarations' as name,count(*) as n from public.semantic_declarations t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_declaration_sites' as name,count(*) as n from public.semantic_declaration_sites t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_synthetic_bases' as name,count(*) as n from public.semantic_synthetic_bases t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_type_uses' as name,count(*) as n from public.semantic_type_uses t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_resolutions' as name,count(*) as n from public.semantic_resolutions t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_resolution_targets' as name,count(*) as n from public.semantic_resolution_targets t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_type_names' as name,count(*) as n from public.semantic_type_names t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_signatures' as name,count(*) as n from public.semantic_signatures t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_signature_parameters' as name,count(*) as n from public.semantic_signature_parameters t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_signature_returns' as name,count(*) as n from public.semantic_signature_returns t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_evidence' as name,count(*) as n from public.semantic_evidence t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_evidence_spans' as name,count(*) as n from public.semantic_evidence_spans t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_evidence_premises' as name,count(*) as n from public.semantic_evidence_premises t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_occurrences' as name,count(*) as n from public.semantic_occurrences t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_occurrence_type_arguments' as name,count(*) as n from public.semantic_occurrence_type_arguments t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_occurrence_targets' as name,count(*) as n from public.semantic_occurrence_targets t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_relations' as name,count(*) as n from public.semantic_relations t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_assessments' as name,count(*) as n from public.semantic_assessments t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_assessment_files' as name,count(*) as n from public.semantic_assessment_files t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_assessment_capabilities' as name,count(*) as n from public.semantic_assessment_capabilities t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_capability_reasons' as name,count(*) as n from public.semantic_capability_reasons t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_diagnostics' as name,count(*) as n from public.semantic_diagnostics t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_assessment_diagnostics' as name,count(*) as n from public.semantic_assessment_diagnostics t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'semantic_incomplete_targets' as name,count(*) as n from public.semantic_incomplete_targets t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'analysis_compatibility_metadata' as name,count(*) as n from public.analysis_compatibility_metadata t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'analysis_compatibility_symbol_extras' as name,count(*) as n from public.analysis_compatibility_symbol_extras t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'analysis_compatibility_dependency_extras' as name,count(*) as n from public.analysis_compatibility_dependency_extras t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 union all
 select 'analysis_compatibility_text_overrides' as name,count(*) as n from public.analysis_compatibility_text_overrides t where t.organization_id=p_organization_id and t.analysis_id=p_analysis_id and t.publication_id=p_publication_id
 ) physical;
 if actual is distinct from p.expected_manifest->'counts' then raise sqlstate 'PW002' using message='physical collection counts disagree'; end if;
 token:=encode(extensions.digest(convert_to('anatomy.publication.freeze.v1:'||p.expected_manifest_digest,'UTF8'),'sha256'),'hex');
 update public.analysis_publications set state='frozen',frozen_at=clock_timestamp(),manifest_digest=token
 where publication_id=p_publication_id returning * into p;
 return jsonb_build_object('freezeToken',token,'frozenAt',p.frozen_at);
end $$;
revoke all on function public.freeze_publication(text,uuid,uuid,bigint,text) from public,anon,authenticated,service_role;
grant execute on function public.freeze_publication(text,uuid,uuid,bigint,text) to service_role;

create or replace function public.analysis_publication_visible(p_organization_id text,p_analysis_id uuid,p_publication_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select p_organization_id = coalesce((select auth.jwt())->'o'->>'id',(select auth.jwt())->>'org_id')
 and exists (select 1 from public.analyses a
 where a.organization_id=p_organization_id and a.id=p_analysis_id
 and ((p_publication_id is null and a.active_publication_id is null and (
   a.status='complete' or (a.candidate_publication_id is null and not exists(
     select 1 from public.analysis_publications h where h.organization_id=a.organization_id and h.analysis_id=a.id))))
 or (p_publication_id is not null and a.active_publication_id=p_publication_id and a.status='complete'
 and exists(select 1 from public.analysis_publications p where p.organization_id=p_organization_id
 and p.analysis_id=p_analysis_id and p.publication_id=p_publication_id and p.state='sealed'))))
$$;

-- Candidate identity is an internal fence. Keep existing explicit projections.
revoke select on public.analyses from public,anon,authenticated;
grant select(id,organization_id,project_id,status,commit_sha,error,created_at,finished_at,
 stage,stage_message,started_at,coverage,detected_projects,schema_version,active_publication_id)
 on public.analyses to authenticated;
