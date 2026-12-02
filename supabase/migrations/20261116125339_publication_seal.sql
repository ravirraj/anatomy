-- Membership is provisioned separately for the independent validator process.
-- Neither the API authenticator nor service_role is granted membership.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anatomy_publication_validator') then
    create role anatomy_publication_validator nologin nosuperuser nocreatedb nocreaterole
      noreplication nobypassrls;
  end if;
end
$$;
grant usage on schema public to anatomy_publication_validator;

alter table public.analysis_publications add constraint publication_attestation_owner
  unique (organization_id, analysis_id, publication_id, attempt);

create table public.analysis_publication_attestations (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null,
  analysis_id uuid not null,
  publication_id uuid not null unique,
  attempt bigint not null,
  prior_publication_id uuid,
  frozen_at timestamptz not null,
  freeze_token text not null check (freeze_token ~ '^[a-f0-9]{64}$'),
  envelope_digest text not null check (envelope_digest ~ '^[a-f0-9]{64}$'),
  plan_digest text not null check (plan_digest ~ '^[a-f0-9]{64}$'),
  receipt_digest text not null check (receipt_digest ~ '^[a-f0-9]{64}$'),
  planner_version smallint not null check (planner_version=1),
  mapping_version smallint not null check (mapping_version=1),
  validator_version smallint not null check (validator_version=1),
  validator_implementation text not null check (validator_implementation='anatomy-physical-readback'),
  validation_result_digest text not null check (validation_result_digest ~ '^[a-f0-9]{64}$'),
  proof jsonb not null,
  issued_by name not null,
  issued_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,analysis_id,publication_id,attempt)
    references public.analysis_publications (organization_id,analysis_id,publication_id,attempt),
  foreign key (organization_id,analysis_id,prior_publication_id)
    references public.analysis_publications (organization_id,analysis_id,publication_id)
);
alter table public.analysis_publication_attestations enable row level security;
revoke all on public.analysis_publication_attestations
  from public,anon,authenticated,service_role,anatomy_publication_validator;

-- Backend read access is restricted to current frozen candidate rows.
create function public.validator_frozen_publication(p_org text,p_analysis uuid,p_publication uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.analyses a join public.analysis_publications p
      on p.organization_id=a.organization_id and p.analysis_id=a.id and p.publication_id=a.candidate_publication_id
    where a.organization_id=p_org and a.id=p_analysis and p.state='frozen'
      and (p_publication is null or p.publication_id=p_publication)
  )
$$;
revoke all on function public.validator_frozen_publication(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.validator_frozen_publication(text,uuid,uuid) to anatomy_publication_validator;
grant select (organization_id,id,candidate_publication_id) on public.analyses to anatomy_publication_validator;
create policy validator_frozen_reader on public.analyses for select to anatomy_publication_validator
  using (public.validator_frozen_publication(organization_id,id,null));
grant select on public.analysis_publications to anatomy_publication_validator;
create policy validator_frozen_reader on public.analysis_publications for select to anatomy_publication_validator
  using (public.validator_frozen_publication(organization_id,analysis_id,publication_id));

-- Recompute the descriptor sequence from receipts, including exact ordinals.
create function public.publication_receipt_digest(p public.analysis_publications)
returns text language plpgsql stable set search_path='' as $$
declare descriptors jsonb; digest_input text;
begin
  select jsonb_agg(jsonb_build_array(collection,chunk_no,payload_digest,row_count,byte_count) order by chunk_no,collection),
    string_agg(collection||':'||chunk_no||':'||payload_digest||':'||row_count||':'||byte_count, E'\n' order by chunk_no,collection)
  into descriptors,digest_input from public.analysis_publication_chunks
  where organization_id=p.organization_id and analysis_id=p.analysis_id and publication_id=p.publication_id;
  if descriptors is null or descriptors is distinct from p.expected_manifest->'chunks' then
    raise sqlstate 'PW002' using message='receipt commitment mismatch';
  end if;
  return encode(extensions.digest(convert_to('anatomy.publication.receipts.v1:'||digest_input,'UTF8'),'sha256'),'hex');
end
$$;
revoke all on function public.publication_receipt_digest(public.analysis_publications) from public,anon,authenticated,service_role,anatomy_publication_validator;

create function public.check_publication_attestation(p public.analysis_publications,proof jsonb)
returns void language plpgsql stable set search_path='' as $$
begin
  if proof is null or octet_length(proof::text)>2097152
    or proof->>'status' is distinct from 'validated'
    or proof->'plannerVersion' is distinct from '1'::jsonb
    or proof->'mappingVersion' is distinct from '1'::jsonb
    or proof->'validatorVersion' is distinct from '1'::jsonb
    or proof->>'validatorImplementation' is distinct from 'anatomy-physical-readback'
    or p.expected_manifest->'plannerVersion' is distinct from '1'::jsonb
    or proof->'scope' is distinct from jsonb_build_object('organizationId',p.organization_id,'analysisId',p.analysis_id,'publicationId',p.publication_id,'attempt',p.attempt)
    or (proof->>'frozenAt')::timestamptz is distinct from p.frozen_at
    or proof->>'freezeToken' is distinct from p.manifest_digest
    or proof->>'planDigest' is distinct from p.expected_manifest_digest
    or proof->>'envelopeDigest' is distinct from p.envelope_digest
    or p.expected_manifest_digest is distinct from encode(extensions.digest(convert_to(
      jsonb_build_array('anatomy.publication.plan.v1',p.organization_id,p.analysis_id,p.publication_id,p.attempt,p.envelope_digest,p.expected_manifest)::text,
      'UTF8'),'sha256'),'hex')
    or p.manifest_digest is distinct from encode(extensions.digest(convert_to('anatomy.publication.freeze.v1:'||p.expected_manifest_digest,'UTF8'),'sha256'),'hex')
    or proof->>'receiptDigest' is distinct from public.publication_receipt_digest(p)
    or proof->'physicalCounts' is distinct from p.expected_manifest->'counts'
    or coalesce(proof->>'baseDigest','') !~ '^[a-f0-9]{64}$'
    or (p.semantics_status='present' and coalesce(proof->>'semanticDigest','') !~ '^[a-f0-9]{64}$')
    or (p.semantics_status='absent' and proof->'semanticDigest' is distinct from 'null'::jsonb)
    or jsonb_typeof(proof->'coverage') is distinct from 'object'
    or jsonb_typeof(proof->'projects') is distinct from 'array'
    or not coalesce((proof->'coverage'->'files') ?& array['found','parsed','skipped','excludedDirectories'],false)
    or (proof->>'revision') is distinct from (p.revision_j::jsonb #>> '{}')
  then
    raise sqlstate 'PW002' using message='attestation does not bind current frozen evidence';
  end if;
end
$$;
revoke all on function public.check_publication_attestation(public.analysis_publications,jsonb) from public,anon,authenticated,service_role,anatomy_publication_validator;

create function public.attest_frozen_publication(p_org text,p_analysis uuid,p_publication uuid,p_attempt bigint,p_proof jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.analyses; p public.analysis_publications; record public.analysis_publication_attestations;
begin
  select * into a from public.analyses where organization_id=p_org and id=p_analysis for update;
  if not found then raise sqlstate 'PW001' using message='analysis ownership rejected'; end if;
  select * into p from public.analysis_publications where organization_id=p_org and analysis_id=p_analysis
    and publication_id=p_publication and attempt=p_attempt for update;
  if not found then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
  if p_proof is null or octet_length(p_proof::text)>2097152 then
    raise sqlstate 'PW002' using message='invalid attestation payload';
  end if;
  select * into record from public.analysis_publication_attestations where publication_id=p_publication;
  if found then
    if record.proof is distinct from p_proof then raise sqlstate 'PW004' using message='conflicting attestation'; end if;
  else
    if p.state<>'frozen' or a.candidate_publication_id is distinct from p_publication then
      raise sqlstate 'PW001' using message='publication fence rejected';
    end if;
    perform public.check_publication_attestation(p,p_proof);
    insert into public.analysis_publication_attestations
      (organization_id,analysis_id,publication_id,attempt,prior_publication_id,frozen_at,freeze_token,envelope_digest,
       plan_digest,receipt_digest,planner_version,mapping_version,validator_version,validator_implementation,validation_result_digest,proof,issued_by)
    values(p_org,p_analysis,p_publication,p_attempt,a.active_publication_id,p.frozen_at,p.manifest_digest,p.envelope_digest,
      p.expected_manifest_digest,p_proof->>'receiptDigest',1,1,1,'anatomy-physical-readback',
      encode(extensions.digest(convert_to('anatomy.publication.validation.v1:'||p_proof::text,'UTF8'),'sha256'),'hex'),
      p_proof,session_user)
    returning * into record;
  end if;
  return jsonb_build_object('attestationId',record.id,'priorPublicationId',record.prior_publication_id,
    'validationResultDigest',record.validation_result_digest,'issuedAt',record.issued_at);
end
$$;
revoke all on function public.attest_frozen_publication(text,uuid,uuid,bigint,jsonb) from public,anon,authenticated,service_role,anatomy_publication_validator;
grant execute on function public.attest_frozen_publication(text,uuid,uuid,bigint,jsonb) to anatomy_publication_validator;

create function public.seal_publication(p_org text,p_analysis uuid,p_publication uuid,p_attempt bigint,p_attestation uuid,p_prior uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.analyses; p public.analysis_publications; att public.analysis_publication_attestations;
begin
  select * into a from public.analyses where organization_id=p_org and id=p_analysis for update;
  if not found then raise sqlstate 'PW001' using message='analysis ownership rejected'; end if;
  select * into p from public.analysis_publications where organization_id=p_org and analysis_id=p_analysis
    and publication_id=p_publication and attempt=p_attempt for update;
  if not found then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
  select * into att from public.analysis_publication_attestations where id=p_attestation
    and organization_id=p_org and analysis_id=p_analysis and publication_id=p_publication and attempt=p_attempt;
  if not found or att.prior_publication_id is distinct from p_prior
    or att.frozen_at is distinct from p.frozen_at or att.freeze_token is distinct from p.manifest_digest
    or att.envelope_digest is distinct from p.envelope_digest or att.plan_digest is distinct from p.expected_manifest_digest
    or att.receipt_digest is distinct from att.proof->>'receiptDigest'
    or att.planner_version<>1 or att.mapping_version<>1 or att.validator_version<>1
    or att.validator_implementation is distinct from att.proof->>'validatorImplementation'
    or att.validation_result_digest is distinct from encode(extensions.digest(
      convert_to('anatomy.publication.validation.v1:'||att.proof::text,'UTF8'),'sha256'),'hex')
  then raise sqlstate 'PW002' using message='seal attestation mismatch'; end if;
  perform public.check_publication_attestation(p,att.proof);
  -- Sealed is terminal. Its original response can be recovered after a later cutover.
  if p.state<>'sealed' then
    if p.state<>'frozen' or a.candidate_publication_id is distinct from p_publication
      or a.active_publication_id is distinct from p_prior
    then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
    update public.analysis_publications set state='sealed',sealed_at=clock_timestamp(),
      base_digest=att.proof->>'baseDigest',semantic_digest=att.proof->>'semanticDigest'
    where publication_id=p_publication returning * into p;
    update public.analyses set active_publication_id=p_publication,candidate_publication_id=null,
      status='complete',stage='store',stage_message=null,error=null,finished_at=p.sealed_at,
      started_at=p.created_at,commit_sha=att.proof->>'revision',schema_version=p.parser_version,
      coverage=att.proof->'coverage',detected_projects=att.proof->'projects'
    where organization_id=p_org and id=p_analysis;
  end if;
  return jsonb_build_object('publicationId',p.publication_id,'attempt',p.attempt,'sealedAt',p.sealed_at,
    'attestationId',att.id,'priorPublicationId',att.prior_publication_id);
end
$$;
revoke all on function public.seal_publication(text,uuid,uuid,bigint,uuid,uuid) from public,anon,authenticated,service_role,anatomy_publication_validator;
grant execute on function public.seal_publication(text,uuid,uuid,bigint,uuid,uuid) to anatomy_publication_validator;

-- Explicitly enumerate the writer catalog. Ordinary organization policies remain unchanged.
grant select on public.file_roles to anatomy_publication_validator;
create policy validator_frozen_reader on public.file_roles for select to anatomy_publication_validator using (exists (select 1 from public.files f where f.id=file_roles.file_id and f.organization_id=file_roles.organization_id));
grant select on public.edges to anatomy_publication_validator;
create policy validator_frozen_reader on public.edges for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.routes to anatomy_publication_validator;
create policy validator_frozen_reader on public.routes for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.manifests to anatomy_publication_validator;
create policy validator_frozen_reader on public.manifests for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.dependencies to anatomy_publication_validator;
create policy validator_frozen_reader on public.dependencies for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.symbols to anatomy_publication_validator;
create policy validator_frozen_reader on public.symbols for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.config_references to anatomy_publication_validator;
create policy validator_frozen_reader on public.config_references for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.entry_points to anatomy_publication_validator;
create policy validator_frozen_reader on public.entry_points for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.files to anatomy_publication_validator;
create policy validator_frozen_reader on public.files for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_sources to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_sources for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_contexts to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_contexts for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_containers to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_containers for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_container_roots to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_container_roots for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_memberships to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_memberships for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_spans to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_spans for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_declarations to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_declarations for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_declaration_sites to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_declaration_sites for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_synthetic_bases to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_synthetic_bases for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_type_uses to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_type_uses for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_resolutions to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_resolutions for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_resolution_targets to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_resolution_targets for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_type_names to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_type_names for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_signatures to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_signatures for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_signature_parameters to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_signature_parameters for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_signature_returns to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_signature_returns for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_evidence to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_evidence for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_evidence_spans to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_evidence_spans for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_evidence_premises to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_evidence_premises for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_occurrences to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_occurrences for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_occurrence_type_arguments to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_occurrence_type_arguments for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_occurrence_targets to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_occurrence_targets for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_relations to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_relations for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_assessments to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_assessments for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_assessment_files to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_assessment_files for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_assessment_capabilities to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_assessment_capabilities for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_capability_reasons to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_capability_reasons for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_diagnostics to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_diagnostics for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_assessment_diagnostics to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_assessment_diagnostics for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.semantic_incomplete_targets to anatomy_publication_validator;
create policy validator_frozen_reader on public.semantic_incomplete_targets for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.analysis_compatibility_metadata to anatomy_publication_validator;
create policy validator_frozen_reader on public.analysis_compatibility_metadata for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.analysis_compatibility_symbol_extras to anatomy_publication_validator;
create policy validator_frozen_reader on public.analysis_compatibility_symbol_extras for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.analysis_compatibility_dependency_extras to anatomy_publication_validator;
create policy validator_frozen_reader on public.analysis_compatibility_dependency_extras for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
grant select on public.analysis_compatibility_text_overrides to anatomy_publication_validator;
create policy validator_frozen_reader on public.analysis_compatibility_text_overrides for select to anatomy_publication_validator using (public.validator_frozen_publication(organization_id,analysis_id,publication_id) and publication_id is not null);
