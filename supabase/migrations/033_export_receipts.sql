-- Local proposal after 026 and 031. A delivery covers (from, through].
-- The authenticated handler checks the raw + normalized store tally against
-- that immutable revision range before this compare-and-set. An old receipt
-- never replaces a newer one, including when an idle client polls again.
alter table public.export_receipts add column if not exists range_checked boolean not null default false;
create index if not exists export_receipts_range_idx
  on public.export_receipts (consumer,through_revision_id) where range_checked;
create index if not exists export_source_revision_idx
  on public.measurement_revisions (source,revision_id desc);

create or replace function public.ack_export(
  p_consumer text, p_from bigint, p_through bigint, p_received integer, p_inserted integer,
  p_duplicate integer, p_refused integer, p_refused_sources text[], p_refusals jsonb
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  current_id bigint;
  prior jsonb;
  receipt jsonb;
  answer jsonb;
  n integer;
begin
  if p_consumer is null or p_consumer !~ '^[a-z0-9][a-z0-9_.:-]{1,79}$'
    or p_from is null or p_through is null or p_from < 0 or p_through < p_from or p_through > 9007199254740991
    or p_received is null or p_inserted is null or p_duplicate is null or p_refused is null
    or least(p_received,p_inserted,p_duplicate,p_refused) < 0
    or greatest(p_received,p_inserted,p_duplicate,p_refused) > 40000
    or p_received < p_inserted::bigint + p_duplicate
    or p_received > p_inserted::bigint + p_duplicate + p_refused
    or p_refused_sources is null or cardinality(p_refused_sources) > least(p_refused,200)
    or (p_refused > 0) <> (cardinality(p_refused_sources) > 0)
    or cardinality(p_refused_sources) <> (select count(distinct s) from unnest(p_refused_sources) as s)
    or p_refusals is null or jsonb_typeof(p_refusals) <> 'array'
    or (p_from = p_through and greatest(p_received,p_refused) > 0) then
    raise exception 'Invalid export receipt' using errcode='22023';
  end if;

  -- One short lock per consumer, including its first acknowledgement.
  perform pg_advisory_xact_lock(hashtextextended('pulse:ack:' || p_consumer, 0));
  select through_revision_id,last_receipt into current_id,prior
    from public.export_checkpoints where consumer=p_consumer for update;
  current_id := coalesce(current_id,0);
  receipt := jsonb_build_object('from',p_from,'through',p_through,'received',p_received,'inserted',p_inserted,
    'duplicate',p_duplicate,'refused',p_refused,'refused_sources',to_jsonb(p_refused_sources),'checked',true);
  answer := jsonb_build_object('consumer',p_consumer,'through_revision_id',p_through,'checked',true);
  if p_through = current_id and (p_from = p_through or prior = receipt) then
    return answer || '{"replayed":true}'::jsonb;
  end if;
  if p_from <> current_id or p_through <= current_id then
    raise exception 'Stale or conflicting export range' using errcode='PT409';
  end if;
  if not exists (select 1 from public.measurement_revisions where revision_id=p_through) then
    raise exception 'Unobserved end of range' using errcode='PT409';
  end if;
  select count(*) into n from (select 1 from public.measurement_revisions
    where revision_id>p_from and revision_id<=p_through limit 20001) revisions;
  if n > 20000 or p_inserted+p_duplicate+p_refused > n*2 or exists (
      select 1 from unnest(p_refused_sources) as s where not exists (
        select 1 from public.measurement_revisions where revision_id>p_from and revision_id<=p_through and source=s
      )) then
    raise exception 'Receipt exceeds export range' using errcode='PT409';
  end if;
  insert into public.export_receipts (consumer,from_revision_id,through_revision_id,received,inserted,
    duplicate,refused,refused_sources,refusals,range_checked)
    values (p_consumer,p_from,p_through,p_received,p_inserted,p_duplicate,p_refused,p_refused_sources,p_refusals,true);
  insert into public.export_checkpoints (consumer,through_revision_id,acked_at,last_receipt)
    values (p_consumer,p_through,clock_timestamp(),receipt)
    on conflict (consumer) do update set through_revision_id=excluded.through_revision_id,
      acked_at=excluded.acked_at,last_receipt=excluded.last_receipt;
  return answer || '{"replayed":false}'::jsonb;
end;
$$;
revoke all on function public.ack_export(text,bigint,bigint,integer,integer,integer,integer,text[],jsonb)
  from public, anon, authenticated;
grant execute on function public.ack_export(text,bigint,bigint,integer,integer,integer,integer,text[],jsonb)
  to service_role;

-- Read the active measurements, receipt for each current identity and
-- cursor in one snapshot. Refusals are named only at source granularity.
-- A clean sibling cannot establish acceptance of a refused measurement.
create or replace function public.export_delivery_evidence(
  p_consumer text, p_sources text[], p_since date, p_until date
) returns jsonb
language sql stable security invoker set search_path = pg_catalog, public as $$
with
  input as (select distinct unnest(p_sources) as source),
  cursor_row as (
    select through_revision_id,acked_at,last_receipt from public.export_checkpoints where consumer=p_consumer
  ),
  boundary as (select case when p_consumer is null then null else
    coalesce((select through_revision_id from cursor_row),0) end as id),
  observations as (
    select source,id,date,metadata from public.signals
      where source=any(p_sources) and date between p_since and p_until
    union all
    select 'fwi',id,date,metadata from public.fwi_scores
      where date between p_since and p_until
  ),
  live as (
    select source,id,date from observations
    where coalesce(metadata->>'simulated','false') in ('false','0')
      and coalesce(metadata->>'estimated','false') in ('false','0')
      and coalesce(metadata->>'synthetic','false') in ('false','0')
      and (metadata #>> '{data_quality,supply}') is distinct from 'simulated_estimate'
      and (metadata #>> '{data_quality,supply_simulation_tag}') is null
  ),
  periods as (select source,min(date) as first_day,max(date) as last_day from live group by source),
  recent as (
    select r.revision_id,r.source,r.row_id,r.observed_on,r.signal_type,r.category,r.op,
      coalesce(r.metadata->>'geography','US') as geography,
      coalesce(r.metadata->>'simulated','false') not in ('false','0')
        or coalesce(r.metadata->>'estimated','false') not in ('false','0')
        or coalesce(r.metadata->>'synthetic','false') not in ('false','0')
        or coalesce(r.metadata #>> '{data_quality,supply}','')='simulated_estimate'
        or r.metadata #>> '{data_quality,supply_simulation_tag}' is not null as excluded
    from public.measurement_revisions r
    where r.source=any(p_sources) and r.observed_on between p_since and p_until
  ),
  identities as (
    select distinct on (source,row_id,observed_on,signal_type,category,geography) *
    from recent order by source,row_id,observed_on,signal_type,category,geography,revision_id desc
  ),
  current_rows as (
    select i.*, (i.op='delete' or (i.op='update' and i.excluded)) as withdrawal,
      r.through_revision_id is not null as checked, coalesce(i.source=any(r.refused_sources),false) as refused
    from identities i cross join boundary b
    left join public.export_receipts r on r.consumer=p_consumer and r.range_checked
      and r.from_revision_id<i.revision_id and r.through_revision_id>=i.revision_id and r.through_revision_id<=b.id
  ),
  proof as (
    select o.source,bool_and(coalesce(c.checked,false)) as checked
    from live o join periods w on w.source=o.source and w.last_day=o.date
      left join current_rows c on c.row_id=o.id and c.observed_on=o.date and c.source=o.source
        and c.op<>'delete' and not c.excluded
    group by o.source
  ),
  disposition as (
    select source,count(*) filter (where withdrawal) as withdrawals,
      bool_or(refused and not withdrawal) as refused from current_rows group by source
  ),
  summaries as (
    select i.source, w.first_day, w.last_day, last_rev.revision_id, last_rev.recorded_at,
      coalesce(a.checked,false) as covered,coalesce(d.refused,false) as refused,coalesce(d.withdrawals,0) as withdrawals,
      case when b.id is null then null else (select count(*) from public.measurement_revisions r
        where r.source=i.source and r.revision_id>b.id) end as pending,
      (select jsonb_build_object('status',h.status,'last_checked',h.last_checked,'last_success',h.last_success)
        from public.data_source_health h where h.source=i.source and h.pipeline='fwi') as health
    from input i cross join boundary b
      left join periods w on i.source=w.source
      left join proof a on i.source=a.source
      left join disposition d on i.source=d.source
      left join lateral (select revision_id,recorded_at from public.measurement_revisions
        where source=i.source order by revision_id desc limit 1) last_rev on true
  )
  select jsonb_build_object('checkpoint',(select id from boundary),
    'receipt',(select last_receipt || jsonb_build_object('acked_at',acked_at) from cursor_row),
    'sources',(select jsonb_agg(to_jsonb(s) order by s.source) from summaries s));
$$;
revoke all on function public.export_delivery_evidence(text,text[],date,date) from public, anon, authenticated;
grant execute on function public.export_delivery_evidence(text,text[],date,date) to service_role;
