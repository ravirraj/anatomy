-- Optional indexing uses the existing PostgreSQL instance. Supabase bundles
-- pgvector; plain PostgreSQL must install its package before migration replay.
-- Run migrations transactionally: unavailable/misplaced extensions fail closed.
create schema if not exists extensions;
create extension if not exists vector with schema extensions;
do $$
declare v text; n text;
begin
  select e.extversion,s.nspname into v,n from pg_extension e join pg_namespace s on s.oid=e.extnamespace where e.extname='vector';
  if n<>'extensions' or string_to_array(v,'.')::int[] < array[0,7,0] then
    raise exception 'Semantic indexing requires pgvector >= 0.7 in schema extensions';
  end if;
end $$;

create schema semantic_indexing;
revoke all on schema semantic_indexing from public,anon,authenticated,service_role;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anatomy_embedding_worker') then
    create role anatomy_embedding_worker nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  end if;
end $$;
grant usage on schema semantic_indexing,public,extensions to anatomy_embedding_worker;

alter table public.files add constraint embedding_file_owner unique(organization_id,analysis_id,publication_id,id);
alter table public.analyses add constraint embedding_analysis_project unique(organization_id,project_id,id);

-- Existing attestation ownership lacked ON DELETE CASCADE and blocked deletion
-- of sealed repositories before this stage. Preserve the attestation's owner,
-- including attempt; deleting the owner must delete its receipt as well.
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid='public.analysis_publication_attestations'::regclass
    and confrelid='public.analysis_publications'::regclass and contype='f' and cardinality(conkey)=4 loop
    execute format('alter table public.analysis_publication_attestations drop constraint %I',c.conname);
  end loop;
  -- A prior receipt can reference another publication deleted earlier in the
  -- same owner cascade. Check that historical relationship after the cascade.
  for c in select conname from pg_constraint where conrelid='public.analysis_publication_attestations'::regclass
    and confrelid='public.analysis_publications'::regclass and contype='f' and cardinality(conkey)=3 loop
    execute format('alter table public.analysis_publication_attestations alter constraint %I deferrable initially deferred',c.conname);
  end loop;
end $$;
alter table public.analysis_publication_attestations add constraint publication_attestation_cascade_owner
  foreign key(organization_id,analysis_id,publication_id,attempt)
  references public.analysis_publications(organization_id,analysis_id,publication_id,attempt) on delete cascade;

create table semantic_indexing.remote_authorizations (
  organization_id text not null, project_id uuid not null,
  authorized_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,project_id),
  foreign key(project_id,organization_id) references public.projects(id,organization_id) on delete cascade
);
create table semantic_indexing.indexes (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null, project_id uuid not null, analysis_id uuid not null, publication_id uuid not null,
  space_id text not null check(space_id ~ '^[a-f0-9]{64}$'), identity jsonb not null,
  dimensions int not null check(dimensions between 1 and 8192),
  policy text not null check(length(policy) between 1 and 512),
  coverage_digest text not null check(coverage_digest ~ '^[a-f0-9]{64}$'),
  mode text not null check(mode in ('local','api')),
  status text not null default 'pending' check(status in ('pending','running','retryable','ready','failed','cancelled','superseded')),
  expected_files int not null check(expected_files>=0),
  attempts int not null default 0 check(attempts between 0 and 3),
  lease uuid, lease_until timestamptz, retry_at timestamptz not null default clock_timestamp(),
  failure text check(failure ~ '^[a-z][a-z0-9-]{0,63}$'),
  failure_path text check(octet_length(failure_path)<=16384),
  created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
  unique(organization_id,analysis_id,publication_id,space_id,policy),
  unique(organization_id,project_id,analysis_id,publication_id,id,space_id,policy),
  foreign key(organization_id,project_id,analysis_id) references public.analyses(organization_id,project_id,id) on delete cascade,
  foreign key(organization_id,analysis_id,publication_id) references public.analysis_publications(organization_id,analysis_id,publication_id) on delete cascade,
  check((status='running')=(lease is not null and lease_until is not null))
);
create index embedding_claim on semantic_indexing.indexes(status,retry_at,created_at);
create index embedding_project on semantic_indexing.indexes(project_id,organization_id);

create table semantic_indexing.vectors (
  organization_id text not null, project_id uuid not null, space_id text not null,
  policy text not null, input_id text not null check(input_id ~ '^[a-f0-9]{64}$'),
  dimensions int not null check(dimensions between 1 and 8192),
  value extensions.vector not null,
  created_at timestamptz not null default clock_timestamp(), last_used_at timestamptz not null default clock_timestamp(),
  primary key(organization_id,project_id,space_id,policy,input_id),
  foreign key(project_id,organization_id) references public.projects(id,organization_id) on delete cascade,
  check(extensions.vector_dims(value)=dimensions and extensions.vector_norm(value)>0)
);
create table semantic_indexing.files (
  index_id uuid not null references semantic_indexing.indexes(id) on delete cascade,
  file_id uuid not null,
  plan_digest text not null check(plan_digest ~ '^[a-f0-9]{64}$'),
  source_bytes int not null check(source_bytes between 0 and 8388608),
  input_bytes int not null check(input_bytes between 0 and source_bytes),
  expected_units int not null check(expected_units between 0 and 100000),
  whitespace_chunks int not null check(whitespace_chunks>=0),
  complete boolean not null default false,
  primary key(index_id,file_id)
);
create table semantic_indexing.occurrences (
  organization_id text not null, project_id uuid not null, analysis_id uuid not null, publication_id uuid not null,
  index_id uuid not null, space_id text not null, policy text not null,
  unit_id text not null check(unit_id ~ '^[a-f0-9]{64}$'),
  chunk_id text not null check(chunk_id ~ '^[a-f0-9]{64}$'),
  input_id text not null, file_id uuid not null, path text not null,
  content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
  start_byte int not null check(start_byte>=0), end_byte int not null check(end_byte>start_byte),
  metadata jsonb not null check(octet_length(metadata::text)<=16384),
  reused boolean not null,
  check((metadata->'extent'->>'startByte')::int is not distinct from start_byte
    and (metadata->'extent'->>'endByte')::int is not distinct from end_byte),
  primary key(index_id,unit_id),
  foreign key(organization_id,project_id,analysis_id,publication_id,index_id,space_id,policy)
    references semantic_indexing.indexes(organization_id,project_id,analysis_id,publication_id,id,space_id,policy) on delete cascade,
  foreign key(organization_id,analysis_id,publication_id,file_id)
    references public.files(organization_id,analysis_id,publication_id,id) on delete cascade,
  foreign key(index_id,file_id) references semantic_indexing.files(index_id,file_id) on delete cascade,
  foreign key(organization_id,project_id,space_id,policy,input_id)
    references semantic_indexing.vectors(organization_id,project_id,space_id,policy,input_id)
);
create index embedding_occurrence_vector on semantic_indexing.occurrences(organization_id,project_id,space_id,policy,input_id);
create index embedding_occurrence_file on semantic_indexing.occurrences(organization_id,analysis_id,publication_id,file_id);
create index embedding_file_progress on semantic_indexing.occurrences(index_id,file_id);

create function semantic_indexing.sources_eligible(j semantic_indexing.indexes) returns boolean
language sql stable security definer set search_path='' as $$
  select count(*)=j.expected_files from public.files f
    where f.organization_id=j.organization_id and f.analysis_id=j.analysis_id and f.publication_id=j.publication_id
      and f.skip_reason is null and f.content_status in ('stored','absent')
      and exists(select 1 from public.file_contents c where c.organization_id=f.organization_id and c.content_hash=f.hash)
$$;

-- A trusted executor can read authoritative input, but cannot mutate tables.
-- API roles cannot assume this role. Provision a dedicated login separately.
do $$ declare t text; begin
  foreach t in array array['indexes','vectors','files','occurrences','remote_authorizations'] loop
    execute format('alter table semantic_indexing.%I enable row level security',t);
    execute format('revoke all on semantic_indexing.%I from public,anon,authenticated,service_role',t);
    execute format('grant select on semantic_indexing.%I to anatomy_embedding_worker',t);
    execute format('create policy executor_read on semantic_indexing.%I for select to anatomy_embedding_worker using (true)',t);
  end loop;
end $$;

-- All mutation functions lock in project -> analysis -> index order. The
-- analysis share lock fences the existing authoritative publication swap.
create function semantic_indexing.lock_job(p_id uuid,p_lease uuid) returns semantic_indexing.indexes
language plpgsql security definer set search_path='' as $$
declare j semantic_indexing.indexes;
begin
  select * into strict j from semantic_indexing.indexes where id=p_id;
  perform 1 from public.projects where id=j.project_id and organization_id=j.organization_id for share;
  perform 1 from public.analyses where id=j.analysis_id and organization_id=j.organization_id
    and project_id=j.project_id and active_publication_id=j.publication_id and status='complete' for share;
  if not found then raise exception 'Ineligible semantic publication' using errcode='SI001'; end if;
  select * into strict j from semantic_indexing.indexes where id=p_id for update;
  if j.status<>'running' or j.lease is distinct from p_lease or j.lease_until<=clock_timestamp()
    or not exists(select 1 from public.analysis_publications where publication_id=j.publication_id
      and analysis_id=j.analysis_id and organization_id=j.organization_id and state='sealed'
      and envelope_digest=j.coverage_digest)
    or (j.mode='api' and not exists(select 1 from semantic_indexing.remote_authorizations
      where organization_id=j.organization_id and project_id=j.project_id)) then
    raise exception 'Expired or ineligible semantic lease' using errcode='SI001';
  end if;
  return j;
end $$;

create function public.enqueue_semantic_index(p_org text,p_analysis uuid,p_identity jsonb,p_space text,p_policy text,p_mode text)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.analyses; p public.analysis_publications; result uuid; preimage text; k text;
begin
  if p_mode is null or p_mode not in ('local','api') or p_policy is null or length(p_policy) not between 1 and 512
    or p_identity is null or jsonb_typeof(p_identity)<>'object' or jsonb_typeof(p_identity->'dimensions') is distinct from 'number'
    or (p_identity->>'dimensions')::int not between 1 and 8192 then raise exception 'Invalid semantic configuration'; end if;
  foreach k in array array['model','revision','tokenizer','preprocessing','pooling','normalization','artifact'] loop
    if jsonb_typeof(p_identity->k) is distinct from 'string' or length(p_identity->>k) not between 1 and 2048 then raise exception 'Invalid semantic identity'; end if;
  end loop;
  if p_identity->>'normalization' not in ('none','l2') then raise exception 'Invalid normalization'; end if;
  preimage:='['||array_to_string(array[to_json('embedding-space-1'::text)::text,
    (p_identity->'model')::text,(p_identity->'revision')::text,(p_identity->'dimensions')::text,
    (p_identity->'tokenizer')::text,(p_identity->'preprocessing')::text,(p_identity->'pooling')::text,
    (p_identity->'normalization')::text,(p_identity->'artifact')::text],',')||']';
  if p_space is distinct from encode(extensions.digest(convert_to(preimage,'UTF8'),'sha256'),'hex') then raise exception 'Invalid vector space identity'; end if;
  select * into strict a from public.analyses where id=p_analysis and organization_id=p_org;
  perform 1 from public.projects where id=a.project_id and organization_id=p_org for share;
  select * into strict a from public.analyses where id=p_analysis and organization_id=p_org and status='complete' for share;
  select * into strict p from public.analysis_publications where publication_id=a.active_publication_id
    and analysis_id=a.id and organization_id=p_org and state='sealed';
  if p_mode='api' and not exists(select 1 from semantic_indexing.remote_authorizations
    where organization_id=p_org and project_id=a.project_id) then raise exception 'Remote project not authorized' using errcode='42501'; end if;
  insert into semantic_indexing.indexes(organization_id,project_id,analysis_id,publication_id,space_id,identity,dimensions,policy,coverage_digest,mode,expected_files)
    values(p_org,a.project_id,a.id,p.publication_id,p_space,p_identity,(p_identity->>'dimensions')::int,p_policy,p.envelope_digest,p_mode,
      (select count(*) from public.files where organization_id=p_org and analysis_id=a.id and publication_id=p.publication_id and skip_reason is null))
    on conflict(organization_id,analysis_id,publication_id,space_id,policy) do nothing returning id into result;
  if result is null then select id into strict result from semantic_indexing.indexes where organization_id=p_org
    and analysis_id=a.id and publication_id=p.publication_id and space_id=p_space and policy=p_policy
    and identity=p_identity and coverage_digest=p.envelope_digest and mode=p_mode; end if;
  return result;
end $$;

create function semantic_indexing.claim(p_space text,p_policy text,p_mode text) returns semantic_indexing.indexes
language plpgsql security definer set search_path='' as $$
declare j semantic_indexing.indexes;
begin
  -- Expired final attempts and retired publications remain inspectable, never ready.
  update semantic_indexing.indexes i set status=case when attempts>=3 then 'failed' else 'superseded' end,
    failure=case when attempts>=3 then 'attempt-limit' else 'publication-turnover' end,lease=null,lease_until=null,updated_at=clock_timestamp()
    where i.id in (select x.id from semantic_indexing.indexes x where x.status in ('pending','retryable','running')
      and ((x.status='running' and x.lease_until<=clock_timestamp() and x.attempts>=3)
      or not exists(select 1 from public.analyses a where a.id=x.analysis_id and a.organization_id=x.organization_id
        and a.active_publication_id=x.publication_id and a.status='complete')) order by x.created_at,x.id limit 100 for update skip locked);
  select * into j from semantic_indexing.indexes i where space_id=p_space and policy=p_policy and mode=p_mode
    and attempts<3 and ((status in ('pending','retryable') and retry_at<=clock_timestamp()) or (status='running' and lease_until<=clock_timestamp()))
    and exists(select 1 from public.analyses a where a.id=i.analysis_id and a.organization_id=i.organization_id
      and a.active_publication_id=i.publication_id and a.status='complete')
    and (mode='local' or exists(select 1 from semantic_indexing.remote_authorizations r where r.organization_id=i.organization_id and r.project_id=i.project_id))
    order by created_at,id for update skip locked limit 1;
  if not found then return null; end if;
  update semantic_indexing.indexes set status='running',lease=gen_random_uuid(),lease_until=clock_timestamp()+interval '90 seconds',
    attempts=attempts+1,failure=null,updated_at=clock_timestamp() where id=j.id returning * into j;
  return j;
end $$;

create function semantic_indexing.control(p_id uuid,p_lease uuid,p_action text,p_failure text default null,p_path text default null) returns void
language plpgsql security definer set search_path='' as $$
declare j semantic_indexing.indexes;
begin
  if p_action in ('cancel','resume') then
    select * into strict j from semantic_indexing.indexes where id=p_id for update;
    if p_action='resume' and j.status not in ('cancelled','failed','retryable') then raise exception 'Job not resumable'; end if;
    if p_action='cancel' and j.status in ('ready','superseded') then raise exception 'Job not cancellable'; end if;
    update semantic_indexing.indexes set status=case when p_action='cancel' then 'cancelled' else 'pending' end,
      attempts=case when p_action='resume' then 0 else attempts end,lease=null,lease_until=null,
      retry_at=clock_timestamp(),failure=null,failure_path=null,updated_at=clock_timestamp() where id=p_id;
    return;
  end if;
  j:=semantic_indexing.lock_job(p_id,p_lease);
  if p_action='heartbeat' then
    update semantic_indexing.indexes set lease_until=clock_timestamp()+interval '90 seconds',updated_at=clock_timestamp() where id=p_id;
  elsif p_action in ('retry','fail') then
    update semantic_indexing.indexes set status=case when p_action='retry' and attempts<3 then 'retryable' else 'failed' end,
      failure=p_failure,failure_path=p_path,lease=null,lease_until=null,retry_at=clock_timestamp()+interval '30 seconds',updated_at=clock_timestamp() where id=p_id;
  else raise exception 'Invalid semantic action'; end if;
end $$;

create function semantic_indexing.plan_file(p_id uuid,p_lease uuid,p_file uuid,p_plan text,p_bytes int,p_input_bytes int,p_units int,p_whitespace int)
returns boolean language plpgsql security definer set search_path='' as $$
declare j semantic_indexing.indexes; f public.files; old semantic_indexing.files;
begin
  j:=semantic_indexing.lock_job(p_id,p_lease);
  select * into strict f from public.files where id=p_file and organization_id=j.organization_id and analysis_id=j.analysis_id
    and publication_id=j.publication_id and skip_reason is null and content_status in ('stored','absent');
  insert into semantic_indexing.files values(p_id,p_file,p_plan,p_bytes,p_input_bytes,p_units,p_whitespace,false) on conflict do nothing;
  select * into strict old from semantic_indexing.files where index_id=p_id and file_id=p_file;
  if row(old.plan_digest,old.source_bytes,old.input_bytes,old.expected_units,old.whitespace_chunks)
    is distinct from row(p_plan,p_bytes,p_input_bytes,p_units,p_whitespace) then raise exception 'Conflicting source plan'; end if;
  if j.lease_until<=clock_timestamp() then raise exception 'Expired semantic plan' using errcode='SI001'; end if;
  return old.complete;
end $$;

create function semantic_indexing.commit_batch(p_id uuid,p_lease uuid,p_batch jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare j semantic_indexing.indexes; item jsonb; f public.files; v extensions.vector; old semantic_indexing.vectors; o semantic_indexing.occurrences;
begin
  j:=semantic_indexing.lock_job(p_id,p_lease);
  if jsonb_typeof(p_batch)<>'array' or jsonb_array_length(p_batch) not between 1 and 4 or octet_length(p_batch::text)>524288 then raise exception 'Invalid semantic batch'; end if;
  for item in select value from jsonb_array_elements(p_batch) loop
    select * into strict f from public.files where id=(item->>'fileId')::uuid and organization_id=j.organization_id
      and analysis_id=j.analysis_id and publication_id=j.publication_id and skip_reason is null and content_status in ('stored','absent')
      and path=item->>'path' and hash=item->>'contentHash';
    if not exists(select 1 from semantic_indexing.files where index_id=p_id and file_id=f.id)
      or not exists(select 1 from public.file_contents where organization_id=j.organization_id and content_hash=f.hash and size>=(item->>'endByte')::int)
      then raise exception 'Invalid source occurrence'; end if;
    if exists(select 1 from semantic_indexing.files where index_id=p_id and file_id=f.id and complete)
      then raise exception 'Source plan already complete'; end if;
    if item->'vector' is not null and item->'vector'<>'null'::jsonb then
      v:=(item->'vector')::text::extensions.vector;
      if extensions.vector_dims(v)<>j.dimensions or extensions.vector_norm(v)=0
        or (j.identity->>'normalization'='l2' and abs(extensions.vector_norm(v)-1)>0.001) then raise exception 'Invalid vector'; end if;
      insert into semantic_indexing.vectors(organization_id,project_id,space_id,policy,input_id,dimensions,value)
        values(j.organization_id,j.project_id,j.space_id,j.policy,item->>'inputId',j.dimensions,v) on conflict do nothing;
    end if;
    select * into strict old from semantic_indexing.vectors where organization_id=j.organization_id and project_id=j.project_id
      and space_id=j.space_id and policy=j.policy and input_id=item->>'inputId' for update;
    if old.dimensions<>j.dimensions or (item->'vector' is not null and item->'vector'<>'null'::jsonb and old.value operator(extensions.<>) v) then raise exception 'Conflicting vector identity'; end if;
    update semantic_indexing.vectors set last_used_at=clock_timestamp() where organization_id=j.organization_id and project_id=j.project_id
      and space_id=j.space_id and policy=j.policy and input_id=item->>'inputId';
    insert into semantic_indexing.occurrences values(j.organization_id,j.project_id,j.analysis_id,j.publication_id,j.id,j.space_id,j.policy,
      item->>'unitId',item->>'chunkId',item->>'inputId',f.id,f.path,f.hash,(item->>'startByte')::int,(item->>'endByte')::int,
      item->'metadata',(item->>'reused')::boolean) on conflict do nothing;
    select * into strict o from semantic_indexing.occurrences where index_id=p_id and unit_id=item->>'unitId';
    if row(o.input_id,o.file_id,o.chunk_id,o.start_byte,o.end_byte,o.metadata)
      is distinct from row(item->>'inputId',f.id,item->>'chunkId',(item->>'startByte')::int,(item->>'endByte')::int,item->'metadata')
      then raise exception 'Conflicting occurrence identity'; end if;
  end loop;
  if j.lease_until<=clock_timestamp() then raise exception 'Expired semantic commit' using errcode='SI001'; end if;
end $$;

create function semantic_indexing.finish(p_id uuid,p_lease uuid,p_file uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare j semantic_indexing.indexes; f semantic_indexing.files; actual text;
begin
  j:=semantic_indexing.lock_job(p_id,p_lease);
  if p_file is not null then
    select * into strict f from semantic_indexing.files where index_id=p_id and file_id=p_file;
    select '['||coalesce(string_agg('["'||unit_id||'","'||input_id||'","'||chunk_id||'",'||start_byte||','||end_byte||']',',' order by unit_id collate "C"),'')||']'
      into actual from semantic_indexing.occurrences where index_id=p_id and file_id=p_file;
    if (select count(*) from semantic_indexing.occurrences where index_id=p_id and file_id=p_file)<>f.expected_units
      or (select coalesce(sum(end_byte-start_byte),0) from semantic_indexing.occurrences where index_id=p_id and file_id=p_file)<>f.input_bytes
      or encode(extensions.digest(convert_to(actual,'UTF8'),'sha256'),'hex')<>f.plan_digest
      then raise exception 'Incomplete source coverage'; end if;
    update semantic_indexing.files set complete=true where index_id=p_id and file_id=p_file;
  else
    if (select count(*) from semantic_indexing.files where index_id=p_id and complete)<>j.expected_files
      or exists(select 1 from semantic_indexing.files where index_id=p_id and not complete)
      or not semantic_indexing.sources_eligible(j)
      then raise exception 'Incomplete semantic index'; end if;
    update semantic_indexing.indexes set status='ready',lease=null,lease_until=null,failure=null,updated_at=clock_timestamp() where id=p_id;
  end if;
  if j.lease_until<=clock_timestamp() then raise exception 'Expired semantic completion' using errcode='SI001'; end if;
end $$;

-- These functions are explicitly operator-only. Tenant browsers cannot enqueue,
-- cancel, authorize external processing, inspect private vectors or assume worker.
create function semantic_indexing.authorize_remote(p_org text,p_project uuid,p_allow boolean) returns void
language plpgsql security definer set search_path='' as $$ begin
  perform 1 from public.projects where id=p_project and organization_id=p_org for update;
  if not found then raise exception 'Unknown project'; end if;
  if p_allow then insert into semantic_indexing.remote_authorizations values(p_org,p_project,clock_timestamp()) on conflict do nothing;
  else delete from semantic_indexing.remote_authorizations where organization_id=p_org and project_id=p_project; end if;
end $$;

create function public.semantic_index_status(p_org text,p_analysis uuid,p_publication uuid,p_space text,p_policy text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare j semantic_indexing.indexes; stats jsonb;
begin
  if nullif(auth.jwt()->>'sub','') is null or not public.analysis_publication_visible(p_org,p_analysis,p_publication)
    then raise exception 'Semantic access denied' using errcode='42501'; end if;
  select * into j from semantic_indexing.indexes where organization_id=p_org and analysis_id=p_analysis
    and publication_id=p_publication and space_id=p_space and policy=p_policy;
  if not found then return jsonb_build_object('status','unavailable'); end if;
  if j.status='ready' and not semantic_indexing.sources_eligible(j) then return jsonb_build_object('status','unavailable','reason','source-ineligible'); end if;
  select jsonb_build_object('filesExamined',count(*),'filesComplete',count(*) filter(where complete),
    'expectedInputs',coalesce(sum(expected_units),0),'whitespaceChunks',coalesce(sum(whitespace_chunks),0)) into stats
    from semantic_indexing.files where index_id=j.id;
  return stats||jsonb_build_object('id',j.id,'status',j.status,'expectedFiles',j.expected_files,'identity',j.identity,
    'publicationId',j.publication_id,'coverageDigest',j.coverage_digest,'failure',j.failure,'failurePath',j.failure_path,'attempts',j.attempts,
    'discoveryComplete',(select count(*)=j.expected_files from semantic_indexing.files where index_id=j.id),
    'persistedOccurrences',(select count(*) from semantic_indexing.occurrences where index_id=j.id),
    'reusedInputs',(select count(*) from semantic_indexing.occurrences where index_id=j.id and reused),
    'newInputs',(select count(*) from semantic_indexing.occurrences where index_id=j.id and not reused));
end $$;

create function public.search_semantic_candidates(p_org text,p_analysis uuid,p_publication uuid,p_space text,p_policy text,p_vector text,p_top_k int)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare j semantic_indexing.indexes; q extensions.vector; result jsonb;
begin
  if nullif(auth.jwt()->>'sub','') is null or not public.analysis_publication_visible(p_org,p_analysis,p_publication)
    then raise exception 'Semantic access denied' using errcode='42501'; end if;
  if p_top_k is null or p_top_k not between 1 and 100 or p_vector is null or octet_length(p_vector)>200000 then raise exception 'Invalid semantic query'; end if;
  q:=p_vector::extensions.vector;
  if extensions.vector_dims(q) not between 1 and 8192 or extensions.vector_norm(q)=0 then raise exception 'Invalid query vector'; end if;
  select * into j from semantic_indexing.indexes where organization_id=p_org and analysis_id=p_analysis and publication_id=p_publication
    and space_id=p_space and policy=p_policy and status='ready';
  if not found or not semantic_indexing.sources_eligible(j) then return jsonb_build_object('status','unavailable','candidates','[]'::jsonb); end if;
  if extensions.vector_dims(q)<>j.dimensions or (j.identity->>'normalization'='l2' and abs(extensions.vector_norm(q)-1)>0.001)
    then raise exception 'Invalid query vector'; end if;
  select coalesce(jsonb_agg(to_jsonb(c)),'[]'::jsonb) into result from (
    select o.unit_id,o.chunk_id,o.file_id,o.path,o.content_hash,o.start_byte,o.end_byte,o.metadata,
      v.value operator(extensions.<=>) q as distance
    from semantic_indexing.occurrences o join semantic_indexing.vectors v
      on (v.organization_id,v.project_id,v.space_id,v.policy,v.input_id)=(o.organization_id,o.project_id,o.space_id,o.policy,o.input_id)
    join public.files f on f.id=o.file_id and f.organization_id=o.organization_id and f.analysis_id=o.analysis_id and f.publication_id=o.publication_id
    where o.index_id=j.id and f.skip_reason is null and f.content_status in ('stored','absent') and f.hash=o.content_hash
    order by distance,o.unit_id collate "C" limit p_top_k
  ) c;
  return jsonb_build_object('status','ready','indexId',j.id,'publicationId',j.publication_id,'spaceId',j.space_id,'candidates',result);
end $$;

create function semantic_indexing.gc(p_org text,p_project uuid,p_execute boolean default false,p_limit int default 100)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ids uuid[]; keys text[]; n int; m int;
begin
  if p_limit is null or p_limit not between 1 and 1000 then raise exception 'Invalid GC budget'; end if;
  perform 1 from public.projects where id=p_project and organization_id=p_org for update;
  if not found then raise exception 'Unknown project'; end if;
  select array_agg(id) into ids from (select i.id from semantic_indexing.indexes i
    where organization_id=p_org and project_id=p_project and updated_at<clock_timestamp()-interval '7 days'
    and (status in ('pending','retryable','failed','cancelled','superseded') or (status='running' and lease_until<=clock_timestamp())
      or not exists(select 1 from public.analyses a where a.id=i.analysis_id and a.active_publication_id=i.publication_id))
    order by updated_at,id limit p_limit for update skip locked) x;
  n:=coalesce(cardinality(ids),0);
  if p_execute then delete from semantic_indexing.indexes where id=any(ids); end if;
  -- Project lock serializes reference creation with collection. FK RESTRICT is
  -- a second boundary, including writes outside this maintenance function.
  select array_agg(k) into keys from (select space_id||':'||policy||':'||input_id k from semantic_indexing.vectors v
    where organization_id=p_org and project_id=p_project and last_used_at<clock_timestamp()-interval '1 day'
      and not exists(select 1 from semantic_indexing.occurrences o where (o.organization_id,o.project_id,o.space_id,o.policy,o.input_id)
        =(v.organization_id,v.project_id,v.space_id,v.policy,v.input_id))
    order by last_used_at,input_id limit p_limit for update skip locked) x;
  m:=coalesce(cardinality(keys),0);
  if p_execute then delete from semantic_indexing.vectors where organization_id=p_org and project_id=p_project
    and space_id||':'||policy||':'||input_id=any(keys); end if;
  return jsonb_build_object('execute',p_execute,'indexes',n,'vectors',m);
end $$;

revoke all on all functions in schema semantic_indexing from public,anon,authenticated,service_role;
grant execute on function semantic_indexing.claim(text,text,text),semantic_indexing.control(uuid,uuid,text,text,text),
  semantic_indexing.plan_file(uuid,uuid,uuid,text,int,int,int,int),semantic_indexing.commit_batch(uuid,uuid,jsonb),
  semantic_indexing.finish(uuid,uuid,uuid),semantic_indexing.authorize_remote(text,uuid,boolean),semantic_indexing.gc(text,uuid,boolean,int)
  to anatomy_embedding_worker;
revoke all on function public.enqueue_semantic_index(text,uuid,jsonb,text,text,text),
  public.semantic_index_status(text,uuid,uuid,text,text),public.search_semantic_candidates(text,uuid,uuid,text,text,text,int) from public,anon,authenticated,service_role;
grant execute on function public.enqueue_semantic_index(text,uuid,jsonb,text,text,text) to service_role,anatomy_embedding_worker;
grant execute on function public.semantic_index_status(text,uuid,uuid,text,text),public.search_semantic_candidates(text,uuid,uuid,text,text,text,int) to authenticated;

-- Read-only source privileges for the trusted worker; no API membership.
grant select on public.projects to anatomy_embedding_worker;
create policy embedding_worker_read on public.projects for select to anatomy_embedding_worker using (true);
grant select on public.analyses to anatomy_embedding_worker;
create policy embedding_worker_read on public.analyses for select to anatomy_embedding_worker using (true);
grant select on public.analysis_publications to anatomy_embedding_worker;
create policy embedding_worker_read on public.analysis_publications for select to anatomy_embedding_worker using (true);
grant select on public.file_contents to anatomy_embedding_worker;
create policy embedding_worker_read on public.file_contents for select to anatomy_embedding_worker using (true);
grant select on public.analysis_compatibility_metadata_fragments to anatomy_embedding_worker;
create policy embedding_worker_read on public.analysis_compatibility_metadata_fragments for select to anatomy_embedding_worker using (true);
grant select on public.file_roles to anatomy_embedding_worker;
create policy embedding_worker_read on public.file_roles for select to anatomy_embedding_worker using (true);
grant select on public.edges to anatomy_embedding_worker;
create policy embedding_worker_read on public.edges for select to anatomy_embedding_worker using (true);
grant select on public.routes to anatomy_embedding_worker;
create policy embedding_worker_read on public.routes for select to anatomy_embedding_worker using (true);
grant select on public.manifests to anatomy_embedding_worker;
create policy embedding_worker_read on public.manifests for select to anatomy_embedding_worker using (true);
grant select on public.dependencies to anatomy_embedding_worker;
create policy embedding_worker_read on public.dependencies for select to anatomy_embedding_worker using (true);
grant select on public.symbols to anatomy_embedding_worker;
create policy embedding_worker_read on public.symbols for select to anatomy_embedding_worker using (true);
grant select on public.config_references to anatomy_embedding_worker;
create policy embedding_worker_read on public.config_references for select to anatomy_embedding_worker using (true);
grant select on public.entry_points to anatomy_embedding_worker;
create policy embedding_worker_read on public.entry_points for select to anatomy_embedding_worker using (true);
grant select on public.files to anatomy_embedding_worker;
create policy embedding_worker_read on public.files for select to anatomy_embedding_worker using (true);
grant select on public.semantic_sources to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_sources for select to anatomy_embedding_worker using (true);
grant select on public.semantic_contexts to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_contexts for select to anatomy_embedding_worker using (true);
grant select on public.semantic_containers to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_containers for select to anatomy_embedding_worker using (true);
grant select on public.semantic_container_roots to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_container_roots for select to anatomy_embedding_worker using (true);
grant select on public.semantic_memberships to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_memberships for select to anatomy_embedding_worker using (true);
grant select on public.semantic_spans to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_spans for select to anatomy_embedding_worker using (true);
grant select on public.semantic_declarations to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_declarations for select to anatomy_embedding_worker using (true);
grant select on public.semantic_declaration_sites to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_declaration_sites for select to anatomy_embedding_worker using (true);
grant select on public.semantic_synthetic_bases to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_synthetic_bases for select to anatomy_embedding_worker using (true);
grant select on public.semantic_type_uses to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_type_uses for select to anatomy_embedding_worker using (true);
grant select on public.semantic_resolutions to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_resolutions for select to anatomy_embedding_worker using (true);
grant select on public.semantic_resolution_targets to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_resolution_targets for select to anatomy_embedding_worker using (true);
grant select on public.semantic_type_names to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_type_names for select to anatomy_embedding_worker using (true);
grant select on public.semantic_signatures to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_signatures for select to anatomy_embedding_worker using (true);
grant select on public.semantic_signature_parameters to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_signature_parameters for select to anatomy_embedding_worker using (true);
grant select on public.semantic_signature_returns to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_signature_returns for select to anatomy_embedding_worker using (true);
grant select on public.semantic_evidence to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_evidence for select to anatomy_embedding_worker using (true);
grant select on public.semantic_evidence_spans to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_evidence_spans for select to anatomy_embedding_worker using (true);
grant select on public.semantic_evidence_premises to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_evidence_premises for select to anatomy_embedding_worker using (true);
grant select on public.semantic_occurrences to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_occurrences for select to anatomy_embedding_worker using (true);
grant select on public.semantic_occurrence_type_arguments to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_occurrence_type_arguments for select to anatomy_embedding_worker using (true);
grant select on public.semantic_occurrence_targets to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_occurrence_targets for select to anatomy_embedding_worker using (true);
grant select on public.semantic_relations to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_relations for select to anatomy_embedding_worker using (true);
grant select on public.semantic_assessments to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_assessments for select to anatomy_embedding_worker using (true);
grant select on public.semantic_assessment_files to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_assessment_files for select to anatomy_embedding_worker using (true);
grant select on public.semantic_assessment_capabilities to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_assessment_capabilities for select to anatomy_embedding_worker using (true);
grant select on public.semantic_capability_reasons to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_capability_reasons for select to anatomy_embedding_worker using (true);
grant select on public.semantic_diagnostics to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_diagnostics for select to anatomy_embedding_worker using (true);
grant select on public.semantic_assessment_diagnostics to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_assessment_diagnostics for select to anatomy_embedding_worker using (true);
grant select on public.semantic_incomplete_targets to anatomy_embedding_worker;
create policy embedding_worker_read on public.semantic_incomplete_targets for select to anatomy_embedding_worker using (true);
grant select on public.analysis_compatibility_metadata to anatomy_embedding_worker;
create policy embedding_worker_read on public.analysis_compatibility_metadata for select to anatomy_embedding_worker using (true);
grant select on public.analysis_compatibility_symbol_extras to anatomy_embedding_worker;
create policy embedding_worker_read on public.analysis_compatibility_symbol_extras for select to anatomy_embedding_worker using (true);
grant select on public.analysis_compatibility_dependency_extras to anatomy_embedding_worker;
create policy embedding_worker_read on public.analysis_compatibility_dependency_extras for select to anatomy_embedding_worker using (true);
grant select on public.analysis_compatibility_text_overrides to anatomy_embedding_worker;
create policy embedding_worker_read on public.analysis_compatibility_text_overrides for select to anatomy_embedding_worker using (true);
