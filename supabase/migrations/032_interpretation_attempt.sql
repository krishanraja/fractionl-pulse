-- The 06:00 and 06:20 UTC schedules share a single metered generation.
-- Failed and interrupted attempts still own the day. A retry may reuse a
-- confirmed unexpired cache entry, never make an ambiguous second purchase.
create unique index if not exists pulse_daily_interpretation_idx
  on public.pipeline_runs ((metadata->>'target_date'))
  where source = 'daily-interpretation';
