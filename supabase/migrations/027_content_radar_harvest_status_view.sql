-- 027_content_radar_harvest_status_view.sql
-- Pulse pipeline repair plan of 2026-12-08, section E (export to Control Center).
--
-- The Monday Content Radar harvest records how many documents each source
-- returned, how many were stored after dedup, and whether generation then
-- succeeded, in pipeline_runs.metadata. pipeline_runs is closed to the public
-- key (006), so the trend export (scripts/trend-export.mjs) could not read
-- harvest success apart from generation success.
--
-- Not a reopening of pipeline_runs, the same pattern as 020: a narrow view of
-- one source, numbers and fixed labels only. No document text, no error text,
-- no health error messages, no query strings. by_source keeps only numeric
-- values, so a future metadata field carrying text cannot leak through it.
-- A view runs with its owner's rights, which lets anon read these columns
-- without any policy on the underlying table; the table stays closed.
--
-- ORDERING: independent of 024 to 026 and of any function deploy. The export
-- reports these series as not available until this is applied.

create or replace view public.content_radar_harvest_status as
select
  r.started_at,
  r.completed_at,
  r.status,
  r.records_inserted,
  case when (r.metadata->>'week_start') ~ '^\d{4}-\d{2}-\d{2}$' then (r.metadata->>'week_start')::date end as week_start,
  case when jsonb_typeof(r.metadata->'total_docs') = 'number' then (r.metadata->>'total_docs')::integer end as total_docs,
  case when jsonb_typeof(r.metadata->'deduped') = 'number' then (r.metadata->>'deduped')::integer end as deduped,
  (
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
    from jsonb_each(case when jsonb_typeof(r.metadata->'by_source') = 'object' then r.metadata->'by_source' else '{}'::jsonb end) as e
    where jsonb_typeof(e.value) = 'number' and e.key ~ '^[a-z0-9_]{1,40}$'
  ) as by_source,
  case when r.metadata->'generation'->>'outcome' in ('generated', 'cached', 'failed') then r.metadata->'generation'->>'outcome' end as generation_outcome,
  case when jsonb_typeof(r.metadata->'generation'->'topics') = 'number' then (r.metadata->'generation'->>'topics')::integer end as generation_topics,
  case when jsonb_typeof(r.metadata->'generation'->'questions') = 'number' then (r.metadata->'generation'->>'questions')::integer end as generation_questions
from public.pipeline_runs r
where r.source = 'harvest-content-signals';

revoke all on public.content_radar_harvest_status from public;
grant select on public.content_radar_harvest_status to anon, authenticated, service_role;

comment on view public.content_radar_harvest_status is
  'Counts only from the weekly Content Radar harvest runs (migration 027): documents per source, stored after dedup, and the generation outcome. Read by scripts/trend-export.mjs.';
