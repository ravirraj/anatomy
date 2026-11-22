-- A production run lease is independent of the metadata for the serving result.
alter table public.analyses
  add column managed_run_id uuid,
  add column managed_run_claimed_at timestamptz,
  add column managed_run_executing boolean not null default false,
  add constraint analyses_managed_run_lease check (
    (managed_run_id is null) = (managed_run_claimed_at is null)
    and (managed_run_id is not null or not managed_run_executing)
  );

create function public.claim_managed_ingestion(p_analysis uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  a public.analyses;
  repo public.projects;
  run_id uuid := pg_catalog.gen_random_uuid();
  claimed timestamptz := pg_catalog.clock_timestamp();
begin
  select * into a from public.analyses where id=p_analysis for update;
  if not found then return null; end if;
  if (a.managed_run_claimed_at > claimed - interval '5 minutes')
    or (a.managed_run_id is null and a.status='running' and a.started_at > claimed - interval '5 minutes')
  then return null; end if;

  select * into strict repo from public.projects where id=a.project_id and organization_id=a.organization_id;
  update public.analysis_publications set state='superseded'
    where organization_id=a.organization_id and analysis_id=a.id
      and publication_id=a.candidate_publication_id and state in ('staging','frozen','validating');
  update public.analyses set candidate_publication_id=null, managed_run_id=run_id,
    managed_run_claimed_at=claimed, managed_run_executing=false
    where id=a.id;
  if a.status<>'complete' then
    update public.analyses set status='running',stage='fetch',stage_message='Starting',
      started_at=claimed,finished_at=null,error=null,commit_sha=null,coverage=null,
      detected_projects=null,schema_version=null where id=a.id;
  end if;
  return jsonb_build_object('runId',run_id,'organizationId',a.organization_id,
    'owner',repo.repo_owner,'name',repo.repo_name,'replacing',a.status='complete');
end $$;

create function public.begin_managed_ingestion(p_analysis uuid,p_org text,p_run uuid)
returns boolean language sql security definer set search_path='' as $$
  with started as (
    update public.analyses set managed_run_executing=true
    where id=p_analysis and organization_id=p_org and managed_run_id=p_run and not managed_run_executing
    returning id
  ) select exists(select 1 from started)
$$;

create function public.create_managed_ingestion_publication(
  p_organization_id text,p_analysis_id uuid,p_request_id uuid,p_metadata jsonb,p_counts jsonb
)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.analyses where id=p_analysis_id and organization_id=p_organization_id
    and managed_run_id=p_request_id and managed_run_executing for update;
  if not found then raise sqlstate 'PW001' using message='managed run fence rejected'; end if;
  return public.create_analysis_publication(p_organization_id,p_analysis_id,p_request_id,p_metadata,p_counts);
end $$;

-- Cancellation or failure resolves a candidate by lease, including when the
-- writer lost its creation receipt. A former owner is always a no-op.
create function public.end_managed_ingestion(p_analysis uuid,p_org text,p_run uuid,p_cancel boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  a public.analyses;
  attempt_no bigint;
  terminal_code text := case when p_cancel then 'CANCELLED' else 'MANAGED_INGESTION_FAILED' end;
begin
  select * into a from public.analyses where id=p_analysis and organization_id=p_org
    and managed_run_id=p_run for update;
  if not found then return; end if;

  if a.candidate_publication_id is not null then
    select attempt into strict attempt_no from public.analysis_publications
      where organization_id=p_org and analysis_id=p_analysis
        and publication_id=a.candidate_publication_id and request_id=p_run;
    if p_cancel then
      perform public.cancel_analysis_publication(p_org,p_analysis,a.candidate_publication_id,attempt_no);
    else
      perform public.fail_analysis_publication(p_org,p_analysis,a.candidate_publication_id,attempt_no,terminal_code);
    end if;
  elsif a.status<>'complete' then
    update public.analyses set status='failed',error=terminal_code,finished_at=clock_timestamp() where id=a.id;
  end if;
  update public.analyses set managed_run_id=null,managed_run_claimed_at=null,managed_run_executing=false
    where id=a.id and managed_run_id=p_run;
end $$;

-- Seal and the existing candidate termination API release the lease in the
-- same transaction as the pointer update. Stale takeover installs a new lease.
create function public.release_managed_ingestion_lease() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.managed_run_id is not null and new.candidate_publication_id is not null
    and not exists (
      select 1 from public.analysis_publications
      where organization_id=new.organization_id and analysis_id=new.id
        and publication_id=new.candidate_publication_id and request_id=new.managed_run_id
    ) then
    raise sqlstate 'PW001' using message='managed candidate fence rejected';
  end if;
  if old.managed_run_id is not null and old.managed_run_id=new.managed_run_id
    and old.candidate_publication_id is not null and new.candidate_publication_id is null then
    new.managed_run_id := null;
    new.managed_run_claimed_at := null;
    new.managed_run_executing := false;
  end if;
  return new;
end $$;
create trigger release_managed_ingestion_lease before update of candidate_publication_id
  on public.analyses for each row execute function public.release_managed_ingestion_lease();

revoke all on function public.release_managed_ingestion_lease() from public,anon,authenticated,service_role;
revoke all on function public.claim_managed_ingestion(uuid),
  public.begin_managed_ingestion(uuid,text,uuid),
  public.create_managed_ingestion_publication(text,uuid,uuid,jsonb,jsonb),
  public.end_managed_ingestion(uuid,text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.claim_managed_ingestion(uuid),
  public.begin_managed_ingestion(uuid,text,uuid),
  public.create_managed_ingestion_publication(text,uuid,uuid,jsonb,jsonb),
  public.end_managed_ingestion(uuid,text,uuid,boolean) to service_role;
