-- Extend 025. Deploy with the generator paused. The curated tables are left
-- intact. Only the service may read the sample or change the visible week.
begin;

create table if not exists public.content_radar_membership (
  generation_id uuid primary key references public.content_radar_generations(generation_id),
  snapshot_token text not null,
  selected_ids jsonb not null,
  members jsonb not null,
  request_digest text not null
);
alter table public.content_radar_membership enable row level security;
revoke all on public.content_radar_membership from public, anon, authenticated, service_role;
grant select on public.content_radar_membership to service_role;

-- Check the complete input, prior publications and scoring history before
-- switching. The token is an optimistic concurrency check, never an access key.
create or replace function public.content_radar_token(p_week_start date)
returns text language sql stable security invoker set search_path = pg_catalog as $$
  select md5(jsonb_build_array(
    p_week_start,
    (select md5(string_agg(md5(to_jsonb(d)::text),'' order by d.id))
       from public.content_signals d where week_start=p_week_start),
    (select md5(string_agg(md5(to_jsonb(t)::text),'' order by t.id))
       from public.content_topics t where week_start<=p_week_start or is_seed),
    (select md5(to_jsonb(b)::text) from public.content_briefs b where week_start=p_week_start)
  )::text);
$$;

create or replace function public.publish_content_radar_v2(
  p_generation_id uuid, p_week_start date, p_topics jsonb, p_questions jsonb,
  p_brief jsonb, p_selection jsonb, p_token text, p_members jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  n int;
  picked jsonb;
  counts jsonb;
  chosen_counts jsonb;
  old_digest text;
  result jsonb;
  request_hash text := md5(jsonb_build_array(p_week_start,p_topics,p_questions,p_brief,p_selection,p_token,p_members)::text);
  nt int := jsonb_array_length(p_topics);
  nq int := jsonb_array_length(p_questions);
  visible jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'radar_isolation'; end if;
  -- No model call or network traffic under lock. Serialise publication and
  -- exclude concurrent harvest writes only during the final short transaction.
  perform pg_advisory_xact_lock(775324901);
  lock table public.content_signals in share mode;
  select request_digest into old_digest from public.content_radar_membership where generation_id=p_generation_id;
  if found then
    if old_digest<>request_hash then raise exception 'radar_generation_conflict'; end if;
    if not exists (select 1 from public.content_briefs where week_start=p_week_start and metadata->>'generation_id'=p_generation_id::text)
      then raise exception 'radar_superseded'; end if;
    if not exists (
      select 1 from public.content_briefs b join public.content_radar_generations g
        on g.week_start=b.week_start and g.generation_id=p_generation_id
      where b.week_start=p_week_start and b.metadata->>'generation_id'=p_generation_id::text
        and b.topic_count=nt and b.question_count=nq and g.topic_count=nt and g.question_count=nq
        and g.status='published' and b.valid_until>clock_timestamp()
    ) or (select count(*) from public.content_topics where week_start=p_week_start and not is_seed)<>nt
      or (select count(*) from public.content_questions where week_start=p_week_start)<>nq
      or exists(select 1 from public.content_topics where week_start=p_week_start and not is_seed
        and metadata->>'generation_id' is distinct from p_generation_id::text)
      or exists(select 1 from public.content_questions where week_start=p_week_start
        and metadata->>'generation_id' is distinct from p_generation_id::text)
    then raise exception 'radar_incomplete_or_expired'; end if;
    return jsonb_build_object('status','published','generation_id',p_generation_id,'week_start',p_week_start,'topics',nt,'questions',nq,'replayed',true);
  end if;
  if p_token is distinct from public.content_radar_token(p_week_start) then raise exception 'radar_stale_snapshot'; end if;
  if (p_generation_id is not null and extract(isodow from p_week_start)=1
    and nt between 1 and 12 and nq between 0 and 40
    and (p_brief->>'topic_count')::int=nt and (p_brief->>'question_count')::int=nq
    and length(trim(p_brief->>'brief_md'))>0
    and p_brief#>>'{brief_json,week_start}'=p_week_start::text
    and (p_brief#>>'{brief_json,stats,topics}')::int=nt and (p_brief#>>'{brief_json,stats,questions}')::int=nq
    and (p_brief->>'valid_until')::timestamptz > clock_timestamp()
    and (p_brief->>'generated_at')::timestamptz < (p_brief->>'valid_until')::timestamptz
    and (p_brief->>'generated_at')::timestamptz <= clock_timestamp()+interval '5 minutes'
    and jsonb_typeof(p_members)='object'
    and p_selection->'complete'='true'::jsonb) is not true then raise exception 'radar_invalid_generation'; end if;

  select count(*) into n from public.content_signals where week_start=p_week_start;
  with ranked as (
    select id, source, row_number() over(order by
      (case when coalesce(rising_label,'')<>'' then 100 else 0 end
       + coalesce(rising_value,0)::float8 + coalesce(engagement,0)::float8) desc, id) pos
    from public.content_signals where week_start=p_week_start
  )
  select (select jsonb_agg(id order by pos) from ranked where pos<=450),
    (select jsonb_object_agg(source,c) from (select source,count(*) c from ranked group by source) g),
    (select jsonb_object_agg(source,c) from (select source,count(*) c from ranked where pos<=450 group by source) g)
  into picked,counts,chosen_counts;
  if (n between 8 and 20000 and n=(p_brief->>'doc_count')::int and n=(p_brief#>>'{brief_json,stats,docs}')::int
    and n=(p_selection->>'docs_read')::int and n=(p_selection->>'docs_available')::int
    and n=(p_selection#>>'{sample,of}')::int and least(n,450)=(p_selection#>>'{sample,size}')::int
    and picked=p_selection#>'{sample,selected_ids}' and counts=p_selection->'sources_read'
    and chosen_counts=p_selection#>'{sample,sources}') is not true then raise exception 'radar_invalid_sample'; end if;

  if (select count(*) from jsonb_object_keys(p_members))<>nt
    or exists(select 1 from jsonb_array_elements(p_topics) t
      where (length(trim(t->>'label'))>0 and length(trim(t->>'slug'))>0
        and (t->>'radar_score')::numeric between 0 and 100
        and jsonb_array_length(p_members->(t->>'slug'))=(t->>'doc_count')::int
        and (t->>'doc_count')::int>0 and picked @> (p_members->(t->>'slug'))
        and (select count(distinct id) from jsonb_array_elements_text(p_members->(t->>'slug')) x(id))=(t->>'doc_count')::int) is not true)
    or exists(select 1 from jsonb_array_elements(p_questions) q
      where (length(trim(q->>'question'))>0 and p_members ? (q->>'topic_slug')) is not true)
  then raise exception 'radar_invalid_members'; end if;

  visible := p_selection #- '{sample,selected_ids}';
  result := public.publish_content_radar(p_generation_id,p_week_start,p_topics,p_questions,
    jsonb_set(p_brief,'{brief_json,stats,selection}',visible),visible);
  insert into public.content_radar_membership values(p_generation_id,p_token,picked,p_members,request_hash);
  if (select count(*) from public.content_topics where week_start=p_week_start and not is_seed and metadata->>'generation_id'=p_generation_id::text)<>nt
    or (select count(*) from public.content_questions where week_start=p_week_start and metadata->>'generation_id'=p_generation_id::text)<>nq
    or not exists(select 1 from public.content_briefs where week_start=p_week_start and metadata->>'generation_id'=p_generation_id::text)
  then raise exception 'radar_incomplete_write'; end if;
  return result;
end;
$$;

-- The page and its fingerprint are obtained in one statement snapshot.
create or replace function public.content_radar_history(p_since date,p_limit int,p_offset int,p_revision text)
returns jsonb language sql stable security invoker set search_path = pg_catalog as $$
  with history as (
    select id,week_start,label,slug,taxonomy,radar_score,velocity,novelty,is_breakout,role,summary,
      row_number() over(order by week_start desc, radar_score desc, slug,id) pos
    from public.content_topics where not is_seed and week_start>=p_since
  ), scope as (
    select count(*) total,max(week_start) latest_week,md5(p_since::text||coalesce(string_agg(md5(to_jsonb(h)::text),'' order by pos),'')) revision from history h
  )
  select case when p_revision is not null and p_revision<>revision then jsonb_build_object('error','cursor_stale')
    else to_jsonb(scope)||jsonb_build_object('topics',coalesce((select jsonb_agg(to_jsonb(h)-'pos'-'id' order by pos)
      from history h where pos>p_offset and pos<=p_offset+least(p_limit,500)),'[]'::jsonb)) end from scope;
$$;
revoke execute on function public.publish_content_radar(uuid,date,jsonb,jsonb,jsonb,jsonb) from service_role;
revoke all on function public.content_radar_token(date), public.publish_content_radar_v2(uuid,date,jsonb,jsonb,jsonb,jsonb,text,jsonb), public.content_radar_history(date,int,int,text) from public,anon,authenticated;
grant execute on function public.content_radar_token(date), public.publish_content_radar_v2(uuid,date,jsonb,jsonb,jsonb,jsonb,text,jsonb), public.content_radar_history(date,int,int,text) to service_role;
commit;
