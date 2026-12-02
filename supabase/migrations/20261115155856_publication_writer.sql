-- Batch 4B.5.3: staging only. No freeze, seal, completion or loader.
-- Approved amendment: compatibility measurements must cover safe JS integers.
alter table public.files alter column lines type bigint, alter column bytes type bigint,
 alter column fan_in type bigint, alter column fan_out type bigint;
alter table public.edges alter column line type bigint;
alter table public.routes alter column line type bigint;
alter table public.symbols alter column line type bigint, alter column end_line type bigint;
alter table public.config_references alter column line type bigint;
alter table public.dependencies alter column imported_by type bigint;
alter table public.files add constraint files_managed_safe_numbers check(publication_id is null or
 (coalesce(lines,0) between 0 and 9007199254740991 and coalesce(bytes,0) between 0 and 9007199254740991 and coalesce(fan_in,0) between 0 and 9007199254740991 and coalesce(fan_out,0) between 0 and 9007199254740991));
alter table public.edges add constraint edges_managed_safe_numbers check(publication_id is null or line between 0 and 9007199254740991);
alter table public.routes add constraint routes_managed_safe_numbers check(publication_id is null or line between 0 and 9007199254740991);
alter table public.symbols add constraint symbols_managed_safe_numbers check(publication_id is null or (line between 0 and 9007199254740991 and coalesce(end_line,0) between 0 and 9007199254740991));
alter table public.config_references add constraint config_managed_safe_numbers check(publication_id is null or line between 0 and 9007199254740991);
alter table public.dependencies add constraint dependencies_managed_safe_numbers check(publication_id is null or imported_by between 0 and 9007199254740991);
-- Nullable only for pre-existing rows. Every new writer payload requires both.
-- Canonical JSON text preserves escaped NUL, lone surrogates and negative zero.
alter table public.analysis_compatibility_metadata add column projects_json text
 check(projects_json is null or public.semantic_json_text(projects_json,'array')),
 add column coverage_json text check(coverage_json is null or public.semantic_json_text(coverage_json,'object'));

-- The service role is a transport role, never the owner of these functions.
-- Only their owner may mutate normalized/control tables; compatibility tables
-- retain legacy DML with row guards below. No spoofable GUC authorizes writes.
create function public.publication_writer_lock(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint)
returns public.analysis_publications language plpgsql security definer set search_path='' as $$
declare a public.analyses; p public.analysis_publications;
begin
 select * into a from public.analyses where id=p_analysis_id and organization_id=p_organization_id for update;
 if not found or a.active_publication_id is distinct from p_publication_id then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
 select * into p from public.analysis_publications where organization_id=p_organization_id and analysis_id=p_analysis_id and publication_id=p_publication_id for update;
 if not found or p.attempt is distinct from p_attempt or p.state<>'staging' then raise sqlstate 'PW001' using message='publication fence rejected'; end if;
 return p;
end $$;
revoke all on function public.publication_writer_lock(text,uuid,uuid,bigint) from public,anon,authenticated,service_role;

create function public.create_analysis_publication(p_organization_id text,p_analysis_id uuid,p_metadata jsonb,p_counts jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.analyses; n bigint; pid uuid; k text; v jsonb;
begin
 if p_metadata is null or pg_catalog.octet_length(p_metadata::text)>32768 or jsonb_typeof(p_metadata)<>'object'
 or p_counts is null or jsonb_typeof(p_counts)<>'object' or pg_catalog.octet_length(p_counts::text)>8192 then raise sqlstate 'PW002' using message='invalid publication metadata'; end if;
 if (p_metadata->>'envelopeVersion')::integer is distinct from 1 or (p_metadata->>'parserVersion')::integer is distinct from 7
 or p_metadata->>'semanticsStatus' not in ('present','absent') or p_metadata->>'semanticsStatus' is null then raise sqlstate 'PW002' using message='unsupported publication versions'; end if;
 if p_metadata->>'policyIdJ'='""' or p_metadata->>'policyVersionJ'='""' then raise sqlstate 'PW002' using message='validation policy identity required'; end if;
 select * into a from public.analyses where id=p_analysis_id and organization_id=p_organization_id for update;
 if not found then raise sqlstate 'PW001' using message='analysis ownership rejected'; end if;
 select coalesce(max(attempt),0)+1 into n from public.analysis_publications where organization_id=p_organization_id and analysis_id=p_analysis_id;
 pid:=pg_catalog.gen_random_uuid();
 update public.analysis_publications set state='superseded' where organization_id=p_organization_id and analysis_id=p_analysis_id and state='staging';
 if p_metadata->>'inputDigest' is null or p_metadata->>'inputDigest' !~ '^[a-f0-9]{64}$' then raise sqlstate 'PW002' using message='invalid input digest'; end if;
 insert into public.analysis_publications(organization_id,analysis_id,publication_id,attempt,state,semantics_status,absent_reason,envelope_version,parser_version,semantic_version,revision_j,validation_policy_id_j,validation_policy_version_j,envelope_digest)
 values(p_organization_id,p_analysis_id,pid,n,'staging',p_metadata->>'semanticsStatus',p_metadata->>'absentReason',1,7,(p_metadata->>'semanticVersion')::smallint,p_metadata->>'revisionJ',p_metadata->>'policyIdJ',p_metadata->>'policyVersionJ',p_metadata->>'inputDigest');
 for k,v in select * from jsonb_each(p_counts) loop
   if jsonb_typeof(v)<>'number' or v::text !~ '^(0|[1-9][0-9]*)$' then raise sqlstate 'PW002' using message='invalid expected count'; end if;
   insert into public.analysis_publication_counts(organization_id,analysis_id,publication_id,collection,expected_count,actual_count) values(p_organization_id,p_analysis_id,pid,k,(v::text)::bigint,0);
 end loop;
 if p_metadata->>'semanticsStatus'='absent' and exists(select 1 from public.analysis_publication_counts where publication_id=pid and collection not in ('files','edges','routes','symbols','manifests','dependencies','configReferences','entryPoints') and expected_count<>0) then raise sqlstate 'PW002' using message='absent section has semantic counts'; end if;
 -- Claiming hides the previous result immediately, as approved in D15.
 -- Linking staging is a worker fence, never a successful publication.
 update public.analyses set active_publication_id=pid,status='running',stage='store',started_at=clock_timestamp(),finished_at=null,error=null,coverage=null,detected_projects=null,commit_sha=null where id=p_analysis_id;
 return jsonb_build_object('organizationId',p_organization_id,'analysisId',p_analysis_id,'publicationId',pid,'attempt',n,'state','staging');
end $$;
revoke all on function public.create_analysis_publication(text,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_analysis_publication(text,uuid,jsonb,jsonb) to service_role;

create function public.fail_analysis_publication(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint,p_code text)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.publication_writer_lock(p_organization_id,p_analysis_id,p_publication_id,p_attempt);
 if p_code is null or octet_length(p_code)>64 or p_code !~ '^[A-Z0-9_.-]+$' then raise sqlstate 'PW002' using message='invalid bounded failure code'; end if;
 update public.analysis_publications set state='failed',failure_code=p_code where publication_id=p_publication_id;
 update public.analyses set status='failed',error=p_code,finished_at=clock_timestamp() where id=p_analysis_id;
end $$;
revoke all on function public.fail_analysis_publication(text,uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.fail_analysis_publication(text,uuid,uuid,bigint,text) to service_role;

create function public.cancel_analysis_publication(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.publication_writer_lock(p_organization_id,p_analysis_id,p_publication_id,p_attempt);
 update public.analysis_publications set state='cancelled',failure_code='CANCELLED' where publication_id=p_publication_id;
 update public.analyses set status='failed',error='CANCELLED',finished_at=clock_timestamp() where id=p_analysis_id;
end $$;
revoke all on function public.cancel_analysis_publication(text,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.cancel_analysis_publication(text,uuid,uuid,bigint) to service_role;

create function public.guard_managed_compatibility()
returns trigger language plpgsql set search_path='' as $$
declare oldrow jsonb; newrow jsonb; r jsonb; aid uuid; pid uuid;
begin
 -- Trust the database function owner, not a client-set session flag.
 if current_user = pg_catalog.pg_get_userbyid((select proowner from pg_catalog.pg_proc where oid='public.write_analysis_publication_chunk(text,uuid,uuid,bigint,bigint,text,text)'::regprocedure)) then
   if tg_op='DELETE' then return old; else return new; end if;
 end if;
 if tg_op<>'INSERT' then oldrow:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then newrow:=to_jsonb(new); end if;
 for r in select x from jsonb_array_elements(jsonb_build_array(oldrow,newrow)) x where x<>'null'::jsonb loop
   if tg_table_name='file_roles' then select analysis_id,publication_id into aid,pid from public.files where id=(r->>'file_id')::uuid;
   elsif tg_table_name='analyses' then aid:=(r->>'id')::uuid; pid:=(r->>'active_publication_id')::uuid;
   else aid:=(r->>'analysis_id')::uuid; pid:=(r->>'publication_id')::uuid; end if;
   perform 1 from public.analyses where id=aid for update;
   if pid is not null or exists(select 1 from public.analyses where id=aid and active_publication_id is not null) then raise sqlstate 'PW003' using message='legacy writes cannot mutate managed analysis'; end if;
 end loop;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke all on function public.guard_managed_compatibility() from public,anon,authenticated,service_role;

create function public.write_analysis_publication_chunk(p_organization_id text,p_analysis_id uuid,p_publication_id uuid,p_attempt bigint,p_chunk_no bigint,p_payload text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare doc jsonb; op jsonb; data jsonb; owner_data jsonb; receipt public.analysis_publication_chunks; p public.analysis_publications; n integer; t text; nk text; col text; counts jsonb:='{}';
begin
 if p_payload is null or octet_length(p_payload)>524288 or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' or p_digest<>encode(extensions.digest(convert_to(p_payload,'UTF8'),'sha256'),'hex')
 or p_chunk_no is null or p_chunk_no<0 or p_chunk_no>9007199254740991 then raise sqlstate 'PW002' using message='invalid chunk size, digest or identity'; end if;
 doc:=p_payload::jsonb;
 if jsonb_typeof(doc)<>'object' or jsonb_typeof(doc->'operations') is distinct from 'array' or (select count(*) from jsonb_object_keys(doc))<>2 then raise sqlstate 'PW002' using message='invalid chunk document'; end if;
 n:=jsonb_array_length(doc->'operations'); if n<1 or n>500 then raise sqlstate 'PW002' using message='invalid chunk row count'; end if;
 p:=public.publication_writer_lock(p_organization_id,p_analysis_id,p_publication_id,p_attempt);
 if doc->>'inputDigest' is distinct from p.envelope_digest then raise sqlstate 'PW002' using message='envelope identity mismatch'; end if;
 select * into receipt from public.analysis_publication_chunks where organization_id=p_organization_id and analysis_id=p_analysis_id and publication_id=p_publication_id and collection='files' and chunk_no=p_chunk_no;
 if found then
   if receipt.payload_digest<>p_digest or receipt.row_count<>n or receipt.byte_count<>octet_length(p_payload) then raise sqlstate 'PW004' using message='conflicting chunk retry'; end if;
   return jsonb_build_object('digest',p_digest,'rows',n,'bytes',octet_length(p_payload),'duplicate',true);
 end if;
 if p_chunk_no<>(select count(*) from public.analysis_publication_chunks where organization_id=p_organization_id and analysis_id=p_analysis_id and publication_id=p_publication_id and collection='files') then raise sqlstate 'PW002' using message='chunk dependency order rejected'; end if;
 owner_data:=jsonb_build_object('organization_id',p_organization_id,'analysis_id',p_analysis_id,'publication_id',p_publication_id,'publication_key',p_publication_id);
 set constraints all deferred;
 for op in select value from jsonb_array_elements(doc->'operations') loop
   if jsonb_typeof(op)<>'object' or (select count(*) from jsonb_object_keys(op))<>2 or jsonb_typeof(op->'row') is distinct from 'object' or jsonb_typeof(op->'table') is distinct from 'string' then raise sqlstate 'PW002' using message='invalid operation'; end if;
   t:=op->>'table'; data:=op->'row'; col:=null;
   if t in ('files','edges','symbols','routes','dependencies','config_references') then
     foreach nk in array array['lines','bytes','fan_in','fan_out','line','end_line','imported_by'] loop
       if data ? nk and data->nk<>'null'::jsonb and (jsonb_typeof(data->nk)<>'number' or (data->>nk) !~ '^(0|[1-9][0-9]*)$' or (data->>nk)::numeric>9007199254740991) then raise sqlstate 'PW002' using message='unsafe compatibility numeric value'; end if;
     end loop;
   end if;
   if p.semantics_status='absent' and t like 'semantic_%' then raise sqlstate 'PW002' using message='semantic rows forbidden for absent section'; end if;
   if t='analysis_compatibility_metadata' and (data->>'projects_json' is null or data->>'coverage_json' is null) then raise sqlstate 'PW002' using message='publication header required'; end if;
   if data ?| array['organization_id','analysis_id','publication_id','publication_key'] then raise sqlstate 'PW002' using message='row ownership is server assigned'; end if;
   -- file_roles derives ownership from its sole file parent, so it has no
   -- publication columns for owner_data to fill. Fence that parent explicitly.
   if t='file_roles' and not exists(select 1 from public.files f where f.id=(data->>'file_id')::uuid and f.organization_id=p_organization_id and f.analysis_id=p_analysis_id and f.publication_id=p_publication_id) then raise sqlstate 'PW001' using message='file role publication fence rejected'; end if;
   -- Static table/column allowlist follows. No client-selected SQL identifier.
   if t='file_roles' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','file_id','role','source']::text[])) then raise sqlstate 'PW002' using message='unknown file_roles column'; end if;
     insert into public.file_roles(id,organization_id,file_id,role,source) select r.id,r.organization_id,r.file_id,r.role,r.source from jsonb_populate_record(null::public.file_roles,jsonb_build_object()||data||owner_data) r;
   elsif t='edges' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','source_file_id','target_file_id','kind','specifier','type_only','line','input_ordinal','negative_zero_fields']::text[])) then raise sqlstate 'PW002' using message='unknown edges column'; end if;
     insert into public.edges(id,organization_id,analysis_id,source_file_id,target_file_id,kind,specifier,type_only,line,publication_id,publication_key,input_ordinal,negative_zero_fields) select r.id,r.organization_id,r.analysis_id,r.source_file_id,r.target_file_id,r.kind,r.specifier,r.type_only,r.line,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields from jsonb_populate_record(null::public.edges,jsonb_build_object('negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='edges';
   elsif t='routes' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','file_id','method','path','line','input_ordinal','negative_zero_fields']::text[])) then raise sqlstate 'PW002' using message='unknown routes column'; end if;
     insert into public.routes(id,organization_id,analysis_id,file_id,method,path,line,publication_id,publication_key,input_ordinal,negative_zero_fields) select r.id,r.organization_id,r.analysis_id,r.file_id,r.method,r.path,r.line,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields from jsonb_populate_record(null::public.routes,jsonb_build_object('negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='routes';
   elsif t='manifests' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','path','dir','project','ecosystem','name','workspaces','scripts','problems','input_ordinal','negative_zero_fields']::text[])) then raise sqlstate 'PW002' using message='unknown manifests column'; end if;
     insert into public.manifests(id,organization_id,analysis_id,path,dir,project,ecosystem,name,workspaces,scripts,problems,publication_id,publication_key,input_ordinal,negative_zero_fields) select r.id,r.organization_id,r.analysis_id,r.path,r.dir,r.project,r.ecosystem,r.name,r.workspaces,r.scripts,r.problems,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields from jsonb_populate_record(null::public.manifests,jsonb_build_object('workspaces','[]'::jsonb,'scripts','[]'::jsonb,'problems','[]'::jsonb,'negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='manifests';
   elsif t='dependencies' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','manifest_path','dir','name','version','kind','imported_by','input_ordinal','negative_zero_fields']::text[])) then raise sqlstate 'PW002' using message='unknown dependencies column'; end if;
     insert into public.dependencies(id,organization_id,analysis_id,manifest_path,dir,name,version,kind,imported_by,publication_id,publication_key,input_ordinal,negative_zero_fields) select r.id,r.organization_id,r.analysis_id,r.manifest_path,r.dir,r.name,r.version,r.kind,r.imported_by,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields from jsonb_populate_record(null::public.dependencies,jsonb_build_object('imported_by',0,'negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='dependencies';
   elsif t='symbols' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','file_id','name','kind','line','exported','end_line','export_kind','parameters','return_type','signature','documentation','input_ordinal','negative_zero_fields','present_fields']::text[])) then raise sqlstate 'PW002' using message='unknown symbols column'; end if;
     insert into public.symbols(id,organization_id,analysis_id,file_id,name,kind,line,exported,end_line,export_kind,parameters,return_type,signature,documentation,publication_id,publication_key,input_ordinal,negative_zero_fields,present_fields) select r.id,r.organization_id,r.analysis_id,r.file_id,r.name,r.kind,r.line,r.exported,r.end_line,r.export_kind,r.parameters,r.return_type,r.signature,r.documentation,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields,r.present_fields from jsonb_populate_record(null::public.symbols,jsonb_build_object('negative_zero_fields','{}'::text[],'present_fields','{}'::text[])||data||owner_data) r;
     col:='symbols';
   elsif t='config_references' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','file_path','variable','line','kind','detail','input_ordinal','negative_zero_fields','detail_present','file_reference_path']::text[])) then raise sqlstate 'PW002' using message='unknown config_references column'; end if;
     insert into public.config_references(id,organization_id,analysis_id,file_path,variable,line,kind,detail,publication_id,publication_key,input_ordinal,negative_zero_fields,detail_present,file_reference_path) select r.id,r.organization_id,r.analysis_id,r.file_path,r.variable,r.line,r.kind,r.detail,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields,r.detail_present,r.file_reference_path from jsonb_populate_record(null::public.config_references,jsonb_build_object('negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='configReferences';
   elsif t='entry_points' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','path','kind','source','manifest_path','detail','resolved','unresolved_reason','via','input_ordinal','negative_zero_fields','present_fields','resolved_file_path','managed_manifest_path']::text[])) then raise sqlstate 'PW002' using message='unknown entry_points column'; end if;
     insert into public.entry_points(id,organization_id,analysis_id,path,kind,source,manifest_path,detail,resolved,unresolved_reason,via,publication_id,publication_key,input_ordinal,negative_zero_fields,present_fields,resolved_file_path,managed_manifest_path) select r.id,r.organization_id,r.analysis_id,r.path,r.kind,r.source,r.manifest_path,r.detail,r.resolved,r.unresolved_reason,r.via,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields,r.present_fields,r.resolved_file_path,r.managed_manifest_path from jsonb_populate_record(null::public.entry_points,jsonb_build_object('via','[]'::jsonb,'negative_zero_fields','{}'::text[],'present_fields','{}'::text[])||data||owner_data) r;
     col:='entryPoints';
   elsif t='files' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','path','skip_reason','skip_detail','module','lines','bytes','hash','fan_in','fan_out','reached_by','exports','content_status','input_ordinal','negative_zero_fields']::text[])) then raise sqlstate 'PW002' using message='unknown files column'; end if;
     insert into public.files(id,organization_id,analysis_id,path,skip_reason,skip_detail,module,lines,bytes,hash,fan_in,fan_out,reached_by,exports,content_status,publication_id,publication_key,input_ordinal,negative_zero_fields) select r.id,r.organization_id,r.analysis_id,r.path,r.skip_reason,r.skip_detail,r.module,r.lines,r.bytes,r.hash,r.fan_in,r.fan_out,r.reached_by,r.exports,r.content_status,r.publication_id,r.publication_key,r.input_ordinal,r.negative_zero_fields from jsonb_populate_record(null::public.files,jsonb_build_object('content_status','legacy_unclassified'::text,'negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='files';
   elsif t='semantic_sources' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','path','sha256','bytes','generated','negative_zero_fields','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_sources column'; end if;
     insert into public.semantic_sources(organization_id,analysis_id,publication_id,id,path,sha256,bytes,generated,negative_zero_fields,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.id,r.path,r.sha256,r.bytes,r.generated,r.negative_zero_fields,r.input_ordinal from jsonb_populate_record(null::public.semantic_sources,jsonb_build_object('negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='sources';
   elsif t='semantic_contexts' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['id','repository_key_j','revision_j','language','analyzer_name_j','analyzer_version_j','fact_rules_version_j','toolchain_name_j','toolchain_version_j','language_version_j','target_os_j','target_architecture_j','input_manifest_hash','dependency_resolution_hash','workspace_selection_hash','environment_fingerprint','tests','generated_policy','options_m','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_contexts column'; end if;
     insert into public.semantic_contexts(organization_id,analysis_id,publication_id,id,repository_key_j,revision_j,language,analyzer_name_j,analyzer_version_j,fact_rules_version_j,toolchain_name_j,toolchain_version_j,language_version_j,target_os_j,target_architecture_j,input_manifest_hash,dependency_resolution_hash,workspace_selection_hash,environment_fingerprint,tests,generated_policy,options_m,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.id,r.repository_key_j,r.revision_j,r.language,r.analyzer_name_j,r.analyzer_version_j,r.fact_rules_version_j,r.toolchain_name_j,r.toolchain_version_j,r.language_version_j,r.target_os_j,r.target_architecture_j,r.input_manifest_hash,r.dependency_resolution_hash,r.workspace_selection_hash,r.environment_fingerprint,r.tests,r.generated_policy,r.options_m,r.input_ordinal from jsonb_populate_record(null::public.semantic_contexts,jsonb_build_object()||data||owner_data) r;
     col:='contexts';
   elsif t='semantic_containers' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','id','kind','name_j','native_key_j','parent_id','declaration_id','origin_kind','coordinate_j','version_j','fingerprint','details_m','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_containers column'; end if;
     insert into public.semantic_containers(organization_id,analysis_id,publication_id,context_id,id,kind,name_j,native_key_j,parent_id,declaration_id,origin_kind,coordinate_j,version_j,fingerprint,details_m,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.id,r.kind,r.name_j,r.native_key_j,r.parent_id,r.declaration_id,r.origin_kind,r.coordinate_j,r.version_j,r.fingerprint,r.details_m,r.input_ordinal from jsonb_populate_record(null::public.semantic_containers,jsonb_build_object()||data||owner_data) r;
     col:='containers';
   elsif t='semantic_container_roots' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','container_id','ordinal','path']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_container_roots column'; end if;
     insert into public.semantic_container_roots(organization_id,analysis_id,publication_id,context_id,container_id,ordinal,path) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.container_id,r.ordinal,r.path from jsonb_populate_record(null::public.semantic_container_roots,jsonb_build_object()||data||owner_data) r;
     col:='roots';
   elsif t='semantic_memberships' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','source_id','container_id','role','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_memberships column'; end if;
     insert into public.semantic_memberships(organization_id,analysis_id,publication_id,context_id,source_id,container_id,role,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.source_id,r.container_id,r.role,r.input_ordinal from jsonb_populate_record(null::public.semantic_memberships,jsonb_build_object()||data||owner_data) r;
     col:='memberships';
   elsif t='semantic_spans' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['span_no','source_id','start_byte','end_byte','start_line','end_line','start_column','end_column','negative_zero_fields','start_negative_zero_fields','end_negative_zero_fields']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_spans column'; end if;
     insert into public.semantic_spans(organization_id,analysis_id,publication_id,span_no,source_id,start_byte,end_byte,start_line,end_line,start_column,end_column,negative_zero_fields,start_negative_zero_fields,end_negative_zero_fields) select r.organization_id,r.analysis_id,r.publication_id,r.span_no,r.source_id,r.start_byte,r.end_byte,r.start_line,r.end_line,r.start_column,r.end_column,r.negative_zero_fields,r.start_negative_zero_fields,r.end_negative_zero_fields from jsonb_populate_record(null::public.semantic_spans,jsonb_build_object('negative_zero_fields','{}'::text[],'start_negative_zero_fields','{}'::text[],'end_negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='spans';
   elsif t='semantic_declarations' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','id','container_id','owner_id','kind','name_j','exported','visibility','origin_kind','external_native_key_j','synthetic_rule_j','type_use_no','documentation_j','details_m','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_declarations column'; end if;
     insert into public.semantic_declarations(organization_id,analysis_id,publication_id,context_id,id,container_id,owner_id,kind,name_j,exported,visibility,origin_kind,external_native_key_j,synthetic_rule_j,type_use_no,documentation_j,details_m,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.id,r.container_id,r.owner_id,r.kind,r.name_j,r.exported,r.visibility,r.origin_kind,r.external_native_key_j,r.synthetic_rule_j,r.type_use_no,r.documentation_j,r.details_m,r.input_ordinal from jsonb_populate_record(null::public.semantic_declarations,jsonb_build_object()||data||owner_data) r;
     col:='declarations';
   elsif t='semantic_declaration_sites' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','declaration_id','ordinal','extent_span_no','name_span_no','role']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_declaration_sites column'; end if;
     insert into public.semantic_declaration_sites(organization_id,analysis_id,publication_id,context_id,declaration_id,ordinal,extent_span_no,name_span_no,role) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.declaration_id,r.ordinal,r.extent_span_no,r.name_span_no,r.role from jsonb_populate_record(null::public.semantic_declaration_sites,jsonb_build_object()||data||owner_data) r;
     col:='sites';
   elsif t='semantic_synthetic_bases' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','declaration_id','basis_id','ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_synthetic_bases column'; end if;
     insert into public.semantic_synthetic_bases(organization_id,analysis_id,publication_id,context_id,declaration_id,basis_id,ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.declaration_id,r.basis_id,r.ordinal from jsonb_populate_record(null::public.semantic_synthetic_bases,jsonb_build_object()||data||owner_data) r;
     col:='syntheticBases';
   elsif t='semantic_type_uses' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','type_use_no','text_j','origin','span_no','key_present','key_j','details_m']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_type_uses column'; end if;
     insert into public.semantic_type_uses(organization_id,analysis_id,publication_id,context_id,type_use_no,text_j,origin,span_no,key_present,key_j,details_m) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.type_use_no,r.text_j,r.origin,r.span_no,r.key_present,r.key_j,r.details_m from jsonb_populate_record(null::public.semantic_type_uses,jsonb_build_object()||data||owner_data) r;
     col:='typeUses';
   elsif t='semantic_resolutions' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','resolution_no','status','reason_j','candidates_complete']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_resolutions column'; end if;
     insert into public.semantic_resolutions(organization_id,analysis_id,publication_id,context_id,resolution_no,status,reason_j,candidates_complete) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.resolution_no,r.status,r.reason_j,r.candidates_complete from jsonb_populate_record(null::public.semantic_resolutions,jsonb_build_object()||data||owner_data) r;
     col:='resolutions';
   elsif t='semantic_resolution_targets' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','resolution_no','declaration_id','ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_resolution_targets column'; end if;
     insert into public.semantic_resolution_targets(organization_id,analysis_id,publication_id,context_id,resolution_no,declaration_id,ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.resolution_no,r.declaration_id,r.ordinal from jsonb_populate_record(null::public.semantic_resolution_targets,jsonb_build_object()||data||owner_data) r;
     col:='resolutionTargets';
   elsif t='semantic_type_names' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','type_use_no','ordinal','spelling_j','resolution_no']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_type_names column'; end if;
     insert into public.semantic_type_names(organization_id,analysis_id,publication_id,context_id,type_use_no,ordinal,spelling_j,resolution_no) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.type_use_no,r.ordinal,r.spelling_j,r.resolution_no from jsonb_populate_record(null::public.semantic_type_names,jsonb_build_object()||data||owner_data) r;
     col:='typeNames';
   elsif t='semantic_signatures' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','id','declaration_id','ordinal','span_no','receiver_mode','receiver_parameter_id','receiver_parameter_kind','receiver_type_use_no']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_signatures column'; end if;
     insert into public.semantic_signatures(organization_id,analysis_id,publication_id,context_id,id,declaration_id,ordinal,span_no,receiver_mode,receiver_parameter_id,receiver_parameter_kind,receiver_type_use_no) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.id,r.declaration_id,r.ordinal,r.span_no,r.receiver_mode,r.receiver_parameter_id,r.receiver_parameter_kind,r.receiver_type_use_no from jsonb_populate_record(null::public.semantic_signatures,jsonb_build_object('receiver_parameter_kind','parameter'::text)||data||owner_data) r;
     col:='signatures';
   elsif t='semantic_signature_parameters' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','signature_id','owner_declaration_id','list_kind','ordinal','declaration_id','declaration_kind']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_signature_parameters column'; end if;
     insert into public.semantic_signature_parameters(organization_id,analysis_id,publication_id,context_id,signature_id,owner_declaration_id,list_kind,ordinal,declaration_id,declaration_kind) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.signature_id,r.owner_declaration_id,r.list_kind,r.ordinal,r.declaration_id,r.declaration_kind from jsonb_populate_record(null::public.semantic_signature_parameters,jsonb_build_object()||data||owner_data) r;
     col:='signatureParameters';
   elsif t='semantic_signature_returns' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','signature_id','ordinal','owner_declaration_id','declaration_id','declaration_kind','type_use_no']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_signature_returns column'; end if;
     insert into public.semantic_signature_returns(organization_id,analysis_id,publication_id,context_id,signature_id,ordinal,owner_declaration_id,declaration_id,declaration_kind,type_use_no) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.signature_id,r.ordinal,r.owner_declaration_id,r.declaration_id,r.declaration_kind,r.type_use_no from jsonb_populate_record(null::public.semantic_signature_returns,jsonb_build_object()||data||owner_data) r;
     col:='signatureReturns';
   elsif t='semantic_evidence' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','evidence_no','kind','rule_j']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_evidence column'; end if;
     insert into public.semantic_evidence(organization_id,analysis_id,publication_id,context_id,evidence_no,kind,rule_j) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.evidence_no,r.kind,r.rule_j from jsonb_populate_record(null::public.semantic_evidence,jsonb_build_object()||data||owner_data) r;
     col:='evidence';
   elsif t='semantic_evidence_spans' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','evidence_no','ordinal','span_no']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_evidence_spans column'; end if;
     insert into public.semantic_evidence_spans(organization_id,analysis_id,publication_id,context_id,evidence_no,ordinal,span_no) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.evidence_no,r.ordinal,r.span_no from jsonb_populate_record(null::public.semantic_evidence_spans,jsonb_build_object()||data||owner_data) r;
     col:='evidenceSpans';
   elsif t='semantic_evidence_premises' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','evidence_no','ordinal','container_id','declaration_id','occurrence_id','relation_id']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_evidence_premises column'; end if;
     insert into public.semantic_evidence_premises(organization_id,analysis_id,publication_id,context_id,evidence_no,ordinal,container_id,declaration_id,occurrence_id,relation_id) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.evidence_no,r.ordinal,r.container_id,r.declaration_id,r.occurrence_id,r.relation_id from jsonb_populate_record(null::public.semantic_evidence_premises,jsonb_build_object()||data||owner_data) r;
     col:='evidencePremises';
   elsif t='semantic_occurrences' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','id','kind','span_no','enclosing_declaration_id','evidence_no','role','spelling_j','resolution_no','callee_span_no','callee_reference_id','callee_reference_kind','form','dispatch','static_resolution_no','static_target_id','selected_signature_id','runtime_status','runtime_reason_j','runtime_exhaustive','runtime_evidence_no','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_occurrences column'; end if;
     insert into public.semantic_occurrences(organization_id,analysis_id,publication_id,context_id,id,kind,span_no,enclosing_declaration_id,evidence_no,role,spelling_j,resolution_no,callee_span_no,callee_reference_id,callee_reference_kind,form,dispatch,static_resolution_no,static_target_id,selected_signature_id,runtime_status,runtime_reason_j,runtime_exhaustive,runtime_evidence_no,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.id,r.kind,r.span_no,r.enclosing_declaration_id,r.evidence_no,r.role,r.spelling_j,r.resolution_no,r.callee_span_no,r.callee_reference_id,r.callee_reference_kind,r.form,r.dispatch,r.static_resolution_no,r.static_target_id,r.selected_signature_id,r.runtime_status,r.runtime_reason_j,r.runtime_exhaustive,r.runtime_evidence_no,r.input_ordinal from jsonb_populate_record(null::public.semantic_occurrences,jsonb_build_object('callee_reference_kind','reference'::text)||data||owner_data) r;
     col:='occurrences';
   elsif t='semantic_occurrence_type_arguments' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','occurrence_id','occurrence_kind','ordinal','type_use_no']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_occurrence_type_arguments column'; end if;
     insert into public.semantic_occurrence_type_arguments(organization_id,analysis_id,publication_id,context_id,occurrence_id,occurrence_kind,ordinal,type_use_no) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.occurrence_id,r.occurrence_kind,r.ordinal,r.type_use_no from jsonb_populate_record(null::public.semantic_occurrence_type_arguments,jsonb_build_object('occurrence_kind','call'::text)||data||owner_data) r;
     col:='typeArguments';
   elsif t='semantic_occurrence_targets' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','occurrence_id','occurrence_kind','declaration_id','ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_occurrence_targets column'; end if;
     insert into public.semantic_occurrence_targets(organization_id,analysis_id,publication_id,context_id,occurrence_id,occurrence_kind,declaration_id,ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.occurrence_id,r.occurrence_kind,r.declaration_id,r.ordinal from jsonb_populate_record(null::public.semantic_occurrence_targets,jsonb_build_object('occurrence_kind','call'::text)||data||owner_data) r;
     col:='occurrenceTargets';
   elsif t='semantic_relations' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','id','kind','from_container_id','to_container_id','from_declaration_id','to_declaration_id','from_kind','to_kind','span_no','subject_type_use_no','mode','evidence_no','details_m','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_relations column'; end if;
     insert into public.semantic_relations(organization_id,analysis_id,publication_id,context_id,id,kind,from_container_id,to_container_id,from_declaration_id,to_declaration_id,from_kind,to_kind,span_no,subject_type_use_no,mode,evidence_no,details_m,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.id,r.kind,r.from_container_id,r.to_container_id,r.from_declaration_id,r.to_declaration_id,r.from_kind,r.to_kind,r.span_no,r.subject_type_use_no,r.mode,r.evidence_no,r.details_m,r.input_ordinal from jsonb_populate_record(null::public.semantic_relations,jsonb_build_object()||data||owner_data) r;
     col:='relations';
   elsif t='semantic_assessments' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','unit_key','container_id','semantics','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_assessments column'; end if;
     insert into public.semantic_assessments(organization_id,analysis_id,publication_id,context_id,unit_key,container_id,semantics,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.unit_key,r.container_id,r.semantics,r.input_ordinal from jsonb_populate_record(null::public.semantic_assessments,jsonb_build_object()||data||owner_data) r;
     col:='assessments';
   elsif t='semantic_assessment_files' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','unit_key','source_id','ordinal','selection','syntax','reason_j']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_assessment_files column'; end if;
     insert into public.semantic_assessment_files(organization_id,analysis_id,publication_id,context_id,unit_key,source_id,ordinal,selection,syntax,reason_j) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.unit_key,r.source_id,r.ordinal,r.selection,r.syntax,r.reason_j from jsonb_populate_record(null::public.semantic_assessment_files,jsonb_build_object()||data||owner_data) r;
     col:='assessmentFiles';
   elsif t='semantic_assessment_capabilities' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','unit_key','capability','status','emitted','omitted','negative_zero_fields']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_assessment_capabilities column'; end if;
     insert into public.semantic_assessment_capabilities(organization_id,analysis_id,publication_id,context_id,unit_key,capability,status,emitted,omitted,negative_zero_fields) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.unit_key,r.capability,r.status,r.emitted,r.omitted,r.negative_zero_fields from jsonb_populate_record(null::public.semantic_assessment_capabilities,jsonb_build_object('negative_zero_fields','{}'::text[])||data||owner_data) r;
     col:='capabilities';
   elsif t='semantic_capability_reasons' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','unit_key','capability','ordinal','reason_j']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_capability_reasons column'; end if;
     insert into public.semantic_capability_reasons(organization_id,analysis_id,publication_id,context_id,unit_key,capability,ordinal,reason_j) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.unit_key,r.capability,r.ordinal,r.reason_j from jsonb_populate_record(null::public.semantic_capability_reasons,jsonb_build_object()||data||owner_data) r;
     col:='capabilityReasons';
   elsif t='semantic_diagnostics' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','id','phase','severity','code_j','message_j','span_no','input_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_diagnostics column'; end if;
     insert into public.semantic_diagnostics(organization_id,analysis_id,publication_id,context_id,id,phase,severity,code_j,message_j,span_no,input_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.id,r.phase,r.severity,r.code_j,r.message_j,r.span_no,r.input_ordinal from jsonb_populate_record(null::public.semantic_diagnostics,jsonb_build_object()||data||owner_data) r;
     col:='diagnostics';
   elsif t='semantic_assessment_diagnostics' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','unit_key','diagnostic_id','ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_assessment_diagnostics column'; end if;
     insert into public.semantic_assessment_diagnostics(organization_id,analysis_id,publication_id,context_id,unit_key,diagnostic_id,ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.unit_key,r.diagnostic_id,r.ordinal from jsonb_populate_record(null::public.semantic_assessment_diagnostics,jsonb_build_object()||data||owner_data) r;
     col:='assessmentDiagnostics';
   elsif t='semantic_incomplete_targets' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['context_id','occurrence_id']::text[])) then raise sqlstate 'PW002' using message='unknown semantic_incomplete_targets column'; end if;
     insert into public.semantic_incomplete_targets(organization_id,analysis_id,publication_id,context_id,occurrence_id) select r.organization_id,r.analysis_id,r.publication_id,r.context_id,r.occurrence_id from jsonb_populate_record(null::public.semantic_incomplete_targets,jsonb_build_object()||data||owner_data) r;
     col:='incompleteTargets';
   elsif t='analysis_compatibility_metadata' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['root_j','configs_json','env_declarations_json','layout_json','coverage_zero_markers_json','projects_json','coverage_json']::text[])) then raise sqlstate 'PW002' using message='unknown analysis_compatibility_metadata column'; end if;
     insert into public.analysis_compatibility_metadata(organization_id,analysis_id,publication_id,root_j,configs_json,env_declarations_json,layout_json,coverage_zero_markers_json,projects_json,coverage_json) select r.organization_id,r.analysis_id,r.publication_id,r.root_j,r.configs_json,r.env_declarations_json,r.layout_json,r.coverage_zero_markers_json,r.projects_json,r.coverage_json from jsonb_populate_record(null::public.analysis_compatibility_metadata,jsonb_build_object('coverage_zero_markers_json','{}'::text)||data||owner_data) r;
   elsif t='analysis_compatibility_symbol_extras' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['input_ordinal','is_public_api_present','is_public_api']::text[])) then raise sqlstate 'PW002' using message='unknown analysis_compatibility_symbol_extras column'; end if;
     insert into public.analysis_compatibility_symbol_extras(organization_id,analysis_id,publication_id,input_ordinal,is_public_api_present,is_public_api) select r.organization_id,r.analysis_id,r.publication_id,r.input_ordinal,r.is_public_api_present,r.is_public_api from jsonb_populate_record(null::public.analysis_compatibility_symbol_extras,jsonb_build_object()||data||owner_data) r;
   elsif t='analysis_compatibility_dependency_extras' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['input_ordinal','project_j']::text[])) then raise sqlstate 'PW002' using message='unknown analysis_compatibility_dependency_extras column'; end if;
     insert into public.analysis_compatibility_dependency_extras(organization_id,analysis_id,publication_id,input_ordinal,project_j) select r.organization_id,r.analysis_id,r.publication_id,r.input_ordinal,r.project_j from jsonb_populate_record(null::public.analysis_compatibility_dependency_extras,jsonb_build_object()||data||owner_data) r;
   elsif t='analysis_compatibility_text_overrides' then
     if exists(select 1 from jsonb_object_keys(data) k where k <> all(array['collection','input_ordinal','field_path','value_j','files_ordinal','edges_ordinal','routes_ordinal','symbols_ordinal','manifests_ordinal','dependencies_ordinal','config_references_ordinal','entry_points_ordinal']::text[])) then raise sqlstate 'PW002' using message='unknown analysis_compatibility_text_overrides column'; end if;
     insert into public.analysis_compatibility_text_overrides(organization_id,analysis_id,publication_id,collection,input_ordinal,field_path,value_j,files_ordinal,edges_ordinal,routes_ordinal,symbols_ordinal,manifests_ordinal,dependencies_ordinal,config_references_ordinal,entry_points_ordinal) select r.organization_id,r.analysis_id,r.publication_id,r.collection,r.input_ordinal,r.field_path,r.value_j,r.files_ordinal,r.edges_ordinal,r.routes_ordinal,r.symbols_ordinal,r.manifests_ordinal,r.dependencies_ordinal,r.config_references_ordinal,r.entry_points_ordinal from jsonb_populate_record(null::public.analysis_compatibility_text_overrides,jsonb_build_object()||data||owner_data) r;
   else raise sqlstate 'PW002' using message='unknown writer table'; end if;
   if col is not null then counts:=jsonb_set(counts,array[col],to_jsonb(coalesce((counts->>col)::bigint,0)+1)); end if;
 end loop;
 if exists(select 1 from jsonb_each(counts) c where not exists(select 1 from public.analysis_publication_counts pc where pc.organization_id=p_organization_id and pc.analysis_id=p_analysis_id and pc.publication_id=p_publication_id and pc.collection=c.key and coalesce(pc.actual_count,0)+(c.value::text)::bigint<=pc.expected_count)) then raise sqlstate 'PW002' using message='chunk exceeds publication manifest'; end if;
 update public.analysis_publication_counts pc set actual_count=coalesce(pc.actual_count,0)+(counts->>pc.collection)::bigint where pc.organization_id=p_organization_id and pc.analysis_id=p_analysis_id and pc.publication_id=p_publication_id and counts ? pc.collection;
 set constraints all immediate;
 insert into public.analysis_publication_chunks(organization_id,analysis_id,publication_id,collection,chunk_no,payload_digest,row_count,byte_count) values(p_organization_id,p_analysis_id,p_publication_id,'files',p_chunk_no,p_digest,n,octet_length(p_payload));
 return jsonb_build_object('digest',p_digest,'rows',n,'bytes',octet_length(p_payload),'duplicate',false);
end $$;
revoke all on function public.write_analysis_publication_chunk(text,uuid,uuid,bigint,bigint,text,text) from public,anon,authenticated;
grant execute on function public.write_analysis_publication_chunk(text,uuid,uuid,bigint,bigint,text,text) to service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.files for each row execute function public.guard_managed_compatibility();
revoke truncate on public.files from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.edges for each row execute function public.guard_managed_compatibility();
revoke truncate on public.edges from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.symbols for each row execute function public.guard_managed_compatibility();
revoke truncate on public.symbols from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.routes for each row execute function public.guard_managed_compatibility();
revoke truncate on public.routes from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.file_roles for each row execute function public.guard_managed_compatibility();
revoke truncate on public.file_roles from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.manifests for each row execute function public.guard_managed_compatibility();
revoke truncate on public.manifests from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.dependencies for each row execute function public.guard_managed_compatibility();
revoke truncate on public.dependencies from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.config_references for each row execute function public.guard_managed_compatibility();
revoke truncate on public.config_references from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.entry_points for each row execute function public.guard_managed_compatibility();
revoke truncate on public.entry_points from public,anon,authenticated,service_role;
create trigger managed_publication_write_guard before insert or update or delete on public.analyses for each row execute function public.guard_managed_compatibility();
revoke truncate on public.analyses from public,anon,authenticated,service_role;
revoke insert,update,delete,truncate on public.semantic_sources from service_role;
revoke insert,update,delete,truncate on public.semantic_contexts from service_role;
revoke insert,update,delete,truncate on public.semantic_containers from service_role;
revoke insert,update,delete,truncate on public.semantic_container_roots from service_role;
revoke insert,update,delete,truncate on public.semantic_memberships from service_role;
revoke insert,update,delete,truncate on public.semantic_spans from service_role;
revoke insert,update,delete,truncate on public.semantic_declarations from service_role;
revoke insert,update,delete,truncate on public.semantic_declaration_sites from service_role;
revoke insert,update,delete,truncate on public.semantic_synthetic_bases from service_role;
revoke insert,update,delete,truncate on public.semantic_type_uses from service_role;
revoke insert,update,delete,truncate on public.semantic_resolutions from service_role;
revoke insert,update,delete,truncate on public.semantic_resolution_targets from service_role;
revoke insert,update,delete,truncate on public.semantic_type_names from service_role;
revoke insert,update,delete,truncate on public.semantic_signatures from service_role;
revoke insert,update,delete,truncate on public.semantic_signature_parameters from service_role;
revoke insert,update,delete,truncate on public.semantic_signature_returns from service_role;
revoke insert,update,delete,truncate on public.semantic_evidence from service_role;
revoke insert,update,delete,truncate on public.semantic_evidence_spans from service_role;
revoke insert,update,delete,truncate on public.semantic_evidence_premises from service_role;
revoke insert,update,delete,truncate on public.semantic_occurrences from service_role;
revoke insert,update,delete,truncate on public.semantic_occurrence_type_arguments from service_role;
revoke insert,update,delete,truncate on public.semantic_occurrence_targets from service_role;
revoke insert,update,delete,truncate on public.semantic_relations from service_role;
revoke insert,update,delete,truncate on public.semantic_assessments from service_role;
revoke insert,update,delete,truncate on public.semantic_assessment_files from service_role;
revoke insert,update,delete,truncate on public.semantic_assessment_capabilities from service_role;
revoke insert,update,delete,truncate on public.semantic_capability_reasons from service_role;
revoke insert,update,delete,truncate on public.semantic_diagnostics from service_role;
revoke insert,update,delete,truncate on public.semantic_assessment_diagnostics from service_role;
revoke insert,update,delete,truncate on public.semantic_incomplete_targets from service_role;
revoke insert,update,delete,truncate on public.analysis_compatibility_metadata from service_role;
revoke insert,update,delete,truncate on public.analysis_compatibility_symbol_extras from service_role;
revoke insert,update,delete,truncate on public.analysis_compatibility_dependency_extras from service_role;
revoke insert,update,delete,truncate on public.analysis_compatibility_text_overrides from service_role;
revoke insert,update,delete,truncate on public.analysis_publications from service_role;
revoke insert,update,delete,truncate on public.analysis_publication_chunks from service_role;
revoke insert,update,delete,truncate on public.analysis_publication_counts from service_role;
