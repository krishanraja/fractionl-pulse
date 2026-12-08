-- 026_measurement_revisions_and_export.sql
-- Pulse pipeline repair plan of 2026-12-08, section E.
--
-- signals and fwi_scores are upserted in place on their natural keys
-- ((date, source, signal_type, category) and date), so a rerun or a backfill
-- replaces a published value and the earlier one is gone. From here every
-- write to either table is also appended to measurement_revisions: an
-- append-only record, one row per insert or changed value, with its own
-- monotonically increasing revision_id. That id is the export cursor
-- (pulse-export), so a consumer reads each revision exactly once and can say
-- which it delivered.
--
-- History before this migration is not in the record: a revision exists only
-- for a write made after it was applied. The tables themselves are unchanged.

create table if not exists public.measurement_revisions (
  revision_id bigint generated always as identity primary key,
  entity text not null check (entity in ('signal', 'fwi_score')),
  row_id uuid not null,
  op text not null check (op in ('insert', 'update', 'delete')),
  observed_on date not null,
  source text not null,
  signal_type text not null,
  category text not null,
  raw_value numeric,
  normalized_value numeric,
  metadata jsonb not null default '{}'::jsonb,
  recorded_at timestamptz not null default now()
);
create index if not exists measurement_revisions_source_idx on public.measurement_revisions (source, observed_on desc);
create index if not exists measurement_revisions_recorded_idx on public.measurement_revisions (recorded_at desc);

-- Append-only: nothing updates or deletes a revision, the service role included.
create or replace function public.measurement_revisions_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'measurement_revisions is append-only (% refused)', tg_op;
end;
$$;
drop trigger if exists measurement_revisions_no_change on public.measurement_revisions;
create trigger measurement_revisions_no_change before update or delete on public.measurement_revisions
  for each row execute function public.measurement_revisions_append_only();

alter table public.measurement_revisions enable row level security;
-- No public policy: the export endpoint reads it with the service role.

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
drop trigger if exists signals_record_revision on public.signals;
create trigger signals_record_revision after insert or update or delete on public.signals
  for each row execute function public.record_signal_revision();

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
drop trigger if exists fwi_scores_record_revision on public.fwi_scores;
create trigger fwi_scores_record_revision after insert or update or delete on public.fwi_scores
  for each row execute function public.record_fwi_revision();

-- The durable checkpoint: how far each consumer has delivered, and what the
-- store it delivers to said about each batch (inserted, duplicate, refused).
create table if not exists public.export_checkpoints (
  consumer text primary key check (consumer ~ '^[a-z0-9][a-z0-9_.:-]{1,79}$'),
  through_revision_id bigint not null default 0,
  acked_at timestamptz,
  last_receipt jsonb not null default '{}'::jsonb
);
create table if not exists public.export_receipts (
  id bigint generated always as identity primary key,
  consumer text not null,
  from_revision_id bigint not null,
  through_revision_id bigint not null,
  received integer not null default 0,
  inserted integer not null default 0,
  duplicate integer not null default 0,
  refused integer not null default 0,
  refused_sources text[] not null default '{}',
  refusals jsonb not null default '[]'::jsonb,
  acked_at timestamptz not null default now()
);
create index if not exists export_receipts_consumer_idx on public.export_receipts (consumer, acked_at desc);
alter table public.export_checkpoints enable row level security;
alter table public.export_receipts enable row level security;

-- One call records a receipt and moves the checkpoint forward, never back.
create or replace function public.ack_export(
  p_consumer text, p_from bigint, p_through bigint, p_received integer, p_inserted integer,
  p_duplicate integer, p_refused integer, p_refused_sources text[], p_refusals jsonb
) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare v_through bigint;
begin
  if p_through < p_from then raise exception 'ack_export: through (%) is before from (%)', p_through, p_from; end if;
  insert into public.export_receipts (consumer, from_revision_id, through_revision_id, received, inserted, duplicate, refused, refused_sources, refusals)
  values (p_consumer, p_from, p_through, coalesce(p_received, 0), coalesce(p_inserted, 0), coalesce(p_duplicate, 0),
          coalesce(p_refused, 0), coalesce(p_refused_sources, '{}'), coalesce(p_refusals, '[]'::jsonb));
  insert into public.export_checkpoints (consumer, through_revision_id, acked_at, last_receipt)
  values (p_consumer, p_through, now(), jsonb_build_object('from', p_from, 'through', p_through, 'received', p_received,
          'inserted', p_inserted, 'duplicate', p_duplicate, 'refused', p_refused, 'refused_sources', to_jsonb(coalesce(p_refused_sources, '{}'))))
  on conflict (consumer) do update set
    through_revision_id = greatest(public.export_checkpoints.through_revision_id, excluded.through_revision_id),
    acked_at = excluded.acked_at, last_receipt = excluded.last_receipt
  returning through_revision_id into v_through;
  return jsonb_build_object('consumer', p_consumer, 'through_revision_id', v_through);
end;
$$;
revoke all on function public.ack_export(text, bigint, bigint, integer, integer, integer, integer, text[], jsonb) from public, anon, authenticated;
grant execute on function public.ack_export(text, bigint, bigint, integer, integer, integer, integer, text[], jsonb) to service_role;
