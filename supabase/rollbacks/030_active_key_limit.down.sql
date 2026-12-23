-- Restore the earlier Edge-only count check. No key or usage rows are changed.
drop trigger if exists pulse_active_api_key_limit on public.api_keys;
drop function if exists public.check_active_api_keys();
