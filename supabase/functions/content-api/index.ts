import {readCursor,writeCursor} from '../_shared/radar-generation.ts';
// content-api: public, no-auth agent/JSON API for the Content Radar. Mirrors fwi-api.
//   GET /content-api/radar            -> current week's rising topics + questions + angles (brief_json)
//   GET /content-api/topics?weeks=4&limit=200&cursor= -> paged history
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
const jsonHeaders = { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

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
        ...brief.brief_json,
        meta: {
          product: 'Fractional Content Radar',
          publisher: 'Fractionl',
          description: 'Weekly rising topics, breakout questions, and ready-to-write content angles for the fractional executive audience. Derived from a multi-source signal blend (search-trends rising queries, People-Also-Ask, news, Reddit, Hacker News, podcasts, job postings). Truth-discipline: this surfaces relative weekly movement, not absolute search volume; first meaningful velocity from week 2.',
          week_start: brief.week_start,
          confidence: brief.confidence,
          ...freshness(brief),
        },
      };
      return new Response(JSON.stringify(body), { headers: jsonHeaders });
    }

    if (route === 'topics') {
      const weeks=Number(url.searchParams.get('weeks')??4);
      const limit=Number(url.searchParams.get('limit')??200);
      const cursor=readCursor(url.searchParams.get('cursor'),weeks);
      if(!Number.isInteger(weeks)||weeks<1||weeks>26||!Number.isInteger(limit)||limit<1||limit>500||cursor==='invalid')
        return Response.json({error:'invalid_cursor_or_scope'},{status:400,headers:jsonHeaders});
      const since=cursor?.since??new Date(Date.now()-weeks*7*86400000).toISOString().slice(0,10);
      const offset=cursor?.offset??0;
      const {data,error}=await supabase.rpc('content_radar_history',{
        p_since:since,p_limit:limit,p_offset:offset,p_revision:cursor?.revision??null
      });
      if(error||!data)throw new Error('history_read_failed');
      if(data.error==='cursor_stale')return Response.json({error:'cursor_stale'},{status:409,headers:jsonHeaders});
      const {total,topics,latest_week,revision}=data;
      if(!Number.isSafeInteger(total)||total<offset||!Array.isArray(topics)||!/^([a-f0-9]{32})$/.test(revision)||
         topics.length!==Math.min(limit,total-offset)||(cursor&&cursor.revision!==revision))throw new Error('invalid_history');
      const nextOffset=offset+topics.length;
      const next_cursor=nextOffset<total?writeCursor({weeks,since,revision,offset:nextOffset}):null;
      return Response.json({weeks,since,latest_week,total,limit,next_cursor,topics},{headers:jsonHeaders});
    }

    if (route === 'brief') {
      const brief = await latestBrief();
      if (!brief) return new Response('No brief yet', { status: 404, headers: cors });
      const format = url.searchParams.get('format') || 'markdown';
      const f = freshness(brief);
      if (format === 'json') return new Response(JSON.stringify({ ...brief.brief_json, week_start: brief.week_start, ...f }), { headers: jsonHeaders });
      const md = f.freshness === 'stale' ? `> Stale: generated ${String(f.generated_at ?? '').slice(0, 10)}, valid until ${String(f.valid_until ?? '').slice(0, 10)}. ${f.stale_note}\n\n${brief.brief_md}` : brief.brief_md;
      return new Response(md, { headers: { ...cors, 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store', 'X-Radar-Freshness': f.freshness } });
    }

    return new Response(JSON.stringify({ error: 'Unknown route', routes: ['/content-api/radar', '/content-api/topics?weeks=4&limit=200&cursor=', '/content-api/brief?format=markdown|json'] }), { status: 404, headers: jsonHeaders });
  } catch {
    // Never cached: a transient database error must not be served for an hour.
    return new Response(JSON.stringify({ error: 'database_read_failed' }), { status: 500, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
});
