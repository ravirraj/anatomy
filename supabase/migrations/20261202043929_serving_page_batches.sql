-- Transport batching only. Each frame is produced by the unchanged serving
-- page RPC (same RLS, live eligibility/freeze fence, 1..16 rows and codecs).
-- A batch is capped at 16 frames AND 512 KiB, below the old single-page wire cap.
create function public.read_serving_publication_batch(
  p_org text,p_analysis uuid,p_publication uuid,p_attempt bigint,p_freeze_token text,
  p_family text,p_after jsonb,p_limit integer,p_pages integer
) returns json language plpgsql stable security invoker set search_path='' as $$
declare frames json[] := array[]::json[]; frame json; response json;
  cursor_value jsonb := p_after; i integer;
begin
  if p_pages is null or p_pages not between 1 and 16 then
    raise sqlstate 'SR002' using message='invalid serving batch request';
  end if;
  for i in 1..p_pages loop
    frame := public.read_serving_publication_page(p_org,p_analysis,p_publication,
      p_attempt,p_freeze_token,p_family,cursor_value,p_limit);
    response := pg_catalog.json_build_object('pages',pg_catalog.array_append(frames,frame));
    if pg_catalog.octet_length(response::text)>524288 then
      if pg_catalog.cardinality(frames)=0 then
        -- Older legal pages can exceed this smaller transport-batch bound.
        -- The client may use the unchanged single-page RPC for those.
        raise sqlstate 'SR003' using message='serving batch budget exceeded';
      end if;
      exit;
    end if;
    frames := pg_catalog.array_append(frames,frame);
    cursor_value := (frame->'nextCursor')::jsonb;
    exit when cursor_value is null or cursor_value='null'::jsonb;
  end loop;
  return pg_catalog.json_build_object('pages',frames);
end $$;
revoke all on function public.read_serving_publication_batch(text,uuid,uuid,bigint,text,text,jsonb,integer,integer)
  from public,anon,service_role;
grant execute on function public.read_serving_publication_batch(text,uuid,uuid,bigint,text,text,jsonb,integer,integer)
  to authenticated;
