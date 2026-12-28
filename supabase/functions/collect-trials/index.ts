// collect-trials: the trial lane (docs/CITABILITY.md, "Rebuild plan").
//
// Candidates keep their signal_type after promotion. Only explicitly named
// sources can enter the score. Promotion needs the six-check entry gate
// (`npm run trial`) and a ruling by Krish.
//
// Promoted inputs (PROMOTED in _shared/trials.ts) are still collected here, now
// for the score: trial_wikipedia and trial_hn_wide pass the anomaly guard and
// get health rows (_shared/promoted.ts). The run moved to 05:40 UTC with the
// promotion so the 06:00 ingest and its FWI run see same-day values.
//
//   POST /collect-trials                     today's readings (pg_cron, 05:40 UTC)
//   POST /collect-trials?date=2026-10-26&backfill_days=60
//      Pre-promotion archive only. Insert missing dated observations. The end
//      date is exclusive. Never replace an existing row or bypass a daily hold.
//   &only=trial_hn_wide,trial_wikipedia      limit to some trials
//   GET  /collect-trials?diagnose=dataforseo is the stored DataForSEO login
//                                            accepted; free, stores nothing
//
// Runs from the pipeline's address on purpose: Wikimedia rate-limits shared
// addresses (it refused the sprint container on 2026-10-23).
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { dataForSeoGet, DEEP_JOBS_TIMEOUT_MS, JOBS_REQUEST, TRIAL_DEPTH, depthReceipt } from '../_shared/dataforseo.ts';
import { METHOD_V2_EFFECTIVE, addDays } from '../_shared/fwi-method.ts';
import { FREE_PROMOTED, freeMeasurements } from '../_shared/free-inputs.ts';
import { trendsHistory, guardPromoted, persistFree, writePromotedHealth } from '../_shared/promoted.ts';
import { OPENALEX_PHRASES, openAlexHeaders, openAlexUrl } from '../_shared/openalex.ts';
import {
  BRAVE_ROLE_TERMS, GUARDIAN_TRIAL_QUERY, HN_TRIAL_PHRASES, PROMOTED, SCALE_FULL, TRIAL_SOURCES, braveItems, logScale, trailingZScore,
  type BraveResponse,
} from '../_shared/trials.ts';
import { fetchWithRetry } from '../_shared/fetch-retry.ts';
import { trialWindow } from '../_shared/collection-window.ts';
import { preparedJobs, jobResults } from '../_shared/job-receipt.ts';
import { recoverJobs } from '../_shared/job-recovery.ts';
import { providerError } from '../_shared/provider-error.ts';
import { refuseUnlessService } from '../_shared/service-auth.ts';

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');
const DATAFORSEO = { login: Deno.env.get('DATAFORSEO_LOGIN') || '', password: Deno.env.get('DATAFORSEO_PASSWORD') || '' };
const UA = 'pulse-fwi/2.0 (+https://pulse.fractionl.ai/methodology; hello@krishraja.com)';

interface Row { date: string; source: string; signal_type: 'candidate'; category: string; raw_value: number; normalized_value: number; metadata: Record<string, unknown> }
const row = (date: string, source: string, category: string, raw: number, norm: number, metadata: Record<string, unknown>): Row =>
  ({ date, source, signal_type: 'candidate', category, raw_value: raw, normalized_value: norm, metadata });

async function getJson(url: string, init: RequestInit = {}, tries = 3): Promise<unknown> {
  const response = await fetchWithRetry(url, { ...init, headers: { 'User-Agent': UA, ...(init.headers || {}) } }, tries);
  if (!response.ok) throw new Error(`${new URL(url).hostname} -> HTTP ${response.status}`);
  return await response.json();
}

// ---- trial_google_jobs: the depth-100 tasks prepare-dataforseo-jobs submits
async function googleJobs(date: string): Promise<Row[]> {
  const { data, error } = await supabase.from('pipeline_runs').select('metadata')
    .eq('source', 'prepare-dataforseo-jobs').eq('status', 'success').contains('metadata', { target_date: date })
    .order('started_at', { ascending: false }).limit(1).maybeSingle();
  const tasks = preparedJobs(data?.metadata, true);
  if (error || !tasks) throw new Error(`no verified depth-100 trial tasks for ${date}`);
  const rows: Row[] = [];
  for (const t of tasks) {
    const res = await dataForSeoGet<Record<string, unknown>>(`/serp/google/jobs/task_get/advanced/${encodeURIComponent(t.id)}`, DATAFORSEO, { timeoutMs: DEEP_JOBS_TIMEOUT_MS });
    const count = jobResults(res, t, date, true).length;
    rows.push(row(date, 'trial_google_jobs', t.category, count, logScale(count, SCALE_FULL.trial_google_jobs), {
      task_id: t.id, phrase: t.phrase, query: t.phrase, ...JOBS_REQUEST, depth: TRIAL_DEPTH, ...depthReceipt(TRIAL_DEPTH, count),
    }));
  }
  return rows;
}

// Podchaser is not called from Pulse (Ruling, Krish, 2026-11-18: all Podchaser
// attention goes to growth-mindmake and growth-makeyourmindup). The trial
// trial_podchaser_relevant is dropped; see DROPPED_TRIALS in _shared/trials.ts.

// ---- Repairs of inputs retired at the 2026-10-26 seam -----------------------

// trial_trends: the Google Trends raw value scored against its trailing 28 days.
// Raw comes from serpapi_trends until the seam and trial_trends_raw after it.
async function trendsRows(dates: string[], backfilled: boolean): Promise<Row[]> {
  const raw = await trendsHistory(supabase, addDays(dates[0], -28), dates.at(-1)!);
  return dates.flatMap((d) => {
    if (raw[d] === undefined) return [];
    const trailing = Array.from({ length: 28 }, (_, i) => raw[addDays(d, -(i + 1))]).filter((x) => x !== undefined);
    const score = trailingZScore(raw[d], trailing);
    return score == null ? [] : [row(d, 'trial_trends', 'search_interest_z', raw[d], score, { trailing_days: trailing.length, backfilled })];
  });
}

const BRAVE = Deno.env.get('BRAVE_API_KEY') || '';
async function braveCount(path: string, q: string, freshness: string, pageSize: number): Promise<{ count: number; capped: boolean; hosts: string[] }> {
  let count = 0;
  const hosts: string[] = [];
  for (let offset = 0; offset < 5; offset++) {
    await new Promise((r) => setTimeout(r, 1200));
    const j = await getJson(`https://api.search.brave.com/res/v1/${path}?q=${encodeURIComponent(q)}&count=${pageSize}&offset=${offset}&freshness=${freshness}${path === 'web/search' ? '&result_filter=web' : ''}`,
      { headers: { 'X-Subscription-Token': BRAVE, Accept: 'application/json' } }, 2) as BraveResponse;
    const items = braveItems(j);
    if (!items) throw new Error('Missing search results');
    const got = items.length;
    count += got;
    for (const it of items) { try { hosts.push(new URL(it.url || '').hostname.replace(/^www\./, '')); } catch { /* no url */ } }
    if (got < pageSize || j.query?.more_results_available === false) return { count, capped: false, hosts };
  }
  return { count, capped: true, hosts };
}

// ?diagnose=repairs: test whether a retired input has a simple repair
// (Krish, 2026-10-23: "make sure you are not treating data sources as
// unfixable and instead just retiring them when there was a pretty simple fix").
// Runs candidate queries with the pipeline's own keys and returns counts and
// controlled failure categories only. Stores nothing; about a dozen Brave calls.
async function diagnoseRepairs(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const safe = async (label: string, fn: () => Promise<unknown>) => { try { out[label] = await fn(); } catch (e) { out[label] = `error: ${providerError(e)}`; } };
  const end = new Date().toISOString().slice(0, 10), start = addDays(end, -90);
  const G = Deno.env.get('GUARDIAN_API_KEY') || '';
  const guardian = async (q: string, extra = '') => {
    const r = await fetch(`https://content.guardianapis.com/search?q=${encodeURIComponent(q)}&from-date=${start}&to-date=${end}&page-size=1${extra}&api-key=${G}`, { headers: { 'User-Agent': UA } });
    const j = await r.json() as { response?: { status?: string; total?: number; message?: string }; message?: string };
    return { http: r.status, success: j.response?.status === 'ok', total: j.response?.total,
      message: j.response?.message || j.message ? providerError(j.response?.message ?? j.message) : null };
  };
  await safe('guardian_current', () => guardian('"fractional executive" OR "fractional CFO"'));
  await safe('guardian_fractional_word', () => guardian('fractional AND (executive OR CFO OR director OR leadership)'));
  await safe('guardian_interim', () => guardian('"interim chief executive" OR "interim CEO" OR "interim finance director"'));
  await safe('guardian_portfolio_career', () => guardian('"portfolio career" OR "fractional"'));
  const M = Deno.env.get('MEDIASTACK_API_KEY') || '';
  const mediastack = async (kw: string, extra = '') => {
    if (!M) throw new Error('Provider credentials are not configured');
    const r = await fetch(`https://api.mediastack.com/v1/news?access_key=${encodeURIComponent(M)}&keywords=${encodeURIComponent(kw)}&languages=en&limit=1${extra}`, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    const j = await r.json() as { pagination?: { total?: number }; error?: { code?: string; message?: string } };
    return { http: r.status, total: j.pagination?.total, error: j.error ? providerError(j.error.message) : null };
  };
  await safe('mediastack_current', () => mediastack('fractional executive', '&countries=us,gb'));
  await safe('mediastack_fractional', () => mediastack('fractional'));
  await safe('mediastack_with_dates', () => mediastack('fractional', `&date=${addDays(end, -30)},${end}`));
  const B = Deno.env.get('BRAVE_API_KEY') || '';
  const brave = async (path: string, q: string, extra: string) => {
    await new Promise((r) => setTimeout(r, 1200));
    const r = await fetch(`https://api.search.brave.com/res/v1/${path}?q=${encodeURIComponent(q)}${extra}`, { headers: { 'X-Subscription-Token': B, Accept: 'application/json' } });
    const j = await r.json() as { results?: unknown[]; web?: { results?: unknown[] }; query?: { more_results_available?: boolean } };
    return { http: r.status, returned: (j.results ?? j.web?.results ?? []).length, more_available: j.query?.more_results_available ?? null };
  };
  const roles = '"fractional CFO" OR "fractional CMO" OR "fractional CTO" OR "fractional executive"';
  await safe('brave_news_month_20', () => brave('news/search', roles, '&count=20&freshness=pm'));
  await safe('brave_news_week_50', () => brave('news/search', roles, '&count=50&freshness=pw'));
  await safe('brave_news_day_50', () => brave('news/search', roles, '&count=50&freshness=pd'));
  await safe('brave_web_week_20', () => brave('web/search', '"fractional CFO"', '&count=20&freshness=pw&result_filter=web'));
  await safe('brave_web_day_20', () => brave('web/search', '"fractional CFO"', '&count=20&freshness=pd&result_filter=web'));
  await safe('brave_reddit_week_20', () => brave('web/search', 'site:reddit.com "fractional CFO"', '&count=20&freshness=pw&result_filter=web'));
  await safe('brave_reddit_day_20', () => brave('web/search', 'site:reddit.com "fractional CFO"', '&count=20&freshness=pd&result_filter=web'));
  await safe('brave_linkedin_week_20', () => brave('web/search', 'site:linkedin.com/in "fractional CFO"', '&count=20&freshness=pw&result_filter=web'));
  await safe('brave_linkedin_day_20', () => brave('web/search', 'site:linkedin.com/in "fractional CFO"', '&count=20&freshness=pd&result_filter=web'));
  return out;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  const refused = refuseUnlessService(req, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', corsHeaders);
  if (refused) return refused;
  const url = new URL(req.url);
  const collection = trialWindow(url.searchParams);
  if (!collection) {
    return Response.json({ error: 'Invalid collection date or window' }, { status: 400, headers: corsHeaders });
  }
  const { end: today, days: backfillDays } = collection;
  if (backfillDays && today > METHOD_V2_EFFECTIVE) {
    return Response.json({ error: 'This window includes scored dates. Review the archived readings and holds separately.' },
      { status: 409, headers: corsHeaders });
  }
  // ?diagnose=guardian: the headlines behind each part of GUARDIAN_TRIAL_QUERY
  // over its 90-day window, so every match can be classified. Stores nothing.
  if (url.searchParams.get('diagnose') === 'guardian') {
    const G = Deno.env.get('GUARDIAN_API_KEY') || '';
    const end = new Date().toISOString().slice(0, 10), start = addDays(end, -90);
    const parts = ['"fractional"', '"interim chief executive"', '"interim CEO"', '"interim finance director"', '"interim chief financial officer"', GUARDIAN_TRIAL_QUERY];
    const out: Record<string, unknown> = { window: `${start}..${end}` };
    for (const q of parts) {
      const j = await getJson(`https://content.guardianapis.com/search?q=${encodeURIComponent(q)}&from-date=${start}&to-date=${end}&page-size=50&order-by=newest&api-key=${G}`, {}, 2) as
        { response?: { total?: number; results?: Array<{ webPublicationDate: string; sectionName: string; webTitle: string; webUrl: string }> } };
      out[q] = { total: j.response?.total, articles: (j.response?.results || []).map((a) => `${a.webPublicationDate.slice(0, 10)} [${a.sectionName}] ${a.webTitle} | ${a.webUrl}`) };
    }
    return new Response(JSON.stringify(out, null, 2), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  // ?diagnose=relevance: the items behind the text-match trials, so each can be
  // checked for whether it is about fractional leadership at all. Found
  // necessary on 2026-10-23: all 7 Guardian "fractional" matches were
  // unrelated (cricket, F1, fractional jet ownership). Stores nothing; one
  // Mediastack call and three Brave calls.
  if (url.searchParams.get('diagnose') === 'relevance') {
    const out: Record<string, unknown> = {};
    const M = Deno.env.get('MEDIASTACK_API_KEY') || '';
    try {
      if (!M) throw new Error('Provider credentials are not configured');
      const j = await (await fetch(`https://api.mediastack.com/v1/news?access_key=${encodeURIComponent(M)}&keywords=fractional&languages=en&limit=25`, { redirect: 'error', signal: AbortSignal.timeout(10000) })).json() as { pagination?: { total?: number }; data?: Array<{ title: string; source: string; published_at: string }>; error?: { message?: string } };
      out.mediastack = j.error ? providerError(j.error.message) : { total: j.pagination?.total, titles: (j.data || []).map((a) => `${a.published_at.slice(0, 10)} [${a.source}] ${a.title}`) };
    } catch (e) { out.mediastack = providerError(e); }
    const titles = async (path: string, q: string, fresh: string, n: number) => {
      await new Promise((r) => setTimeout(r, 1200));
      const j = await getJson(`https://api.search.brave.com/res/v1/${path}?q=${encodeURIComponent(q)}&count=${n}&freshness=${fresh}${path === 'web/search' ? '&result_filter=web' : ''}`, { headers: { 'X-Subscription-Token': BRAVE, Accept: 'application/json' } }, 2) as { results?: Array<{ title: string; url: string }>; web?: { results?: Array<{ title: string; url: string }> } };
      return (j.results ?? j.web?.results ?? []).map((r) => `${r.title} | ${r.url}`);
    };
    out.brave_news = await titles('news/search', BRAVE_ROLE_TERMS.join(' OR '), 'pw', 50).catch((e) => providerError(e));
    out.brave_web_cfo = await titles('web/search', '"fractional CFO"', 'pw', 20).catch((e) => providerError(e));
    out.reddit_cfo = await titles('web/search', 'site:reddit.com "fractional CFO"', 'pm', 20).catch((e) => providerError(e));
    for (const term of BRAVE_ROLE_TERMS) out[`brave_web ${term}`] = await titles('web/search', term, 'pw', 20).catch((e) => providerError(e));
    const end = Math.floor(Date.now() / 1000);
    const hn: string[] = [];
    for (const phrase of HN_TRIAL_PHRASES) {
      const j = await getJson(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(`"${phrase}"`)}&advancedSyntax=true&tags=(story,comment)&hitsPerPage=8&numericFilters=created_at_i>${end - 30 * 86400}`, {}, 2) as { hits?: Array<{ title?: string; story_title?: string; comment_text?: string }> };
      for (const h of j.hits || []) hn.push(`[${phrase}] ${(h.title || h.story_title || '').slice(0, 80)} :: ${(h.comment_text || '').replace(/<[^>]+>/g, ' ').slice(0, 160)}`);
    }
    out.hn_wide = hn;
    // The live hn input's own query (production, not a trial): stories matching
    // the bare word "fractional" over 30 days. Sampled because live inputs had
    // never been through gate check 0 (2026-10-23).
    const prod = await getJson(`https://hn.algolia.com/api/v1/search?query=%22fractional%22&tags=story&hitsPerPage=50&numericFilters=created_at_i>${end - 30 * 86400}`, {}, 2) as { nbHits?: number; hits?: Array<{ title?: string; url?: string }> };
    out.hn_production = { total: prod.nbHits, titles: (prod.hits || []).map((h) => `${h.title} | ${h.url || ''}`) };
    return new Response(JSON.stringify(out, null, 2), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  // Read-only: runs ingest's OpenAlex query with the project's key, with and
  // without the concepts filter. Reports whether a key is set, never the key.
  if (url.searchParams.get('diagnose') === 'openalex') {
    const key = Deno.env.get('OPENALEX_API_KEY') || '';
    const since = addDays(new Date().toISOString().slice(0, 10), -365);
    const out: Record<string, unknown> = { key_set: !!key, since };
    for (const withConcepts of [true, false]) {
      const rows: Record<string, unknown> = {};
      for (const phrase of OPENALEX_PHRASES) {
        const r = await fetch(openAlexUrl(phrase, since, withConcepts), { headers: openAlexHeaders(key) });
        const j = await r.json().catch(() => null) as { meta?: { count?: number }; error?: string } | null;
        rows[phrase] = { status: r.status, count: j?.meta?.count ?? null, error: j?.error ? providerError(j.error) : null };
      }
      out[withConcepts ? 'with_concepts' : 'without_concepts'] = rows;
    }
    return new Response(JSON.stringify(out, null, 2), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  // Read-only: does DataForSEO accept the stored login? Calls the free
  // /appendix/user_data endpoint ("your account will not be charged") and
  // reports only whether it was accepted, never the login, password or
  // balance. Added 2026-11-18: a changed login took three index inputs down
  // from 13 November, and the only proof of a fix was the next paid run.
  if (url.searchParams.get('diagnose') === 'dataforseo') {
    const out: Record<string, unknown> = { login_set: !!DATAFORSEO.login, password_set: !!DATAFORSEO.password };
    try {
      await dataForSeoGet('/appendix/user_data', DATAFORSEO);
      out.accepted = true;
    } catch (e) {
      out.accepted = false;
      out.error = providerError(e);
    }
    return new Response(JSON.stringify(out, null, 2), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  if (url.searchParams.get('diagnose') === 'repairs') {
    return new Response(JSON.stringify(await diagnoseRepairs(), null, 2), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
  const startedAt = new Date().toISOString();
  const only = (url.searchParams.get('only') || '').split(',').filter(Boolean);
  const available = backfillDays ? PROMOTED : [...TRIAL_SOURCES, 'trial_wikipedia', 'trial_hn_wide'];
  if (only.some(s => !available.includes(s))) {
    return Response.json({ error: 'Unknown or unavailable collection source' }, { status: 400, headers: corsHeaders });
  }
  const want = (s: string) => (!only.length || only.includes(s)) && (TRIAL_SOURCES.includes(s) || PROMOTED.includes(s));
  const dates = backfillDays ? Array.from({ length: backfillDays }, (_, i) => addDays(today, -(backfillDays - i))) : [today];
  const backfilled = backfillDays > 0;
  const rows: Row[] = [];
  const report: Record<string, string> = {};
  const receipt = { target_date: today, backfill_days: backfillDays };
  let batchId: string | undefined;
  const metered = ['trial_brave_news', 'trial_brave_web', 'trial_reddit'];
  if (!backfilled && metered.some(want)) {
    // Reserve the daily batch before its first metered search. A timeout
    // leaves the claim visible, requiring reconciliation rather than a retry.
    const { data, error } = await supabase.from('pipeline_runs').insert({
      source: 'collect-trials', status: 'running', started_at: startedAt,
      metadata: { ...receipt, batch: 'daily', only },
    }).select('id').single();
    if (error || !data?.id) {
      if (error?.code === '23505') {
        const { data: prior, error: readError } = await supabase.from('pipeline_runs').select('status,metadata')
          .eq('source', 'collect-trials').contains('metadata', { target_date: today, batch: 'daily' }).maybeSingle();
        if (!readError && prior?.status === 'success' && JSON.stringify(prior.metadata?.only) === JSON.stringify(only)) {
          return Response.json({ ok: true, date: today, skipped: true, reason: 'already_collected_today' }, { headers: corsHeaders });
        }
      }
      return Response.json({ ok: false, retry_suppressed: true, error: 'Cannot claim daily trial batch' },
        { status: error?.code === '23505' ? 409 : 503, headers: corsHeaders });
    }
    batchId = data.id;
  }

  // 40 minutes after the paid submission: if its receipt is still unconfirmed,
  // settle it with the supplier in time for the 06:00 collection.
  if (!backfilled && want('trial_google_jobs')) {
    const outcome = await recoverJobs(supabase, DATAFORSEO, today, { resubmit: true }).catch(() => 'unknown' as const);
    if (outcome !== 'nothing_to_settle') console.log(`[trials] Google Jobs submission check: ${outcome}`);
  }

  const attempt = async (source: string, fn: () => Promise<Row[]>) => {
    if (!want(source)) return;
    try {
      const r = await fn();
      rows.push(...r);
      const gaps = backfilled ? dates.length - new Set(r.map(v => v.date)).size : 0;
      report[source] = gaps ? `failed: ${gaps} dates missing, ${r.length} rows available` : `${r.length} rows`;
    }
    catch (e) { report[source] = `failed: ${providerError(e)}`; console.error(`[trials] ${source}:`, providerError(e)); }
  };

  await Promise.all([
    ...FREE_PROMOTED.map(source => attempt(source, () => freeMeasurements(source, dates, backfilled))),
    ...(!backfilled ? [attempt('trial_google_jobs', () => googleJobs(today))] : []),
  ]);

  // Daily trial_trends is written by ingest-signals at 06:00, when today's
  // Trends reading exists; this path rebuilds past days only.
  if (backfilled) await attempt('trial_trends', () => trendsRows(dates, backfilled));
  if (!backfilled) {
    await attempt('trial_brave_news', async () => {
      // Distinct publishing sites, not results (Ruling, Krish, 2026-10-23): one
      // SEO publisher supplied 16 of 22 results on 2026-10-23.
      const r = await braveCount('news/search', BRAVE_ROLE_TERMS.join(' OR '), 'pw', 50);
      const sites = new Set(r.hosts);
      const top = [...sites].map((h) => [h, r.hosts.filter((x) => x === h).length] as const).sort((a, b) => b[1] - a[1])[0];
      return [row(today, 'trial_brave_news', 'distinct_sites_7d', sites.size, logScale(sites.size, SCALE_FULL.trial_brave_news),
        { results: r.count, capped: r.capped, top_site: top ? { host: top[0], results: top[1] } : null })];
    });
    await attempt('trial_brave_web', async () => {
      let total = 0, capped = false;
      for (const term of BRAVE_ROLE_TERMS) { const r = await braveCount('web/search', term, 'pw', 20); total += r.count; capped ||= r.capped; }
      return [row(today, 'trial_brave_web', 'results_7d', total, logScale(total, SCALE_FULL.trial_brave_web), { terms: BRAVE_ROLE_TERMS, capped })];
    });
    await attempt('trial_reddit', async () => {
      let total = 0, capped = false;
      for (const term of BRAVE_ROLE_TERMS) { const r = await braveCount('web/search', `site:reddit.com ${term}`, 'pm', 20); total += r.count; capped ||= r.capped; }
      return [row(today, 'trial_reddit', 'results_30d', total, logScale(total, SCALE_FULL.trial_reddit), { terms: BRAVE_ROLE_TERMS, capped })];
    });
  }

  // Scored inputs from the seam: hold-then-confirm, then a health row each.
  const scoring = !backfilled && today >= METHOD_V2_EFFECTIVE;
  const owned = PROMOTED.filter((s) => s !== 'trial_trends' && want(s));
  if (scoring) {
    try {
      const { keep, held } = await guardPromoted(supabase, rows, today);
      rows.splice(0, rows.length, ...keep, ...held);
      for (const h of held) report[String(h.metadata.source)] = `held by the anomaly guard (z ${h.metadata.z})`;
    } catch {
      // Do not publish unguarded observations if history could not be read.
      rows.splice(0, rows.length, ...rows.filter(r => !owned.includes(r.source)));
      for (const source of owned) report[source] = 'failed: anomaly evidence unavailable';
    }
  }
  const promoted = scoring ? await persistFree(supabase, today, owned, rows, report) : null;
  if (promoted) {
    rows.splice(0, rows.length, ...rows.filter(r => !owned.includes(r.source) &&
      !(r.source === 'guard_held' && owned.includes(String(r.metadata.source)))));
  }
  let records = 0;
  if (rows.length) {
    const { data: stored, error } = await supabase.from('signals').upsert(rows, {
      onConflict: 'date,source,signal_type,category', ignoreDuplicates: backfilled,
    }).select('source,date');
    if (error || !Array.isArray(stored) || (!backfilled && stored.length !== rows.length)) {
      for (const r of rows) report[r.source] = 'failed: could not confirm stored readings';
    } else {
      records = stored.length;
      if (backfilled) {
        for (const source of new Set(rows.map(r => r.source))) {
          const inserted = stored.filter(r => r.source === source).length;
          report[source] += ` (${inserted} new)`;
        }
      }
    }
  }
  if (promoted) {
    records += promoted.inserted.length;
    if (!await writePromotedHealth(supabase, owned, promoted.measured, report)) {
      report.health = 'failed: could not record source health';
    }
  }
  const failed = !Object.keys(report).length || Object.values(report).some(v => v.startsWith('failed'));
  const result = {
    completed_at: new Date().toISOString(), status: failed ? 'error' : 'success',
    records_inserted: records, metadata: { ...receipt, report, ...(batchId ? { batch: 'daily', only } : {}) },
  };
  const written = batchId ? await supabase.from('pipeline_runs').update(result)
    .eq('id', batchId).eq('status', 'running').select('id').maybeSingle() :
    await supabase.from('pipeline_runs').insert({ source: 'collect-trials', started_at: startedAt, ...result });
  const receiptError = !!written.error || !!(batchId && written.data?.id !== batchId);
  if (receiptError) report.receipt = 'failed: could not record the run';
  const ok = !failed && !receiptError;
  return Response.json({ ok, date: today, backfill_days: backfillDays, rows: records, report },
    { status: ok ? 200 : 502, headers: corsHeaders });
});
