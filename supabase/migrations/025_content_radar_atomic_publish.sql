-- 025_content_radar_atomic_publish.sql
-- Pulse pipeline repair plan of 2026-12-08, section C.
--
-- generate-content-radar replaced a week's topics, then its questions, then
-- wrote the brief, as separate requests: a failure between them left this
-- week's topics under an older brief. Now every generation is recorded under
-- its own id and published by one function call, which Postgres runs as one
-- transaction: all of it lands, or none of it does and the prior week stands.
--
-- ORDERING: apply before deploying generate-content-radar from the same change.

create table if not exists public.content_radar_generations (
  generation_id uuid primary key,
  week_start date not null,
  status text not null default 'staged' check (status in ('staged', 'published')),
  topic_count integer not null default 0,
  question_count integer not null default 0,
  doc_count integer,
  selection jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists content_radar_generations_week_idx on public.content_radar_generations (week_start desc, created_at desc);

alter table public.content_radar_generations enable row level security;
drop policy if exists "Public read content_radar_generations" on public.content_radar_generations;
create policy "Public read content_radar_generations" on public.content_radar_generations for select using (true);

create or replace function public.publish_content_radar(
  p_generation_id uuid,
  p_week_start date,
  p_topics jsonb,
  p_questions jsonb,
  p_brief jsonb,
  p_selection jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_topics integer := coalesce(jsonb_array_length(p_topics), 0);
  v_questions integer := coalesce(jsonb_array_length(p_questions), 0);
begin
  if p_brief is null or p_brief->>'brief_md' is null or p_brief->'brief_json' is null then
    raise exception 'publish_content_radar: brief_md and brief_json are required';
  end if;

  insert into public.content_radar_generations (generation_id, week_start, topic_count, question_count, doc_count, selection)
  values (p_generation_id, p_week_start, v_topics, v_questions, nullif(p_brief->>'doc_count', '')::integer, coalesce(p_selection, '{}'::jsonb));

  delete from public.content_topics where week_start = p_week_start and is_seed = false;
  insert into public.content_topics (
    week_start, label, slug, taxonomy, summary, role, doc_count, total_engagement, velocity, novelty,
    radar_score, is_breakout, is_seed, angles, sources, example_docs, metadata)
  select p_week_start, t.label, t.slug, t.taxonomy, t.summary, t.role, t.doc_count, t.total_engagement, t.velocity, t.novelty,
         t.radar_score, coalesce(t.is_breakout, false), false, coalesce(t.angles, '[]'::jsonb), t.sources,
         coalesce(t.example_docs, '[]'::jsonb), jsonb_build_object('generation_id', p_generation_id)
    from jsonb_populate_recordset(null::public.content_topics, coalesce(p_topics, '[]'::jsonb)) t;

  delete from public.content_questions where week_start = p_week_start;
  insert into public.content_questions (week_start, question, topic_slug, is_new, source_count, metadata)
  select p_week_start, q.question, q.topic_slug, coalesce(q.is_new, true), coalesce(q.source_count, 1),
         jsonb_build_object('generation_id', p_generation_id)
    from jsonb_populate_recordset(null::public.content_questions, coalesce(p_questions, '[]'::jsonb)) q;

  insert into public.content_briefs (
    week_start, brief_md, brief_json, model, topic_count, question_count, doc_count, confidence,
    generated_at, valid_until, metadata)
  values (
    p_week_start, p_brief->>'brief_md', p_brief->'brief_json', p_brief->>'model',
    nullif(p_brief->>'topic_count', '')::integer, nullif(p_brief->>'question_count', '')::integer,
    nullif(p_brief->>'doc_count', '')::integer, nullif(p_brief->>'confidence', '')::numeric,
    coalesce(nullif(p_brief->>'generated_at', '')::timestamptz, now()), nullif(p_brief->>'valid_until', '')::timestamptz,
    jsonb_build_object('generation_id', p_generation_id))
  on conflict (week_start) do update set
    brief_md = excluded.brief_md, brief_json = excluded.brief_json, model = excluded.model,
    topic_count = excluded.topic_count, question_count = excluded.question_count, doc_count = excluded.doc_count,
    confidence = excluded.confidence, generated_at = excluded.generated_at, valid_until = excluded.valid_until,
    metadata = coalesce(public.content_briefs.metadata, '{}'::jsonb) || excluded.metadata;

  update public.content_radar_generations set status = 'published', published_at = now()
   where generation_id = p_generation_id;

  return jsonb_build_object('generation_id', p_generation_id, 'week_start', p_week_start,
                            'topics', v_topics, 'questions', v_questions, 'status', 'published');
end;
$$;

revoke all on function public.publish_content_radar(uuid, date, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.publish_content_radar(uuid, date, jsonb, jsonb, jsonb, jsonb) to service_role;
