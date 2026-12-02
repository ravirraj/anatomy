create schema anatomy_serving_read;
revoke all on schema anatomy_serving_read from public, anon, service_role;
grant usage on schema anatomy_serving_read to authenticated;

-- Generated from WRITER_TABLES and the existing publication cursor contract.
-- Keep this migration immutable. A catalog parity test covers every family.
create function anatomy_serving_read.catalog()
returns table (family text, columns text[], keys text[], numeric_keys text[])
language sql immutable security invoker set search_path = '' as $$
values
  ('file_roles', array['id','organization_id','file_id','role','source']::text[], array['id']::text[], array[]::text[]),
  ('edges', array['id','organization_id','analysis_id','source_file_id','target_file_id','kind','specifier','type_only','line','publication_id','publication_key','input_ordinal','negative_zero_fields']::text[], array['id']::text[], array[]::text[]),
  ('routes', array['id','organization_id','analysis_id','file_id','method','path','line','publication_id','publication_key','input_ordinal','negative_zero_fields']::text[], array['id']::text[], array[]::text[]),
  ('manifests', array['id','organization_id','analysis_id','path','dir','project','ecosystem','name','workspaces','scripts','problems','publication_id','publication_key','input_ordinal','negative_zero_fields']::text[], array['id']::text[], array[]::text[]),
  ('dependencies', array['id','organization_id','analysis_id','manifest_path','dir','name','version','kind','imported_by','publication_id','publication_key','input_ordinal','negative_zero_fields']::text[], array['id']::text[], array[]::text[]),
  ('symbols', array['id','organization_id','analysis_id','file_id','name','kind','line','exported','end_line','export_kind','parameters','return_type','signature','documentation','publication_id','publication_key','input_ordinal','negative_zero_fields','present_fields']::text[], array['id']::text[], array[]::text[]),
  ('config_references', array['id','organization_id','analysis_id','file_path','variable','line','kind','detail','publication_id','publication_key','input_ordinal','negative_zero_fields','detail_present','file_reference_path']::text[], array['id']::text[], array[]::text[]),
  ('entry_points', array['id','organization_id','analysis_id','path','kind','source','manifest_path','detail','resolved','unresolved_reason','via','publication_id','publication_key','input_ordinal','negative_zero_fields','present_fields','resolved_file_path','managed_manifest_path']::text[], array['id']::text[], array[]::text[]),
  ('files', array['id','organization_id','analysis_id','path','skip_reason','skip_detail','module','lines','bytes','hash','fan_in','fan_out','reached_by','exports','content_status','publication_id','publication_key','input_ordinal','negative_zero_fields']::text[], array['id']::text[], array[]::text[]),
  ('semantic_sources', array['organization_id','analysis_id','publication_id','id','path','sha256','bytes','generated','negative_zero_fields','input_ordinal']::text[], array['id']::text[], array[]::text[]),
  ('semantic_contexts', array['organization_id','analysis_id','publication_id','id','repository_key_j','revision_j','language','analyzer_name_j','analyzer_version_j','fact_rules_version_j','toolchain_name_j','toolchain_version_j','language_version_j','target_os_j','target_architecture_j','input_manifest_hash','dependency_resolution_hash','workspace_selection_hash','environment_fingerprint','tests','generated_policy','options_m','input_ordinal']::text[], array['id']::text[], array[]::text[]),
  ('semantic_containers', array['organization_id','analysis_id','publication_id','context_id','id','kind','name_j','native_key_j','parent_id','declaration_id','origin_kind','coordinate_j','version_j','fingerprint','details_m','input_ordinal']::text[], array['context_id','id']::text[], array[]::text[]),
  ('semantic_container_roots', array['organization_id','analysis_id','publication_id','context_id','container_id','ordinal','path']::text[], array['context_id','container_id','ordinal']::text[], array['ordinal']::text[]),
  ('semantic_memberships', array['organization_id','analysis_id','publication_id','context_id','source_id','container_id','role','input_ordinal']::text[], array['context_id','source_id','container_id','role']::text[], array[]::text[]),
  ('semantic_spans', array['organization_id','analysis_id','publication_id','span_no','source_id','start_byte','end_byte','start_line','end_line','start_column','end_column','negative_zero_fields','start_negative_zero_fields','end_negative_zero_fields']::text[], array['span_no']::text[], array['span_no']::text[]),
  ('semantic_declarations', array['organization_id','analysis_id','publication_id','context_id','id','container_id','owner_id','kind','name_j','exported','visibility','origin_kind','external_native_key_j','synthetic_rule_j','type_use_no','documentation_j','details_m','input_ordinal']::text[], array['context_id','id']::text[], array[]::text[]),
  ('semantic_declaration_sites', array['organization_id','analysis_id','publication_id','context_id','declaration_id','ordinal','extent_span_no','name_span_no','role']::text[], array['context_id','declaration_id','ordinal']::text[], array['ordinal']::text[]),
  ('semantic_synthetic_bases', array['organization_id','analysis_id','publication_id','context_id','declaration_id','basis_id','ordinal']::text[], array['context_id','declaration_id','basis_id']::text[], array[]::text[]),
  ('semantic_type_uses', array['organization_id','analysis_id','publication_id','context_id','type_use_no','text_j','origin','span_no','key_present','key_j','details_m']::text[], array['context_id','type_use_no']::text[], array['type_use_no']::text[]),
  ('semantic_resolutions', array['organization_id','analysis_id','publication_id','context_id','resolution_no','status','reason_j','candidates_complete']::text[], array['context_id','resolution_no']::text[], array['resolution_no']::text[]),
  ('semantic_resolution_targets', array['organization_id','analysis_id','publication_id','context_id','resolution_no','declaration_id','ordinal']::text[], array['context_id','resolution_no','declaration_id']::text[], array['resolution_no']::text[]),
  ('semantic_type_names', array['organization_id','analysis_id','publication_id','context_id','type_use_no','ordinal','spelling_j','resolution_no']::text[], array['context_id','type_use_no','ordinal']::text[], array['type_use_no','ordinal']::text[]),
  ('semantic_signatures', array['organization_id','analysis_id','publication_id','context_id','id','declaration_id','ordinal','span_no','receiver_mode','receiver_parameter_id','receiver_parameter_kind','receiver_type_use_no']::text[], array['context_id','id']::text[], array[]::text[]),
  ('semantic_signature_parameters', array['organization_id','analysis_id','publication_id','context_id','signature_id','owner_declaration_id','list_kind','ordinal','declaration_id','declaration_kind']::text[], array['context_id','signature_id','list_kind','ordinal']::text[], array['ordinal']::text[]),
  ('semantic_signature_returns', array['organization_id','analysis_id','publication_id','context_id','signature_id','ordinal','owner_declaration_id','declaration_id','declaration_kind','type_use_no']::text[], array['context_id','signature_id','ordinal']::text[], array['ordinal']::text[]),
  ('semantic_evidence', array['organization_id','analysis_id','publication_id','context_id','evidence_no','kind','rule_j']::text[], array['context_id','evidence_no']::text[], array['evidence_no']::text[]),
  ('semantic_evidence_spans', array['organization_id','analysis_id','publication_id','context_id','evidence_no','ordinal','span_no']::text[], array['context_id','evidence_no','ordinal']::text[], array['evidence_no','ordinal']::text[]),
  ('semantic_evidence_premises', array['organization_id','analysis_id','publication_id','context_id','evidence_no','ordinal','container_id','declaration_id','occurrence_id','relation_id']::text[], array['context_id','evidence_no','ordinal']::text[], array['evidence_no','ordinal']::text[]),
  ('semantic_occurrences', array['organization_id','analysis_id','publication_id','context_id','id','kind','span_no','enclosing_declaration_id','evidence_no','role','spelling_j','resolution_no','callee_span_no','callee_reference_id','callee_reference_kind','form','dispatch','static_resolution_no','static_target_id','selected_signature_id','runtime_status','runtime_reason_j','runtime_exhaustive','runtime_evidence_no','input_ordinal']::text[], array['context_id','id']::text[], array[]::text[]),
  ('semantic_occurrence_type_arguments', array['organization_id','analysis_id','publication_id','context_id','occurrence_id','occurrence_kind','ordinal','type_use_no']::text[], array['context_id','occurrence_id','ordinal']::text[], array['ordinal']::text[]),
  ('semantic_occurrence_targets', array['organization_id','analysis_id','publication_id','context_id','occurrence_id','occurrence_kind','declaration_id','ordinal']::text[], array['context_id','occurrence_id','declaration_id']::text[], array[]::text[]),
  ('semantic_relations', array['organization_id','analysis_id','publication_id','context_id','id','kind','from_container_id','to_container_id','from_declaration_id','to_declaration_id','from_kind','to_kind','span_no','subject_type_use_no','mode','evidence_no','details_m','input_ordinal']::text[], array['context_id','id']::text[], array[]::text[]),
  ('semantic_assessments', array['organization_id','analysis_id','publication_id','context_id','unit_key','container_id','semantics','input_ordinal']::text[], array['context_id','unit_key']::text[], array[]::text[]),
  ('semantic_assessment_files', array['organization_id','analysis_id','publication_id','context_id','unit_key','source_id','ordinal','selection','syntax','reason_j']::text[], array['context_id','unit_key','source_id']::text[], array[]::text[]),
  ('semantic_assessment_capabilities', array['organization_id','analysis_id','publication_id','context_id','unit_key','capability','status','emitted','omitted','negative_zero_fields']::text[], array['context_id','unit_key','capability']::text[], array[]::text[]),
  ('semantic_capability_reasons', array['organization_id','analysis_id','publication_id','context_id','unit_key','capability','ordinal','reason_j']::text[], array['context_id','unit_key','capability','ordinal']::text[], array['ordinal']::text[]),
  ('semantic_diagnostics', array['organization_id','analysis_id','publication_id','context_id','id','phase','severity','code_j','message_j','span_no','input_ordinal']::text[], array['context_id','id']::text[], array[]::text[]),
  ('semantic_assessment_diagnostics', array['organization_id','analysis_id','publication_id','context_id','unit_key','diagnostic_id','ordinal']::text[], array['context_id','unit_key','diagnostic_id']::text[], array[]::text[]),
  ('semantic_incomplete_targets', array['organization_id','analysis_id','publication_id','context_id','occurrence_id']::text[], array['context_id','occurrence_id']::text[], array[]::text[]),
  ('analysis_compatibility_metadata', array['organization_id','analysis_id','publication_id','root_j','configs_json','env_declarations_json','layout_json','coverage_zero_markers_json','projects_json','coverage_json']::text[], array[]::text[], array[]::text[]),
  ('analysis_compatibility_symbol_extras', array['organization_id','analysis_id','publication_id','input_ordinal','is_public_api_present','is_public_api']::text[], array['input_ordinal']::text[], array['input_ordinal']::text[]),
  ('analysis_compatibility_dependency_extras', array['organization_id','analysis_id','publication_id','input_ordinal','project_j']::text[], array['input_ordinal']::text[], array['input_ordinal']::text[]),
  ('analysis_compatibility_text_overrides', array['organization_id','analysis_id','publication_id','collection','input_ordinal','field_path','value_j','files_ordinal','edges_ordinal','routes_ordinal','symbols_ordinal','manifests_ordinal','dependencies_ordinal','config_references_ordinal','entry_points_ordinal']::text[], array['collection','input_ordinal','field_path']::text[], array['input_ordinal']::text[])
$$;

create function anatomy_serving_read.scope(p_org text,p_analysis uuid)
returns table (publication_id uuid, attempt bigint, frozen_at timestamptz,
  freeze_token text, plan_digest text, envelope_digest text, revision_j text,
  semantics_status text, absent_reason text, envelope_version smallint, parser_version smallint,
  semantic_version smallint, expected_manifest jsonb)
language sql stable security invoker set search_path = '' as $$
  select p.publication_id,p.attempt,p.frozen_at,p.manifest_digest,p.expected_manifest_digest,
    p.envelope_digest,p.revision_j,p.semantics_status,p.absent_reason,
    p.envelope_version,p.parser_version,p.semantic_version,p.expected_manifest
  from public.analyses a join public.analysis_publications p on p.organization_id=a.organization_id
    and p.analysis_id=a.id and p.publication_id=a.active_publication_id
  where a.organization_id=p_org and a.id=p_analysis and a.status='complete' and p.state='sealed'
    and p.sealed_at is not null and p.frozen_at is not null and p.manifest_digest is not null
    and p.expected_manifest_digest is not null and p.envelope_digest is not null
    and p.expected_manifest->'plannerVersion'='1'::jsonb
    and public.analysis_publication_visible(p_org,p_analysis,p.publication_id)
$$;

create function anatomy_serving_read.ownership(p_family text)
returns text language sql immutable security invoker set search_path = '' as $$
  select case when p_family='file_roles' then
    'exists (select 1 from public.files f where f.id=t.file_id and f.organization_id=$1 and f.analysis_id=$2 and f.publication_id=$3)'
    else 't.analysis_id=$2 and t.publication_id=$3' end
$$;

create function public.read_serving_publication(p_org text,p_analysis uuid)
returns json language plpgsql stable security invoker set search_path = '' as $$
declare
  s record; d record; preimage text; selected text; response json;
  n bigint; bytes bigint; total_rows bigint := 0; total_bytes bigint;
begin
  select q.* into s from anatomy_serving_read.scope(p_org,p_analysis) q;
  if not found then raise sqlstate 'SR001' using message='serving publication unavailable'; end if;
  if pg_catalog.octet_length(s.expected_manifest::text)>4194304 then
    raise sqlstate 'SR003' using message='serving read budget exceeded';
  end if;
  preimage := pg_catalog.jsonb_build_array('anatomy.publication.plan.v1',p_org,p_analysis,s.publication_id,
    s.attempt,s.envelope_digest,s.expected_manifest)::text;
  total_bytes := pg_catalog.octet_length(preimage);
  if total_bytes>4194304 then raise sqlstate 'SR003' using message='serving read budget exceeded'; end if;
  -- Admission counts only the remaining row budget plus a lookahead.
  for d in select c.* from anatomy_serving_read.catalog() c loop
    select pg_catalog.string_agg(pg_catalog.format('t.%I',k),',' order by i)
      into selected from pg_catalog.unnest(d.columns) with ordinality as names(k,i);
    execute pg_catalog.format(
      'select count(*),coalesce(sum(pg_catalog.octet_length(pg_catalog.row_to_json(r)::text)),0)
       from (select %s from public.%I t where t.organization_id=$1 and %s limit $4) r',
      selected,d.family,anatomy_serving_read.ownership(d.family))
      into n,bytes using p_org,p_analysis,s.publication_id,100001-total_rows;
    total_rows := total_rows+n;
    total_bytes := total_bytes+bytes;
    if total_rows>100000 or total_bytes>67108864 then
      raise sqlstate 'SR003' using message='serving read budget exceeded';
    end if;
  end loop;
  response := pg_catalog.json_build_object(
    'organizationId',p_org,'analysisId',p_analysis,'publicationId',s.publication_id,'attempt',s.attempt,
    'frozenAt',s.frozen_at,'freezeToken',s.freeze_token,'planDigest',s.plan_digest,'envelopeDigest',s.envelope_digest,
    'revisionJ',s.revision_j,'semanticsStatus',s.semantics_status,'absentReason',s.absent_reason,
    'envelopeVersion',s.envelope_version,'parserVersion',s.parser_version,'semanticVersion',s.semantic_version,
    'plannerVersion',1,'mappingVersion',1,'planPreimage',preimage,'rowCount',total_rows,'physicalBytes',total_bytes);
  if pg_catalog.octet_length(response::text)>9437184 then
    raise sqlstate 'SR003' using message='serving read budget exceeded';
  end if;
  return response;
end $$;

create function public.read_serving_publication_page(
  p_org text,p_analysis uuid,p_publication uuid,p_attempt bigint,p_freeze_token text,
  p_family text,p_after jsonb,p_limit integer
) returns json language plpgsql stable security invoker set search_path = '' as $$
declare
  s record; d record; k text; selected text; orders text := ''; args text := '';
  cursor_columns text := ''; boundary text := ''; i integer := 0; part jsonb;
  item record; items json[] := array[]::json[]; last_key json; next_key json;
  row_count integer := 0; row_bytes bigint := 0; n integer; response json;
begin
  select q.* into s from anatomy_serving_read.scope(p_org,p_analysis) q;
  if not found or s.publication_id is distinct from p_publication
    or s.attempt is distinct from p_attempt or s.freeze_token is distinct from p_freeze_token then
    raise sqlstate 'SR001' using message='serving publication unavailable';
  end if;
  select c.* into d from anatomy_serving_read.catalog() c where c.family=p_family;
  if not found or p_limit is null or p_limit not between 1 and 16 then
    raise sqlstate 'SR002' using message='invalid serving page request';
  end if;
  if p_after is not null and (pg_catalog.jsonb_typeof(p_after)<>'array'
    or pg_catalog.octet_length(p_after::text)>524288) then
    raise sqlstate 'SR002' using message='invalid serving cursor';
  end if;
  if p_after is not null and pg_catalog.jsonb_array_length(p_after)<>pg_catalog.cardinality(d.keys) then
    raise sqlstate 'SR002' using message='invalid serving cursor';
  end if;
  select pg_catalog.string_agg(pg_catalog.format('t.%I',key),',' order by position)
    into selected from pg_catalog.unnest(d.columns) with ordinality as names(key,position);
  foreach k in array d.keys loop
    if i>0 then orders:=orders||','; args:=args||','; cursor_columns:=cursor_columns||','; end if;
    part := p_after->i;
    cursor_columns := cursor_columns||pg_catalog.format('r.%I',k);
    if k=any(d.numeric_keys) then
      if p_after is not null and (pg_catalog.jsonb_typeof(part)<>'number'
        or part::text !~ '^-?[0-9]{1,16}$') then
        raise sqlstate 'SR002' using message='invalid serving cursor';
      end if;
      if p_after is not null and (part::text)::numeric not between -9007199254740991 and 9007199254740991 then
        raise sqlstate 'SR002' using message='invalid serving cursor';
      end if;
      orders := orders||pg_catalog.format('t.%I',k);
      args := args||pg_catalog.format('($4->>%s)::bigint',i);
    else
      if p_after is not null and pg_catalog.jsonb_typeof(part)<>'string' then
        raise sqlstate 'SR002' using message='invalid serving cursor';
      end if;
      orders := orders||pg_catalog.format('t.%I::text collate pg_catalog."C"',k);
      args := args||pg_catalog.format('($4->>%s) collate pg_catalog."C"',i);
    end if;
    i:=i+1;
  end loop;
  if p_after is not null then
    boundary := case when i=0 then ' and false' else ' and row('||orders||')>row('||args||')' end;
  end if;
  -- Identifiers come from the immutable catalog and caller values are bound.
  for item in execute pg_catalog.format(
    'select pg_catalog.row_to_json(r) as payload,pg_catalog.json_build_array(%s) as cursor
     from (select %s from public.%I t where t.organization_id=$1 and %s%s%s limit $5) r%s',
    cursor_columns,selected,d.family,anatomy_serving_read.ownership(d.family),boundary,
    case when orders='' then '' else ' order by '||orders end,
    case when orders='' then '' else ' order by '||pg_catalog.replace(orders,'t.','r.') end)
    using p_org,p_analysis,p_publication,p_after,p_limit+1
  loop
    if row_count=p_limit then next_key:=last_key; exit; end if;
    n := pg_catalog.octet_length(item.payload::text);
    if n>1048576 or exists(select 1 from pg_catalog.json_each(item.payload) j
      where pg_catalog.octet_length(j.value::text)>524288) then
      raise sqlstate 'SR003' using message='serving read budget exceeded';
    end if;
    row_count := row_count+1;
    row_bytes := row_bytes+n;
    items := pg_catalog.array_append(items,item.payload);
    last_key := item.cursor;
  end loop;
  response := pg_catalog.json_build_object(
    'organizationId',p_org,'analysisId',p_analysis,'publicationId',p_publication,
    'attempt',p_attempt,'freezeToken',p_freeze_token,'rows',items,
    'rowCount',row_count,'physicalBytes',row_bytes,'nextCursor',next_key);
  if pg_catalog.octet_length(response::text)>16781312 then
    raise sqlstate 'SR003' using message='serving read budget exceeded';
  end if;
  return response;
end $$;

revoke all on all functions in schema anatomy_serving_read from public,anon,service_role;
grant execute on all functions in schema anatomy_serving_read to authenticated;
revoke all on function public.read_serving_publication(text,uuid),
  public.read_serving_publication_page(text,uuid,uuid,bigint,text,text,jsonb,integer)
  from public,anon,service_role;
grant execute on function public.read_serving_publication(text,uuid),
  public.read_serving_publication_page(text,uuid,uuid,bigint,text,text,jsonb,integer)
  to authenticated;
