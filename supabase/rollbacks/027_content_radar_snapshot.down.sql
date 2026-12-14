-- Pause generation and redeploy the pre-027 reader/writer together.
-- Retain private evidence and outputs. A forward replay re-grants v2.
begin;
revoke all on function public.content_radar_token(date), public.publish_content_radar_v2(uuid,date,jsonb,jsonb,jsonb,jsonb,text,jsonb), public.content_radar_history(date,int,int,text) from public,anon,authenticated,service_role;
grant execute on function public.publish_content_radar(uuid,date,jsonb,jsonb,jsonb,jsonb) to service_role;
commit;
