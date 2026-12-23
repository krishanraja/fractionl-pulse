-- After pausing writers and export consumers, restore the trigger function
-- from 026. All existing revisions and checkpoint rows are retained.
create or replace function public.record_fwi_revision() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.fwi_scores%rowtype;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE'
     and new.overall_score is not distinct from old.overall_score
     and new.demand_score is not distinct from old.demand_score
     and new.supply_score is not distinct from old.supply_score
     and new.momentum_score is not distinct from old.momentum_score
     and new.confidence is not distinct from old.confidence then
    return new;
  end if;
  insert into public.measurement_revisions (entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata)
  values ('fwi_score', r.id, lower(tg_op), r.date, 'fwi', 'composite', 'overall', null, r.overall_score,
          jsonb_build_object('demand_score', r.demand_score, 'supply_score', r.supply_score, 'momentum_score', r.momentum_score,
                             'confidence', r.confidence, 'method', r.metadata->'method', 'band', r.metadata->'band'));
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop function if exists public.fwi_revision_evidence(public.fwi_scores);
drop trigger if exists pulse_signals_write_order on public.signals;
drop trigger if exists pulse_fwi_write_order on public.fwi_scores;
drop trigger if exists pulse_revision_write_order on public.measurement_revisions;
drop function if exists public.order_measurement_writes();

create or replace function public.record_signal_revision() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.signals%rowtype;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE'
     and new.raw_value is not distinct from old.raw_value
     and new.normalized_value is not distinct from old.normalized_value
     and new.metadata is not distinct from old.metadata then
    return new;  -- a rewrite of the same reading is not a revision
  end if;
  insert into public.measurement_revisions (entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata)
  values ('signal', r.id, lower(tg_op), r.date, r.source, r.signal_type, r.category, r.raw_value, r.normalized_value, coalesce(r.metadata, '{}'::jsonb));
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
