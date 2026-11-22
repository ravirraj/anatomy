-- RLS only: this does not implement attempt fencing or real publication sealing.
create function public.analysis_publication_visible(p_organization_id text,p_analysis_id uuid,p_publication_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select p_organization_id = coalesce((select auth.jwt())->'o'->>'id',(select auth.jwt())->>'org_id')
 and exists (select 1 from public.analyses a
 where a.organization_id=p_organization_id and a.id=p_analysis_id
 and ((p_publication_id is null and a.active_publication_id is null)
 or (p_publication_id is not null and a.active_publication_id=p_publication_id and a.status='complete'
 and exists(select 1 from public.analysis_publications p where p.organization_id=p_organization_id
 and p.analysis_id=p_analysis_id and p.publication_id=p_publication_id and p.state='sealed'))))
$$;
revoke all on function public.analysis_publication_visible(text,uuid,uuid) from public,anon;
grant execute on function public.analysis_publication_visible(text,uuid,uuid) to authenticated,service_role;

alter table public.analysis_publications enable row level security;
revoke all on public.analysis_publications from public,anon,authenticated;
grant select,insert,update,delete on public.analysis_publications to service_role;
create policy service_writer on public.analysis_publications for all to service_role using(true) with check(true);
grant select on public.analysis_publications to authenticated;
create policy sealed_member_read on public.analysis_publications for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.analysis_publication_chunks enable row level security;
revoke all on public.analysis_publication_chunks from public,anon,authenticated;
grant select,insert,update,delete on public.analysis_publication_chunks to service_role;
create policy service_writer on public.analysis_publication_chunks for all to service_role using(true) with check(true);

alter table public.analysis_publication_counts enable row level security;
revoke all on public.analysis_publication_counts from public,anon,authenticated;
grant select,insert,update,delete on public.analysis_publication_counts to service_role;
create policy service_writer on public.analysis_publication_counts for all to service_role using(true) with check(true);
grant select on public.analysis_publication_counts to authenticated;
create policy sealed_member_read on public.analysis_publication_counts for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_sources enable row level security;
revoke all on public.semantic_sources from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_sources to service_role;
create policy service_writer on public.semantic_sources for all to service_role using(true) with check(true);
grant select on public.semantic_sources to authenticated;
create policy sealed_member_read on public.semantic_sources for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_contexts enable row level security;
revoke all on public.semantic_contexts from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_contexts to service_role;
create policy service_writer on public.semantic_contexts for all to service_role using(true) with check(true);
grant select on public.semantic_contexts to authenticated;
create policy sealed_member_read on public.semantic_contexts for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_containers enable row level security;
revoke all on public.semantic_containers from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_containers to service_role;
create policy service_writer on public.semantic_containers for all to service_role using(true) with check(true);
grant select on public.semantic_containers to authenticated;
create policy sealed_member_read on public.semantic_containers for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_container_roots enable row level security;
revoke all on public.semantic_container_roots from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_container_roots to service_role;
create policy service_writer on public.semantic_container_roots for all to service_role using(true) with check(true);
grant select on public.semantic_container_roots to authenticated;
create policy sealed_member_read on public.semantic_container_roots for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_memberships enable row level security;
revoke all on public.semantic_memberships from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_memberships to service_role;
create policy service_writer on public.semantic_memberships for all to service_role using(true) with check(true);
grant select on public.semantic_memberships to authenticated;
create policy sealed_member_read on public.semantic_memberships for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_spans enable row level security;
revoke all on public.semantic_spans from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_spans to service_role;
create policy service_writer on public.semantic_spans for all to service_role using(true) with check(true);
grant select on public.semantic_spans to authenticated;
create policy sealed_member_read on public.semantic_spans for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_declarations enable row level security;
revoke all on public.semantic_declarations from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_declarations to service_role;
create policy service_writer on public.semantic_declarations for all to service_role using(true) with check(true);
grant select on public.semantic_declarations to authenticated;
create policy sealed_member_read on public.semantic_declarations for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_declaration_sites enable row level security;
revoke all on public.semantic_declaration_sites from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_declaration_sites to service_role;
create policy service_writer on public.semantic_declaration_sites for all to service_role using(true) with check(true);
grant select on public.semantic_declaration_sites to authenticated;
create policy sealed_member_read on public.semantic_declaration_sites for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_synthetic_bases enable row level security;
revoke all on public.semantic_synthetic_bases from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_synthetic_bases to service_role;
create policy service_writer on public.semantic_synthetic_bases for all to service_role using(true) with check(true);
grant select on public.semantic_synthetic_bases to authenticated;
create policy sealed_member_read on public.semantic_synthetic_bases for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_type_uses enable row level security;
revoke all on public.semantic_type_uses from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_type_uses to service_role;
create policy service_writer on public.semantic_type_uses for all to service_role using(true) with check(true);
grant select on public.semantic_type_uses to authenticated;
create policy sealed_member_read on public.semantic_type_uses for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_resolutions enable row level security;
revoke all on public.semantic_resolutions from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_resolutions to service_role;
create policy service_writer on public.semantic_resolutions for all to service_role using(true) with check(true);
grant select on public.semantic_resolutions to authenticated;
create policy sealed_member_read on public.semantic_resolutions for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_resolution_targets enable row level security;
revoke all on public.semantic_resolution_targets from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_resolution_targets to service_role;
create policy service_writer on public.semantic_resolution_targets for all to service_role using(true) with check(true);
grant select on public.semantic_resolution_targets to authenticated;
create policy sealed_member_read on public.semantic_resolution_targets for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_type_names enable row level security;
revoke all on public.semantic_type_names from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_type_names to service_role;
create policy service_writer on public.semantic_type_names for all to service_role using(true) with check(true);
grant select on public.semantic_type_names to authenticated;
create policy sealed_member_read on public.semantic_type_names for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_signatures enable row level security;
revoke all on public.semantic_signatures from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_signatures to service_role;
create policy service_writer on public.semantic_signatures for all to service_role using(true) with check(true);
grant select on public.semantic_signatures to authenticated;
create policy sealed_member_read on public.semantic_signatures for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_signature_parameters enable row level security;
revoke all on public.semantic_signature_parameters from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_signature_parameters to service_role;
create policy service_writer on public.semantic_signature_parameters for all to service_role using(true) with check(true);
grant select on public.semantic_signature_parameters to authenticated;
create policy sealed_member_read on public.semantic_signature_parameters for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_signature_returns enable row level security;
revoke all on public.semantic_signature_returns from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_signature_returns to service_role;
create policy service_writer on public.semantic_signature_returns for all to service_role using(true) with check(true);
grant select on public.semantic_signature_returns to authenticated;
create policy sealed_member_read on public.semantic_signature_returns for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_evidence enable row level security;
revoke all on public.semantic_evidence from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_evidence to service_role;
create policy service_writer on public.semantic_evidence for all to service_role using(true) with check(true);
grant select on public.semantic_evidence to authenticated;
create policy sealed_member_read on public.semantic_evidence for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_evidence_spans enable row level security;
revoke all on public.semantic_evidence_spans from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_evidence_spans to service_role;
create policy service_writer on public.semantic_evidence_spans for all to service_role using(true) with check(true);
grant select on public.semantic_evidence_spans to authenticated;
create policy sealed_member_read on public.semantic_evidence_spans for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_evidence_premises enable row level security;
revoke all on public.semantic_evidence_premises from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_evidence_premises to service_role;
create policy service_writer on public.semantic_evidence_premises for all to service_role using(true) with check(true);
grant select on public.semantic_evidence_premises to authenticated;
create policy sealed_member_read on public.semantic_evidence_premises for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_occurrences enable row level security;
revoke all on public.semantic_occurrences from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_occurrences to service_role;
create policy service_writer on public.semantic_occurrences for all to service_role using(true) with check(true);
grant select on public.semantic_occurrences to authenticated;
create policy sealed_member_read on public.semantic_occurrences for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_occurrence_type_arguments enable row level security;
revoke all on public.semantic_occurrence_type_arguments from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_occurrence_type_arguments to service_role;
create policy service_writer on public.semantic_occurrence_type_arguments for all to service_role using(true) with check(true);
grant select on public.semantic_occurrence_type_arguments to authenticated;
create policy sealed_member_read on public.semantic_occurrence_type_arguments for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_occurrence_targets enable row level security;
revoke all on public.semantic_occurrence_targets from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_occurrence_targets to service_role;
create policy service_writer on public.semantic_occurrence_targets for all to service_role using(true) with check(true);
grant select on public.semantic_occurrence_targets to authenticated;
create policy sealed_member_read on public.semantic_occurrence_targets for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_relations enable row level security;
revoke all on public.semantic_relations from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_relations to service_role;
create policy service_writer on public.semantic_relations for all to service_role using(true) with check(true);
grant select on public.semantic_relations to authenticated;
create policy sealed_member_read on public.semantic_relations for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_assessments enable row level security;
revoke all on public.semantic_assessments from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_assessments to service_role;
create policy service_writer on public.semantic_assessments for all to service_role using(true) with check(true);
grant select on public.semantic_assessments to authenticated;
create policy sealed_member_read on public.semantic_assessments for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_assessment_files enable row level security;
revoke all on public.semantic_assessment_files from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_assessment_files to service_role;
create policy service_writer on public.semantic_assessment_files for all to service_role using(true) with check(true);
grant select on public.semantic_assessment_files to authenticated;
create policy sealed_member_read on public.semantic_assessment_files for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_assessment_capabilities enable row level security;
revoke all on public.semantic_assessment_capabilities from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_assessment_capabilities to service_role;
create policy service_writer on public.semantic_assessment_capabilities for all to service_role using(true) with check(true);
grant select on public.semantic_assessment_capabilities to authenticated;
create policy sealed_member_read on public.semantic_assessment_capabilities for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_capability_reasons enable row level security;
revoke all on public.semantic_capability_reasons from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_capability_reasons to service_role;
create policy service_writer on public.semantic_capability_reasons for all to service_role using(true) with check(true);
grant select on public.semantic_capability_reasons to authenticated;
create policy sealed_member_read on public.semantic_capability_reasons for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_diagnostics enable row level security;
revoke all on public.semantic_diagnostics from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_diagnostics to service_role;
create policy service_writer on public.semantic_diagnostics for all to service_role using(true) with check(true);
grant select on public.semantic_diagnostics to authenticated;
create policy sealed_member_read on public.semantic_diagnostics for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_assessment_diagnostics enable row level security;
revoke all on public.semantic_assessment_diagnostics from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_assessment_diagnostics to service_role;
create policy service_writer on public.semantic_assessment_diagnostics for all to service_role using(true) with check(true);
grant select on public.semantic_assessment_diagnostics to authenticated;
create policy sealed_member_read on public.semantic_assessment_diagnostics for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.semantic_incomplete_targets enable row level security;
revoke all on public.semantic_incomplete_targets from public,anon,authenticated;
grant select,insert,update,delete on public.semantic_incomplete_targets to service_role;
create policy service_writer on public.semantic_incomplete_targets for all to service_role using(true) with check(true);
grant select on public.semantic_incomplete_targets to authenticated;
create policy sealed_member_read on public.semantic_incomplete_targets for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.analysis_compatibility_metadata enable row level security;
revoke all on public.analysis_compatibility_metadata from public,anon,authenticated;
grant select,insert,update,delete on public.analysis_compatibility_metadata to service_role;
create policy service_writer on public.analysis_compatibility_metadata for all to service_role using(true) with check(true);
grant select on public.analysis_compatibility_metadata to authenticated;
create policy sealed_member_read on public.analysis_compatibility_metadata for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.analysis_compatibility_symbol_extras enable row level security;
revoke all on public.analysis_compatibility_symbol_extras from public,anon,authenticated;
grant select,insert,update,delete on public.analysis_compatibility_symbol_extras to service_role;
create policy service_writer on public.analysis_compatibility_symbol_extras for all to service_role using(true) with check(true);
grant select on public.analysis_compatibility_symbol_extras to authenticated;
create policy sealed_member_read on public.analysis_compatibility_symbol_extras for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

alter table public.analysis_compatibility_dependency_extras enable row level security;
revoke all on public.analysis_compatibility_dependency_extras from public,anon,authenticated;
grant select,insert,update,delete on public.analysis_compatibility_dependency_extras to service_role;
create policy service_writer on public.analysis_compatibility_dependency_extras for all to service_role using(true) with check(true);
grant select on public.analysis_compatibility_dependency_extras to authenticated;
create policy sealed_member_read on public.analysis_compatibility_dependency_extras for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.files as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.edges as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.symbols as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.routes as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.manifests as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.dependencies as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.config_references as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.entry_points as restrictive for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

create policy publication_visibility on public.file_roles as restrictive for select to authenticated
 using(exists(select 1 from public.files f where f.id=file_roles.file_id and f.organization_id=file_roles.organization_id));

-- Index every uncovered leading child-side FK key for the added tables and
alter table public.analysis_compatibility_text_overrides enable row level security;
revoke all on public.analysis_compatibility_text_overrides from public,anon,authenticated;
grant select,insert,update,delete on public.analysis_compatibility_text_overrides to service_role;
grant select on public.analysis_compatibility_text_overrides to authenticated;
create policy service_writer on public.analysis_compatibility_text_overrides for all to service_role using(true) with check(true);
create policy sealed_member_read on public.analysis_compatibility_text_overrides for select to authenticated using(public.analysis_publication_visible(organization_id,analysis_id,publication_id));

-- Index every uncovered leading child-side FK key for the added tables and
-- compatibility publication links. Names derive from catalog names, not OIDs.
do $$ declare r record; cols text; idx text; begin
 for r in select c.oid,c.conname,c.conrelid,c.conkey,n.nspname,t.relname
 from pg_catalog.pg_constraint c join pg_catalog.pg_class t on t.oid=c.conrelid
 join pg_catalog.pg_namespace n on n.oid=t.relnamespace
 where c.contype='f' and n.nspname='public' and (t.relname like 'semantic_%' or t.relname like 'analysis_publication%' or t.relname like 'analysis_compatibility%' or c.conname like '%publication%')
 loop
 if not exists(select 1 from pg_catalog.pg_index i where i.indrelid=r.conrelid and i.indisvalid and i.indpred is null
 and array(select x from pg_catalog.unnest(i.indkey::smallint[]) with ordinality u(x,ord)
 where ord<=pg_catalog.cardinality(r.conkey) order by ord) = r.conkey) then
 select pg_catalog.string_agg(pg_catalog.quote_ident(a.attname),',' order by u.ord) into cols
 from pg_catalog.unnest(r.conkey) with ordinality u(attnum,ord)
 join pg_catalog.pg_attribute a on a.attrelid=r.conrelid and a.attnum=u.attnum;
 idx := pg_catalog.left(r.relname,30)||'_fk_'||pg_catalog.substr(pg_catalog.md5(r.conname),1,12);
 execute pg_catalog.format('create index %I on %I.%I(%s)',idx,r.nspname,r.relname,cols);
 end if;
 end loop; end $$;

-- Validate additive legacy-child links. No historical rows are rewritten.
-- A dirty database fails loudly instead of being "repaired" by migration.
alter table public.dependencies validate constraint dependencies_scoped_manifest_fk;
alter table public.edges validate constraint edges_source_file_id_publication_fk;
alter table public.edges validate constraint edges_target_file_id_publication_fk;
alter table public.symbols validate constraint symbols_file_id_publication_fk;
alter table public.routes validate constraint routes_file_id_publication_fk;
-- Whole-publication purge must first clear analyses.active_publication_id.
-- Cross-fact FKs are NO ACTION/deferrable; parent ownership cascades delete the
-- entire result together. No per-fact delete or operational GC API is provided.
