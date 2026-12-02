-- Native uuid keyset indexes for the 9 UUID-keyed compatibility tables.
-- PostgreSQL's uuid::text cast (uuid_out) and jsonb ->> (jsonb_array_element_text)
-- are not leakproof, which prevented RLS-protected keyset predicates from pushing
-- into Index Cond and caused O(N^2) scans across large publications.
create index if not exists files_serving_uuid_keyset_idx on public.files
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists edges_serving_uuid_keyset_idx on public.edges
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists symbols_serving_uuid_keyset_idx on public.symbols
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists routes_serving_uuid_keyset_idx on public.routes
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists manifests_serving_uuid_keyset_idx on public.manifests
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists dependencies_serving_uuid_keyset_idx on public.dependencies
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists config_references_serving_uuid_keyset_idx on public.config_references
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists entry_points_serving_uuid_keyset_idx on public.entry_points
  (organization_id, analysis_id, publication_id, id) where publication_id is not null;
create index if not exists file_roles_serving_uuid_keyset_idx on public.file_roles
  (organization_id, id, file_id);

create or replace function public.read_serving_publication_page(
  p_org text,p_analysis uuid,p_publication uuid,p_attempt bigint,p_freeze_token text,
  p_family text,p_after jsonb,p_limit integer
) returns json language plpgsql stable security invoker set search_path = '' as $$
declare
  s record; d record; k text; selected text; orders text := ''; outer_orders text := ''; args text := '';
  cursor_columns text := ''; boundary text := ''; i integer := 0; part jsonb;
  item record; items json[] := array[]::json[]; last_key json; next_key json;
  row_count integer := 0; row_bytes bigint := 0; n integer; response json;
  uuid_pk boolean := false;
  k_uuid uuid;
  k0_t text; k1_t text; k2_t text; k3_t text;
  k0_n bigint; k1_n bigint; k2_n bigint; k3_n bigint;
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

  uuid_pk := d.family = any(array[
    'file_roles','edges','routes','manifests','dependencies','symbols','config_references','entry_points','files'
  ]);

  if uuid_pk then
    part := p_after->0;
    cursor_columns := 'r.id';
    orders := 't.id';
    outer_orders := 'r.id';
    if p_after is not null then
      if pg_catalog.jsonb_typeof(part)<>'string'
        or (p_after->>0) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise sqlstate 'SR002' using message='invalid serving cursor';
      end if;
      k_uuid := (p_after->>0)::uuid;
      boundary := ' and t.id > $13';
    end if;
  else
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
        if i=0 then k0_n := (p_after->>0)::bigint; args := args||'$9';
        elsif i=1 then k1_n := (p_after->>1)::bigint; args := args||'$10';
        elsif i=2 then k2_n := (p_after->>2)::bigint; args := args||'$11';
        else k3_n := (p_after->>3)::bigint; args := args||'$12';
        end if;
      else
        if p_after is not null and pg_catalog.jsonb_typeof(part)<>'string' then
          raise sqlstate 'SR002' using message='invalid serving cursor';
        end if;
        orders := orders||pg_catalog.format('t.%I collate pg_catalog."C"',k);
        if i=0 then k0_t := (p_after->>0); args := args||'$5 collate pg_catalog."C"';
        elsif i=1 then k1_t := (p_after->>1); args := args||'$6 collate pg_catalog."C"';
        elsif i=2 then k2_t := (p_after->>2); args := args||'$7 collate pg_catalog."C"';
        else k3_t := (p_after->>3); args := args||'$8 collate pg_catalog."C"';
        end if;
      end if;
      i:=i+1;
    end loop;
    outer_orders := pg_catalog.replace(orders,'t.','r.');
    if p_after is not null then
      boundary := case when i=0 then ' and false' else ' and row('||orders||')>row('||args||')' end;
    end if;
  end if;

  -- Identifiers come from the immutable catalog and caller values are scalar-bound.
  for item in execute pg_catalog.format(
    'select pg_catalog.row_to_json(r) as payload,pg_catalog.json_build_array(%s) as cursor
     from (select %s from public.%I t where t.organization_id=$1 and %s%s%s limit $4) r%s',
    cursor_columns,selected,d.family,anatomy_serving_read.ownership(d.family),boundary,
    case when orders='' then '' else ' order by '||orders end,
    case when outer_orders='' then '' else ' order by '||outer_orders end)
    using p_org,p_analysis,p_publication,p_limit+1,k0_t,k1_t,k2_t,k3_t,k0_n,k1_n,k2_n,k3_n,k_uuid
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

create or replace function public.read_serving_publication_batch(
  p_org text,p_analysis uuid,p_publication uuid,p_attempt bigint,p_freeze_token text,
  p_family text,p_after jsonb,p_limit integer,p_pages integer
) returns json language plpgsql stable security invoker set search_path = '' as $$
declare
  s record; d record; k text; selected text; orders text := ''; outer_orders text := ''; args text := '';
  cursor_columns text := ''; boundary text := ''; i integer := 0; part jsonb;
  item record; items json[] := array[]::json[]; last_key json; next_key json;
  row_count integer := 0; row_bytes bigint := 0; n integer; frame json;
  frames json[] := array[]::json[]; batch_bytes bigint := 12; frame_bytes bigint;
  uuid_pk boolean := false;
  k_uuid uuid;
  k0_t text; k1_t text; k2_t text; k3_t text;
  k0_n bigint; k1_n bigint; k2_n bigint; k3_n bigint;
  total_fetched integer := 0;
  max_rows integer;
begin
  if p_pages is null or p_pages not between 1 and 16 then
    raise sqlstate 'SR002' using message='invalid serving batch request';
  end if;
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

  uuid_pk := d.family = any(array[
    'file_roles','edges','routes','manifests','dependencies','symbols','config_references','entry_points','files'
  ]);

  if uuid_pk then
    part := p_after->0;
    cursor_columns := 'r.id';
    orders := 't.id';
    outer_orders := 'r.id';
    if p_after is not null then
      if pg_catalog.jsonb_typeof(part)<>'string'
        or (p_after->>0) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise sqlstate 'SR002' using message='invalid serving cursor';
      end if;
      k_uuid := (p_after->>0)::uuid;
      boundary := ' and t.id > $13';
    end if;
  else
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
        if i=0 then k0_n := (p_after->>0)::bigint; args := args||'$9';
        elsif i=1 then k1_n := (p_after->>1)::bigint; args := args||'$10';
        elsif i=2 then k2_n := (p_after->>2)::bigint; args := args||'$11';
        else k3_n := (p_after->>3)::bigint; args := args||'$12';
        end if;
      else
        if p_after is not null and pg_catalog.jsonb_typeof(part)<>'string' then
          raise sqlstate 'SR002' using message='invalid serving cursor';
        end if;
        orders := orders||pg_catalog.format('t.%I collate pg_catalog."C"',k);
        if i=0 then k0_t := (p_after->>0); args := args||'$5 collate pg_catalog."C"';
        elsif i=1 then k1_t := (p_after->>1); args := args||'$6 collate pg_catalog."C"';
        elsif i=2 then k2_t := (p_after->>2); args := args||'$7 collate pg_catalog."C"';
        else k3_t := (p_after->>3); args := args||'$8 collate pg_catalog."C"';
        end if;
      end if;
      i:=i+1;
    end loop;
    outer_orders := pg_catalog.replace(orders,'t.','r.');
    if p_after is not null then
      boundary := case when i=0 then ' and false' else ' and row('||orders||')>row('||args||')' end;
    end if;
  end if;

  max_rows := p_limit * p_pages;
  for item in execute pg_catalog.format(
    'select pg_catalog.row_to_json(r) as payload,pg_catalog.json_build_array(%s) as cursor
     from (select %s from public.%I t where t.organization_id=$1 and %s%s%s limit $4) r%s',
    cursor_columns,selected,d.family,anatomy_serving_read.ownership(d.family),boundary,
    case when orders='' then '' else ' order by '||orders end,
    case when outer_orders='' then '' else ' order by '||outer_orders end)
    using p_org,p_analysis,p_publication,max_rows+1,k0_t,k1_t,k2_t,k3_t,k0_n,k1_n,k2_n,k3_n,k_uuid
  loop
    total_fetched := total_fetched + 1;
    if row_count = p_limit then
      next_key := last_key;
      frame := pg_catalog.json_build_object(
        'organizationId',p_org,'analysisId',p_analysis,'publicationId',p_publication,
        'attempt',p_attempt,'freezeToken',p_freeze_token,'rows',items,
        'rowCount',row_count,'physicalBytes',row_bytes,'nextCursor',next_key);
      frame_bytes := pg_catalog.octet_length(frame::text);
      if batch_bytes + frame_bytes + 1 > 524288 then
        if pg_catalog.cardinality(frames) = 0 then
          raise sqlstate 'SR003' using message='serving batch budget exceeded';
        end if;
        return pg_catalog.json_build_object('pages',frames);
      end if;
      frames := pg_catalog.array_append(frames, frame);
      batch_bytes := batch_bytes + frame_bytes + 1;
      items := array[]::json[];
      row_count := 0;
      row_bytes := 0;
      next_key := null;
      if pg_catalog.cardinality(frames) = p_pages then
        return pg_catalog.json_build_object('pages',frames);
      end if;
    end if;

    n := pg_catalog.octet_length(item.payload::text);
    if n>1048576 or exists(select 1 from pg_catalog.json_each(item.payload) j
      where pg_catalog.octet_length(j.value::text)>524288) then
      if pg_catalog.cardinality(frames) = 0 then
        raise sqlstate 'SR003' using message='serving batch budget exceeded';
      end if;
      return pg_catalog.json_build_object('pages',frames);
    end if;
    row_count := row_count+1;
    row_bytes := row_bytes+n;
    items := pg_catalog.array_append(items,item.payload);
    last_key := item.cursor;
  end loop;

  if row_count > 0 or pg_catalog.cardinality(frames) = 0 then
    frame := pg_catalog.json_build_object(
      'organizationId',p_org,'analysisId',p_analysis,'publicationId',p_publication,
      'attempt',p_attempt,'freezeToken',p_freeze_token,'rows',items,
      'rowCount',row_count,'physicalBytes',row_bytes,'nextCursor',null);
    frame_bytes := pg_catalog.octet_length(frame::text);
    if batch_bytes + frame_bytes + 1 > 524288 then
      if pg_catalog.cardinality(frames) = 0 then
        raise sqlstate 'SR003' using message='serving batch budget exceeded';
      end if;
      return pg_catalog.json_build_object('pages',frames);
    end if;
    frames := pg_catalog.array_append(frames, frame);
  end if;
  return pg_catalog.json_build_object('pages',frames);
end $$;
