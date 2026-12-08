-- 024_health_keyed_by_pipeline.sql
-- Pulse pipeline repair plan of 2026-12-08, section B.
--
-- data_source_health was keyed by source alone while two pipelines wrote it,
-- so the weekly Content Radar harvest took over the index's newsapi row each
-- Monday (supabase/functions/_shared/radar-health.ts has the history). From
-- here a row is (pipeline, source): each pipeline owns its own rows and the
-- same source can be healthy in one and failed in the other.
--
-- ORDERING: apply this before deploying ingest-signals, collect-trials and
-- harvest-content-signals from the same change; they upsert on
-- (pipeline, source). Old code upserting on (source) fails between the two
-- steps, and only if a scheduled run lands in that window (ingest 06:00 UTC
-- daily, trials 06:30, harvest Monday 06:50).

update public.data_source_health set pipeline = 'fwi' where pipeline is null;

alter table public.data_source_health drop constraint if exists data_source_health_pkey;
alter table public.data_source_health add constraint data_source_health_pkey primary key (pipeline, source);

-- Compatibility: readers that look a source up by name alone and mean the index
-- read this view, one row per index source, with the table's columns.
create or replace view public.data_source_health_fwi
  with (security_invoker = true) as
  select * from public.data_source_health where pipeline = 'fwi';

grant select on public.data_source_health_fwi to anon, authenticated, service_role;

comment on table public.data_source_health is
  'One row per (pipeline, source) from migration 024. pipeline = fwi is the index; content_radar is the weekly radar harvest.';
