-- Local candidate after 026. A checkpoint ordered by revision_id is safe only
-- if a later number cannot be visible before an earlier insert commits.
-- Lock at statement start, before taking source row locks or assigning ids.
-- This serialises short writers across the two small daily input tables.
-- Readers do not take the lock. The identity sequence must use CACHE 1.
do $$
begin
  if not exists (
    select 1 from pg_sequence where seqrelid =
      pg_get_serial_sequence('public.measurement_revisions','revision_id')::regclass
      and seqcache = 1 and seqincrement = 1 and not seqcycle
  ) then
    raise exception 'Verify measurement_revisions identity ordering before deployment';
  end if;
end;
$$;

create or replace function public.order_measurement_writes() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('pulse:measurement_revisions', 0));
  return null;
end;
$$;

create or replace trigger pulse_signals_write_order before insert or update or delete on public.signals
  for each statement execute function public.order_measurement_writes();
create or replace trigger pulse_fwi_write_order before insert or update or delete on public.fwi_scores
  for each statement execute function public.order_measurement_writes();
create or replace trigger pulse_revision_write_order before insert on public.measurement_revisions
  for each statement execute function public.order_measurement_writes();

-- The rounded score can stay the same when an input, vintage, band or weight
-- changes. Compare the evidence a reader can rely on. Array order, operator
-- notes, provider errors and the time of a rerun are not new measurements.
create or replace function public.fwi_revision_evidence(r public.fwi_scores)
returns jsonb language sql immutable security invoker set search_path = pg_catalog as $$
  select jsonb_build_object(
    'demand_score', r.demand_score, 'supply_score', r.supply_score,
    'momentum_score', r.momentum_score, 'confidence', r.confidence,
    'weights', r.weights, 'method', case
      when jsonb_typeof(r.metadata->'method') = 'object' then (r.metadata->'method') - 'computed_at'
      else r.metadata->'method' end,
    'band', r.metadata->'band',
    'votes', (select jsonb_agg(jsonb_build_object(
        'source',v->'source','pillar',v->'pillar','value',v->'value','as_of',v->'as_of','carried',v->'carried'
      ) order by v->>'source')
      from jsonb_array_elements(case when jsonb_typeof(r.metadata->'votes') = 'array'
        then r.metadata->'votes' else '[]'::jsonb end) v),
    'sources', (select jsonb_agg(distinct s order by s) from jsonb_array_elements(
      case when jsonb_typeof(r.metadata->'sources') = 'array' then r.metadata->'sources' else '[]'::jsonb end
    ) s where jsonb_typeof(s) = 'string'),
    'estimated', r.metadata->'estimated', 'synthetic', r.metadata->'synthetic',
    'simulated', case when r.metadata #>> '{data_quality,supply}' = 'simulated_estimate'
                          or r.metadata #>> '{data_quality,supply_simulation_tag}' is not null
                     then 'true'::jsonb else r.metadata->'simulated' end
  );
$$;
revoke all on function public.fwi_revision_evidence(public.fwi_scores) from public, anon, authenticated;

create or replace function public.record_fwi_revision() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  r public.fwi_scores%rowtype;
  evidence jsonb;
  operation text := lower(tg_op);
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  evidence := public.fwi_revision_evidence(r);
  if tg_op = 'UPDATE'
     and (new.id,new.date) is not distinct from (old.id,old.date)
     and new.overall_score is not distinct from old.overall_score
     and evidence is not distinct from public.fwi_revision_evidence(old) then
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.id,new.date) is distinct from (old.id,old.date) then
    insert into public.measurement_revisions
      (entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata)
    values ('fwi_score', old.id, 'delete', old.date, 'fwi', 'composite', 'overall', null, null, '{}'::jsonb);
    operation := 'insert';
  end if;
  insert into public.measurement_revisions
    (entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata)
  values ('fwi_score', r.id, operation, r.date, 'fwi', 'composite', 'overall', null, r.overall_score, evidence);
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- A category or date correction changes the identity, even at equal values.
-- Record withdrawal of the old series and insertion on the new one together.
create or replace function public.record_signal_revision() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  r public.signals%rowtype;
  operation text := lower(tg_op);
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE' then
    if (new.id,new.date,new.source,new.signal_type,new.category,new.metadata->>'geography')
         is distinct from (old.id,old.date,old.source,old.signal_type,old.category,old.metadata->>'geography') then
      insert into public.measurement_revisions
        (entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata)
      values ('signal', old.id, 'delete', old.date, old.source, old.signal_type, old.category, null, null,
              jsonb_build_object('geography',old.metadata->'geography'));
      operation := 'insert';
    elsif (new.raw_value,new.normalized_value,new.metadata)
            is not distinct from (old.raw_value,old.normalized_value,old.metadata) then
      return new;
    end if;
  end if;
  insert into public.measurement_revisions
    (entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata)
  values ('signal', r.id, operation, r.date, r.source, r.signal_type, r.category, r.raw_value, r.normalized_value,
          coalesce(r.metadata, '{}'::jsonb));
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
