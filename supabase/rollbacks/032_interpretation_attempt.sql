-- Pause both callers and restore the preceding function first.
-- Retain the run history, including interrupted claims.
drop index if exists public.pulse_daily_interpretation_idx;
