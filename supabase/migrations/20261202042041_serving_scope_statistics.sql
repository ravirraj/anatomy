-- A publication determines its analysis and tenant. Treating those equality
-- filters as independent estimated 5 files where 1,205 exist and caused the
-- planner to ignore ordered keyset indexes. Statistics affect plans, not access.
do $$
declare family text;
begin
  foreach family in array array[
    'symbols','edges','files','config_references','entry_points',
    'semantic_declarations','semantic_declaration_sites','semantic_sources',
    'semantic_assessment_files','semantic_memberships','semantic_containers',
    'semantic_container_roots','semantic_relations','semantic_evidence','semantic_evidence_spans'
  ] loop
    execute format('create statistics %I (dependencies) on organization_id,analysis_id,publication_id from public.%I',
      family||'_serving_scope_stats',family);
    execute format('analyze public.%I',family);
  end loop;
end $$;
