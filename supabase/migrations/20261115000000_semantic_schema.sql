-- Batch 4B.5.2: relational foundation only. No writer, worker fencing or seal RPC.
-- Cross-row cycles, cardinalities, evidence truth, canonical metadata and raw UTF-8
-- coordinates remain freeze/seal validation responsibilities.
create function public.semantic_json_text(v text, expected text)
returns boolean language plpgsql immutable strict set search_path = '' as $$
begin return pg_catalog.json_typeof(v::json) = expected and
 case expected when 'string' then pg_catalog.left(v,1)='"' and pg_catalog.right(v,1)='"'
 when 'object' then pg_catalog.left(v,1)='{' and pg_catalog.right(v,1)='}'
 when 'array' then pg_catalog.left(v,1)='[' and pg_catalog.right(v,1)=']' else false end;
exception when invalid_text_representation then return false; end; $$;
revoke all on function public.semantic_json_text(text,text) from public, anon, authenticated;
grant execute on function public.semantic_json_text(text,text) to service_role;

create function public.semantic_zero_markers(markers text[], allowed text[], zero_fields text[])
returns boolean language sql immutable strict set search_path = '' as $$
 select markers <@ allowed and markers <@ zero_fields
 and markers = array(select distinct x from pg_catalog.unnest(markers) x order by x)
$$;
revoke all on function public.semantic_zero_markers(text[],text[],text[]) from public, anon, authenticated;
grant execute on function public.semantic_zero_markers(text[],text[],text[]) to service_role;

create function public.semantic_repository_path(v text,allow_root boolean)
returns boolean language sql immutable strict set search_path = '' as $$
 select (allow_root and v='.') or (v<>'' and v !~ '^(/|~(/|$))'
 and v !~ '/$' and v !~ '//' and v !~ '(^|/)\.\.?(/|$)'
 and v !~ ('['||pg_catalog.chr(1)||'-'||pg_catalog.chr(31)||pg_catalog.chr(127)||':]')
 and position(pg_catalog.chr(92) in v)=0)
$$;
revoke all on function public.semantic_repository_path(text,boolean) from public,anon,authenticated;
grant execute on function public.semantic_repository_path(text,boolean) to service_role;

create table public.analysis_publications (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid primary key check(publication_id <> '00000000-0000-0000-0000-000000000000'),
 attempt bigint not null check(attempt between 1 and 9007199254740991),
 state text not null check(state in ('staging','validating','sealed','failed','cancelled','superseded')),
 semantics_status text not null check(semantics_status in ('present','absent')),
 absent_reason text check(absent_reason in ('not-requested','legacy-unrecorded')),
 envelope_version smallint not null check(envelope_version=1),
 parser_version smallint not null check(parser_version=7),
 semantic_version smallint check(semantic_version=1),
 revision_j text not null check(public.semantic_json_text(revision_j,'string')),
 validation_policy_id_j text not null check(public.semantic_json_text(validation_policy_id_j,'string')),
 validation_policy_version_j text not null check(public.semantic_json_text(validation_policy_version_j,'string')),
 created_at timestamptz not null default now(), frozen_at timestamptz, sealed_at timestamptz,
 failure_code text,
 manifest_digest text check(manifest_digest ~ '^[a-f0-9]{64}$'),
 semantic_digest text check(semantic_digest ~ '^[a-f0-9]{64}$'),
 base_digest text check(base_digest ~ '^[a-f0-9]{64}$'),
 envelope_digest text check(envelope_digest ~ '^[a-f0-9]{64}$'),
 unique(organization_id, analysis_id, publication_id), unique(organization_id,analysis_id,attempt),
 foreign key(analysis_id,organization_id) references public.analyses(id,organization_id) on delete cascade,
 check ((semantics_status='absent') = (absent_reason is not null)),
 check ((semantics_status='present') = (semantic_version is not null)),
 check (semantics_status='present' or semantic_digest is null),
 check ((state='sealed') = (sealed_at is not null)),
 check (state not in ('validating','sealed') or frozen_at is not null),
 check (state<>'staging' or frozen_at is null),
 check ((state in ('failed','cancelled')) = (failure_code is not null)),
 check (state<>'sealed' or (manifest_digest is not null and base_digest is not null and envelope_digest is not null and (semantics_status='absent' or semantic_digest is not null))),
 check(frozen_at is null or frozen_at >= created_at),
 check(sealed_at is null or sealed_at >= frozen_at)
);
alter table public.analyses add column active_publication_id uuid;
alter table public.analyses add constraint analyses_active_publication_fk
 foreign key(organization_id,id,active_publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) deferrable initially immediate;
create index analyses_active_publication_idx on public.analyses(organization_id,id,active_publication_id);

create table public.analysis_publication_chunks (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 collection text not null,
 chunk_no bigint not null check(chunk_no between 0 and 9007199254740991),
 payload_digest text not null check(payload_digest ~ '^[a-f0-9]{64}$'),
 row_count bigint not null check(row_count between 0 and 9007199254740991),
 byte_count bigint not null check(byte_count between 0 and 9007199254740991),
 primary key(organization_id, analysis_id, publication_id,collection,chunk_no),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade
);

create table public.analysis_publication_counts (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 collection text not null,
 expected_count bigint not null check(expected_count between 0 and 9007199254740991),
 actual_count bigint check(actual_count between 0 and 9007199254740991),
 primary key(organization_id, analysis_id, publication_id,collection),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade
);

alter table public.analysis_publication_chunks add check(collection in ('sources','contexts','containers','memberships','declarations','sites','signatures','signatureParameters','signatureReturns','typeUses','typeNames','resolutions','resolutionTargets','spans','occurrences','occurrenceTargets','typeArguments','evidence','evidenceSpans','evidencePremises','relations','roots','syntheticBases','assessments','assessmentFiles','capabilities','capabilityReasons','diagnostics','assessmentDiagnostics','incompleteTargets','files','edges','routes','symbols','manifests','dependencies','configReferences','entryPoints'));
alter table public.analysis_publication_counts add check(collection in ('sources','contexts','containers','memberships','declarations','sites','signatures','signatureParameters','signatureReturns','typeUses','typeNames','resolutions','resolutionTargets','spans','occurrences','occurrenceTargets','typeArguments','evidence','evidenceSpans','evidencePremises','relations','roots','syntheticBases','assessments','assessmentFiles','capabilities','capabilityReasons','diagnostics','assessmentDiagnostics','incompleteTargets','files','edges','routes','symbols','manifests','dependencies','configReferences','entryPoints'));

create table public.semantic_sources (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 id text collate "C" not null check(id ~ '^source_[a-f0-9]{64}$'),
 path text not null check(public.semantic_repository_path(path,false)),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 bytes bigint not null check(bytes between 0 and 9007199254740991),
 generated boolean not null,
 unique(organization_id, analysis_id, publication_id,path),
 negative_zero_fields text[] not null default '{}',
 check(public.semantic_zero_markers(negative_zero_fields, array['bytes' ]::text[], array_remove(array[case when bytes=0 then 'bytes' end ]::text[],null))),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade
);

create table public.semantic_contexts (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 id text collate "C" not null check(id ~ '^context_[a-f0-9]{64}$'),
 repository_key_j text not null check(public.semantic_json_text(repository_key_j,'string')),
 revision_j text not null check(public.semantic_json_text(revision_j,'string')),
 language text not null check(language in ('javascript','typescript','python','go','rust','java','c','cpp')),
 analyzer_name_j text not null check(public.semantic_json_text(analyzer_name_j,'string')),
 analyzer_version_j text not null check(public.semantic_json_text(analyzer_version_j,'string')),
 fact_rules_version_j text not null check(public.semantic_json_text(fact_rules_version_j,'string')),
 toolchain_name_j text check(public.semantic_json_text(toolchain_name_j,'string')),
 toolchain_version_j text check(public.semantic_json_text(toolchain_version_j,'string')),
 check((toolchain_name_j is null)=(toolchain_version_j is null)),
 language_version_j text check(public.semantic_json_text(language_version_j,'string')),
 target_os_j text check(public.semantic_json_text(target_os_j,'string')),
 target_architecture_j text check(public.semantic_json_text(target_architecture_j,'string')),
 input_manifest_hash text not null check(input_manifest_hash ~ '^[a-f0-9]{64}$'),
 dependency_resolution_hash text not null check(dependency_resolution_hash ~ '^[a-f0-9]{64}$'),
 workspace_selection_hash text not null check(workspace_selection_hash ~ '^[a-f0-9]{64}$'),
 environment_fingerprint text not null check(environment_fingerprint ~ '^[a-f0-9]{64}$'),
 tests text not null check(tests in ('included','excluded')),
 generated_policy text not null check(generated_policy in ('include-existing','exclude')),
 options_m text not null check(public.semantic_json_text(options_m,'object')),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade
);

create table public.semantic_containers (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 id text collate "C" not null check(id ~ '^container_[a-f0-9]{64}$'),
 kind text not null check(kind in ('distribution','package','module','namespace','translation-unit','builtin')),
 name_j text not null check(public.semantic_json_text(name_j,'string')),
 native_key_j text not null check(public.semantic_json_text(native_key_j,'string')),
 parent_id text,
 declaration_id text,
 origin_kind text not null check(origin_kind in ('repository','external')),
 coordinate_j text check(public.semantic_json_text(coordinate_j,'string')),
 version_j text check(public.semantic_json_text(version_j,'string')),
 fingerprint text check(fingerprint ~ '^[a-f0-9]{64}$'),
 details_m text check(public.semantic_json_text(details_m,'object')),
 check(parent_id is distinct from id),
 check((origin_kind='external')=(coordinate_j is not null)),
 check(origin_kind='external' or (version_j is null and fingerprint is null)),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate,
 unique(organization_id, analysis_id, publication_id,id)
);

create table public.semantic_container_roots (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 container_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 path text not null check(public.semantic_repository_path(path,true)),
 unique(organization_id, analysis_id, publication_id, context_id,container_id,path),
 primary key(organization_id, analysis_id, publication_id, context_id,container_id,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_memberships (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 source_id text not null,
 container_id text not null,
 role text not null check(role in ('source','included-source')),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,source_id,container_id,role),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_spans (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 span_no bigint not null check(span_no between 0 and 9007199254740991),
 source_id text not null,
 start_byte bigint not null check(start_byte between 0 and 9007199254740991),
 end_byte bigint not null check(end_byte between 0 and 9007199254740991),
 start_line bigint not null check(start_line between 1 and 9007199254740991),
 end_line bigint not null check(end_line between 1 and 9007199254740991),
 start_column bigint not null check(start_column between 0 and 9007199254740991),
 end_column bigint not null check(end_column between 0 and 9007199254740991),
 check(end_byte>=start_byte and end_line>=start_line),
 check(start_byte<>end_byte or (start_line=end_line and start_column=end_column)),
 check(start_line<>end_line or end_column-start_column=end_byte-start_byte),
 check(start_column<=start_byte and end_column<=end_byte),
 check(end_line-start_line<=end_byte-start_byte),
 check(start_line<>1 or start_column=start_byte),
 check(end_line<>1 or end_column=end_byte),
 negative_zero_fields text[] not null default '{}',
 check(public.semantic_zero_markers(negative_zero_fields, array['startByte','endByte']::text[], array_remove(array[case when start_byte=0 then 'startByte' end,case when end_byte=0 then 'endByte' end]::text[],null))),
 start_negative_zero_fields text[] not null default '{}',
 end_negative_zero_fields text[] not null default '{}',
 check(public.semantic_zero_markers(start_negative_zero_fields,array['column']::text[],array_remove(array[case when start_column=0 then 'column' end]::text[],null))),
 check(public.semantic_zero_markers(end_negative_zero_fields,array['column']::text[],array_remove(array[case when end_column=0 then 'column' end]::text[],null))),
 primary key(organization_id, analysis_id, publication_id,span_no),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade
);

create table public.semantic_declarations (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 id text collate "C" not null check(id ~ '^declaration_[a-f0-9]{64}$'),
 container_id text not null,
 owner_id text,
 kind text not null check(kind in ('function','method','constructor','class','record','interface','type-alias','type-definition','field','property','constant','variable','parameter','type-parameter','enum','enum-member','namespace','module')),
 name_j text check(public.semantic_json_text(name_j,'string')),
 exported boolean,
 visibility text not null check(visibility in ('public','protected','private','package','unspecified')),
 origin_kind text not null check(origin_kind in ('repository','external','synthetic')),
 external_native_key_j text check(public.semantic_json_text(external_native_key_j,'string')),
 synthetic_rule_j text check(public.semantic_json_text(synthetic_rule_j,'string')),
 type_use_no bigint,
 documentation_j text check(public.semantic_json_text(documentation_j,'string')),
 details_m text check(public.semantic_json_text(details_m,'object')),
 check(owner_id is distinct from id),
 check((origin_kind='external')=(external_native_key_j is not null)),
 check((origin_kind='synthetic')=(synthetic_rule_j is not null)),
 unique(organization_id, analysis_id, publication_id, context_id,id,kind),
 unique(organization_id, analysis_id, publication_id, context_id,id,owner_id,kind),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate,
 unique(organization_id, analysis_id, publication_id,id)
);

create table public.semantic_declaration_sites (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 declaration_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 extent_span_no bigint not null,
 name_span_no bigint,
 role text not null check(role in ('declaration','definition')),
 primary key(organization_id, analysis_id, publication_id, context_id,declaration_id,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_synthetic_bases (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 declaration_id text,
 basis_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id, context_id,declaration_id,ordinal),
 check(declaration_id<>basis_id),
 primary key(organization_id, analysis_id, publication_id, context_id,declaration_id,basis_id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_type_uses (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 type_use_no bigint not null check(type_use_no between 0 and 9007199254740991),
 text_j text not null check(public.semantic_json_text(text_j,'string')),
 origin text not null check(origin in ('written','inferred')),
 span_no bigint,
 key_present boolean not null,
 key_j text check(public.semantic_json_text(key_j,'string')),
 check(key_present or key_j is null),
 details_m text check(public.semantic_json_text(details_m,'object')),
 primary key(organization_id, analysis_id, publication_id, context_id,type_use_no),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_resolutions (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 resolution_no bigint not null check(resolution_no between 0 and 9007199254740991),
 status text not null check(status in ('resolved','ambiguous','dynamic','unresolved','unavailable')),
 reason_j text check(public.semantic_json_text(reason_j,'string')),
 candidates_complete boolean,
 check((status='ambiguous')=(candidates_complete is not null)),
 check((status in ('dynamic','unresolved','unavailable'))=(reason_j is not null)),
 check(reason_j is null or reason_j<>'""'),
 check(status not in ('unresolved','unavailable') or reason_j in ('"not-found"','"insufficient-information"','"dependency-unavailable"','"invalid-input"','"unsupported"','"not-indexed"','"budget"','"not-requested"')),
 unique(organization_id, analysis_id, publication_id, context_id,resolution_no,status),
 primary key(organization_id, analysis_id, publication_id, context_id,resolution_no),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_resolution_targets (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 resolution_no bigint,
 declaration_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id, context_id,resolution_no,ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,resolution_no,declaration_id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_type_names (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 type_use_no bigint,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 spelling_j text not null check(public.semantic_json_text(spelling_j,'string')),
 resolution_no bigint not null,
 primary key(organization_id, analysis_id, publication_id, context_id,type_use_no,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_signatures (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 id text collate "C" not null check(id ~ '^signature_[a-f0-9]{64}$'),
 declaration_id text not null,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 span_no bigint,
 receiver_mode text check(receiver_mode in ('explicit','implicit')),
 receiver_parameter_id text,
 receiver_parameter_kind text not null default 'parameter' check(receiver_parameter_kind='parameter'),
 receiver_type_use_no bigint,
 check((receiver_mode is null)=(receiver_type_use_no is null)),
 check(receiver_mode is not null or receiver_parameter_id is null),
 unique(organization_id, analysis_id, publication_id, context_id,declaration_id,ordinal),
 unique(organization_id, analysis_id, publication_id, context_id,id,declaration_id),
 primary key(organization_id, analysis_id, publication_id, context_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate,
 unique(organization_id, analysis_id, publication_id,id)
);

create table public.semantic_signature_parameters (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 signature_id text,
 owner_declaration_id text not null,
 list_kind text not null check(list_kind in ('parameter','type-parameter')),
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 declaration_id text not null,
 declaration_kind text not null check(declaration_kind=list_kind),
 unique(organization_id, analysis_id, publication_id, context_id,signature_id,list_kind,declaration_id),
 primary key(organization_id, analysis_id, publication_id, context_id,signature_id,list_kind,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_signature_returns (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 signature_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 owner_declaration_id text not null,
 declaration_id text,
 declaration_kind text check(declaration_kind in ('variable','parameter')),
 type_use_no bigint not null,
 check((declaration_id is null)=(declaration_kind is null)),
 primary key(organization_id, analysis_id, publication_id, context_id,signature_id,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_evidence (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 evidence_no bigint not null check(evidence_no between 0 and 9007199254740991),
 kind text not null check(kind in ('syntax','binding','type-check','derived')),
 rule_j text not null check(public.semantic_json_text(rule_j,'string')),
 check(rule_j<>'""'),
 primary key(organization_id, analysis_id, publication_id, context_id,evidence_no),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_evidence_spans (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 evidence_no bigint,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 span_no bigint not null,
 primary key(organization_id, analysis_id, publication_id, context_id,evidence_no,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_evidence_premises (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 evidence_no bigint,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 container_id text,
 declaration_id text,
 occurrence_id text,
 relation_id text,
 check(num_nonnulls(container_id,declaration_id,occurrence_id,relation_id)=1),
 primary key(organization_id, analysis_id, publication_id, context_id,evidence_no,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_occurrences (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 id text collate "C" not null check(id ~ '^occurrence_[a-f0-9]{64}$'),
 kind text not null check(kind in ('reference','call')),
 span_no bigint not null,
 enclosing_declaration_id text,
 evidence_no bigint,
 role text check(role in ('read','write','read-write','type','name')),
 spelling_j text check(public.semantic_json_text(spelling_j,'string')),
 resolution_no bigint,
 callee_span_no bigint,
 callee_reference_id text,
 callee_reference_kind text not null default 'reference' check(callee_reference_kind='reference'),
 form text check(form in ('function','method','constructor','unknown')),
 dispatch text check(dispatch in ('direct','virtual','interface','function-value','dynamic','unknown')),
 static_resolution_no bigint,
 static_target_id text,
 selected_signature_id text,
 runtime_status text check(runtime_status in ('not-analyzed','unknown','set')),
 runtime_reason_j text check(public.semantic_json_text(runtime_reason_j,'string')),
 check(runtime_reason_j is null or runtime_reason_j<>'""'),
 runtime_exhaustive boolean,
 runtime_evidence_no bigint,
 unique(organization_id, analysis_id, publication_id, context_id,id,kind),
 check((kind='reference' and role is not null and spelling_j is not null and resolution_no is not null and callee_span_no is null and callee_reference_id is null and form is null and dispatch is null and static_resolution_no is null and static_target_id is null and selected_signature_id is null and runtime_status is null and runtime_reason_j is null and runtime_exhaustive is null and runtime_evidence_no is null) or (kind='call' and role is null and spelling_j is null and resolution_no is null and callee_span_no is not null and form is not null and dispatch is not null and static_resolution_no is not null and runtime_status is not null)),
 check((runtime_status='unknown') is not distinct from (runtime_reason_j is not null) or runtime_status is null),
 check((runtime_status='set') is not distinct from (runtime_exhaustive is not null) or runtime_status is null),
 check(runtime_status='set' or runtime_evidence_no is null),
 check(selected_signature_id is null or static_target_id is not null),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate,
 unique(organization_id, analysis_id, publication_id,id)
);

create table public.semantic_occurrence_type_arguments (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 occurrence_id text,
 occurrence_kind text not null default 'call' check(occurrence_kind='call'),
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 type_use_no bigint not null,
 primary key(organization_id, analysis_id, publication_id, context_id,occurrence_id,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_occurrence_targets (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 occurrence_id text,
 occurrence_kind text not null default 'call' check(occurrence_kind='call'),
 declaration_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id, context_id,occurrence_id,ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,occurrence_id,declaration_id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_relations (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 id text collate "C" not null check(id ~ '^relation_[a-f0-9]{64}$'),
 kind text not null check(kind in ('imports','embeds','extends','overrides','type-alias-of','implements')),
 from_container_id text,
 to_container_id text,
 from_declaration_id text,
 to_declaration_id text,
 from_kind text,
 to_kind text,
 span_no bigint,
 subject_type_use_no bigint,
 mode text check(mode in ('runtime-contract','type-constraint')),
 evidence_no bigint,
 details_m text check(public.semantic_json_text(details_m,'object')),
 check((kind='imports' and from_container_id is not null and to_container_id is not null and span_no is not null and from_declaration_id is null and to_declaration_id is null and from_kind is null and to_kind is null and subject_type_use_no is null and mode is null) or (kind<>'imports' and from_container_id is null and to_container_id is null and span_no is null and from_declaration_id is not null and to_declaration_id is not null and from_kind is not null and to_kind is not null)),
 check(kind='imports' or (kind='overrides' and from_kind='method' and to_kind='method') or (kind<>'overrides' and from_kind in ('class','record','interface','type-alias','type-definition','type-parameter','enum') and to_kind in ('class','record','interface','type-alias','type-definition','type-parameter','enum'))),
 check(kind<>'embeds' or from_kind in ('record','interface')),
 check(kind<>'extends' or ((from_kind='interface')=(to_kind='interface'))),
 check(kind<>'type-alias-of' or from_kind='type-alias'),
 check((kind='implements')=(subject_type_use_no is not null and mode is not null)),
 check(kind='implements' or (subject_type_use_no is null and mode is null)),
 check(kind<>'implements' or to_kind='interface'),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate,
 unique(organization_id, analysis_id, publication_id,id)
);

create table public.semantic_assessments (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 -- Internal SHA-256 of [context,container,sorted source IDs], as approved in
 -- 4B.4. Do not put an unbounded source-list JSON tuple into a B-tree key.
 unit_key text collate "C" not null check(unit_key ~ '^[a-f0-9]{64}$'),
 container_id text,
 semantics text not null check(semantics in ('complete','complete-with-errors','partial','unavailable','not-requested')),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,unit_key),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_assessment_files (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 unit_key text,
 source_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 selection text not null check(selection in ('included','excluded-build','excluded-policy')),
 syntax text not null check(syntax in ('parsed','syntax-error','unavailable','not-requested')),
 reason_j text check(public.semantic_json_text(reason_j,'string')),
 check(selection='included' or (reason_j is not null and reason_j<>'""' and syntax='not-requested')),
 check(syntax not in ('syntax-error','unavailable') or (reason_j is not null and reason_j<>'""')),
 unique(organization_id, analysis_id, publication_id, context_id,unit_key,ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,unit_key,source_id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_assessment_capabilities (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 unit_key text,
 capability text not null check(capability in ('declarations','references','calls','imports','type-relations')),
 status text not null check(status in ('complete','partial','unavailable','not-requested')),
 emitted bigint not null check(emitted between 0 and 9007199254740991),
 omitted bigint check(omitted between 0 and 9007199254740991),
 check(status<>'complete' or omitted is not distinct from 0),
 check(status not in ('unavailable','not-requested') or emitted=0),
 negative_zero_fields text[] not null default '{}',
 check(public.semantic_zero_markers(negative_zero_fields, array['emitted','omitted' ]::text[], array_remove(array[case when emitted=0 then 'emitted' end,case when omitted=0 then 'omitted' end ]::text[],null))),
 primary key(organization_id, analysis_id, publication_id, context_id,unit_key,capability),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_capability_reasons (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 unit_key text,
 capability text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 reason_j text not null check(public.semantic_json_text(reason_j,'string')),
 check(reason_j<>'""'),
 primary key(organization_id, analysis_id, publication_id, context_id,unit_key,capability,ordinal),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_diagnostics (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 id text collate "C" not null check(id ~ '^diagnostic_[a-f0-9]{64}$'),
 phase text not null check(phase in ('configuration','loading','syntax','types','extraction')),
 severity text not null check(severity in ('info','warning','error')),
 code_j text not null check(public.semantic_json_text(code_j,'string')),
 check(code_j<>'""'),
 message_j text not null check(public.semantic_json_text(message_j,'string')),
 span_no bigint,
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id,input_ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate,
 unique(organization_id, analysis_id, publication_id,id)
);

create table public.semantic_assessment_diagnostics (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 unit_key text,
 diagnostic_id text,
 ordinal bigint not null check(ordinal between 0 and 9007199254740991),
 unique(organization_id, analysis_id, publication_id, context_id,unit_key,ordinal),
 primary key(organization_id, analysis_id, publication_id, context_id,unit_key,diagnostic_id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

create table public.semantic_incomplete_targets (
 organization_id text not null,
 analysis_id uuid not null,
 publication_id uuid not null,
 context_id text collate "C" not null,
 occurrence_id text,
 primary key(organization_id, analysis_id, publication_id, context_id,occurrence_id),
 foreign key(organization_id, analysis_id, publication_id) references public.analysis_publications(organization_id, analysis_id, publication_id) on delete cascade,
 foreign key(organization_id, analysis_id, publication_id, context_id) references public.semantic_contexts(organization_id, analysis_id, publication_id,id) deferrable initially immediate
);

alter table public.semantic_containers add foreign key(organization_id, analysis_id, publication_id, context_id,parent_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_containers add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_container_roots add foreign key(organization_id, analysis_id, publication_id, context_id,container_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_memberships add foreign key(organization_id, analysis_id, publication_id, context_id,container_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_declarations add foreign key(organization_id, analysis_id, publication_id, context_id,container_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_declarations add foreign key(organization_id, analysis_id, publication_id, context_id,owner_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_declarations add foreign key(organization_id, analysis_id, publication_id, context_id,type_use_no) references public.semantic_type_uses(organization_id, analysis_id, publication_id, context_id,type_use_no) deferrable initially immediate;
alter table public.semantic_declaration_sites add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_synthetic_bases add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_synthetic_bases add foreign key(organization_id, analysis_id, publication_id, context_id,basis_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_type_names add foreign key(organization_id, analysis_id, publication_id, context_id,type_use_no) references public.semantic_type_uses(organization_id, analysis_id, publication_id, context_id,type_use_no) deferrable initially immediate;
alter table public.semantic_type_names add foreign key(organization_id, analysis_id, publication_id, context_id,resolution_no) references public.semantic_resolutions(organization_id, analysis_id, publication_id, context_id,resolution_no) deferrable initially immediate;
alter table public.semantic_resolution_targets add foreign key(organization_id, analysis_id, publication_id, context_id,resolution_no) references public.semantic_resolutions(organization_id, analysis_id, publication_id, context_id,resolution_no) deferrable initially immediate;
alter table public.semantic_resolution_targets add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_signatures add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_signatures add foreign key(organization_id, analysis_id, publication_id, context_id,receiver_type_use_no) references public.semantic_type_uses(organization_id, analysis_id, publication_id, context_id,type_use_no) deferrable initially immediate;
alter table public.semantic_signature_parameters add foreign key(organization_id, analysis_id, publication_id, context_id,signature_id,owner_declaration_id) references public.semantic_signatures(organization_id, analysis_id, publication_id, context_id,id,declaration_id) deferrable initially immediate;
alter table public.semantic_signature_parameters add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id,owner_declaration_id,declaration_kind) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id,owner_id,kind) deferrable initially immediate;
alter table public.semantic_signature_returns add foreign key(organization_id, analysis_id, publication_id, context_id,signature_id,owner_declaration_id) references public.semantic_signatures(organization_id, analysis_id, publication_id, context_id,id,declaration_id) deferrable initially immediate;
alter table public.semantic_signature_returns add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id,owner_declaration_id,declaration_kind) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id,owner_id,kind) deferrable initially immediate;
alter table public.semantic_signature_returns add foreign key(organization_id, analysis_id, publication_id, context_id,type_use_no) references public.semantic_type_uses(organization_id, analysis_id, publication_id, context_id,type_use_no) deferrable initially immediate;
alter table public.semantic_signatures add foreign key(organization_id, analysis_id, publication_id, context_id,receiver_parameter_id,declaration_id,receiver_parameter_kind) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id,owner_id,kind) deferrable initially immediate;
alter table public.semantic_evidence_spans add foreign key(organization_id, analysis_id, publication_id, context_id,evidence_no) references public.semantic_evidence(organization_id, analysis_id, publication_id, context_id,evidence_no) deferrable initially immediate;
alter table public.semantic_evidence_premises add foreign key(organization_id, analysis_id, publication_id, context_id,evidence_no) references public.semantic_evidence(organization_id, analysis_id, publication_id, context_id,evidence_no) deferrable initially immediate;
alter table public.semantic_evidence_premises add foreign key(organization_id, analysis_id, publication_id, context_id,container_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_evidence_premises add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_evidence_premises add foreign key(organization_id, analysis_id, publication_id, context_id,occurrence_id) references public.semantic_occurrences(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_evidence_premises add foreign key(organization_id, analysis_id, publication_id, context_id,relation_id) references public.semantic_relations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,enclosing_declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,evidence_no) references public.semantic_evidence(organization_id, analysis_id, publication_id, context_id,evidence_no) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,runtime_evidence_no) references public.semantic_evidence(organization_id, analysis_id, publication_id, context_id,evidence_no) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,resolution_no) references public.semantic_resolutions(organization_id, analysis_id, publication_id, context_id,resolution_no) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,static_resolution_no) references public.semantic_resolutions(organization_id, analysis_id, publication_id, context_id,resolution_no) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,callee_reference_id,callee_reference_kind) references public.semantic_occurrences(organization_id, analysis_id, publication_id, context_id,id,kind) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,selected_signature_id,static_target_id) references public.semantic_signatures(organization_id, analysis_id, publication_id, context_id,id,declaration_id) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id, context_id,static_resolution_no,static_target_id) references public.semantic_resolution_targets(organization_id, analysis_id, publication_id, context_id,resolution_no,declaration_id) deferrable initially immediate;
alter table public.semantic_occurrence_type_arguments add foreign key(organization_id, analysis_id, publication_id, context_id,occurrence_id,occurrence_kind) references public.semantic_occurrences(organization_id, analysis_id, publication_id, context_id,id,kind) deferrable initially immediate;
alter table public.semantic_occurrence_type_arguments add foreign key(organization_id, analysis_id, publication_id, context_id,type_use_no) references public.semantic_type_uses(organization_id, analysis_id, publication_id, context_id,type_use_no) deferrable initially immediate;
alter table public.semantic_occurrence_targets add foreign key(organization_id, analysis_id, publication_id, context_id,occurrence_id,occurrence_kind) references public.semantic_occurrences(organization_id, analysis_id, publication_id, context_id,id,kind) deferrable initially immediate;
alter table public.semantic_occurrence_targets add foreign key(organization_id, analysis_id, publication_id, context_id,declaration_id) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_relations add foreign key(organization_id, analysis_id, publication_id, context_id,from_container_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_relations add foreign key(organization_id, analysis_id, publication_id, context_id,to_container_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_relations add foreign key(organization_id, analysis_id, publication_id, context_id,from_declaration_id,from_kind) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id,kind) deferrable initially immediate;
alter table public.semantic_relations add foreign key(organization_id, analysis_id, publication_id, context_id,to_declaration_id,to_kind) references public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,id,kind) deferrable initially immediate;
alter table public.semantic_relations add foreign key(organization_id, analysis_id, publication_id, context_id,subject_type_use_no) references public.semantic_type_uses(organization_id, analysis_id, publication_id, context_id,type_use_no) deferrable initially immediate;
alter table public.semantic_relations add foreign key(organization_id, analysis_id, publication_id, context_id,evidence_no) references public.semantic_evidence(organization_id, analysis_id, publication_id, context_id,evidence_no) deferrable initially immediate;
alter table public.semantic_assessments add foreign key(organization_id, analysis_id, publication_id, context_id,container_id) references public.semantic_containers(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_assessment_files add foreign key(organization_id, analysis_id, publication_id, context_id,unit_key) references public.semantic_assessments(organization_id, analysis_id, publication_id, context_id,unit_key) deferrable initially immediate;
alter table public.semantic_assessment_capabilities add foreign key(organization_id, analysis_id, publication_id, context_id,unit_key) references public.semantic_assessments(organization_id, analysis_id, publication_id, context_id,unit_key) deferrable initially immediate;
alter table public.semantic_capability_reasons add foreign key(organization_id, analysis_id, publication_id, context_id,unit_key,capability) references public.semantic_assessment_capabilities(organization_id, analysis_id, publication_id, context_id,unit_key,capability) deferrable initially immediate;
alter table public.semantic_assessment_diagnostics add foreign key(organization_id, analysis_id, publication_id, context_id,unit_key) references public.semantic_assessments(organization_id, analysis_id, publication_id, context_id,unit_key) deferrable initially immediate;
alter table public.semantic_assessment_diagnostics add foreign key(organization_id, analysis_id, publication_id, context_id,diagnostic_id) references public.semantic_diagnostics(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_incomplete_targets add foreign key(organization_id, analysis_id, publication_id, context_id,occurrence_id) references public.semantic_occurrences(organization_id, analysis_id, publication_id, context_id,id) deferrable initially immediate;
alter table public.semantic_memberships add foreign key(organization_id, analysis_id, publication_id,source_id) references public.semantic_sources(organization_id, analysis_id, publication_id,id) deferrable initially immediate;
alter table public.semantic_spans add foreign key(organization_id, analysis_id, publication_id,source_id) references public.semantic_sources(organization_id, analysis_id, publication_id,id) deferrable initially immediate;
alter table public.semantic_assessment_files add foreign key(organization_id, analysis_id, publication_id,source_id) references public.semantic_sources(organization_id, analysis_id, publication_id,id) deferrable initially immediate;
alter table public.semantic_declaration_sites add foreign key(organization_id, analysis_id, publication_id,extent_span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_declaration_sites add foreign key(organization_id, analysis_id, publication_id,name_span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_type_uses add foreign key(organization_id, analysis_id, publication_id,span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_signatures add foreign key(organization_id, analysis_id, publication_id,span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_evidence_spans add foreign key(organization_id, analysis_id, publication_id,span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id,span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_occurrences add foreign key(organization_id, analysis_id, publication_id,callee_span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_relations add foreign key(organization_id, analysis_id, publication_id,span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;
alter table public.semantic_diagnostics add foreign key(organization_id, analysis_id, publication_id,span_no) references public.semantic_spans(organization_id, analysis_id, publication_id,span_no) deferrable initially immediate;

create index semantic_lookup_0 on public.semantic_containers(organization_id, analysis_id, publication_id, context_id,parent_id,id);
create index semantic_lookup_1 on public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,owner_id,id);
create index semantic_lookup_2 on public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,kind,id);
create index semantic_lookup_3 on public.semantic_spans(organization_id, analysis_id, publication_id,source_id,start_byte,end_byte);
create index semantic_lookup_4 on public.semantic_occurrences(organization_id, analysis_id, publication_id, context_id,span_no,id);
create index semantic_lookup_5 on public.semantic_resolution_targets(organization_id, analysis_id, publication_id, context_id,declaration_id,resolution_no);
create index semantic_lookup_6 on public.semantic_occurrence_targets(organization_id, analysis_id, publication_id, context_id,declaration_id,occurrence_id);
create index semantic_lookup_7 on public.semantic_relations(organization_id, analysis_id, publication_id, context_id,from_container_id,id);
create index semantic_lookup_8 on public.semantic_relations(organization_id, analysis_id, publication_id, context_id,to_container_id,id);
create index semantic_lookup_9 on public.semantic_relations(organization_id, analysis_id, publication_id, context_id,from_declaration_id,id);
create index semantic_lookup_10 on public.semantic_relations(organization_id, analysis_id, publication_id, context_id,to_declaration_id,id);
create index semantic_lookup_11 on public.semantic_diagnostics(organization_id, analysis_id, publication_id, context_id,severity,phase,id);
create index semantic_declaration_name_idx on public.semantic_declarations(organization_id, analysis_id, publication_id, context_id,pg_catalog.md5(name_j),kind,id);
create index semantic_incomplete_assessment_idx on public.semantic_assessments(organization_id, analysis_id, publication_id, context_id,semantics,unit_key) where semantics not in ('complete','not-requested');
