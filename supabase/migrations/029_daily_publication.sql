-- Local release candidate. Apply before the matching ingest-signals and
-- calculate-fwi functions. Old receipts carry no collection_slot and remain
-- untouched. Keep a failed claim so a retry cannot submit the same batch.
create unique index if not exists pulse_collection_slot_idx
  on public.pipeline_runs ((metadata->>'target_date'), (metadata->>'collection_slot'))
  where source = 'ingest-signals' and metadata ? 'collection_slot';

-- One privately held reservation per live provider request. A missing
-- response is not permission to submit again. The narrow public view in
-- 020 excludes this source and never includes the measurement.
create unique index if not exists pulse_live_request_idx
  on public.pipeline_runs ((metadata->>'target_date'), (metadata->>'input'), (metadata->>'category'))
  where source = 'live-collection';

-- Free inputs can be written by the daily batch or the backstop. A held
-- candidate and its normal measurement compete for the same logical slot.
-- If existing conflicting rows prevent creation, stop and investigate.
create unique index if not exists pulse_daily_free_input_idx
  on public.signals (date, (case when source = 'guard_held' then metadata->>'source' else source end))
  where date >= date '2026-10-26' and signal_type = 'candidate' and (
    source in ('trial_wikipedia','trial_hn_wide') or
    (source = 'guard_held' and metadata->>'source' in ('trial_wikipedia','trial_hn_wide'))
  );

-- The default trial batch includes metered searches. An explicit subset of
-- free promoted inputs can still be repaired without repeating the batch.
create unique index if not exists pulse_trial_batch_idx
  on public.pipeline_runs ((metadata->>'target_date'))
  where source = 'collect-trials' and metadata->>'batch' = 'daily';

-- A primary and a backstop that arrive together must also serialize. The
-- function expires an abandoned running receipt after ten minutes by id.
create unique index if not exists pulse_active_collection_idx
  on public.pipeline_runs ((metadata->>'target_date'))
  where source = 'ingest-signals' and status = 'running' and metadata ? 'collection_slot';

-- The public contract already allows missing supply. Reconcile fresh
-- databases created by 001 with that contract without inventing zeroes.
alter table public.fwi_scores alter column supply_score drop not null;

-- One transaction for the dated score, role rows and revision triggers.
-- A duplicate normal calculation receives the original, including its band.
-- No new access to any table. Only the service role may call this procedure.
create or replace function public.publish_fwi_v2(p_score jsonb, p_movers jsonb, p_force boolean default false)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  incoming public.fwi_scores%rowtype;
  stored public.fwi_scores%rowtype;
  kept boolean := false;
  votes jsonb;
  held jsonb;
  -- The approved voter set for this method. A change requires a versioned
  -- method and a matching release of _shared/fwi-method.ts.
  pillars constant jsonb := '{
    "adzuna":"demand","serpapi_jobs":"demand","sec_edgar":"demand",
    "serpapi_linkedin":"supply","census_bfs_pbs":"supply","bls_incorporated":"supply",
    "newsapi":"culture","trial_hn_wide":"culture","trial_wikipedia":"culture","trial_trends":"culture"
  }';
begin
  incoming := jsonb_populate_record(null::public.fwi_scores, p_score);
  votes := incoming.metadata->'votes';
  held := incoming.metadata #> '{data_quality,carried_votes}';
  if incoming.date is null or incoming.date < date '2026-10-26'
     or incoming.date > (now() at time zone 'utc')::date
     or incoming.overall_score is null or incoming.overall_score <> trunc(incoming.overall_score)
     or incoming.confidence is null
     or incoming.demand_score is null or incoming.momentum_score is null
     or (incoming.supply_score is null and (
       incoming.metadata->'has_supply_data' is distinct from 'false'::jsonb
       or incoming.weights->'supply' is distinct from '0'::jsonb
       or exists (select 1 from jsonb_array_elements(incoming.metadata->'votes') v where v->>'pillar' = 'supply')
     ))
     or (incoming.metadata @> '{"method":{"id":"fwi-v2-2026-10-26","effective":"2026-10-26",
         "link_offset":-9.5,"link_window":{"n":28,"first":"2026-09-28","last":"2026-10-25"}}}') is not true
     or jsonb_typeof(votes) is distinct from 'array'
     or jsonb_typeof(held) is distinct from 'array'
     or incoming.metadata #>> '{data_quality,supply}' = 'simulated_estimate'
     or incoming.metadata #>> '{data_quality,supply_simulation_tag}' is not null
     or (incoming.metadata #>> '{band,low}') is null or (incoming.metadata #>> '{band,high}') is null
     or (incoming.metadata #>> '{band,low}')::integer not between 0 and incoming.overall_score
     or (incoming.metadata #>> '{band,high}')::integer not between incoming.overall_score and 100
     or jsonb_typeof(p_movers) is distinct from 'array'
     or jsonb_array_length(p_movers) > 5
     or not exists (
       select 1 from jsonb_array_elements(incoming.metadata->'votes') vote
       where (vote->>'as_of')::date = incoming.date and vote->'carried' = 'false'::jsonb
     ) then
    raise exception 'Invalid or unmeasured v2 publication';
  end if;

  -- The operator can request a correction but cannot count the same input
  -- twice, revive an expired vote or omit a carry from the disclosure.
  if jsonb_array_length(votes) <> (select count(distinct v->>'source') from jsonb_array_elements(votes) v)
     or not exists (select 1 from jsonb_array_elements(votes) v where v->>'pillar' = 'demand')
     or not exists (select 1 from jsonb_array_elements(votes) v where v->>'pillar' = 'culture')
     or (incoming.supply_score is not null and not exists (
       select 1 from jsonb_array_elements(votes) v where v->>'pillar' = 'supply'))
     or jsonb_array_length(held) <> (select count(*) from jsonb_array_elements(votes) v where v->'carried' = 'true'::jsonb)
     or exists (
       select 1 from jsonb_array_elements(votes) v
       where not (pillars ? (v->>'source')) or (pillars->(v->>'source')) is distinct from v->'pillar'
          or jsonb_typeof(v->'value') is distinct from 'number'
          or (v->>'value')::numeric not between 0 and 100
          or (v->>'value')::numeric <> round((v->>'value')::numeric, 1)
          or jsonb_typeof(v->'as_of') is distinct from 'string'
          or v->>'as_of' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or incoming.date - (v->>'as_of')::date not between 0 and
            (case when v->>'source' = 'serpapi_linkedin' then 13 else 6 end)
          or v->'carried' is distinct from to_jsonb((v->>'as_of')::date <> incoming.date)
          or v->'carried' is distinct from to_jsonb(held ? (v->>'source'))
     )
     or exists (
       select 1 from (
         select p_score as part union all select incoming.metadata
         union all select incoming.metadata->'method'
         union all select incoming.metadata #> '{method,link_window}'
         union all select incoming.metadata #> '{method,link_window,metadata}'
         union all select incoming.metadata #> '{method,metadata}'
         union all select incoming.metadata->'data_quality'
         union all select incoming.metadata #> '{data_quality,metadata}'
         union all select v from jsonb_array_elements(votes) v
         union all select v->'metadata' from jsonb_array_elements(votes) v
       ) parts cross join unnest(array['estimated','synthetic','simulated']) flag
       where coalesce(part->>flag, 'false') not in ('false','0')
     ) then
    raise exception 'Invalid v2 vote evidence';
  end if;

  -- This RPC is also callable directly by a privileged operator. A bad
  -- revision would still stop an ordered export after a later correction.
  -- Check the reader's arithmetic before creating any score or journal row.
  declare
    source_order constant text[] := array['adzuna','serpapi_jobs','sec_edgar',
      'serpapi_linkedin','census_bfs_pbs','bls_incorporated',
      'newsapi','trial_hn_wide','trial_wikipedia','trial_trends'];
    coverage constant jsonb := '{
      "adzuna":12,"serpapi_jobs":7,"sec_edgar":9,
      "serpapi_linkedin":6,"census_bfs_pbs":6,"bls_incorporated":5,
      "newsapi":4,"trial_hn_wide":1,"trial_wikipedia":6,"trial_trends":5,
      "bls":4,"fred":1,"census_acs":1,"openalex":2
    }';
    names constant text[] := array['demand','supply','culture'];
    sources jsonb := incoming.metadata->'sources';
    quality jsonb := incoming.metadata->'data_quality';
    expected_coverage numeric;
    printed float8[] := array[incoming.demand_score, incoming.supply_score, incoming.momentum_score];
    weights float8[] := case when incoming.supply_score is null then
      array[0.625,0,0.3::float8/0.8] else array[0.5,0.2,0.3] end;
    sizes int[] := array[0,0,0];
    vals float8[] := '{}';
    vote jsonb;
    pos int;
    item int;
    col int;
    mean_value float8;
    raw float8;
    results float8[] := '{}';
    seed bigint := to_char(incoming.date,'YYYYMMDD')::bigint;
    mask constant bigint := 4294967295;
    t bigint;
    signbit bigint;
  begin
    if p_score->'date' is distinct from to_jsonb(incoming.date)
       or p_score->'overall_score' is distinct from to_jsonb(incoming.overall_score)
       or p_score->'demand_score' is distinct from to_jsonb(incoming.demand_score)
       or p_score->'momentum_score' is distinct from to_jsonb(incoming.momentum_score)
       or p_score->'supply_score' is distinct from coalesce(to_jsonb(incoming.supply_score), 'null'::jsonb)
       or p_score->'confidence' is distinct from to_jsonb(incoming.confidence)
       or jsonb_typeof(incoming.metadata #> '{band,low}') is distinct from 'number'
       or jsonb_typeof(incoming.metadata #> '{band,high}') is distinct from 'number'
       or jsonb_typeof(sources) is distinct from 'array'
       or exists (select from jsonb_array_elements(sources) s where jsonb_typeof(s) <> 'string')
       or (quality ? 'supply' and quality->>'supply' is distinct from
           case when incoming.supply_score is null then 'unmeasured' else 'measured' end)
       or (quality ? 'culture' and quality->>'culture' is distinct from 'measured')
       or exists (
         select from unnest(array['demand', 'supply', 'culture']) as component(name)
         where quality ? (name || '_signal_count')
           and quality->(name || '_signal_count') is distinct from
             to_jsonb((select count(*) from jsonb_array_elements(votes) v where v->>'pillar' = name))
       )
       or (incoming.metadata ? 'has_supply_data' and
           incoming.metadata->'has_supply_data' is distinct from to_jsonb(incoming.supply_score is not null)) then
      raise exception 'Invalid v2 publication fields';
    end if;

    -- A measured vote can predate complete source lists in the first days
    -- of v2. Take only the four non-voting context sources from that list.
    select round(sum(value::numeric) filter (where
      (not (pillars ? key) and sources ? key) or exists (
        select from jsonb_array_elements(votes) v
        where v->>'source' = key and v->'carried' = 'false'::jsonb
      )) / sum(value::numeric), 2)
    into expected_coverage from jsonb_each_text(coverage);
    if expected_coverage is distinct from incoming.confidence then
      raise exception 'Inconsistent v2 coverage';
    end if;

    -- Delivery restores method order for the seeded band. Preserve that
    -- order in the reading even when identical votes arrive out of order.
    select jsonb_agg(v order by array_position(source_order, v->>'source'))
      into votes from jsonb_array_elements(votes) v;
    incoming.metadata := jsonb_set(incoming.metadata, '{votes}', votes);
    for vote in select v from jsonb_array_elements(votes) v loop
      col := array_position(names, vote->>'pillar');
      sizes[col] := sizes[col] + 1;
      vals := array_append(vals, (vote->>'value')::float8);
    end loop;

    -- Draw zero is the published composite. The next 500 draws reproduce
    -- _shared/fwi-method.ts::band on the stored one-decimal votes. The
    -- original calculation used unrounded inputs. Apply the same tolerances
    -- as _shared/published.ts::matchesComposite for those rounding edges.
    for draw in 0..500 loop
      raw := 0;
      pos := 0;
      for p in 1..3 loop
        if draw = 0 and (jsonb_typeof(incoming.weights->names[p]) is distinct from 'number'
            or abs((incoming.weights->>names[p])::float8 - weights[p]) > 1e-6
            or (quality ? (names[p] || '_signal_count') and
                quality->(names[p] || '_signal_count') is distinct from to_jsonb(sizes[p]))) then
          raise exception 'Inconsistent v2 pillar weight or count';
        end if;
        if sizes[p] = 0 then continue; end if;
        mean_value := 0;
        for k in 1..sizes[p] loop
          if draw = 0 then
            item := k;
          else
            -- Seeded resampling with replacement. Each pair of imul operands
            -- shares its high bit. Convert both to signed 32-bit values
            -- before multiplication and keep the low word of the result.
            seed := (seed + 1831565813) & mask;
            signbit := (seed >> 31) << 32;
            t := (((seed # (seed >> 15)) - signbit) * ((seed | 1) - signbit)) & mask;
            signbit := (t >> 31) << 32;
            t := (t # (t + ((t # (t >> 7)) - signbit) * ((t | 61) - signbit))) & mask;
            item := 1 + (((t # (t >> 14)) * sizes[p]) >> 32);
          end if;
          mean_value := mean_value + vals[pos + item];
        end loop;
        pos := pos + sizes[p];
        mean_value := floor((mean_value / sizes[p]) * 10 + 0.5) / 10;
        if draw = 0 and (printed[p] <> trunc(printed[p]) or abs(printed[p] - mean_value) > 0.600000001) then
          raise exception 'Inconsistent v2 pillar level';
        end if;
        raw := raw + mean_value * weights[p];
      end loop;
      raw := floor(raw * 10 + 0.5) / 10 - 9.5;
      if draw = 0 then
        if abs(raw - incoming.overall_score::float8) > 0.65 then
          raise exception 'Inconsistent v2 linked composite';
        end if;
      else
        results := array_append(results, floor(raw + 0.5));
      end if;
    end loop;
    select array_agg(n order by n) into results from unnest(results) n;
    if abs((incoming.metadata #>> '{band,low}')::int - results[126]) > 1
       or abs((incoming.metadata #>> '{band,high}')::int - results[376]) > 1 then
      raise exception 'Inconsistent v2 band';
    end if;
  end;

  insert into public.fwi_scores as existing
    (date, overall_score, demand_score, supply_score, momentum_score, weights, confidence, notes, metadata)
  values
    (incoming.date, incoming.overall_score, incoming.demand_score, incoming.supply_score,
     incoming.momentum_score, incoming.weights, incoming.confidence, incoming.notes, incoming.metadata)
  on conflict (date) do update set
    overall_score = excluded.overall_score, demand_score = excluded.demand_score,
    supply_score = excluded.supply_score, momentum_score = excluded.momentum_score,
    weights = excluded.weights, confidence = excluded.confidence,
    notes = excluded.notes, metadata = excluded.metadata
    where p_force is true
  returning * into stored;

  if not found then
    kept := true;
    select * into strict stored from public.fwi_scores where date = incoming.date;
  else
    delete from public.movers where date = incoming.date;
    insert into public.movers (date, skill, signal_type, change_pct, note, rank)
    select incoming.date, m.skill, m.signal_type, m.change_pct, m.note, m.rank
      from jsonb_populate_recordset(null::public.movers, p_movers) m;
  end if;
  return jsonb_build_object('kept', kept, 'record', to_jsonb(stored));
end;
$$;
revoke all on function public.publish_fwi_v2(jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.publish_fwi_v2(jsonb, jsonb, boolean) to service_role;
