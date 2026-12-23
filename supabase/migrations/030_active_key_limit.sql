-- Local release candidate. The self-service limit already exists on the
-- Edge. Serialise new active keys for the same account at READ COMMITTED,
-- so two simultaneous requests cannot both claim the last slot. Existing
-- keys, usage-only updates, and keys without an owner are not touched.
create or replace function public.check_active_api_keys() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if new.user_id is null or new.is_active is not true then return new; end if;
  if tg_op = 'UPDATE' and old.user_id = new.user_id and old.is_active then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('pulse:key-count:' || new.user_id::text, 0));
  if (select count(*) from public.api_keys where user_id = new.user_id and is_active) >= 5 then
    raise exception using errcode = 'P0500', message = 'key_limit_reached';
  end if;
  return new;
end;
$$;

create or replace trigger pulse_active_api_key_limit
before insert or update of user_id, is_active on public.api_keys
for each row execute function public.check_active_api_keys();
