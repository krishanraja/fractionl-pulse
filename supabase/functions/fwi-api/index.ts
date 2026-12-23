import { publicMethod, publicQuality } from './provenance.ts';
import { orderedRows } from '../_shared/ordered-rows.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { addDays } from '../_shared/fwi-method.ts';
import { publication, SITE } from '../_shared/publication.ts';
import { fraction, instant, publicationDay, nextUpdate, publicationCache } from '../_shared/reading.ts';
import { archiveReading, change, comparableDay, publishedReading, type ArchiveRow } from '../_shared/published.ts';
import { TRACKED, VOTERS } from '../_shared/source-health.ts';
import { datedMovers } from '../_shared/movers.ts';
import { collectionReceipt } from '../_shared/collection-receipt.ts';
import { historyStart, monthsParam } from '../_shared/http-input.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-api-key',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Expose-Headers': 'X-RateLimit-Limit, X-RateLimit-Remaining',
  Vary: 'x-api-key',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

const FWI_LABELS: Record<string, { label: string; emoji: string }> = {
  surging:     { label: 'Surging',     emoji: '🚀' },
  growing:     { label: 'Growing',     emoji: '📈' },
  stable:      { label: 'Stable',      emoji: '➡️' },
  cooling:     { label: 'Cooling',     emoji: '📉' },
  contracting: { label: 'Contracting', emoji: '⚠️' },
};

function getFWILabel(score: number): string {
  if (score >= 75) return 'surging';
  if (score >= 60) return 'growing';
  if (score >= 45) return 'stable';
  if (score >= 30) return 'cooling';
  return 'contracting';
}

const OWNER = { name: 'Krish Raja', organisation: 'Fractionl', corrections: 'hello@krishraja.com' };

// Readable names for every input, so a reader sees which inputs made a reading.
const SOURCE_NAMES: Record<string, string> = {
  adzuna: 'Adzuna US job postings naming six fractional roles',
  serpapi_jobs: 'Google Jobs results for six fractional roles (DataForSEO)',
  sec_edgar: 'SEC Form D technology filings, 90 days (financing context)',
  bls: 'BLS JOLTS openings and labour statistics (held out)', fred: 'FRED initial jobless claims (held out)',
  census_acs: 'Census ACS self-employment (held out)', openalex: 'OpenAlex research mentions (held out)',
  sec_exec_transitions: 'SEC 8-K interim CFO and CEO appointments (held out)',
  serpapi_linkedin: 'Google result count for LinkedIn profiles naming four fractional roles (DataForSEO), 14-day median',
  census_bfs_pbs: 'Census business applications, professional services (NAICS 54), seasonally adjusted',
  bls_incorporated: 'BLS incorporated self-employed, year-over-year change',
  newsapi: 'NewsAPI article count, 28 days',
  hn: 'Hacker News stories mentioning "fractional", 30 days',
  wikipedia_pageviews: 'Wikipedia pageviews, six articles',
  trial_hn_wide: 'Hacker News stories and comments naming fractional and interim executive roles, 30 days',
  trial_wikipedia: 'Wikipedia pageviews across three management articles, 7-day average',
  trial_trends: 'Google Trends search interest (DataForSEO), scored against its own trailing 28 days',
  serpapi_trends: 'Google Trends search interest (DataForSEO)',
  serpapi_supply_trends: 'Google Trends executive availability proxy',
  google_trends: 'Google Trends search interest',
  brave_news: 'Brave News results', brave_web: 'Brave web results', reddit: 'Reddit results via Brave',
  brave_talent: 'LinkedIn profile results via Brave', guardian: 'The Guardian articles', mediastack: 'Mediastack articles',
  podchaser: 'Podchaser podcasts', gofractional: 'GoFractional published network size',
};

// Before the seam these arrived with the reading but were held out of the score.
const V1_NOT_SCORED = ['bls', 'fred', 'census_acs', 'openalex', 'sec_exec_transitions', 'census_bfs_pbs', 'bls_incorporated'];

// GET /fwi-api/current - no auth required
async function handleCurrentFWI(): Promise<Response> {
  const { data: latest, error } = await supabase
    .from('fwi_scores')
    .select('*')
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;

  const received = new Date();
  if (!latest) {
    return new Response(JSON.stringify({
      error: 'No FWI data available yet',
      hint: 'Check the sources or try again after the next daily publication window.',
      next_collection: nextUpdate(received)
    }), { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  if (!publishedReading(latest, received)) {
    return Response.json({ error: 'The latest reading could not be verified' }, {
      status: 503, headers: { ...corsHeaders, 'Cache-Control': 'no-store' },
    });
  }
  const [prior, register] = await Promise.all([
    supabase.from('fwi_scores').select('*').eq('date', addDays(latest.date, -30)).maybeSingle(),
    supabase.from('movers').select('date, skill, signal_type, change_pct, note')
      .eq('date', latest.date).order('rank', { ascending: true }).limit(5),
  ]);
  // The supporting requests can cross 09:00 UTC. Use a single final clock
  // for the cited day, freshness, due date, next cutoff and cache lifetime.
  const now = new Date();
  const printed = publication(latest, now);
  const fresh = printed.freshness === 'current';
  const previous30d = !prior.error && comparableDay(latest, prior.data, now) ? prior.data : null;
  const movers = register.error ? null : datedMovers(register.data, latest.date);
  const labelKey = getFWILabel(latest.overall_score);
  const labelData = FWI_LABELS[labelKey];
  const delta30d = change(latest.overall_score, previous30d?.overall_score);

  const weights = latest.weights || { demand: 0.5, supply: 0.2, culture: 0.3 };

  // Method v2 readings (from the 2026-10-26 seam) carry their method record,
  // band and votes; earlier readings are served exactly as published.
  const md = latest.metadata ?? {};
  const v2 = printed.v2;
  if (!v2 && (!fraction(weights.demand) || !fraction(weights.supply) || !fraction(weights.culture) ||
      (md.sources !== undefined && !Array.isArray(md.sources)))) {
    return Response.json({ error: 'The latest reading could not be verified' }, { status: 503, headers: corsHeaders });
  }
  const band = v2 && md.band ? { low: md.band.low, high: md.band.high, kind: 'interquartile range of 500 seeded draws resampling each pillar\'s source votes; not a confidence interval on the market' } : null;
  const votes = v2 ? (md.votes || []) : [];
  const named = (pillar: string) => votes.filter((v) => v.pillar === pillar).map((v) => SOURCE_NAMES[v.source] || v.source);
  const display = band ? `${latest.overall_score} (${band.low} to ${band.high})` : String(latest.overall_score);
  const fmtDate = new Date(`${latest.date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  const response = {
    meta: {
      index: 'Fractional Working Index (FWI)',
      description: 'Composite score measuring the health and momentum of the fractional executive market across demand, supply, and culture signals.',
      publisher: 'Fractionl',
      owner: OWNER,
      version: v2 ? '2.0' : '1.0',
      method: v2 ? publicMethod(md.method) : null,
      methodologyUrl: `${SITE}/methodology`,
      changelogUrl: `${SITE}/changelog`,
      validation: { status: 'not validated', detail: 'No held-out measure tested so far supports the index; results with their n are on the methodology page.', url: `${SITE}/methodology#validation` },
      citation: `Fractional Working Index (FWI), Pulse by Fractionl: ${display} on ${fmtDate}. ${printed.url}`,
      citationUrl: printed.url,
      fullCitation: printed.citation,
      asOf: latest.date,
      methodology: v2
        ? `FWI = (Demand × ${weights.demand}) + (Supply × ${weights.supply}) + (Culture × ${weights.culture}) + ${md.method!.link_offset} (link fixed at the ${md.method!.effective} seam), rounded to a whole number`
        : `FWI = (Demand × ${weights.demand}) + (Supply × ${weights.supply}) + (Culture × ${weights.culture})`,
      scale: '0-100: <30 Contracting · 30-44 Cooling · 45-59 Stable · 60-74 Growing · 75+ Surging',
      dataSource: !fresh ? 'stale' : latest.confidence >= 0.75 ? 'live' : 'partial',
      freshness: fresh ? 'current' : 'stale',
      dueDate: publicationDay(now),
      moversStatus: movers === null ? 'unavailable' : movers.length ? 'available' : 'empty',
      dataCompleteness: latest.confidence,
      coverageInputs: v2 ? TRACKED.filter(id => VOTERS.includes(id)
        ? votes.some(v => v.source === id && !v.carried) : md.sources?.includes(id)) : undefined,
      dataCompletenessNote: 'Weighted tracked-input coverage for this reading. Inputs are not all statistically independent, and the value does not measure prediction accuracy.',
      nextUpdate: nextUpdate(now),
    },
    score: {
      overall: latest.overall_score,
      band,
      display,
      label: labelData.label,
      emoji: labelData.emoji,
      delta30d,
      delta30dComparedWith: previous30d?.date ?? null,
      components: {
        demand: {
          score: latest.demand_score,
          weight: weights.demand,
          sources: v2 ? named('demand') : ['Adzuna fractional job postings', 'DataForSEO Google Jobs cross-check', 'SEC Form D VC filings (90-day)'],
        },
        supply: {
          score: latest.supply_score,
          weight: weights.supply,
          sources: weights.supply === 0
            ? []
            : v2 ? named('supply') : ['DataForSEO LinkedIn supply proxy', 'Brave LinkedIn talent proxy', 'GoFractional marketplace listings'],
          status: weights.supply === 0 ? 'excluded' : fresh ? 'live' : 'stale',
          note: weights.supply === 0
            ? 'Supply unmeasured on this reading. Its weight was redistributed to demand and culture.'
            : null,
        },
        culture: {
          score: latest.momentum_score,
          weight: weights.culture,
          sources: v2 ? named('culture') : ['Search interest trends (DataForSEO)', 'NewsAPI + Mediastack + Brave News media coverage', 'Guardian prestige media', 'Podchaser podcast mentions', 'Reddit + HN community discourse', 'Brave Web discourse monitoring', 'Wikipedia article interest'],
        },
      },
    },
    // The inputs that actually made this reading. For v2, each vote with its
    // value, the day it was observed, and whether it was carried forward.
    contributors: v2
      ? votes.map((v) => ({ source: v.source, name: SOURCE_NAMES[v.source] || v.source, pillar: v.pillar, value: v.value, asOf: v.as_of, carried: v.carried }))
      : (md.sources ?? []).filter(src => typeof src === 'string' && !src.startsWith('trial_') && Object.hasOwn(SOURCE_NAMES, src)).map((src) => ({ source: src, name: SOURCE_NAMES[src] || src, scored: !V1_NOT_SCORED.includes(src) })),
    topMovers: (movers || []).map(m => ({
      role: m.skill,
      signalType: m.type === 'culture' ? 'momentum' : m.type,
      changePct: m.change_pct,
      insight: m.note,
    })),
    signals: {
      demand: {
        description: 'US advertised demand for fractional roles and startup financing context from SEC Form D filings',
        roles: ['Fractional CFO', 'Fractional CMO', 'Fractional CTO', 'Fractional COO', 'Fractional CRO', 'Interim CEO'],
        sources: v2 ? named('demand') : ['Adzuna job API', 'DataForSEO Google Jobs', 'SEC EDGAR Form D filings'],
        leadingIndicator: 'SEC Form D filings provide financing context. Their relationship to future fractional demand has not been validated.',
      },
      supply: {
        description: 'Broad signals of professional services business formation, self-employment and profile counts',
        sources: v2 ? named('supply') : [
          'DataForSEO LinkedIn profile index (site:linkedin.com/in proxy)',
          'Brave LinkedIn talent proxy (provider-independent backstop)',
          'GoFractional marketplace listings (via Apify scraper)',
        ],
      },
      culture: {
        description: v2 ? 'Market attention from news, Hacker News, Wikipedia and Google Trends' : 'Market awareness and momentum signals from 10+ sources',
        sources: v2 ? named('culture') : [
          'Search interest trends (DataForSEO)',
          'NewsAPI article volume (28-day)',
          'Mediastack news cross-check',
          'The Guardian prestige media (90-day)',
          'Podchaser podcast mentions',
          'Reddit community discourse',
          'Hacker News tech discourse (Algolia API)',
          'Brave News coverage',
          'Brave Web discourse volume',
          'Wikipedia article pageviews',
        ],
      },
      context: {
        description: 'Macro economic context signals (not used in composite score)',
        sources: [
          'BLS JOLTS job openings, unemployment and wages',
          'FRED macro series (JOLTS, unemployment, jobless claims)',
          'Census ACS self-employment data',
          'OpenAlex academic and thought-leadership coverage',
        ],
      },
    },
  };

  return new Response(JSON.stringify(response), {
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': publicationCache(latest.date, now),
      'X-FWI-Score': String(latest.overall_score),
      ...(band ? { 'X-FWI-Band': `${band.low}-${band.high}` } : {}),
      'X-FWI-Label': labelData.label,
    },
  });
}

// GET /fwi-api/history?months=3 - no auth required
async function handleHistory(rawMonths: string | null): Promise<Response> {
  const clampedMonths = monthsParam(rawMonths);
  if (clampedMonths === null) {
    return new Response(JSON.stringify({ error: 'months must be a whole number from 1 to 12' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  const now = new Date();
  const from = historyStart(now, clampedMonths);
  const to = now.toISOString().slice(0, 10);
  const rows = await orderedRows<{ date: string }>((start, end) =>
    supabase.from('fwi_scores')
      .select('date, overall_score, demand_score, supply_score, momentum_score, confidence, weights, metadata', { count: 'exact' })
      .gte('date', from).lte('date', to)
      .order('date', { ascending: true }).range(start, end), row => row.date, 367).catch(() => null);
  if (!rows || rows.some((row, i) => i > 0 && row.date <= rows[i - 1].date)) {
    return Response.json({ error: 'The history range could not be verified' }, { status: 503, headers: corsHeaders });
  }
  const valid = rows.filter((r): r is ArchiveRow => archiveReading(r, now) && r.date >= from);
  const served = new Date();
  const last = valid.at(-1);
  const nextDay = Date.parse(addDays(to, 1));
  return new Response(JSON.stringify({
    meta: {
      index: 'Fractional Working Index (FWI)',
      period: `${clampedMonths} months`,
      from, to,
      dataPoints: valid.length,
      unverifiedRows: rows.length - valid.length,
      seams: `${SITE}/changelog`,
      note: 'Before 2026-10-26, v1 reports one decimal with no band. Some early readings were restated. Check dataQuality.supply for simulated_estimate and respect missing components. From that date v2 reports linked whole numbers with bands.',
    },
    history: valid.map(s => ({
      date: s.date,
      overall: s.overall_score,
      demand: s.demand_score,
      supply: s.supply_score,
      culture: s.momentum_score,
      label: FWI_LABELS[getFWILabel(s.overall_score)]?.label,
      confidence: s.confidence,
      band: s.metadata?.band ? { low: s.metadata.band.low, high: s.metadata.band.high } : null,
      method: s.metadata?.method?.id ?? 'fwi-v1',
      dataQuality: publicQuality(s),
    })),
  }), {
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': last && served.getTime() < nextDay ? publicationCache(last.date, served, nextDay) : 'no-store',
    },
  });
}

// POST /fwi-api/trigger - service-role only, triggers fresh data collection
async function handleTrigger(authHeader: string | null): Promise<Response> {
  const headers = { ...corsHeaders, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'private, no-store' };
  const reply = (status: number, data: Record<string, unknown>) =>
    Response.json({ ...data, timestamp: new Date().toISOString() }, { status, headers });
  if (!SUPABASE_SERVICE_KEY || authHeader !== `Bearer ${SUPABASE_SERVICE_KEY}`) {
    return reply(401, { triggered: false, error: 'Unauthorized' });
  }

  const day = new Date().toISOString().slice(0, 10);
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/ingest-signals?date=${day}&caller=service_trigger`, {
      method: 'POST', headers: { Authorization: authHeader }, signal: AbortSignal.timeout(85000),
    });
    const ingest = await response.json().catch(() => null);
    if (response.ok && collectionReceipt(ingest, day, response.status)) {
      const active = ingest.reason === 'collection_in_flight' && ingest.skipped === true;
      return reply(active ? 202 : 200, { triggered: ingest.skipped !== true, ingest });
    }
  } catch { /* An ambiguous response must not be retried here. */ }
  return reply(502, { triggered: false, error: 'Collection unconfirmed. Check the daily receipt before retrying.' });
}

// Metered API tiers. Anonymous callers (no x-api-key) keep the free, unauthenticated
// public read unchanged and unmetered, so the dashboard and existing agents never
// break. A supplied key is validated and metered per UTC day. Existing
// tier values are kept for compatibility. A key does not buy extra evidence.
const TIER_LIMITS: Record<string, number | null> = { free: 1000, pro: 10000, enterprise: null };

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface MeterResult { ok: boolean; status?: number; error?: string; headers?: Record<string, string>; }

async function meter(req: Request): Promise<MeterResult> {
  const key = req.headers.get('x-api-key');
  if (!key) return { ok: true }; // anonymous free public tier, unmetered
  const hash = await sha256Hex(key);
  const unavailable = { ok: false, status: 503, error: 'usage_unconfirmed' };
  // A conditional update prevents two concurrent calls from both receiving
  // the same slot, including the first request after UTC midnight. Re-read
  // only after a confirmed conflict. A lost write receipt is never replayed.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: row, error } = await supabase
      .from('api_keys')
      .select('id, tier, requests_used, requests_limit, last_used_at, is_active')
      .eq('key_hash', hash)
      .maybeSingle();
    if (error) return unavailable;
    if (!row?.is_active) return { ok: false, status: 401, error: 'invalid_or_revoked_api_key' };
    const limit = row.requests_limit ?? TIER_LIMITS[row.tier as string] ?? 1000;
    const unlimited = row.tier === 'enterprise';
    const now = new Date();
    const last = row.last_used_at === null ? null : instant(row.last_used_at);
    if ((row.last_used_at !== null && last === null) ||
      (last !== null && last > now.getTime()) || !Number.isInteger(row.requests_used) || row.requests_used < 0) return unavailable;
    const previousDay = last !== null && new Date(last).toISOString().slice(0, 10) < now.toISOString().slice(0, 10);
    const used = previousDay ? 0 : row.requests_used;
    if (!unlimited && used >= limit) {
      return { ok: false, status: 429, error: 'rate_limit_exceeded', headers: { 'X-RateLimit-Limit': String(limit), 'X-RateLimit-Remaining': '0' } };
    }
    const update = supabase.from('api_keys').update({ requests_used: used + 1, last_used_at: now.toISOString() })
      .eq('id', row.id).eq('is_active', true).eq('requests_used', row.requests_used);
    const match = row.last_used_at === null ? update.is('last_used_at', null) : update.eq('last_used_at', row.last_used_at);
    const receipt = await match.select('id').maybeSingle();
    if (receipt.error) return unavailable;
    if (receipt.data?.id !== row.id) continue;
    return {
      ok: true, headers: unlimited
        ? { 'X-RateLimit-Limit': 'unlimited' }
        : { 'X-RateLimit-Limit': String(limit), 'X-RateLimit-Remaining': String(limit - used - 1) },
    };
  }
  return unavailable;
}

function withHeaders(resp: Response, extra?: Record<string, string>): Response {
  if (!extra) return resp;
  const h = new Headers(resp.headers);
  h.set('Cache-Control', 'private, no-store');
  for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return new Response(resp.body, { status: resp.status, headers: h });
}

async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.split('/').pop();
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: path === 'trigger' ? { ...corsHeaders, 'Access-Control-Allow-Methods': 'POST, OPTIONS' } : corsHeaders,
    });
  }

  try {
    if (path === 'current' || path === 'fwi-api' || path === 'history') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return Response.json({ error: 'Use GET' }, { status: 405, headers: { ...corsHeaders, Allow: 'GET, HEAD, OPTIONS' } });
      }
      const m = await meter(req);
      if (!m.ok) {
        return new Response(JSON.stringify({ error: m.error }), {
          status: m.status, headers: { ...corsHeaders, 'Cache-Control': 'private, no-store', ...(m.headers || {}), 'Content-Type': 'application/json' },
        });
      }
      const resp = path === 'history'
        ? await handleHistory(url.searchParams.get('months'))
        : await handleCurrentFWI();
      return withHeaders(resp, m.headers);
    }

    if (path === 'trigger' && req.method === 'POST') {
      return await handleTrigger(req.headers.get('Authorization'));
    }

    return new Response(JSON.stringify({
      error: 'Not found',
      endpoints: {
        'GET /fwi-api/current': 'Current FWI score, components, and top movers',
        'GET /fwi-api/history?months=3': 'Historical FWI scores (1-12 months)',
        'POST /fwi-api/trigger': 'Trigger fresh data collection (service role only)',
      }
    }), {
      status: 404,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch {
    console.error('[fwi-api] Request could not be completed');
    return new Response(JSON.stringify({
      error: 'Internal server error',
      timestamp: new Date().toISOString()
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
}

serve(async (req) => {
  const reply = await handleRequest(req);
  if (!reply.ok && !reply.headers.has('Cache-Control')) reply.headers.set('Cache-Control', 'no-store');
  return req.method === 'HEAD' ? new Response(null, { status: reply.status, headers: reply.headers }) : reply;
});
