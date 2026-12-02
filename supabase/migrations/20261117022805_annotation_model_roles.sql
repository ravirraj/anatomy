do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anatomy_annotation_writer') then
    create role anatomy_annotation_writer nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anatomy_annotation_executor') then
    create role anatomy_annotation_executor nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
end
$$;

create table public.analysis_file_model_roles (
  organization_id text not null,
  analysis_id uuid not null,
  publication_id uuid not null check (publication_id <> '00000000-0000-0000-0000-000000000000'),
  file_id uuid not null,
  role text not null check (role in ('service','repository','model','util','config','component','hook')),
  created_at timestamptz not null default now(),
  primary key (organization_id, analysis_id, publication_id, file_id),
  foreign key (file_id, organization_id, analysis_id, publication_id)
    references public.files(id, organization_id, analysis_id, publication_key) on delete cascade
);
alter table public.analysis_file_model_roles enable row level security;
revoke all on public.analysis_file_model_roles from public, anon, authenticated, service_role,
  anatomy_publication_validator, anatomy_annotation_writer, anatomy_annotation_executor;
grant select (organization_id, analysis_id, publication_id, file_id, role)
  on public.analysis_file_model_roles to authenticated;
create policy serving_member_read on public.analysis_file_model_roles for select to authenticated
  using (public.analysis_publication_visible(organization_id, analysis_id, publication_id));

grant usage on schema public to anatomy_annotation_writer, anatomy_annotation_executor;
grant select (id, organization_id, status, active_publication_id), update (status)
  on public.analyses to anatomy_annotation_executor;
create policy annotation_executor_read on public.analyses for select to anatomy_annotation_executor using (true);
-- PostgreSQL requires UPDATE authorization for row locks. The policy allows
-- locking but forbids persisting any updated row.
create policy annotation_executor_lock on public.analyses for update to anatomy_annotation_executor
  using (true) with check (false);
grant select (organization_id, analysis_id, publication_id, state)
  on public.analysis_publications to anatomy_annotation_executor;
create policy annotation_executor_read on public.analysis_publications for select to anatomy_annotation_executor using (true);
grant select (id, organization_id, analysis_id, publication_id, skip_reason, hash, exports, content_status)
  on public.files to anatomy_annotation_executor;
create policy annotation_executor_read on public.files for select to anatomy_annotation_executor using (true);
grant select (file_id, organization_id, source) on public.file_roles to anatomy_annotation_executor;
create policy annotation_executor_read on public.file_roles for select to anatomy_annotation_executor using (true);
grant select (organization_id, analysis_id, publication_id, file_id, role),
  insert (organization_id, analysis_id, publication_id, file_id, role)
  on public.analysis_file_model_roles to anatomy_annotation_executor;
create policy annotation_executor_read on public.analysis_file_model_roles for select to anatomy_annotation_executor using (true);
create policy annotation_executor_insert on public.analysis_file_model_roles for insert to anatomy_annotation_executor with check (true);

create function public.persist_analysis_file_model_role(
  p_org text, p_analysis uuid, p_publication uuid, p_file uuid, p_role text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  winner text;
begin
  if session_user <> 'anatomy_annotation_writer_login' then
    raise insufficient_privilege using message = 'annotation writer login required';
  end if;
  if p_role is null or p_role not in ('service','repository','model','util','config','component','hook') then
    raise check_violation using message = 'invalid model role';
  end if;

  perform 1 from public.analyses a where a.id = p_analysis
    and a.organization_id = p_org and a.status = 'complete'
    and a.active_publication_id = p_publication for update;
  if not found then raise sqlstate 'AN001' using message = 'annotation target unavailable'; end if;

  if not exists (select 1 from public.analysis_publications p where p.organization_id = p_org
    and p.analysis_id = p_analysis and p.publication_id = p_publication and p.state = 'sealed')
    or not exists (
      select 1 from public.files f where f.id = p_file and f.organization_id = p_org
        and f.analysis_id = p_analysis and f.publication_id = p_publication
        and f.skip_reason is null and f.hash is not null and f.exports is not null
        and f.content_status in ('stored','absent')
        and not exists (select 1 from public.file_roles fr where fr.file_id = f.id
          and fr.organization_id = f.organization_id and fr.source = 'convention')
    ) then
    raise sqlstate 'AN001' using message = 'annotation target unavailable';
  end if;

  insert into public.analysis_file_model_roles (organization_id, analysis_id, publication_id, file_id, role)
    values (p_org, p_analysis, p_publication, p_file, p_role)
    on conflict (organization_id, analysis_id, publication_id, file_id) do nothing;
  select r.role into strict winner from public.analysis_file_model_roles r where r.organization_id = p_org
    and r.analysis_id = p_analysis and r.publication_id = p_publication and r.file_id = p_file;
  return winner;
end
$$;
revoke all on function public.persist_analysis_file_model_role(text,uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role, anatomy_publication_validator;
grant execute on function public.persist_analysis_file_model_role(text,uuid,uuid,uuid,text)
  to anatomy_annotation_writer;
-- Supabase's migration principal is not a superuser. Transfer ownership
-- using a temporary SET ROLE grant and remove the transfer privileges.
grant anatomy_annotation_executor to current_user with inherit false, set true;
grant create on schema public to anatomy_annotation_executor;
alter function public.persist_analysis_file_model_role(text,uuid,uuid,uuid,text) owner to anatomy_annotation_executor;
revoke create on schema public from anatomy_annotation_executor;
revoke set option for anatomy_annotation_executor from current_user;
