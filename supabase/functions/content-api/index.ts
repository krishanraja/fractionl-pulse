// content-api: public, no-auth agent/JSON API for the Content Radar. Mirrors fwi-api.
//   GET /content-api/radar            -> current week's rising topics + questions + angles (brief_json)
//   GET /content-api/topics?weeks=4   -> topic history (velocity over weeks)
//   GET /content-api/brief?format=markdown|json -> the weekly brief
// Reads only the curated, public-read content_* outputs (never the raw content_signals).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { briefFreshness } from '../_shared/radar-health.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};
const jsonHeaders = { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' };

// A read error throws, so it reaches the 500 below instead of being reported
// as "no radar yet".
async function latestBrief() {
  const { data, error } = await supabase.from('content_briefs').select('*').order('week_start', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`content_briefs read failed: ${error.message}`);
  return data;
}

// What every brief response says about its own age. The latest brief is still
// served once valid_until has passed (the last good week is useful), but it
// says it is stale instead of passing for this week's radar.
function freshness(brief: { week_start: string; generated_at?: string | null; valid_until?: string | null }) {
  const status = briefFreshness(brief.valid_until);
  return {
    as_of: brief.week_start,
    generated_at: brief.generated_at ?? null,
    valid_until: brief.valid_until ?? null,
    freshness: status,
    ...(status === 'stale' ? { stale_note: 'This is the last radar that was generated. A newer week has not been generated; treat its movement as out of date.' } : {}),
  };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const url = new URL(req.url);
  // path after the function name, e.g. /content-api/radar -> 'radar'
  const parts = url.pathname.split('/').filter(Boolean);
  const route = parts[parts.indexOf('content-api') + 1] || 'radar';

  try {
    if (route === 'radar') {
      const brief = await latestBrief();
      if (!brief) {
        return new Response(JSON.stringify({ error: 'No radar yet', hint: 'The weekly content harvest has not run. Check back after the first Monday run.' }), { status: 404, headers: jsonHeaders });
      }
      const body = {
        meta: {
          product: 'Fractional Content Radar',
          publisher: 'Fractionl',
          description: 'Weekly rising topics, breakout questions, and ready-to-write content angles for the fractional executive audience. Derived from a multi-source signal blend (search-trends rising queries, People-Also-Ask, news, Reddit, Hacker News, podcasts, job postings). Truth-discipline: this surfaces relative weekly movement, not absolute search volume; first meaningful velocity from week 2.',
          week_start: brief.week_start,
          confidence: brief.confidence,
          ...freshness(brief),
        },
        ...brief.brief_json,
      };
      return new Response(JSON.stringify(body), { headers: jsonHeaders });
    }

    if (route === 'topics') {
      const weeks = Math.max(1, Math.min(26, Number(url.searchParams.get('weeks')) || 4));
      const since = new Date(Date.now() - weeks * 7 * 86400000).toISOString().slice(0, 10);
      // slug breaks radar_score ties so the order is the same on every read.
      const { data, error } = await supabase.from('content_topics')
        .select('week_start, label, slug, taxonomy, radar_score, velocity, novelty, is_breakout, role, summary')
        .eq('is_seed', false).gte('week_start', since)
        .order('week_start', { ascending: false }).order('radar_score', { ascending: false }).order('slug', { ascending: true });
      if (error) throw new Error(`content_topics read failed: ${error.message}`);
      const topics = data || [];
      const latestWeek = topics[0]?.week_start ?? null;
      return new Response(JSON.stringify({ weeks, since, latest_week: latestWeek, topics }), { headers: jsonHeaders });
    }

    if (route === 'brief') {
      const brief = await latestBrief();
      if (!brief) return new Response('No brief yet', { status: 404, headers: cors });
      const format = url.searchParams.get('format') || 'markdown';
      const f = freshness(brief);
      if (format === 'json') return new Response(JSON.stringify({ week_start: brief.week_start, ...f, ...brief.brief_json }), { headers: jsonHeaders });
      const md = f.freshness === 'stale' ? `> Stale: generated ${String(f.generated_at ?? '').slice(0, 10)}, valid until ${String(f.valid_until ?? '').slice(0, 10)}. ${f.stale_note}\n\n${brief.brief_md}` : brief.brief_md;
      return new Response(md, { headers: { ...cors, 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Radar-Freshness': f.freshness } });
    }

    return new Response(JSON.stringify({ error: 'Unknown route', routes: ['/content-api/radar', '/content-api/topics?weeks=4', '/content-api/brief?format=markdown|json'] }), { status: 404, headers: jsonHeaders });
  } catch (e) {
    // Never cached: a transient database error must not be served for an hour.
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
});
