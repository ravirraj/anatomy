-- Nullable publication ownership preserves old writers/rows. publication_key is
-- a checked NULL-safe discriminator, not a semantic ID. Its constant default
-- preserves unmanaged inserts without historical UPDATE/backfill statements.
alter table public.files
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint files_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint files_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint files_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index files_publication_ordinal_idx on public.files(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index files_publication_idx on public.files(organization_id,analysis_id,publication_id);
alter table public.edges
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint edges_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint edges_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint edges_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index edges_publication_ordinal_idx on public.edges(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index edges_publication_idx on public.edges(organization_id,analysis_id,publication_id);
alter table public.symbols
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint symbols_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint symbols_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint symbols_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index symbols_publication_ordinal_idx on public.symbols(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index symbols_publication_idx on public.symbols(organization_id,analysis_id,publication_id);
alter table public.routes
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint routes_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint routes_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint routes_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index routes_publication_ordinal_idx on public.routes(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index routes_publication_idx on public.routes(organization_id,analysis_id,publication_id);
alter table public.manifests
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint manifests_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint manifests_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint manifests_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index manifests_publication_ordinal_idx on public.manifests(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index manifests_publication_idx on public.manifests(organization_id,analysis_id,publication_id);
alter table public.dependencies
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint dependencies_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint dependencies_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint dependencies_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index dependencies_publication_ordinal_idx on public.dependencies(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index dependencies_publication_idx on public.dependencies(organization_id,analysis_id,publication_id);
alter table public.config_references
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint config_references_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint config_references_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint config_references_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index config_references_publication_ordinal_idx on public.config_references(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index config_references_publication_idx on public.config_references(organization_id,analysis_id,publication_id);
alter table public.entry_points
 add column publication_id uuid,
 add column publication_key uuid not null default '00000000-0000-0000-0000-000000000000'::uuid,
 add column input_ordinal bigint check(input_ordinal between 0 and 9007199254740991),
 add column negative_zero_fields text[] not null default '{}',
 add constraint entry_points_publication_key_check check(publication_key=coalesce(publication_id,'00000000-0000-0000-0000-000000000000'::uuid)),
 add constraint entry_points_publication_ordinal_check check(publication_id is null or input_ordinal is not null),
 add constraint entry_points_publication_fk foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade;
create unique index entry_points_publication_ordinal_idx on public.entry_points(organization_id,analysis_id,publication_id,input_ordinal) where publication_id is not null;
create index entry_points_publication_idx on public.entry_points(organization_id,analysis_id,publication_id);

-- Change dependencies first: their old FK requires the old global manifest key.
alter table public.dependencies drop constraint dependencies_analysis_id_manifest_path_fkey;
alter table public.files drop constraint files_analysis_id_path_key;
alter table public.manifests drop constraint manifests_analysis_id_path_key;
create unique index files_legacy_path_idx on public.files(analysis_id,path) where publication_id is null;
create unique index files_managed_path_idx on public.files(analysis_id,publication_id,path) where publication_id is not null;
create unique index manifests_legacy_path_idx on public.manifests(analysis_id,path) where publication_id is null;
create unique index manifests_managed_path_idx on public.manifests(analysis_id,publication_id,path) where publication_id is not null;
alter table public.files add constraint files_publication_identity unique(id,organization_id,analysis_id,publication_key);
alter table public.manifests add constraint manifests_publication_path unique(analysis_id,organization_id,publication_key,path);
alter table public.dependencies add constraint dependencies_scoped_manifest_fk
 foreign key(analysis_id,organization_id,publication_key,manifest_path)
 references public.manifests(analysis_id,organization_id,publication_key,path) on delete cascade not valid;
create index dependencies_scoped_manifest_idx on public.dependencies(analysis_id,organization_id,publication_key,manifest_path);
-- NULL-safe key closes both managed->legacy and legacy->managed references.
alter table public.edges add constraint edges_source_file_id_publication_fk foreign key(source_file_id,organization_id,analysis_id,publication_key) references public.files(id,organization_id,analysis_id,publication_key) on delete cascade not valid;
alter table public.edges add constraint edges_target_file_id_publication_fk foreign key(target_file_id,organization_id,analysis_id,publication_key) references public.files(id,organization_id,analysis_id,publication_key) on delete cascade not valid;
alter table public.symbols add constraint symbols_file_id_publication_fk foreign key(file_id,organization_id,analysis_id,publication_key) references public.files(id,organization_id,analysis_id,publication_key) on delete cascade not valid;
alter table public.routes add constraint routes_file_id_publication_fk foreign key(file_id,organization_id,analysis_id,publication_key) references public.files(id,organization_id,analysis_id,publication_key) on delete cascade not valid;
-- Existing edge/route uniqueness is already scoped by globally unique file IDs;
-- retain it, and add explicit publication keys for review/query equivalence.
alter table public.edges add constraint edges_publication_unique unique(analysis_id,publication_key,source_file_id,target_file_id,kind);
alter table public.routes add constraint routes_publication_unique unique(analysis_id,publication_key,file_id,method,path);
-- file_roles has one sole parent and UNIQUE(file_id). Its ownership/publication
-- is derived from that file; no nullable analysis/publication backfill is needed.
alter table public.files add constraint files_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array['lines','bytes','fanIn','fanOut']::text[],array_remove(array[case when lines=0 then 'lines' end,case when bytes=0 then 'bytes' end,case when fan_in=0 then 'fanIn' end,case when fan_out=0 then 'fanOut' end]::text[],null)));
alter table public.edges add constraint edges_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array['line']::text[],array_remove(array[case when line=0 then 'line' end]::text[],null)));
alter table public.symbols add constraint symbols_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array['line','endLine']::text[],array_remove(array[case when line=0 then 'line' end,case when end_line=0 then 'endLine' end]::text[],null)));
alter table public.routes add constraint routes_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array['line']::text[],array_remove(array[case when line=0 then 'line' end]::text[],null)));
alter table public.manifests add constraint manifests_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array[]::text[],array_remove(array[]::text[],null)));
alter table public.dependencies add constraint dependencies_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array['importedBy']::text[],array_remove(array[case when imported_by=0 then 'importedBy' end]::text[],null)));
alter table public.config_references add constraint config_references_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array['line']::text[],array_remove(array[case when line=0 then 'line' end]::text[],null)));
alter table public.entry_points add constraint entry_points_zero_markers_check check(public.semantic_zero_markers(negative_zero_fields,array[]::text[],array_remove(array[]::text[],null)));

-- Supplements store only lost fields/structure, never a second full ParseResult.
create table public.analysis_compatibility_metadata (
 organization_id text not null,analysis_id uuid not null,publication_id uuid not null,
 root_j text not null check(public.semantic_json_text(root_j,'string')),
 configs_json text not null check(public.semantic_json_text(configs_json,'array')),
 env_declarations_json text not null check(public.semantic_json_text(env_declarations_json,'array')),
 layout_json text not null check(public.semantic_json_text(layout_json,'object')),
 coverage_zero_markers_json text not null default '{}' check(public.semantic_json_text(coverage_zero_markers_json,'object')),
 primary key(organization_id,analysis_id,publication_id),
 foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade
);
create table public.analysis_compatibility_symbol_extras (
 organization_id text not null,analysis_id uuid not null,publication_id uuid not null,
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 is_public_api_present boolean not null,is_public_api boolean,
 check(is_public_api_present=(is_public_api is not null)),
 primary key(organization_id,analysis_id,publication_id,input_ordinal),
 foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade
);
create table public.analysis_compatibility_dependency_extras (
 organization_id text not null,analysis_id uuid not null,publication_id uuid not null,
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 project_j text not null check(public.semantic_json_text(project_j,'string')),
 primary key(organization_id,analysis_id,publication_id,input_ordinal),
 foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade
);
-- Non-partial key permits a real FK from supplement to its compatibility row.
alter table public.symbols add constraint symbols_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
alter table public.analysis_compatibility_symbol_extras add foreign key(organization_id,analysis_id,publication_id,input_ordinal) references public.symbols(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade;
-- Non-partial key permits a real FK from supplement to its compatibility row.
alter table public.dependencies add constraint dependencies_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
alter table public.analysis_compatibility_dependency_extras add foreign key(organization_id,analysis_id,publication_id,input_ordinal) references public.dependencies(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade;
-- Presence masks only list approved optional DTO fields; NULL SQL values alone
-- cannot distinguish absent from explicitly empty arrays. Layout stores order.
alter table public.symbols add column present_fields text[] not null default '{}', add constraint symbols_presence_check check(present_fields <@ array['endLine','exportKind','parameters','returnType','signature','documentation']::text[]);
alter table public.config_references add column detail_present boolean;
alter table public.entry_points add column present_fields text[] not null default '{}', add constraint entries_presence_check check(present_fields <@ array['detail','unresolvedReason','via']::text[]);
-- Masks are mandatory and consistent only for managed records: historical
-- nullable enrichments are neither rewritten nor retroactively reinterpreted.
alter table public.symbols add constraint symbols_managed_presence_check check(publication_id is null or (
 ('endLine'=any(present_fields))=(end_line is not null) and
 ('exportKind'=any(present_fields))=(export_kind is not null) and
 ('parameters'=any(present_fields))=(parameters is not null) and
 ('returnType'=any(present_fields))=(return_type is not null) and
 ('signature'=any(present_fields))=(signature is not null) and
 ('documentation'=any(present_fields))=(documentation is not null)));
alter table public.config_references add constraint config_managed_presence_check check(publication_id is null or (detail_present is not null and detail_present=(detail is not null)));
alter table public.entry_points add constraint entry_managed_presence_check check(publication_id is null or (
 ('detail'=any(present_fields))=(detail is not null) and
 ('unresolvedReason'=any(present_fields))=(unresolved_reason is not null) and
 ('via'=any(present_fields) or via='[]'::jsonb)));
alter table public.files add constraint managed_parsed_exports_check check(publication_id is null or skip_reason is not null or exports is not null);

-- Guarded path FKs: templates and unresolved entries legitimately lack a file.
alter table public.files add constraint files_scoped_path unique(organization_id,analysis_id,publication_key,path);
alter table public.config_references add column file_reference_path text,
 add constraint config_managed_file_check check(publication_id is null or
 ((kind='env-example' and file_reference_path is null) or
 (kind<>'env-example' and file_reference_path is not null and file_reference_path=file_path))),
 add foreign key(organization_id,analysis_id,publication_key,file_reference_path)
 references public.files(organization_id,analysis_id,publication_key,path) on delete cascade;
alter table public.entry_points add column resolved_file_path text,add column managed_manifest_path text,
 add constraint entry_managed_file_check check(publication_id is null or
 ((not resolved and resolved_file_path is null) or (resolved and resolved_file_path is not null and resolved_file_path=path))),
 add constraint entry_managed_manifest_check check(publication_id is null or
 ((manifest_path is null and managed_manifest_path is null) or (manifest_path is not null and managed_manifest_path is not null and managed_manifest_path=manifest_path))),
 add foreign key(organization_id,analysis_id,publication_key,resolved_file_path)
 references public.files(organization_id,analysis_id,publication_key,path) on delete cascade,
 add foreign key(analysis_id,organization_id,publication_key,managed_manifest_path)
 references public.manifests(analysis_id,organization_id,publication_key,path) on delete cascade;

-- Lossless J residuals for native legacy text/JSON-array leaf values. Never a
-- full row/document: paths are allowlisted, and eight typed ordinal FKs retain
-- parent ownership. Future lowering/reading must explicitly use these leaves;
-- existing legacy columns and their readers are not silently re-encoded.
alter table public.files add constraint files_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
alter table public.edges add constraint edges_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
alter table public.routes add constraint routes_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
alter table public.manifests add constraint manifests_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
alter table public.config_references add constraint config_references_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
alter table public.entry_points add constraint entry_points_ordinal_identity unique(organization_id,analysis_id,publication_id,input_ordinal);
create table public.analysis_compatibility_text_overrides (
 organization_id text not null,analysis_id uuid not null,publication_id uuid not null,
 collection text not null check(collection in ('files','edges','routes','symbols','manifests','dependencies','configReferences','entryPoints')),
 input_ordinal bigint not null check(input_ordinal between 0 and 9007199254740991),
 field_path text not null,value_j text not null check(public.semantic_json_text(value_j,'string')),
 files_ordinal bigint,edges_ordinal bigint,routes_ordinal bigint,symbols_ordinal bigint,
 manifests_ordinal bigint,dependencies_ordinal bigint,config_references_ordinal bigint,entry_points_ordinal bigint,
 primary key(organization_id,analysis_id,publication_id,collection,input_ordinal,field_path),
 foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade,
 check(num_nonnulls(files_ordinal,edges_ordinal,routes_ordinal,symbols_ordinal,manifests_ordinal,dependencies_ordinal,config_references_ordinal,entry_points_ordinal)=1),
 check((collection='files' and files_ordinal is not null and files_ordinal=input_ordinal and field_path ~ '^(module|reachedBy|exports/[0-9]+)$') or
 (collection='edges' and edges_ordinal is not null and edges_ordinal=input_ordinal and field_path='specifier') or
 (collection='routes' and routes_ordinal is not null and routes_ordinal=input_ordinal and field_path='pattern') or
 (collection='symbols' and symbols_ordinal is not null and symbols_ordinal=input_ordinal and field_path ~ '^(name|returnType|signature|documentation|parameters/[0-9]+/(name|type))$') or
 (collection='manifests' and manifests_ordinal is not null and manifests_ordinal=input_ordinal and field_path ~ '^(name|workspaces/[0-9]+|problems/[0-9]+|scripts/[0-9]+/(name|command))$') or
 (collection='dependencies' and dependencies_ordinal is not null and dependencies_ordinal=input_ordinal and field_path ~ '^(name|version|dir)$') or
 (collection='configReferences' and config_references_ordinal is not null and config_references_ordinal=input_ordinal and field_path ~ '^(variable|detail)$') or
 (collection='entryPoints' and entry_points_ordinal is not null and entry_points_ordinal=input_ordinal and field_path ~ '^(source|detail|via/[0-9]+)$')),
 foreign key(organization_id,analysis_id,publication_id,files_ordinal) references public.files(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade,
 foreign key(organization_id,analysis_id,publication_id,edges_ordinal) references public.edges(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade,
 foreign key(organization_id,analysis_id,publication_id,routes_ordinal) references public.routes(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade,
 foreign key(organization_id,analysis_id,publication_id,symbols_ordinal) references public.symbols(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade,
 foreign key(organization_id,analysis_id,publication_id,manifests_ordinal) references public.manifests(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade,
 foreign key(organization_id,analysis_id,publication_id,dependencies_ordinal) references public.dependencies(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade,
 foreign key(organization_id,analysis_id,publication_id,config_references_ordinal) references public.config_references(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade,
 foreign key(organization_id,analysis_id,publication_id,entry_points_ordinal) references public.entry_points(organization_id,analysis_id,publication_id,input_ordinal) on delete cascade
);
