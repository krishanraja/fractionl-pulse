-- Pause consumers first. Keep the receipts, cursors and range_checked
-- markers so a later release cannot relabel unverified old receipts.
drop function if exists public.export_delivery_evidence(text,text[],date,date);
drop index if exists public.export_source_revision_idx;
drop index if exists public.export_receipts_range_idx;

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
