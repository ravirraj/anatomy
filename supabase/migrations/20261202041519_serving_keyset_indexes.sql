-- Match the existing serving reader's equality prefix and exact cursor order.
-- Without these, each 16-row page sorts and RLS-checks thousands of rows.
-- Additive only: no reader, policy, data, grant or safety-limit changes.
create index symbols_serving_keyset_idx on public.symbols
  (organization_id,analysis_id,publication_id,((id::text) collate "C")) where publication_id is not null;
create index edges_serving_keyset_idx on public.edges
  (organization_id,analysis_id,publication_id,((id::text) collate "C")) where publication_id is not null;
create index files_serving_keyset_idx on public.files
  (organization_id,analysis_id,publication_id,((id::text) collate "C")) where publication_id is not null;
create index config_references_serving_keyset_idx on public.config_references
  (organization_id,analysis_id,publication_id,((id::text) collate "C")) where publication_id is not null;
create index entry_points_serving_keyset_idx on public.entry_points
  (organization_id,analysis_id,publication_id,((id::text) collate "C")) where publication_id is not null;

create index semantic_declarations_serving_keyset_idx on public.semantic_declarations
  (organization_id,analysis_id,publication_id,context_id collate "C",id collate "C");
create index semantic_declaration_sites_serving_keyset_idx on public.semantic_declaration_sites
  (organization_id,analysis_id,publication_id,context_id collate "C",declaration_id collate "C",ordinal);
create index semantic_sources_serving_keyset_idx on public.semantic_sources
  (organization_id,analysis_id,publication_id,id collate "C");
create index semantic_assessment_files_serving_keyset_idx on public.semantic_assessment_files
  (organization_id,analysis_id,publication_id,context_id collate "C",unit_key collate "C",source_id collate "C");
create index semantic_memberships_serving_keyset_idx on public.semantic_memberships
  (organization_id,analysis_id,publication_id,context_id collate "C",source_id collate "C",container_id collate "C",role collate "C");
create index semantic_containers_serving_keyset_idx on public.semantic_containers
  (organization_id,analysis_id,publication_id,context_id collate "C",id collate "C");
create index semantic_container_roots_serving_keyset_idx on public.semantic_container_roots
  (organization_id,analysis_id,publication_id,context_id collate "C",container_id collate "C",ordinal);
create index semantic_relations_serving_keyset_idx on public.semantic_relations
  (organization_id,analysis_id,publication_id,context_id collate "C",id collate "C");
create index semantic_evidence_serving_keyset_idx on public.semantic_evidence
  (organization_id,analysis_id,publication_id,context_id collate "C",evidence_no);
create index semantic_evidence_spans_serving_keyset_idx on public.semantic_evidence_spans
  (organization_id,analysis_id,publication_id,context_id collate "C",evidence_no,ordinal);

-- UUID role rows have no publication column; file ownership and existing RLS
-- continue to enforce the reader's publication filter.
create index file_roles_serving_keyset_idx on public.file_roles
  (organization_id,((id::text) collate "C"),file_id);
