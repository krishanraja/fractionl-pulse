-- Only after rolling back the callers and draining running jobs. Leaves
-- scores, movers, measurement revisions and submission receipts intact.
drop function if exists public.publish_fwi_v2(jsonb, jsonb, boolean);
drop index if exists public.pulse_active_collection_idx;
drop index if exists public.pulse_collection_slot_idx;
drop index if exists public.pulse_trial_batch_idx;
drop index if exists public.pulse_live_request_idx;
drop index if exists public.pulse_daily_free_input_idx;

-- Retain the documented nullable supply contract. If preflight recorded a
-- NOT NULL constraint, only an operator who verifies there are no null rows
-- may restore it separately. Never delete or rewrite an unmeasured reading.
