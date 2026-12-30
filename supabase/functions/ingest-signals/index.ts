import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  dataForSeoGet,
  dataForSeoPost,
  LINKEDIN_TIMEOUT_MS,
  TRENDS_TIMEOUT_MS,
  depthReceipt,
  JOBS_REQUEST,
  parseOrganicCount,
  parseOrganicItemsCount,
  parseTrendsSeries,
  recentTermAverage,
} from '../_shared/dataforseo.ts';
import { anomalyDecision, isRatioOutlier } from '../_shared/outlier.ts';
import { METHOD_V2_EFFECTIVE, REPLACED_AT_V2, RETIRED_AT_V2, dailySourceValue, distinctObservations, V2_SOURCES, addDays } from '../_shared/fwi-method.ts';
import { OPENALEX_PHRASES, openAlexHeaders, openAlexUrl } from '../_shared/openalex.ts';
import { guardPromoted, persistFree, trendsRowFor, writePromotedHealth } from '../_shared/promoted.ts';
import { matchesMonthlyRecord, monthlyRecord } from '../_shared/monthly-record.ts';
import { RELEASE_DAY, fetchOfficialSeries } from '../_shared/official-supply.ts';
import { preparedJobs, jobResults } from '../_shared/job-receipt.ts';
import { recoverJobs } from '../_shared/job-recovery.ts';
import { listRequests, requestState, type ProviderRequest } from '../_shared/dataforseo-requests.ts';
import { partialInputs } from '../_shared/partial.ts';
import { refuseUnlessService } from '../_shared/service-auth.ts';
import { BACKSTOP_CALLER, missingInputs, scoredSource } from '../_shared/backstop.ts';
import { signalWindow } from '../_shared/signal-window.ts';
import { orderedRows } from '../_shared/ordered-rows.ts';
import { liveCollectionDay } from '../_shared/collection-window.ts';
import { MEASUREMENT_FLAGS, calendarDay, flaggedObservation, indexValue } from '../_shared/reading.ts';
import { repairFree, repairHealth, verified, type HealthReceipt, type Status } from './repair.ts';
import { providerError, blsRejection } from '../_shared/provider-error.ts';
import { ACCOUNT_REFUSAL } from '../_shared/account-refusal.ts';
import { reconcileLive, liveError, liveObservation, type AskSupplier, type LiveReceipts, type SignalResult } from './live.ts';
import { claimCollection, finishCollection, messageOf, writeScore } from './run.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const ADZUNA_APP_ID = Deno.env.get('ADZUNA_APP_ID') || '';
const ADZUNA_APP_KEY = Deno.env.get('ADZUNA_APP_KEY') || '';
const APIFY_API_KEY = Deno.env.get('APIFY_API_KEY') || '';
const NEWS_API_KEY = Deno.env.get('NEWS_API_KEY') || '';
const PDL_API_KEY = Deno.env.get('PDL_API_KEY') || '';
const BRAVE_API_KEY = Deno.env.get('BRAVE_API_KEY') || '';
const FRED_API_KEY = Deno.env.get('FRED_API_KEY') || '';
const DATAFORSEO_LOGIN = Deno.env.get('DATAFORSEO_LOGIN') || '';
const DATAFORSEO_PASSWORD = Deno.env.get('DATAFORSEO_PASSWORD') || '';
const MEDIASTACK_API_KEY = Deno.env.get('MEDIASTACK_API_KEY') || '';
const PODCHASER_API_KEY = Deno.env.get('PODCHASER_API_KEY') || '';
const PODCHASER_CLIENT_ID = Deno.env.get('PODCHASER_CLIENT_ID') || '';
const PODCHASER_CLIENT_SECRET = Deno.env.get('PODCHASER_CLIENT_SECRET') || '';
const GUARDIAN_API_KEY = Deno.env.get('GUARDIAN_API_KEY') || '';
const NYT_API_KEY = Deno.env.get('NYT_API_KEY') || '';
const CENSUS_API_KEY = Deno.env.get('CENSUS_API_KEY') || '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

const SKIP_SOURCES = (Deno.env.get('SKIP_SOURCES') || '').split(',').map(s => s.trim()).filter(Boolean);

const SOURCE_COST_ESTIMATE: Record<string, number> = {
  adzuna: 0, sec_edgar: 0, newsapi: 0, hn: 0, census_acs: 0, fred: 0, guardian: 0,
  // Legacy source IDs are retained for API compatibility; current provider is DataForSEO.
  serpapi_jobs: 0.0036, serpapi_trends: 0.011, serpapi_linkedin: 0.04,
  brave_news: 0.005, brave_web: 0.02, brave_talent: 0.02,
  mediastack: 0, nyt: 0, podchaser: 0,
  people_data_labs: 0.06, reddit: 0.015, gofractional: 0.011,
  bls: 0, wikipedia_pageviews: 0, openalex: 0,
};

function shouldSkip(source: string): boolean {
  if (SKIP_SOURCES.includes(source)) {
    console.log(`[Skip] ${source} is in SKIP_SOURCES, skipping`);
    return true;
  }
  return false;
}

const FRACTIONAL_ROLES = [
  { phrase: 'fractional CFO', category: 'cfo', weight: 1.5 },
  { phrase: 'fractional CMO', category: 'cmo', weight: 1.2 },
  { phrase: 'fractional CTO', category: 'cto', weight: 1.2 },
  { phrase: 'fractional COO', category: 'coo', weight: 1.0 },
  { phrase: 'fractional CRO', category: 'cro', weight: 1.0 },
  { phrase: 'interim CEO', category: 'ceo', weight: 1.3 },
];

const GOOGLE_TRENDS_TERMS = [
  'fractional CMO',
  'fractional CFO',
  'fractional CTO',
  'fractional executive'
];

const BRAVE_WEB_SEARCH_TERMS = [
  'fractional executive',
  'fractional CFO hiring',
  'fractional CMO experience',
  'fractional CTO startup',
];

// Note: google_trends, supply_trends (both Apify), people_data_labs (HTTP 404), and
// nyt (HTTP 401) were retired 2026-05-30 — they had been failing every run for weeks and
// are fully covered by serpapi_trends / serpapi_linkedin + brave_talent / guardian
// respectively. Removing them keeps the confidence denominator honest.
//
// serpapi_supply_trends was retired 2026-09-21 (Krish's decision, recorded in
// docs/DATA_SOURCES_ROADMAP.md §7). It measured four supply-intent search terms
// sitting at Google Trends' reporting floor: they returned no reading on most
// days, and on the days they did the four-term average normalised to a constant
// 5 or 6. It was not a broken collector — it was a working collector measuring
// something with no variance, and a floor value entering a mean is not a
// neutral input. Over the 113 days from 2026-06-01 it contributed on 56, and on
// those days it pulled the supply pillar from 65.13 to 59.71 (-5.42, or -1.08
// on the headline). Its 0.03 completeness weight is redistributed pro rata
// across the three remaining supply sources, so the supply pillar keeps its
// 0.17 share of the denominator and a supply outage still costs the same.
//
// History is NOT restated. Days before 2026-09-21 keep the reading they were
// published with; the change applies forward only.
// Sources being evaluated, not yet part of the index. A probationary source is
// collected and stored so it can build the track record the promotion decision
// needs, but it carries no weight, contributes nothing to the composite, and is
// NOT part of the published "tracked inputs" count. It earns weight only from a
// measured result under docs/DATA_QUALITY_STRATEGY.md §5, or it is dropped.
//
// Without this list a candidate source has nowhere to live: give it a weight and
// it silently changes the published number before anything has validated it;
// give it none and the weekly audit reports it as an unreconciled source every
// week until someone gets tired of the noise and does the wrong thing.
const PROBATIONARY_SOURCES: string[] = [];

// Held-out anchors: collected and stored permanently, never in the composite and
// never in the published input count, so they can test the index without being
// part of it. sec_exec_transitions left probation for this list on a ruling
// (Krish, 2026-10-23): it is the one hard record of the event the index is about.
const HELD_OUT_SOURCES = ['sec_exec_transitions'];

// Completeness weights from the 2026-10-26 seam (FWI method v2, Ruling, Krish,
// 2026-10-23). The nine inputs that never moved are gone; the two official
// supply series take the retired supply share, so supply keeps 0.17. Mirrors
// COMPLETENESS_WEIGHTS_V2 in _shared/fwi-method.ts. Runs dated before the seam use
// SOURCE_CONFIDENCE_WEIGHTS_V1 below, so nothing published before it changes.
// The three trial_* inputs were promoted at the same seam (Ruling, Krish,
// 2026-10-23): collect-trials collects them at 05:40 UTC and writes their
// health rows; this run counts them as delivered when today's rows exist.
const SOURCE_CONFIDENCE_WEIGHTS: Record<string, number> = {
  adzuna: 0.12,
  serpapi_jobs: 0.07,
  sec_edgar: 0.09,
  newsapi: 0.04,
  trial_hn_wide: 0.01,
  serpapi_linkedin: 0.06,
  census_bfs_pbs: 0.06,
  bls_incorporated: 0.05,
  fred: 0.01,
  census_acs: 0.01,
  bls: 0.04,
  trial_wikipedia: 0.06,
  trial_trends: 0.05,
  openalex: 0.02,
};

const SOURCE_CONFIDENCE_WEIGHTS_V1: Record<string, number> = {
  adzuna: 0.12,
  serpapi_jobs: 0.07,
  serpapi_trends: 0.05,
  sec_edgar: 0.09,
  newsapi: 0.04,
  brave_news: 0.03,
  brave_web: 0.03,
  mediastack: 0.03,
  guardian: 0.02,
  podchaser: 0.02,
  reddit: 0.02,
  hn: 0.01,
  serpapi_linkedin: 0.06,
  brave_talent: 0.06,
  gofractional: 0.05,
  fred: 0.01,
  census_acs: 0.01,
  bls: 0.04,
  wikipedia_pageviews: 0.06,
  openalex: 0.02,
};

const WIKIPEDIA_PAGES = [
  'Chief_financial_officer',
  'Chief_marketing_officer',
  'Chief_technology_officer',
  'Self-employment',
  'Independent_contractor',
  'Fractional_ownership',
];

const BLS_SERIES = [
  { id: 'JTS000000000000000JOL', name: 'JOLTS Job Openings', category: 'job_openings', baseline: 7000 },
  // The professional & business services cut is the anchor
  // docs/DATA_QUALITY_STRATEGY.md §1 names as the closest official measure of
  // the demand the FWI claims to track. Collected under its own category
  // rather than replacing total nonfarm: the two sit at different levels
  // (~1,200 vs ~7,100 thousand openings), so reusing `job_openings` would put
  // a step change mid-series in the column validate-anchor.mjs correlates on.
  // Same BLS request, no extra call. Series ID, seasonal adjustment and
  // coverage (2000-M12 to 2026-M07) verified 2026-09-24 against the BLS
  // series directory at download.bls.gov/pub/time.series/jt/jt.series;
  // baseline is the trailing-12-month mean (1,237) rounded as for total
  // nonfarm (7,000 against a 7,106 mean).
  { id: 'JTS540099000000000JOL', name: 'JOLTS Job Openings (Professional & Business Services)', category: 'job_openings_pbs', baseline: 1200 },
  { id: 'LNS14000000', name: 'Unemployment Rate', category: 'unemployment', baseline: 4.0 },
  { id: 'CES0500000003', name: 'Avg Hourly Earnings (Private)', category: 'wages', baseline: 35 },
];


function providerMetadata(source: string): Record<string, string> {
  return source.startsWith('serpapi_') ? { provider: 'dataforseo' } : {};
}

interface ApifyTrendPoint { hasData?: boolean[]; value?: number[] }
interface ApifyTrendItem { interestOverTime_timelineData?: ApifyTrendPoint[] }
function measuredCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Missing or invalid result count');
  return value;
}

function safeNumber(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

// Per-host rate limiter. Several collectors hit the same rate-limited vendor
// concurrently via Promise.all; without spacing they trigger
// 429 storms (this is exactly what floored the supply index May 8-18 2026).
// throttleHost serializes requests to these hosts with a minimum interval.
const HOST_MIN_INTERVAL_MS: Record<string, number> = {
  'api.search.brave.com': 1200,
};
const hostNextSlot: Record<string, number> = {};
async function throttleHost(host: string): Promise<void> {
  const minInterval = HOST_MIN_INTERVAL_MS[host];
  if (!minInterval) return;
  const now = Date.now();
  const slot = Math.max(now, hostNextSlot[host] || 0);
  hostNextSlot[host] = slot + minInterval;
  const wait = slot - now;
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
}

// Parse a Retry-After header (seconds OR an HTTP-date), capped, else null.
function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const secs = parseInt(value, 10);
  if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, 10000);
  const when = Date.parse(value);
  if (Number.isFinite(when)) return Math.min(Math.max(when - Date.now(), 0), 10000);
  return null;
}

async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  maxRetries = 3,
  timeoutMs = 10000
): Promise<Response> {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* non-URL input, no throttle */ }
  // Reserve ONE host slot per call (not per attempt) so a retrying call cannot
  // keep advancing the shared per-host counter and starve sibling collectors.
  await throttleHost(host);
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      // Success, or a non-retryable client error (any 4xx except 429): return as-is.
      if (response.ok || (response.status < 500 && response.status !== 429)) return response;
      await response.body?.cancel();
      lastError = new Error(`HTTP ${response.status}`);
      // 429 = rate limited. Honor Retry-After when present, else exponential backoff.
      if (response.status === 429 && attempt < maxRetries) {
        const backoff = parseRetryAfter(response.headers.get('retry-after'))
          ?? Math.min(Math.pow(2, attempt) * 1000, 8000);
        console.log(`[Retry] 429 from ${host}, waiting ${backoff}ms (attempt ${attempt + 1})...`);
        await new Promise(resolve => setTimeout(resolve, backoff));
        continue;
      }
      // 5xx: fall through to the backoff below and retry.
    } catch (error) {
      lastError = new Error(providerError(error));
    }
    if (attempt < maxRetries) {
      const delay = Math.pow(2, attempt) * 1000;
      console.log(`[Retry] Attempt ${attempt + 1} failed, waiting ${delay}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw lastError || new Error('fetchWithRetry exhausted');
}

// Per-collector soft timeout: resolves to `fallback` if the collector has not
// finished within ms, so one slow or rate-limited vendor can never block the whole
// run. This replaces the old single global deadline that discarded EVERY source's
// results on a timeout. The collector keeps running in the background; its late
// result is ignored. Collectors never reject (they catch internally), so the
// catch arm here is just defensive.
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T, label: string): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const t = setTimeout(() => {
      if (!settled) { settled = true; console.warn(`[Timeout] ${label} exceeded ${ms}ms, degrading to fallback`); resolve(fallback); }
    }, ms);
    p.then(
      (v) => { if (!settled) { settled = true; clearTimeout(t); resolve(v); } },
      () => { if (!settled) { settled = true; clearTimeout(t); resolve(fallback); } },
    );
  });
}

// Fallback SignalResult for the timeout of a single-result collector.
function failedSignal(source: string, signal_type: SignalResult['signal_type'], category: string): SignalResult {
  return { source, signal_type, category, raw_value: 0, normalized_value: 0, success: false, error: 'collector timeout' };
}

// --- Normalization functions ---

function normalizeJobCount(count: number): number {
  const safe = safeNumber(count, 0);
  if (safe === 0) return 15;
  return Math.min(100, Math.round(Math.log10(safe + 1) / Math.log10(200) * 100));
}

function normalizeFormD(count: number): number {
  const safe = safeNumber(count, 0);
  const baseline = 800;
  return Math.min(100, Math.round((safe / baseline) * 50));
}

function normalizeNews(articleCount: number): number {
  const safe = safeNumber(articleCount, 0);
  return Math.min(100, Math.round(Math.sqrt(safe) * 15));
}

function normalizeTrends(avg: number): number {
  const safe = safeNumber(avg, 0);
  return Math.max(5, Math.min(100, Math.round(safe)));
}

function normalizeSupplyCount(count: number): number {
  const safe = safeNumber(count, 0);
  if (safe === 0) return 10;
  return Math.min(100, Math.round(Math.log10(safe + 1) / Math.log10(10000) * 100));
}

function normalizeWebMentions(count: number): number {
  const safe = safeNumber(count, 0);
  if (safe === 0) return 10;
  return Math.min(100, Math.max(10, Math.round(Math.log10(safe + 1) / Math.log10(50000) * 100)));
}

function normalizePodcastCount(count: number): number {
  const safe = safeNumber(count, 0);
  if (safe === 0) return 5;
  return Math.min(100, Math.round(Math.sqrt(safe) * 10));
}

function normalizeRedditActivity(posts: number, avgScore: number): number {
  const postSignal = Math.min(50, Math.sqrt(safeNumber(posts, 0)) * 8);
  const engagementSignal = Math.min(50, Math.sqrt(safeNumber(avgScore, 0)) * 5);
  return Math.min(100, Math.round(postSignal + engagementSignal));
}

function normalizePrestigeMedia(count: number): number {
  const safe = safeNumber(count, 0);
  if (safe === 0) return 5;
  if (safe <= 2) return 30;
  if (safe <= 5) return 55;
  if (safe <= 10) return 75;
  return Math.min(100, 75 + safe);
}

const weightsFor = (date: string) => (date >= METHOD_V2_EFFECTIVE ? SOURCE_CONFIDENCE_WEIGHTS : SOURCE_CONFIDENCE_WEIGHTS_V1);

function calculateWeightedConfidence(successfulSources: string[], date: string): number {
  const w = weightsFor(date);
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  const achieved = [...new Set(successfulSources)].reduce((sum, src) => sum + (w[src] || 0), 0);
  return Math.round((achieved / total) * 100) / 100;
}

// ============================================================
// DEMAND COLLECTORS
// ============================================================

async function collectAdzunaSignals(date: string): Promise<SignalResult[]> {
  const results: SignalResult[] = [];
  const jobCounts: Record<string, number> = {};
  console.log('[Adzuna] Starting job count collection...');

  for (const role of FRACTIONAL_ROLES) {
    try {
      const url = `https://api.adzuna.com/v1/api/jobs/us/search/1?app_id=${ADZUNA_APP_ID}&app_key=${ADZUNA_APP_KEY}&what_phrase=${encodeURIComponent(role.phrase)}&results_per_page=1`;
      const response = await fetchWithRetry(url, {
        headers: { 'User-Agent': 'FWI-Pulse/1.0 hello@krishraja.com' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const count = measuredCount(data.count);
      jobCounts[role.category] = count;
      const normalized = normalizeJobCount(count);
      results.push({
        source: 'adzuna', signal_type: 'demand', category: role.category,
        raw_value: count, normalized_value: normalized,
        metadata: { role_phrase: role.phrase, weight: role.weight }, success: true
      });
      console.log(`[Adzuna] ${role.phrase}: ${count} jobs -> score ${normalized}`);
    } catch (error) {
      console.error(`[Adzuna] ${role.phrase} failed:`, providerError(error));
      results.push({
        source: 'adzuna', signal_type: 'demand', category: role.category,
        raw_value: 0, normalized_value: 15, success: false, error: providerError(error)
      });
    }
  }

  const measuredRoles = FRACTIONAL_ROLES.filter(role => Object.hasOwn(jobCounts, role.category));
  if (!measuredRoles.length) return results;
  const totalJobs = Object.values(jobCounts).reduce((a, b) => a + b, 0);
  const weightedSum = measuredRoles.reduce((sum, role) => {
    return sum + (normalizeJobCount(jobCounts[role.category] || 0) * role.weight);
  }, 0);
  const totalWeights = measuredRoles.reduce((sum, role) => sum + role.weight, 0);
  results.push({
    source: 'adzuna', signal_type: 'demand', category: 'aggregate',
    raw_value: totalJobs, normalized_value: Math.round(weightedSum / totalWeights),
    metadata: { role_count: measuredRoles.length, total_jobs: totalJobs }, success: true
  });
  return results;
}

async function collectDataForSeoJobsSignals(date: string, resubmit: boolean): Promise<SignalResult[]> {
  if (!DATAFORSEO_LOGIN || !DATAFORSEO_PASSWORD) {
    return [{ source: 'serpapi_jobs', signal_type: 'demand', category: 'aggregate',
      raw_value: 0, normalized_value: 15, success: false, error: 'DataForSEO credentials are not configured' }];
  }
  console.log('[DataForSEO Jobs] Retrieving prepared Google Jobs tasks...');
  const results: SignalResult[] = [];
  let totalJobs = 0;

  // Settle an unconfirmed submission with the supplier first. The last slot of
  // the day never buys: no later run would read the result.
  await recoverJobs(supabase, { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD }, date, { resubmit }).catch(() => 'unknown');

  // A refused submission has no tasks to fetch, but its account failure is
  // evidence for the first-day watch. Never retrieve results from that row.
  const { data: preparation, error: preparationError } = await supabase
    .from('pipeline_runs')
    .select('metadata,status,error')
    .eq('source', 'prepare-dataforseo-jobs')
    .contains('metadata', { target_date: date })
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (preparationError) {
    return [{ source: 'serpapi_jobs', signal_type: 'demand', category: 'aggregate',
      raw_value: 0, normalized_value: 15, success: false, error: 'Jobs preparation lookup failed' }];
  }
  const preparedTasks = preparation?.status === 'success' ? preparedJobs(preparation.metadata, false) : null;
  if (!preparedTasks) {
    return [{ source: 'serpapi_jobs', signal_type: 'demand', category: 'aggregate',
      raw_value: 0, normalized_value: 15, success: false, error: preparation?.status === 'error' ? providerError(preparation.error) : 'No verified Jobs submission' }];
  }
  const { depth: requestedDepth, ...shape } = JOBS_REQUEST;
  const requestShape = {
    ...shape, request_recorded: preparation?.metadata?.request ? 'ledger' : 'inferred_default',
  };

  for (const role of FRACTIONAL_ROLES) {
    try {
      const prepared = preparedTasks.find((task) => task.category === role.category);
      if (!prepared?.id) throw new Error('Prepared task ID is missing');
      const tasks = await dataForSeoGet<Record<string, unknown>>(
        `/serp/google/jobs/task_get/advanced/${encodeURIComponent(prepared.id)}`,
        { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD },
      );
      const jobs = jobResults(tasks, prepared, date, false);
      const count = jobs.length;
      totalJobs += count;
      const normalized = normalizeJobCount(count);
      results.push({
        source: 'serpapi_jobs', signal_type: 'demand', category: role.category,
        raw_value: count, normalized_value: normalized,
        metadata: {
          provider: 'dataforseo', task_id: prepared.id, role_phrase: role.phrase, query: role.phrase,
          ...requestShape, ...depthReceipt(requestedDepth, count),
          sample_titles: jobs.slice(0, 3).map((job) => job.title),
        },
        success: true
      });
      console.log(`[DataForSEO Jobs] ${role.phrase}: ${count} jobs -> score ${normalized}`);
    } catch (error) {
      console.error(`[DataForSEO Jobs] ${role.phrase} failed:`, providerError(error));
      results.push({
        source: 'serpapi_jobs', signal_type: 'demand', category: role.category,
        raw_value: 0, normalized_value: 15, metadata: { provider: 'dataforseo' },
        success: false, error: providerError(error)
      });
    }
  }

  if (results.some(r => r.success)) {
    const successScores = results.filter(r => r.success).map(r => r.normalized_value);
    results.push({
      source: 'serpapi_jobs', signal_type: 'demand', category: 'aggregate',
      raw_value: totalJobs,
      normalized_value: Math.round(successScores.reduce((a, b) => a + b, 0) / successScores.length),
      metadata: {
        provider: 'dataforseo', total_jobs: totalJobs, requested_depth: requestedDepth, ...requestShape,
        roles_at_cap: results.filter(r => r.success && r.metadata?.at_cap).map(r => r.category),
      }, success: true
    });
  }
  return results;
}

// SEC's fair-access rules: a User-Agent naming the organisation and a contact
// address, and at most 10 requests a second. Over the threshold it answers 403,
// which fetchWithRetry rightly treats as final for every other host. Form D
// went missing on 5 of the 30 days to 2026-10-23, 4 of them recorded as HTTP
// 403, while the 8-K collector hit the same host in parallel. So: one shared
// User-Agent in the form SEC asks for, and up to three spaced retries on 403
// from SEC alone.
const SEC_USER_AGENT = 'Fractionl Pulse hello@krishraja.com';
async function fetchSec(url: string): Promise<Response> {
  let res = await fetchWithRetry(url, { headers: { 'User-Agent': SEC_USER_AGENT, 'Accept': 'application/json' } }, 2, 15000);
  for (const wait of [3000, 8000, 15000]) {
    if (res.status !== 403) return res;
    console.warn(`[SEC] 403 from ${new URL(url).hostname}; waiting ${wait}ms before retrying`);
    await new Promise((r) => setTimeout(r, wait));
    res = await fetchWithRetry(url, { headers: { 'User-Agent': SEC_USER_AGENT, 'Accept': 'application/json' } }, 0, 15000);
  }
  return res;
}

async function collectSecEdgarSignal(date: string): Promise<SignalResult> {
  console.log('[SEC EDGAR] Collecting Form D filings...');
  try {
    const endDate = new Date(date);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 90);
    const url = `https://efts.sec.gov/LATEST/search-index?forms=D&dateRange=custom&startdt=${startDate.toISOString().slice(0, 10)}&enddt=${endDate.toISOString().slice(0, 10)}&q=%22software%22+OR+%22technology%22+OR+%22SaaS%22`;
    const response = await fetchSec(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const count = measuredCount(data.hits?.total?.value);
    const normalizedScore = normalizeFormD(count);
    console.log(`[SEC EDGAR] ${count} tech Form D filings (90 days) -> score ${normalizedScore}`);
    return {
      source: 'sec_edgar', signal_type: 'demand', category: 'vc_pipeline',
      raw_value: count, normalized_value: normalizedScore,
      metadata: { window_days: 90, search_terms: ['software', 'technology', 'SaaS'],
        start_date: startDate.toISOString().slice(0, 10), end_date: endDate.toISOString().slice(0, 10) },
      success: true
    };
  } catch (error) {
    console.error('[SEC EDGAR] Failed:', providerError(error));
    return {
      source: 'sec_edgar', signal_type: 'demand', category: 'vc_pipeline',
      raw_value: 0, normalized_value: 30, success: false, error: providerError(error)
    };
  }
}

// ============================================================
// CULTURE / MOMENTUM COLLECTORS
// ============================================================

async function collectDataForSeoTrendsSignal(date: string): Promise<SignalResult> {
  if (!DATAFORSEO_LOGIN || !DATAFORSEO_PASSWORD) {
    return { source: 'serpapi_trends', signal_type: 'momentum', category: 'search_interest',
      raw_value: 0, normalized_value: 25, success: false, error: 'DataForSEO credentials are not configured' };
  }
  console.log('[DataForSEO Trends] Collecting demand-side search interest...');
  try {
    const tasks = await dataForSeoPost<Record<string, unknown>>(
      '/keywords_data/google_trends/explore/live',
      [{
        keywords: GOOGLE_TRENDS_TERMS,
        location_code: 2840,
        language_code: 'en',
        time_range: 'past_90_days',
        type: 'web',
        item_types: ['google_trends_graph'],
      }],
      { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD },
      { timeoutMs: TRENDS_TIMEOUT_MS },
    );
    const timeline = parseTrendsSeries(tasks[0]);
    if (timeline.length === 0) throw new Error('DataForSEO Trends returned no graph data');
    // window_term_averages keeps each term's mean over the whole 90 days. Google
    // sets 100 at the highest point it sampled for THIS request, so a request
    // can double every term at once with no change in demand (2026-12-19 and
    // 2026-12-21). The two averages together show which of the two happened;
    // only the last-four average is scored.
    // Average each term over its last four MEASURED points. A term with no
    // reading at all is excluded from the mean rather than entered as a zero,
    // so a trailing incomplete period cannot pull the index down.
    const termAveragesRaw = GOOGLE_TRENDS_TERMS.map((_, i) => recentTermAverage(timeline, i, 4));
    const measuredAverages = termAveragesRaw.filter((a): a is number => a !== null);
    if (measuredAverages.length === 0) throw new Error('DataForSEO Trends returned no measured points for any term');
    const termAverages = measuredAverages;
    const overallAvg = termAverages.reduce((a, b) => a + b, 0) / termAverages.length;
    const normalizedScore = normalizeTrends(overallAvg);
    console.log(`[DataForSEO Trends] Overall avg: ${overallAvg.toFixed(1)} -> score ${normalizedScore}`);
    return {
      source: 'serpapi_trends', signal_type: 'momentum', category: 'search_interest',
      raw_value: Math.round(overallAvg * 10) / 10, normalized_value: normalizedScore,
      metadata: { provider: 'dataforseo', reported_cost: Number(tasks[0].cost) || 0, terms: GOOGLE_TRENDS_TERMS, term_averages: termAveragesRaw.map(a => a === null ? null : Math.round(a * 10) / 10), window_term_averages: GOOGLE_TRENDS_TERMS.map((_, i) => recentTermAverage(timeline, i, Infinity)).map(a => a === null ? null : Math.round(a * 10) / 10), terms_measured: measuredAverages.length, terms_total: GOOGLE_TRENDS_TERMS.length, data_points: timeline.length },
      success: true
    };
  } catch (error) {
    console.error('[DataForSEO Trends] Failed:', liveError(error));
    return { source: 'serpapi_trends', signal_type: 'momentum', category: 'search_interest',
      raw_value: 0, normalized_value: 25, metadata: { provider: 'dataforseo' }, success: false, error: liveError(error) };
  }
}

async function collectGoogleTrendsSignal(date: string): Promise<SignalResult> {
  console.log('[Google Trends] Starting Apify collection (fallback)...');
  try {
    const runResponse = await fetchWithRetry(`https://api.apify.com/v2/acts/apify~google-trends-scraper/runs?token=${APIFY_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ searchTerms: GOOGLE_TRENDS_TERMS, geo: 'US', timeRange: 'today 3-m', outputMode: 'complete' })
    });
    if (!runResponse.ok) throw new Error(`Apify run failed: HTTP ${runResponse.status}`);
    const runData = await runResponse.json();
    const runId = runData.data.id;
    const datasetId = runData.data.defaultDatasetId;
    let status = 'READY';
    let pollCount = 0;
    while (status !== 'SUCCEEDED' && status !== 'FAILED' && pollCount < 24) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      const statusResponse = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?token=${APIFY_API_KEY}`);
      const statusData = await statusResponse.json();
      status = statusData.data.status;
      pollCount++;
    }
    if (status !== 'SUCCEEDED') throw new Error(`Trends run ${status} after ${pollCount * 5}s`);
    const resultsResponse = await fetch(`https://api.apify.com/v2/datasets/${datasetId}/items?token=${APIFY_API_KEY}`);
    const results = await resultsResponse.json() as ApifyTrendItem[];
    if (!Array.isArray(results) || results.length === 0) throw new Error('No trends data returned');
    const termAverages = results.map(item => {
      const timeline = item.interestOverTime_timelineData || [];
      const validPoints = timeline.filter((point) => point.hasData?.[0]);
      const recent4Weeks = validPoints.slice(-4);
      return recent4Weeks.length > 0
        ? recent4Weeks.reduce((sum, point) => sum + (point.value?.[0] || 0), 0) / recent4Weeks.length : 0;
    });
    const overallAvg = termAverages.reduce((a, b) => a + b, 0) / termAverages.length;
    return {
      source: 'google_trends', signal_type: 'momentum', category: 'search_interest',
      raw_value: Math.round(overallAvg * 10) / 10, normalized_value: normalizeTrends(overallAvg),
      metadata: { terms: GOOGLE_TRENDS_TERMS, term_averages: termAverages.map(a => Math.round(a * 10) / 10) },
      success: true
    };
  } catch (error) {
    console.error('[Google Trends] Failed:', providerError(error));
    return { source: 'google_trends', signal_type: 'momentum', category: 'search_interest',
      raw_value: 0, normalized_value: 25, success: false, error: providerError(error) };
  }
}

async function collectNewsApiSignal(date: string): Promise<SignalResult> {
  console.log('[NewsAPI] Collecting fractional executive coverage...');
  try {
    const endDate = new Date(date);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 28);
    const query = encodeURIComponent('"fractional CMO" OR "fractional CFO" OR "fractional CTO" OR "fractional executive"');
    const url = `https://newsapi.org/v2/everything?q=${query}&from=${startDate.toISOString().slice(0, 10)}&language=en&sortBy=relevancy&pageSize=5&apiKey=${NEWS_API_KEY}`;
    const response = await fetchWithRetry(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.status === 'error') throw new Error('NewsAPI rejected query');
    const count = measuredCount(data.totalResults);
    const articles = (data.articles || []).slice(0, 5);
    const topArticles = articles.map((article: { title?: string; url?: string; source?: { name?: string } }) => ({
      title: article.title || '', url: article.url || '', source: article.source?.name || ''
    }));
    console.log(`[NewsAPI] ${count} articles (28d), storing ${topArticles.length} headlines`);
    return {
      source: 'newsapi', signal_type: 'momentum', category: 'media_coverage',
      raw_value: count, normalized_value: normalizeNews(count),
      metadata: { window_days: 28, search_phrases: ['fractional CMO', 'fractional CFO', 'fractional CTO', 'fractional executive'],
        top_articles: topArticles }, success: true
    };
  } catch (error) {
    console.error('[NewsAPI] Failed:', providerError(error));
    return { source: 'newsapi', signal_type: 'momentum', category: 'media_coverage',
      raw_value: 0, normalized_value: 20, success: false, error: providerError(error) };
  }
}

async function collectMediastackSignal(date: string): Promise<SignalResult> {
  if (!MEDIASTACK_API_KEY) {
    console.log('[Mediastack] No key, skipping');
    return { source: 'mediastack', signal_type: 'momentum', category: 'media_coverage',
      raw_value: 0, normalized_value: 20, success: false, error: 'No MEDIASTACK_API_KEY' };
  }
  console.log('[Mediastack] Collecting news coverage...');
  try {
    const url = `https://api.mediastack.com/v1/news?access_key=${encodeURIComponent(MEDIASTACK_API_KEY)}&keywords=fractional+executive&languages=en&countries=us,gb&limit=25&sort=published_desc`;
    const response = await fetchWithRetry(url, { redirect: 'error' }, 2, 10000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const articles = data.data || [];
    const count = safeNumber(data.pagination?.total, articles.length);
    const topArticles = articles.slice(0, 5).map((article: { title?: string; url?: string; source?: string }) => ({
      title: article.title || '', url: article.url || '', source: article.source || ''
    }));
    console.log(`[Mediastack] ${count} results, ${articles.length} returned`);
    return {
      source: 'mediastack', signal_type: 'momentum', category: 'media_coverage',
      raw_value: count, normalized_value: normalizeNews(count),
      metadata: { top_articles: topArticles }, success: true
    };
  } catch (error) {
    console.error('[Mediastack] Failed:', providerError(error));
    return { source: 'mediastack', signal_type: 'momentum', category: 'media_coverage',
      raw_value: 0, normalized_value: 20, success: false, error: providerError(error) };
  }
}

async function collectGuardianSignal(date: string): Promise<SignalResult> {
  if (!GUARDIAN_API_KEY) {
    console.log('[Guardian] No key, skipping');
    return { source: 'guardian', signal_type: 'momentum', category: 'prestige_media',
      raw_value: 0, normalized_value: 5, success: false, error: 'No GUARDIAN_API_KEY' };
  }
  console.log('[Guardian] Collecting prestige media mentions...');
  try {
    const endDate = new Date(date);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 90);
    const url = `https://content.guardianapis.com/search?q=%22fractional+executive%22+OR+%22fractional+CFO%22&from-date=${startDate.toISOString().slice(0, 10)}&to-date=${endDate.toISOString().slice(0, 10)}&page-size=10&api-key=${GUARDIAN_API_KEY}`;
    const response = await fetchWithRetry(url, {}, 2, 10000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const count = safeNumber(data.response?.total, 0);
    const articles = (data.response?.results || []).slice(0, 5);
    const topArticles = articles.map((article: { webTitle?: string; webUrl?: string; sectionName?: string }) => ({
      title: article.webTitle || '', url: article.webUrl || '', section: article.sectionName || ''
    }));
    console.log(`[Guardian] ${count} articles (90d) -> score ${normalizePrestigeMedia(count)}`);
    return {
      source: 'guardian', signal_type: 'momentum', category: 'prestige_media',
      raw_value: count, normalized_value: normalizePrestigeMedia(count),
      metadata: { window_days: 90, top_articles: topArticles }, success: true
    };
  } catch (error) {
    console.error('[Guardian] Failed:', providerError(error));
    return { source: 'guardian', signal_type: 'momentum', category: 'prestige_media',
      raw_value: 0, normalized_value: 5, success: false, error: providerError(error) };
  }
}

async function collectNYTSignal(date: string): Promise<SignalResult> {
  if (!NYT_API_KEY) {
    console.log('[NYT] No key, skipping');
    return { source: 'nyt', signal_type: 'momentum', category: 'prestige_media',
      raw_value: 0, normalized_value: 5, success: false, error: 'No NYT_API_KEY' };
  }
  console.log('[NYT] Collecting prestige media mentions...');
  try {
    const endDate = new Date(date);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 90);
    const beginStr = startDate.toISOString().slice(0, 10).replace(/-/g, '');
    const endStr = endDate.toISOString().slice(0, 10).replace(/-/g, '');
    const url = `https://api.nytimes.com/svc/search/v2/articlesearch.json?q=%22fractional+executive%22+OR+%22fractional+CFO%22&begin_date=${beginStr}&end_date=${endStr}&api-key=${NYT_API_KEY}`;
    const response = await fetchWithRetry(url, {}, 2, 10000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const docs = data.response?.docs || [];
    const count = safeNumber(data.response?.meta?.hits, docs.length);
    const topArticles = docs.slice(0, 5).map((doc: { headline?: { main?: string }; web_url?: string; des_facet?: string[] }) => ({
      title: doc.headline?.main || '', url: doc.web_url || '',
      facets: (doc.des_facet || []).slice(0, 3)
    }));
    console.log(`[NYT] ${count} articles (90d) -> score ${normalizePrestigeMedia(count)}`);
    return {
      source: 'nyt', signal_type: 'momentum', category: 'prestige_media',
      raw_value: count, normalized_value: normalizePrestigeMedia(count),
      metadata: { window_days: 90, top_articles: topArticles }, success: true
    };
  } catch (error) {
    console.error('[NYT] Failed:', providerError(error));
    return { source: 'nyt', signal_type: 'momentum', category: 'prestige_media',
      raw_value: 0, normalized_value: 5, success: false, error: providerError(error) };
  }
}

// Podchaser uses OAuth client-credentials: exchange client_id+secret for a short-lived
// access token each run (auto-refreshing, so it can never silently expire like a hardcoded key).
async function getPodchaserToken(): Promise<string> {
  const r = await fetchWithRetry('https://api.podchaser.com/graphql', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: `mutation { requestAccessToken(input:{grant_type: CLIENT_CREDENTIALS, client_id:"${PODCHASER_CLIENT_ID}", client_secret:"${PODCHASER_CLIENT_SECRET}"}) { access_token } }` }),
  }, 1, 10000);
  const j = await r.json();
  const tok = j?.data?.requestAccessToken?.access_token;
  if (!tok) throw new Error('token: ' + (j?.errors?.[0]?.message || 'no access_token'));
  return tok;
}

async function collectPodchaserSignal(_date: string): Promise<SignalResult> {
  if (!PODCHASER_CLIENT_ID || !PODCHASER_CLIENT_SECRET) {
    console.log('[Podchaser] No client creds, skipping');
    return { source: 'podchaser', signal_type: 'momentum', category: 'audio_culture',
      raw_value: 0, normalized_value: 5, success: false, error: 'No Podchaser client creds' };
  }
  console.log('[Podchaser] Collecting podcast mentions...');
  try {
    const token = await getPodchaserToken();
    const query = `{ podcasts(searchTerm: "fractional executive", first: 50) { paginatorInfo { total } data { title } } }`;
    const response = await fetchWithRetry('https://api.podchaser.com/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ query })
    }, 2, 10000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const total = safeNumber(data.data?.podcasts?.paginatorInfo?.total, 0);
    const sampleTitles = (data.data?.podcasts?.data || []).slice(0, 5).map((podcast: { title?: string }) => podcast.title);
    console.log(`[Podchaser] ${total} podcasts mentioning fractional -> score ${normalizePodcastCount(total)}`);
    return {
      source: 'podchaser', signal_type: 'momentum', category: 'audio_culture',
      raw_value: total, normalized_value: normalizePodcastCount(total),
      metadata: { sample_titles: sampleTitles }, success: true
    };
  } catch (error) {
    console.error('[Podchaser] Failed:', providerError(error));
    return { source: 'podchaser', signal_type: 'momentum', category: 'audio_culture',
      raw_value: 0, normalized_value: 5, success: false, error: providerError(error) };
  }
}

async function collectRedditSignal(_date: string): Promise<SignalResult> {
  // Reddit's free .json endpoint now serves HTML to unauthenticated/datacenter requests
  // (verified 2026-05-31; the old collector silently returned 0 while reporting success).
  // Measure community discourse via Brave web search (site:reddit.com) instead.
  if (!BRAVE_API_KEY) {
    return { source: 'reddit', signal_type: 'momentum', category: 'community_discourse',
      raw_value: 0, normalized_value: 10, success: false, error: 'No BRAVE_API_KEY' };
  }
  console.log('[Reddit] Collecting community discourse via Brave site:reddit.com...');
  try {
    const terms = ['fractional executive', 'fractional CFO', 'fractional CMO'];
    let total = 0;
    const sampleTitles: string[] = [];
    for (const term of terms) {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(`site:reddit.com "${term}"`)}&count=20&result_filter=web`;
      const response = await fetchWithRetry(url, { headers: { 'X-Subscription-Token': BRAVE_API_KEY } }, 2, 8000);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const results = data.web?.results || [];
      total += safeNumber(results.length, 0);
      for (const r of results.slice(0, 2)) if (r.title) sampleTitles.push(r.title);
    }
    const normalized = normalizeRedditActivity(total, total);
    console.log(`[Reddit] ${total} reddit results via Brave -> ${normalized}`);
    return {
      source: 'reddit', signal_type: 'momentum', category: 'community_discourse',
      raw_value: total, normalized_value: normalized,
      metadata: { via: 'brave_site_search', sample_titles: sampleTitles.slice(0, 5), window: 'recent' },
      success: true
    };
  } catch (error) {
    console.error('[Reddit] Failed:', providerError(error));
    return { source: 'reddit', signal_type: 'momentum', category: 'community_discourse',
      raw_value: 0, normalized_value: 10, success: false, error: providerError(error) };
  }
}

async function collectHNSignal(_date: string): Promise<SignalResult> {
  console.log('[HN] Collecting Hacker News discourse...');
  try {
    const url = `https://hn.algolia.com/api/v1/search?query=%22fractional%22&tags=story&hitsPerPage=50&numericFilters=created_at_i>${Math.floor(Date.now() / 1000) - 30 * 86400}`;
    const response = await fetchWithRetry(url, {}, 2, 8000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const hits = data.hits || [];
    const totalHits = safeNumber(data.nbHits, hits.length);
    const avgPoints = hits.length > 0 ? hits.reduce((sum: number, hit: { points?: number }) => sum + safeNumber(hit.points, 0), 0) / hits.length : 0;
    const normalized = normalizeRedditActivity(totalHits, avgPoints);
    console.log(`[HN] ${totalHits} stories, avg points ${avgPoints.toFixed(1)} -> ${normalized}`);
    return {
      source: 'hn', signal_type: 'momentum', category: 'community_discourse',
      raw_value: totalHits, normalized_value: normalized,
      metadata: { avg_points: Math.round(avgPoints), window: 'past_month',
        top_stories: hits.slice(0, 3).map((hit: { title?: string; url?: string; points?: number }) => ({ title: hit.title, url: hit.url, points: hit.points })) },
      success: true
    };
  } catch (error) {
    console.error('[HN] Failed:', providerError(error));
    return { source: 'hn', signal_type: 'momentum', category: 'community_discourse',
      raw_value: 0, normalized_value: 10, success: false, error: providerError(error) };
  }
}

async function collectBraveNewsSignal(date: string): Promise<SignalResult> {
  if (!BRAVE_API_KEY) {
    return { source: 'brave_news', signal_type: 'momentum', category: 'media_coverage',
      raw_value: 0, normalized_value: 20, success: false, error: 'No BRAVE_API_KEY' };
  }
  console.log('[Brave News] Collecting news coverage...');
  try {
    const query = encodeURIComponent('"fractional CFO" OR "fractional CMO" OR "fractional CTO" OR "fractional executive"');
    const url = `https://api.search.brave.com/res/v1/news/search?q=${query}&count=20&freshness=pm`;
    const response = await fetchWithRetry(url, { headers: { 'X-Subscription-Token': BRAVE_API_KEY } }, 2, 8000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const totalArticles = safeNumber(data.query?.total_count, (data.results || []).length);
    return {
      source: 'brave_news', signal_type: 'momentum', category: 'media_coverage',
      raw_value: totalArticles, normalized_value: normalizeNews(totalArticles),
      metadata: { window: 'past_month' }, success: true
    };
  } catch (error) {
    console.error('[Brave News] Failed:', providerError(error));
    return { source: 'brave_news', signal_type: 'momentum', category: 'media_coverage',
      raw_value: 0, normalized_value: 20, success: false, error: providerError(error) };
  }
}

async function collectBraveWebMentionsSignal(date: string): Promise<SignalResult> {
  if (!BRAVE_API_KEY) {
    return { source: 'brave_web', signal_type: 'momentum', category: 'web_discourse',
      raw_value: 0, normalized_value: 15, success: false, error: 'No BRAVE_API_KEY' };
  }
  console.log('[Brave Web] Collecting web discourse...');
  try {
    const counts: number[] = [];
    for (let i = 0; i < BRAVE_WEB_SEARCH_TERMS.length; i++) {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(BRAVE_WEB_SEARCH_TERMS[i])}&count=20&freshness=pm&result_filter=web`;
      const response = await fetchWithRetry(url, { headers: { 'X-Subscription-Token': BRAVE_API_KEY } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      counts.push(safeNumber(data.web?.totalResults ?? data.web?.results?.length, 0));
      // Inter-call spacing is handled centrally by throttleHost (per-host 1.2s for Brave).
    }
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    return {
      source: 'brave_web', signal_type: 'momentum', category: 'web_discourse',
      raw_value: Math.round(avg), normalized_value: normalizeWebMentions(avg),
      metadata: { terms: BRAVE_WEB_SEARCH_TERMS, term_counts: counts, window: 'past_month' }, success: true
    };
  } catch (error) {
    console.error('[Brave Web] Failed:', providerError(error));
    return { source: 'brave_web', signal_type: 'momentum', category: 'web_discourse',
      raw_value: 0, normalized_value: 15, success: false, error: providerError(error) };
  }
}

// ============================================================
// SUPPLY COLLECTORS
// ============================================================

async function collectPDLSupplySignals(date: string): Promise<SignalResult[]> {
  if (!PDL_API_KEY) { console.log('[PDL] No key, skipping'); return []; }
  console.log('[PDL] Starting supply signal collection...');
  const results: SignalResult[] = [];
  const PDL_ROLES = [
    { title: 'fractional CFO', category: 'cfo' }, { title: 'fractional CMO', category: 'cmo' },
    { title: 'fractional CTO', category: 'cto' }, { title: 'fractional COO', category: 'coo' },
    { title: 'fractional CRO', category: 'cro' }, { title: 'fractional CEO', category: 'ceo' },
  ];
  let totalProfiles = 0;
  for (const role of PDL_ROLES) {
    try {
      const response = await fetchWithRetry('https://api.peopledatalabs.com/v5/person/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': PDL_API_KEY },
        body: JSON.stringify({ sql: `SELECT * FROM person WHERE job_title LIKE '%${role.title}%' AND location_country='us'`, size: 1 }),
      }, 2, 15000);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const count = safeNumber(data.total, 0);
      totalProfiles += count;
      results.push({ source: 'people_data_labs', signal_type: 'supply', category: role.category,
        raw_value: count, normalized_value: normalizeSupplyCount(count),
        metadata: { query_title: role.title, geo: 'us' }, success: true });
    } catch (error) {
      results.push({ source: 'people_data_labs', signal_type: 'supply', category: role.category,
        raw_value: 0, normalized_value: 10, success: false, error: providerError(error) });
    }
  }
  if (results.some(r => r.success)) {
    const scores = results.filter(r => r.success).map(r => r.normalized_value);
    results.push({ source: 'people_data_labs', signal_type: 'supply', category: 'aggregate',
      raw_value: totalProfiles, normalized_value: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
      metadata: { total_profiles: totalProfiles }, success: true });
  }
  return results;
}

// Ask DataForSEO, for free, whether it received one live request. The two lists
// are read at most once per run, because the supplier allows ten reads a minute.
const linkedInQuery = (role: string) => `site:linkedin.com/in "${role}"`;
function supplierCheck(): AskSupplier {
  const lists = new Map<string, Promise<ProviderRequest[] | null>>();
  return async (input, category, started) => {
    const trends = input === 'trial_trends_raw', family = trends ? 'keywords_data' : 'serp';
    if (!lists.has(family)) {
      lists.set(family, listRequests(family, started, { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD }));
    }
    const terms = JSON.stringify(GOOGLE_TRENDS_TERMS);
    return requestState(await lists.get(family)!, trends ? '/google_trends/explore/live' : '/serp/google/organic/live', started,
      sent => trends ? JSON.stringify(sent.keywords) === terms : sent.keyword === linkedInQuery(`fractional ${category.toUpperCase()}`));
  };
}

async function collectDataForSeoLinkedInSupply(_date: string, receipts: LiveReceipts, ask: AskSupplier): Promise<SignalResult[]> {
  if (!DATAFORSEO_LOGIN || !DATAFORSEO_PASSWORD) {
    return [{ source: 'serpapi_linkedin', signal_type: 'supply', category: 'aggregate',
      raw_value: 0, normalized_value: 10, success: false, error: 'DataForSEO credentials are not configured' }];
  }
  console.log('[DataForSEO LinkedIn] Collecting LinkedIn supply proxy...');
  const results: SignalResult[] = [];
  const roles = ['fractional CFO', 'fractional CMO', 'fractional CTO', 'fractional COO'];
  let totalResults = 0;

  // Google's estimated result count for a site: query is unstable: the same role
  // reads ~40,000 one day and ~50 the next, and supply is a plain mean of every
  // supply row, so one ~50 reading is published as a collapse in talent supply.
  // Judge each role against its own recent level; an outlier counts as missing.
  const since = addDays(_date, -14);
  const priorRows = await signalWindow(supabase, {
    from: since, through: addDays(_date, -1), sources: ['serpapi_linkedin'], rolesOnly: true,
  }).catch(() => null);
  if (!priorRows || priorRows.some(r => !flaggedObservation(r) && !Number.isFinite(r.raw_value))) {
    return [{ ...failedSignal('serpapi_linkedin', 'supply', 'aggregate'), error: 'Cannot verify prior supply estimates' }];
  }
  const priorByRole: Record<string, number[]> = {};
  for (const r of priorRows) if (!flaggedObservation(r)) (priorByRole[r.category] ||= []).push(Number(r.raw_value));

  // The four live queries run side by side, not one after another: in series
  // they can run past the 55 s collector budget (missed on many days since 2026-11-23), and a
  // timed-out collector writes no row and no error (issues #85, #89, #94, #98). Each paid POST
  // is still attempted once; results keep the role order.
  const perRole = await Promise.all(roles.map(role =>
    liveObservation(supabase, _date, 'serpapi_linkedin', role.split(' ')[1].toLowerCase(), receipts, async () => {
      try {
        const tasks = await dataForSeoPost<Record<string, unknown>>(
          '/serp/google/organic/live/advanced',
          [{ keyword: linkedInQuery(role), location_code: 2840, language_code: 'en', depth: 10 }],
          { login: DATAFORSEO_LOGIN, password: DATAFORSEO_PASSWORD },
          { timeoutMs: LINKEDIN_TIMEOUT_MS },
        );
        const count = parseOrganicCount(tasks[0]);
        if (count === 0) throw new Error('Empty LinkedIn estimate');
        const category = role.split(' ')[1]?.toLowerCase() || 'other';
        // Committed 2026-10-13 but never deployed (production ran v65 of
        // 2026-09-24 until 2026-10-23). Switched on with method v2 at the seam,
        // so the v1 days still to be published are computed as before.
        if (_date >= METHOD_V2_EFFECTIVE && isRatioOutlier(count, priorByRole[category] || [])) {
          console.warn(`[DataForSEO LinkedIn] "${role}": ${count} is >10x off its 14-day level; treated as missing`);
          return {
            source: 'serpapi_linkedin', signal_type: 'supply', category,
            raw_value: 0, normalized_value: 10, metadata: { provider: 'dataforseo' },
            success: false, error: `Result count ${count} is more than 10x from its 14-day median; provider estimate unstable`,
          };
        }
        console.log(`[DataForSEO LinkedIn] "${role}": ~${count} profiles`);
        return {
          source: 'serpapi_linkedin', signal_type: 'supply',
          category: role.split(' ')[1]?.toLowerCase() || 'other',
          raw_value: count, normalized_value: normalizeSupplyCount(count),
          // The value is Google's estimated total (se_results_count), not a count of
          // what was returned: depth 10 caps the items on the page, never the estimate.
          metadata: {
            provider: 'dataforseo', reported_cost: Number(tasks[0].cost) || 0, query: role, search_operator: 'site:linkedin.com/in',
            measure: 'provider_estimated_total', location_code: 2840, language_code: 'en', geography: 'US',
            requested_depth: 10, items_returned: parseOrganicItemsCount(tasks[0]), truncated: false,
          }, success: true
        };
      } catch (error) {
        console.error(`[DataForSEO LinkedIn] ${role} failed:`, liveError(error));
        return {
          source: 'serpapi_linkedin', signal_type: 'supply',
          category: role.split(' ')[1]?.toLowerCase() || 'other',
          raw_value: 0, normalized_value: 10, metadata: { provider: 'dataforseo' },
          success: false, error: liveError(error),
        };
      }
    }, ask)));
  results.push(...perRole);
  for (const r of perRole) if (r.success) totalResults += r.raw_value;

  const successful = results.filter((result) => result.success && result.raw_value > 0);
  if (successful.length > 0) {
    const scores = successful.map(r => r.normalized_value);
    results.push({ source: 'serpapi_linkedin', signal_type: 'supply', category: 'aggregate',
      raw_value: totalResults,
      normalized_value: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
      metadata: { provider: 'dataforseo', total_results: totalResults }, success: true });
  }
  return results;
}

// Provider-independent supply source. When the primary search proxy fails, the LinkedIn
// profile-count proxy disappears and supply collapses toward its floor (~10) — this
// is what happened May 8-18 2026. Brave is a different vendor with a separate quota,
// so it keeps a real talent-pool reading alive when the primary provider is down. Reuses the proven
// Brave web-search pattern; host throttling/429 retry is handled in fetchWithRetry.
async function collectBraveTalentSupply(_date: string): Promise<SignalResult[]> {
  if (!BRAVE_API_KEY) {
    console.log('[Brave Talent] No BRAVE_API_KEY, skipping');
    return [];
  }
  console.log('[Brave Talent] Collecting LinkedIn fractional-exec supply proxy...');
  const results: SignalResult[] = [];
  const roles = [
    { phrase: 'fractional CFO', category: 'cfo' },
    { phrase: 'fractional CMO', category: 'cmo' },
    { phrase: 'fractional CTO', category: 'cto' },
    { phrase: 'fractional COO', category: 'coo' },
  ];
  let totalProfiles = 0;

  for (const role of roles) {
    try {
      const q = `site:linkedin.com/in "${role.phrase}"`;
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=20&result_filter=web`;
      const response = await fetchWithRetry(url, { headers: { 'X-Subscription-Token': BRAVE_API_KEY } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const count = safeNumber(data.web?.totalResults ?? data.web?.results?.length, 0);
      totalProfiles += count;
      results.push({
        source: 'brave_talent', signal_type: 'supply', category: role.category,
        raw_value: count, normalized_value: normalizeSupplyCount(count),
        metadata: { query: q, geo: 'us', proxy: 'brave_web_linkedin', note: 'coarse liveness proxy: Brave result count is page-capped, not a true profile total' }, success: true
      });
      console.log(`[Brave Talent] "${role.phrase}": ~${count} profiles`);
    } catch (error) {
      console.error(`[Brave Talent] ${role.phrase} failed:`, providerError(error));
      results.push({
        source: 'brave_talent', signal_type: 'supply', category: role.category,
        raw_value: 0, normalized_value: 10, success: false, error: providerError(error)
      });
    }
  }

  if (results.some(r => r.success)) {
    const scores = results.filter(r => r.success).map(r => r.normalized_value);
    results.push({
      source: 'brave_talent', signal_type: 'supply', category: 'aggregate',
      raw_value: totalProfiles,
      normalized_value: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
      metadata: { results_returned: totalProfiles, proxy: 'brave_web_linkedin', note: 'Provider-independent supply liveness backstop; coarse, page-capped' }, success: true
    });
  }
  return results;
}

// BUDGET, 2026-09-21: the Apify account has ~$10 to 1 October. This is the only
// Apify caller left in the pipeline, capped at maxTotalChargeUsd=0.02 per run and
// now running once per calendar day (the duplicate-collection fix of the same
// date halved it, and took Mondays from three runs to one), so the exposure to
// 1 October is about $0.20. Do not add a second Apify collector before that date
// without checking the balance first: the per-run cap bounds a run, not a month.
async function collectGoFractionalSupply(_date: string): Promise<SignalResult> {
  if (!APIFY_API_KEY) {
    return { source: 'gofractional', signal_type: 'supply', category: 'marketplace',
      raw_value: 0, normalized_value: 10, success: false, error: 'No APIFY_API_KEY' };
  }
  console.log('[GoFractional] Collecting published operator count via Apify web scraper...');
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    // Apify Proxy is a plan-gated feature. When the account's proxy allowance is
    // exhausted or its plan changes, Apify rejects the run POST with HTTP 403
    // error.type 'platform-feature-disabled' — which is what killed this source
    // on 2026-09-21, one day after a successful run. gofractional.com is a
    // public marketing page that does not need a proxy to read, so a rejected
    // proxied run is retried once without one.
    //
    // This is not the chargeable-POST retry the cost rule forbids: a 403 means
    // Apify refused to create the run, so nothing was started and nothing was
    // billed. A run that was accepted is never re-POSTed.
    const runBody = (useProxy: boolean) => JSON.stringify({
      startUrls: [{ url: 'https://www.gofractional.com/' }],
      pageFunction: `async function pageFunction(context) {
            const $ = context.jQuery;
            const pageText = $('body').text().replace(/\\s+/g, ' ');
            const match = pageText.match(/(\\d{1,3}(?:,\\d{3})+)\\s*\\+?\\s*(?:proven\\s+)?(?:operators|leaders)/i);
            return [{ count: match ? Number(match[1].replace(/,/g, '')) : 0 }];
          }`,
      maxPagesPerCrawl: 1,
      ...(useProxy ? { proxyConfiguration: { useApifyProxy: true } } : {}),
      customData: { source: 'fractionl-pulse', targetDate: _date },
    });
    const postRun = (useProxy: boolean) => fetch(
      'https://api.apify.com/v2/acts/apify~web-scraper/runs?maxTotalChargeUsd=0.02',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${APIFY_API_KEY}` },
        signal: controller.signal,
        body: runBody(useProxy),
      },
    );
    const readErrorType = async (res: Response) => {
      try {
        const errorBody = await res.json();
        return typeof errorBody?.error?.type === 'string' ? errorBody.error.type : 'unknown';
      } catch {
        return 'unknown';
      }
    };

    let runResponse: Response;
    let usedProxy = true;
    try {
      runResponse = await postRun(true);
      if (!runResponse.ok) {
        const errorType = await readErrorType(runResponse);
        if (runResponse.status === 403 && errorType === 'platform-feature-disabled') {
          console.warn('[GoFractional] Apify Proxy unavailable on this account; retrying without proxy');
          usedProxy = false;
          runResponse = await postRun(false);
          if (!runResponse.ok) {
            throw new Error(`Apify run failed without proxy: HTTP ${runResponse.status} (${await readErrorType(runResponse)})`);
          }
        } else {
          throw new Error(`Apify run failed: HTTP ${runResponse.status} (${errorType})`);
        }
      }
    } finally {
      clearTimeout(timeout);
    }
    const runData = await runResponse.json();
    const runId = runData.data.id;
    const datasetId = runData.data.defaultDatasetId;
    let status = 'READY';
    let pollCount = 0;
    // Capped at 10 polls (~50s) so this Apify scraper cannot push the whole pipeline
    // past the edge-function wall-clock / pg_cron caller timeout (see orchestrator deadline).
    while (status !== 'SUCCEEDED' && status !== 'FAILED' && pollCount < 10) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      const sr = await fetchWithRetry(`https://api.apify.com/v2/actor-runs/${runId}`, {
        headers: { 'Authorization': `Bearer ${APIFY_API_KEY}` },
      }, 2, 8000);
      status = (await sr.json()).data.status;
      pollCount++;
    }
    if (status !== 'SUCCEEDED') throw new Error(`GoFractional run ${status}`);
    const itemsResponse = await fetchWithRetry(`https://api.apify.com/v2/datasets/${datasetId}/items`, {
      headers: { 'Authorization': `Bearer ${APIFY_API_KEY}` },
    }, 2, 8000);
    if (!itemsResponse.ok) throw new Error(`Apify dataset read failed: HTTP ${itemsResponse.status}`);
    const items = await itemsResponse.json();
    const listings = Array.isArray(items) ? items.flat() : [];
    const count = listings.length > 1 ? listings.length : safeNumber(listings[0]?.count, 0);
    if (count <= 0) throw new Error('GoFractional published operator count was not found');
    console.log(`[GoFractional] Published operator count: ${count}`);
    return {
      source: 'gofractional', signal_type: 'supply', category: 'marketplace',
      raw_value: count, normalized_value: normalizeSupplyCount(count),
      metadata: { method: 'apify_web_scraper', metric: 'published_operator_count', operators_published: count, apify_proxy: usedProxy },
      success: true
    };
  } catch (error) {
    console.error('[GoFractional] Failed:', providerError(error));
    return { source: 'gofractional', signal_type: 'supply', category: 'marketplace',
      raw_value: 0, normalized_value: 10,
      metadata: { provider: 'apify', actor: 'apify/web-scraper', max_total_charge_usd: 0.02, paid_post_retried: false },
      success: false, error: providerError(error) };
  }
}

// ============================================================
// CONTEXT COLLECTORS (not used in composite — enrichment only)
// ============================================================

async function collectSecExecTransitions(_date: string): Promise<SignalResult> {
  // PROBATIONARY (docs/DATA_QUALITY_STRATEGY.md §4). Excluded from the composite
  // and from the tracked-input count until a measured result promotes it.
  //
  // SEC full-text search over 8-K filings. Item 5.02 of an 8-K is "Departure of
  // Directors or Certain Officers; Election of Directors; Appointment of Certain
  // Officers" — a legally required, audited, dated record of the exact event this
  // index is about. Every other input infers executive transitions from search
  // volume or news coverage; this one counts filings. There is no search engine
  // between the event and the measurement, which is the whole point: it is the
  // first input here that is independent of what people are Googling.
  //
  // Two terms only, and that restraint is the lesson from serpapi_supply_trends.
  // Measured over the 90 days to 2026-09-21: "interim chief financial officer"
  // 381 filings, "interim chief executive officer" 337 — both with room to move.
  // The obvious extensions all sit at the reporting floor and were rejected for
  // exactly the reason the retired source was: "interim chief operating officer"
  // 4, "interim chief technology officer" 4, "fractional chief financial officer"
  // 7, "fractional chief marketing officer" 0, "interim chief marketing officer"
  // 0. A term that cannot move is not evidence, however relevant it sounds.
  const terms = [
    'interim chief financial officer',
    'interim chief executive officer',
  ];
  const end = new Date(`${_date}T00:00:00Z`);
  const start = new Date(end.getTime() - 90 * 86400000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  // SEC asks for a contact address in the User-Agent and rate-limits hard; the
  // requests are sequential and spaced for that reason, not by accident.
  try {
    const counts: Record<string, number> = {};
    for (const term of terms) {
      const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(`"${term}"`)}`
        + `&forms=8-K&dateRange=custom&startdt=${fmt(start)}&enddt=${fmt(end)}`;
      const res = await fetchSec(url);
      if (!res.ok) throw new Error(`SEC full-text search HTTP ${res.status}`);
      const body = await res.json();
      const total = measuredCount(body?.hits?.total?.value);
      counts[term] = total;
      await new Promise((r) => setTimeout(r, 1200));
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (total <= 0) throw new Error('SEC full-text search returned zero filings for every term');
    console.log(`[SEC Exec Transitions] 90d 8-K filings: ${total} (${JSON.stringify(counts)})`);
    return {
      source: 'sec_exec_transitions', signal_type: 'context', category: 'exec_transitions',
      raw_value: total,
      // Bounded against an observed baseline of ~718 filings per 90 days. This
      // normalisation is provisional and deliberately not tuned: nothing reads it
      // while the source is probationary, and tuning a scale before there is a
      // series to tune it against is how a floor gets baked in.
      normalized_value: Math.max(0, Math.min(100, Math.round((total / 718) * 50))),
      metadata: { provider: 'sec_edgar_fts', probationary: true, window_days: 90,
                  forms: '8-K', terms: counts, baseline_90d: 718 },
      success: true,
    };
  } catch (error) {
    console.error('[SEC Exec Transitions] Failed:', providerError(error));
    return { source: 'sec_exec_transitions', signal_type: 'context', category: 'exec_transitions',
      raw_value: 0, normalized_value: 0, metadata: { provider: 'sec_edgar_fts', probationary: true },
      success: false, error: providerError(error) };
  }
}

async function collectFredContext(_date: string): Promise<SignalResult[]> {
  if (!FRED_API_KEY) return [{ ...failedSignal('fred', 'context', 'icsa'), error: 'FRED unavailable' }];
  console.log('[FRED] Collecting Initial Jobless Claims context...');
  const results: SignalResult[] = [];
  const series = [{ id: 'ICSA', name: 'Initial Jobless Claims' }];
  for (const s of series) {
    try {
      const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${s.id}&api_key=${FRED_API_KEY}&file_type=json&sort_order=desc&limit=1`;
      const response = await fetchWithRetry(url, {}, 2, 10000);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const obs = data.observations?.[0];
      const rawValue = Number(obs?.value);
      if (!calendarDay(obs?.date) || obs.date > _date || typeof obs.value !== 'string' || !obs.value.trim() || !Number.isFinite(rawValue) || rawValue < 0) throw new Error(`No valid observation for ${s.id}`);
      const value = rawValue;
      results.push({
        source: 'fred', signal_type: 'context', category: s.id.toLowerCase(),
        raw_value: value, normalized_value: 50,
        metadata: { series_name: s.name, date: obs?.date, units: data.units || '' },
        success: true
      });
      console.log(`[FRED] ${s.name}: ${value} (${obs?.date})`);
    } catch (error) {
      console.error(`[FRED] ${s.name} failed:`, providerError(error));
      results.push({ ...failedSignal('fred', 'context', s.id.toLowerCase()), error: providerError(error) });
    }
  }
  return results;
}

async function collectCensusACS(_date: string): Promise<SignalResult> {
  console.log('[Census ACS] Collecting self-employment data...');
  // The Census Data API now requires a key on ALL data queries: keyless requests 302 to
  // an HTML "missing_key" page that returns 200, which broke response.json() with the
  // "Unexpected token '<'" error seen since 2026-05-12. Skip cleanly if no key is set.
  if (!CENSUS_API_KEY) {
    console.warn('[Census ACS] No CENSUS_API_KEY; the Census API rejects keyless data queries. Skipping.');
    return { source: 'census_acs', signal_type: 'context', category: 'self_employment',
      raw_value: 0, normalized_value: 50, success: false, error: 'missing CENSUS_API_KEY' };
  }
  const YEAR = '2023';
  try {
    // acs5 (5-year) is more reliable than acs1 for an unattended collector.
    const url = `https://api.census.gov/data/${YEAR}/acs/acs5?get=B19053_001E,B19053_002E&for=us:1&key=${encodeURIComponent(CENSUS_API_KEY)}`;
    // A missing key can redirect to an HTML page. Do not forward the query.
    const response = await fetchWithRetry(url, { redirect: 'manual' }, 2, 10000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const ct = response.headers.get('content-type') || '';
    const body = await response.text();
    if (!ct.includes('json') || body.trimStart().startsWith('<')) {
      throw new Error('Non-JSON response from Census');
    }
    const data = JSON.parse(body);
    const row = data[1];
    if (!Array.isArray(row) || !/^\d+$/.test(row[0]) || !/^\d+$/.test(row[1])) throw new Error('Missing household counts');
    const totalHouseholds = measuredCount(Number(row[0]));
    const selfEmployedHouseholds = measuredCount(Number(row[1]));
    if (!totalHouseholds || selfEmployedHouseholds > totalHouseholds) throw new Error('Invalid household counts');
    const pct = totalHouseholds > 0 ? Math.round((selfEmployedHouseholds / totalHouseholds) * 10000) / 100 : 0;
    console.log(`[Census ACS] ${selfEmployedHouseholds.toLocaleString()} / ${totalHouseholds.toLocaleString()} = ${pct}% self-employment`);
    return {
      source: 'census_acs', signal_type: 'context', category: 'self_employment',
      raw_value: selfEmployedHouseholds, normalized_value: 50,
      metadata: { total_households: totalHouseholds, self_employed_households: selfEmployedHouseholds,
        self_employment_pct: pct, year: Number(YEAR), dataset: 'acs5' },
      success: true
    };
  } catch (error) {
    console.error('[Census ACS] Failed:', providerError(error));
    return { source: 'census_acs', signal_type: 'context', category: 'self_employment',
      raw_value: 0, normalized_value: 50, success: false, error: providerError(error) };
  }
}

// ============================================================
// FREE NATIVE SOURCES (added 2026-05-11)
// ============================================================

async function collectBLSSignals(_date: string): Promise<SignalResult[]> {
  console.log('[BLS] Collecting JOLTS + unemployment + wages from public BLS API...');
  const results: SignalResult[] = [];
  try {
    const year = new Date().getUTCFullYear();
    const response = await fetchWithRetry('https://api.bls.gov/publicAPI/v2/timeseries/data/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seriesid: BLS_SERIES.map(s => s.id),
        startyear: String(year - 1),
        endyear: String(year),
      }),
    }, 2, 15000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.status !== 'REQUEST_SUCCEEDED') {
      throw new Error(blsRejection(data.message));
    }
    for (const seriesDef of BLS_SERIES) {
      const series = (data.Results?.series || []).find((item: { seriesID?: string }) => item.seriesID === seriesDef.id);
      const latest = series?.data?.[0];
      if (!latest) {
        results.push({
          source: 'bls', signal_type: 'context', category: seriesDef.category,
          raw_value: 0, normalized_value: 50, success: false,
          error: `No data for ${seriesDef.id}`,
        });
        continue;
      }
      if (typeof latest.value !== 'string' || !latest.value.trim() || !Number.isFinite(Number(latest.value)) || Number(latest.value) < 0) {
        throw new Error('Invalid BLS series value');
      }
      const value = Number(latest.value);
      const ratio = value / seriesDef.baseline;
      const normalized = Math.max(5, Math.min(100, Math.round(50 * ratio)));
      results.push({
        source: 'bls', signal_type: 'context', category: seriesDef.category,
        raw_value: value, normalized_value: normalized,
        metadata: {
          series_id: seriesDef.id, series_name: seriesDef.name,
          period: `${latest.periodName} ${latest.year}`, baseline: seriesDef.baseline,
        },
        success: true,
      });
      console.log(`[BLS] ${seriesDef.name}: ${value} (${latest.periodName} ${latest.year})`);
    }
  } catch (error) {
    console.error('[BLS] Failed:', providerError(error));
    results.push({
      source: 'bls', signal_type: 'context', category: 'aggregate',
      raw_value: 0, normalized_value: 50, success: false, error: providerError(error),
    });
  }
  return results;
}

// Official supply series for FWI v2 (Ruling, Krish, 2026-10-23). Each is the
// latest monthly release known on `date`, scored against its own trailing 36
// months (50 + 10z). Stored as 'context' before the seam so the v1 composite,
// which averages every supply row, is untouched; 'supply' from the seam.
async function collectOfficialSupply(date: string, source: keyof typeof RELEASE_DAY): Promise<SignalResult> {
  const census = source === 'census_bfs_pbs';
  const signal_type = date >= METHOD_V2_EFFECTIVE ? 'supply' as const : 'context' as const;
  const category = census ? 'naics54_applications' : 'incorporated_self_employed_yoy';
  const series = census ? 'Census BFS business applications, NAICS 54, seasonally adjusted'
    : 'BLS CPS incorporated self-employed (LNU02048984), year-over-year %';
  try {
    const { points, via } = await fetchOfficialSeries(source);
    const current = monthlyRecord(source, points, date);
    if (!current) throw new Error('Insufficient, stale or constant monthly series');
    return {
      source, signal_type, category, success: true, normalized_value: current.score,
      raw_value: current.raw,
      metadata: { series, period: current.period, z_vs_trailing_36: current.record.z, via, official_record: current.record },
    };
  } catch (error) {
    return { source, signal_type, category, raw_value: 0, normalized_value: 50, success: false, error: providerError(error) };
  }
}

async function collectWikipediaPageviews(date: string): Promise<SignalResult> {
  console.log('[Wikipedia Pageviews] Collecting interest signals from Wikimedia API...');
  try {
    const endDate = new Date(date);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 7);
    const fmt = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
    const startStr = fmt(startDate);
    const endStr = fmt(endDate);
    const ua = 'fractionl-pulse/1.0 (https://pulse.fractionl.ai; krishanraja@gmail.com)';
    const perPage: Record<string, number> = {};

    const fetches = WIKIPEDIA_PAGES.map(async (page) => {
      try {
        const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/all-agents/${page}/daily/${startStr}/${endStr}`;
        const res = await fetchWithRetry(url, { headers: { 'User-Agent': ua } }, 2, 10000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const totalViews = (data.items || []).reduce((sum: number, item: { views?: number }) => sum + safeNumber(item.views, 0), 0);
        perPage[page] = totalViews;
      } catch (err) {
        perPage[page] = 0;
        console.warn(`[Wikipedia Pageviews] ${page} failed: ${providerError(err)}`);
      }
    });
    await Promise.all(fetches);

    const totalViews = Object.values(perPage).reduce((a, b) => a + b, 0);
    if (totalViews === 0) throw new Error('No pageviews collected across any article');
    const avgDaily = totalViews / 7;
    const normalized = Math.min(100, Math.max(5, Math.round(Math.log10(avgDaily + 1) / Math.log10(2000) * 100)));

    return {
      source: 'wikipedia_pageviews', signal_type: 'momentum', category: 'wiki_interest',
      raw_value: Math.round(avgDaily),
      normalized_value: normalized,
      metadata: {
        window_days: 7, total_views_7d: totalViews,
        pages: WIKIPEDIA_PAGES, per_page: perPage,
      },
      success: true,
    };
  } catch (error) {
    console.error('[Wikipedia Pageviews] Failed:', providerError(error));
    return {
      source: 'wikipedia_pageviews', signal_type: 'momentum', category: 'wiki_interest',
      raw_value: 0, normalized_value: 20, success: false, error: providerError(error),
    };
  }
}

async function collectOpenAlex(_date: string): Promise<SignalResult> {
  console.log('[OpenAlex] Collecting academic + thought-leadership coverage...');
  try {
    let totalWorks = 0;
    const perPhrase: Record<string, number> = {};
    const since = new Date();
    since.setUTCFullYear(since.getUTCFullYear() - 1);
    const sinceStr = since.toISOString().slice(0, 10);

    // OpenAlex needs a key: keyless requests draw on a daily budget shared by
    // everyone on the caller's IP, and Supabase's shared egress spends it
    // (failing since 2026-10-24 with HTTP 429 "Insufficient budget"). Keys are
    // free; OPENALEX_API_KEY is the edge-function secret.
    const OPENALEX_KEY = Deno.env.get('OPENALEX_API_KEY') || '';
    const headers = openAlexHeaders(OPENALEX_KEY);
    let firstError = '';
    const fetches = OPENALEX_PHRASES.map(async (phrase) => {
      try {
        const url = openAlexUrl(phrase, sinceStr);
        const res = await fetchWithRetry(url, { headers }, 2, 10000);
        if (!res.ok) {
          await res.body?.cancel();
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        const count = measuredCount(data.meta?.count);
        perPhrase[phrase] = count;
        totalWorks += count;
      } catch (err) {
        // A refused phrase is not a measured zero.
        // fetchWithRetry throws a bare "HTTP 429" once its retries are spent.
        const why = providerError(err) + (providerError(err) === 'HTTP 429' && !OPENALEX_KEY ? ' (no OPENALEX_API_KEY set; the keyless budget is shared per IP)' : '');
        firstError ||= why;
        console.warn(`[OpenAlex] ${phrase} failed: ${why}`);
      }
    });
    await Promise.all(fetches);

    if (firstError || Object.keys(perPhrase).length !== OPENALEX_PHRASES.length) {
      throw new Error(`Incomplete OpenAlex results: ${Object.keys(perPhrase).length} of ${OPENALEX_PHRASES.length} phrases. ${firstError}`);
    }
    const normalized = Math.min(100, Math.max(10, Math.round(Math.log10(totalWorks + 1) / Math.log10(500) * 100)));
    return {
      source: 'openalex', signal_type: 'context', category: 'research_interest',
      raw_value: totalWorks,
      normalized_value: normalized,
      metadata: {
        window: 'last_12_months', phrases: OPENALEX_PHRASES, per_phrase: perPhrase,
        concept_filter: 'Business OR Economics OR Management',
      },
      success: true,
    };
  } catch (error) {
    console.error('[OpenAlex] Failed:', providerError(error));
    return {
      source: 'openalex', signal_type: 'context', category: 'research_interest',
      raw_value: 0, normalized_value: 25, success: false, error: providerError(error),
    };
  }
}

// ============================================================
// ORCHESTRATOR
// ============================================================

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  const refused = refuseUnlessService(req, SUPABASE_SERVICE_KEY, corsHeaders);
  if (refused) return refused;

  const urlParams = new URL(req.url).searchParams;
  const today = liveCollectionDay(urlParams);
  const callerAuth = req.headers.get('Authorization') || '';
  const force = urlParams.get('force') === 'true';
  if (!today) {
    return Response.json({ error: 'Live collection requires today in UTC' }, { status: 400, headers: corsHeaders });
  }
  const caller = (urlParams.get('caller') || req.headers.get('user-agent') || 'unknown').slice(0, 128);
  const claim = await claimCollection(supabase, today, caller, force, req.headers.get('X-Pulse-Cycle') ?? undefined);
  if ('code' in claim) return Response.json(claim.body, { status: claim.code, headers: corsHeaders });
  const { repair, rescoreRaw } = claim;
  let records = 0, stage = 'collection';
  let confidence: number | null = null;
  const live: LiveReceipts = {};
  const ask = supplierCheck();
  const details: Record<string, unknown> = { live };
  const healthErrors: string[] = [];
  const pending: HealthReceipt[] = [];
  const backstop = caller === BACKSTOP_CALLER && !force;
  // When the primary never ran, this is a full collection in the final
  // slot. Still account for every scored input attempted by this collector.
  const scheduled = repair ?? (backstop ? missingInputs([]).filter(source => !claim.existing.includes(source)) : []);
  const attempted = [...new Set([...scheduled, ...claim.free, ...(rescoreRaw !== null ? ['trial_trends'] : [])])];

  for (const k in hostNextSlot) delete hostNextSlot[k];

  try {
    // Retired collectors (2026-05-30): google_trends + supply_trends (Apify), people_data_labs
    // (404), nyt (401). collectBraveTalentSupply is the provider-independent supply backbone.
    //
    // Each collector is wrapped in its OWN soft timeout that degrades to a safe fallback. This
    // replaces the old single global deadline: a slow or rate-limited vendor now degrades just
    // that source instead of discarding the whole run. Total wall-clock
    // is bounded by the slowest single collector (<= PER_COLLECTOR_MS), comfortably under the
    // pg_cron caller timeout, so the run always completes and the pipeline_runs row always closes.
    const PER_COLLECTOR_MS = 55000;
    const t = <T>(p: Promise<T>, fb: T, label: string) => withTimeout(p, PER_COLLECTOR_MS, fb, label);
    // From the seam the nine retired inputs are not collected at all: they
    // carried no information and cost Brave and Apify spend (Ruling, Krish,
    // 2026-10-23). Their historical rows stay; published days are not restated.
    const retiredNow = today >= METHOD_V2_EFFECTIVE;
    // hn and wikipedia_pageviews stop too: replaced at the seam by the
    // corrected trial_hn_wide and trial_wikipedia, which collect-trials owns.
    const leftAtSeam: readonly string[] = [...RETIRED_AT_V2, ...REPLACED_AT_V2];
    const wanted = (src: string) => (!repair || repair.includes(src)) && !claim.existing.includes(src) && !shouldSkip(src);
    const whenWanted = <T>(src: string, run: () => Promise<T>, none: T): Promise<T> =>
      wanted(src) ? run() : Promise.resolve(none);
    const unlessRetired = <T>(src: string, run: () => Promise<T>, none: T): Promise<T> =>
      retiredNow && leftAtSeam.includes(src) ? Promise.resolve(none) : whenWanted(src, run, none);
    const [
      adzunaResults,
      dataForSeoJobsResults,
      edgarResult,
      dataForSeoTrendsResult,
      newsResult,
      mediastackResult,
      guardianResult,
      podchaserResult,
      redditResult,
      hnResult,
      braveNewsResult,
      braveWebResult,
      dataForSeoLinkedInResults,
      braveTalentResults,
      goFractionalResult,
      secExecTransitionsResult,
      fredResults,
      censusResult,
      blsResults,
      wikipediaPageviewsResult,
      openAlexResult,
      officialSupplyResults,
      freeResults,
    ] = await Promise.all([
      whenWanted('adzuna', () => t(collectAdzunaSignals(today), [failedSignal('adzuna', 'demand', 'aggregate')], 'adzuna'), [] as SignalResult[]),
      whenWanted('serpapi_jobs', () => t(collectDataForSeoJobsSignals(today, caller !== BACKSTOP_CALLER), [failedSignal('serpapi_jobs', 'demand', 'aggregate')], 'serpapi_jobs'), [] as SignalResult[]),
      whenWanted<SignalResult | null>('sec_edgar', () => t(collectSecEdgarSignal(today), failedSignal('sec_edgar', 'demand', 'vc_pipeline'), 'sec_edgar'), null),
      // Retired from the composite at the seam, but its raw value keeps being
      // collected into the trial lane: rescored against its own history it
      // moves (trial_trends in collect-trials). Same DataForSEO cost as before.
      retiredNow
        ? whenWanted<SignalResult | null>('trial_trends', () => t(
            liveObservation(supabase, today, 'trial_trends_raw', 'search_interest', live, async () => ({
              ...await collectDataForSeoTrendsSignal(today), source: 'trial_trends_raw', signal_type: 'candidate',
            }), ask), failedSignal('trial_trends_raw', 'candidate', 'search_interest'), 'trial_trends'), null)
        : t(collectDataForSeoTrendsSignal(today), failedSignal('serpapi_trends', 'momentum', 'search_interest'), 'serpapi_trends'),
      whenWanted<SignalResult | null>('newsapi', () => t(collectNewsApiSignal(today), failedSignal('newsapi', 'momentum', 'media_coverage'), 'newsapi'), null),
      unlessRetired('mediastack', () => t(collectMediastackSignal(today), failedSignal('mediastack', 'momentum', 'media_coverage'), 'mediastack'), null),
      unlessRetired('guardian', () => t(collectGuardianSignal(today), failedSignal('guardian', 'momentum', 'prestige_media'), 'guardian'), null),
      unlessRetired('podchaser', () => t(collectPodchaserSignal(today), failedSignal('podchaser', 'momentum', 'audio_culture'), 'podchaser'), null),
      unlessRetired('reddit', () => t(collectRedditSignal(today), failedSignal('reddit', 'momentum', 'community_discourse'), 'reddit'), null),
      unlessRetired('hn', () => t(collectHNSignal(today), failedSignal('hn', 'momentum', 'community_discourse'), 'hn'), null),
      unlessRetired('brave_news', () => t(collectBraveNewsSignal(today), failedSignal('brave_news', 'momentum', 'media_coverage'), 'brave_news'), null),
      unlessRetired('brave_web', () => t(collectBraveWebMentionsSignal(today), failedSignal('brave_web', 'momentum', 'web_discourse'), 'brave_web'), null),
      whenWanted('serpapi_linkedin', () => t(collectDataForSeoLinkedInSupply(today, live, ask), [failedSignal('serpapi_linkedin', 'supply', 'aggregate')], 'serpapi_linkedin'), [] as SignalResult[]),
      unlessRetired('brave_talent', () => t(collectBraveTalentSupply(today), [] as SignalResult[], 'brave_talent'), [] as SignalResult[]),
      unlessRetired('gofractional', () => t(collectGoFractionalSupply(today), failedSignal('gofractional', 'supply', 'marketplace'), 'gofractional'), null),
      whenWanted<SignalResult | null>('sec_exec_transitions', () => t(collectSecExecTransitions(today), failedSignal('sec_exec_transitions', 'context', 'exec_transitions'), 'sec_exec_transitions'), null),
      whenWanted('fred', () => t(collectFredContext(today), [failedSignal('fred', 'context', 'monthly')], 'fred'), [] as SignalResult[]),
      whenWanted<SignalResult | null>('census_acs', () => t(collectCensusACS(today), failedSignal('census_acs', 'context', 'self_employment'), 'census_acs'), null),
      whenWanted('bls', () => t(collectBLSSignals(today), [failedSignal('bls', 'context', 'monthly')], 'bls'), [] as SignalResult[]),
      unlessRetired('wikipedia_pageviews', () => t(collectWikipediaPageviews(today), failedSignal('wikipedia_pageviews', 'momentum', 'wiki_interest'), 'wikipedia_pageviews'), null),
      whenWanted<SignalResult | null>('openalex', () => t(collectOpenAlex(today), failedSignal('openalex', 'context', 'research_interest'), 'openalex'), null),
      Promise.all((['census_bfs_pbs', 'bls_incorporated'] as const).filter(wanted)
        .map(src => t(collectOfficialSupply(today, src), failedSignal(src, 'supply', 'monthly'), src))),
      repairFree(supabase, today, claim.free),
    ]);

    const allSignals: SignalResult[] = [
      ...adzunaResults,
      ...dataForSeoJobsResults,
      edgarResult,
      dataForSeoTrendsResult,
      newsResult,
      mediastackResult,
      guardianResult,
      podchaserResult,
      redditResult,
      hnResult,
      braveNewsResult,
      braveWebResult,
      ...dataForSeoLinkedInResults,
      ...braveTalentResults,
      goFractionalResult,
      secExecTransitionsResult,
      ...fredResults,
      censusResult,
      ...blsResults,
      wikipediaPageviewsResult,
      openAlexResult,
      ...officialSupplyResults
    ].filter((x): x is SignalResult => x != null && wanted(scoredSource(x.source)));

    const successfulSignals = allSignals.filter(s => s.success);
    const failedSignals = allSignals.filter(s => !s.success);

    console.log(`[Pipeline] ${successfulSignals.length}/${allSignals.length} signals collected successfully`);

    // A full run needs two inputs to be worth a reading; a repair may have one to find.
    details.failed_sources = failedSignals.map(s => ({ source: s.source, error: s.error }));
    stage = 'validation';
    if (successfulSignals.some(s => flaggedObservation(s) || !Number.isFinite(s.raw_value) || !indexValue(s.normalized_value))) {
      throw new Error('Collector returned an unmeasured or out-of-range observation');
    }
    let validatedSignals: SignalResult[];
    const heldRows: Array<Record<string, unknown>> = [];
    if (!successfulSignals.length) {
      validatedSignals = [];
    } else if (today < METHOD_V2_EFFECTIVE) {
      // Anomaly guard: reject signals >3 stddev from recent 8-week history
      const { data: recentHistory, error: recentError } = await supabase
        .from('signals')
        .select(`source, category, normalized_value, ${MEASUREMENT_FLAGS}`)
        .lt('date', today)
        .order('date', { ascending: false })
        .limit(500);

      if (recentError || !Array.isArray(recentHistory)) throw new Error('Anomaly history unavailable');
      const historyMap: Record<string, number[]> = {};
      for (const h of recentHistory) {
        if (flaggedObservation(h)) continue;
        const key = `${h.source}_${h.category}`;
        if (!historyMap[key]) historyMap[key] = [];
        if (historyMap[key].length < 8) historyMap[key].push(h.normalized_value);
      }

      validatedSignals = successfulSignals.filter(signal => {
        const key = `${signal.source}_${signal.category}`;
        const history = historyMap[key];
        if (!history || history.length < 3) return true; // not enough data to judge
        const mean = history.reduce((a, b) => a + b, 0) / history.length;
        const stddev = Math.sqrt(history.reduce((s, v) => s + (v - mean) ** 2, 0) / history.length);
        if (stddev < 1) return true; // too little variance to judge
        const zScore = Math.abs(signal.normalized_value - mean) / stddev;
        if (zScore > 3) {
          console.warn(`[Anomaly Guard] REJECTED ${key}: value ${signal.normalized_value} is ${zScore.toFixed(1)} stddev from mean ${mean.toFixed(1)} (stddev=${stddev.toFixed(1)})`);
          return false;
        }
        return true;
      });

      const rejected = successfulSignals.length - validatedSignals.length;
      if (rejected > 0) console.log(`[Anomaly Guard] Rejected ${rejected} outlier signal(s)`);

    } else {
      const since = new Date(Date.parse(today + 'T00:00:00Z') - 30 * 86400000).toISOString().slice(0, 10);
      const yesterday = new Date(Date.parse(today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
      const history: Record<string, number[]> = {};
      const recent = await signalWindow(supabase, {
        from: since, through: yesterday, types: ['demand', 'supply', 'momentum', 'context'],
      });
      for (const h of recent) {
        if (flaggedObservation(h)) continue;
        if (!indexValue(h.normalized_value)) throw new Error('Invalid anomaly history');
        const key = `${h.source}_${h.category}`;
        if ((history[key] ||= []).length < 8) history[key].push(h.normalized_value);
      }
      const heldData = await signalWindow(supabase, { from: yesterday, sources: ['guard_held'] });
      const heldYesterday: Record<string, number> = {};
      for (const h of heldData) {
        if (flaggedObservation(h)) continue;
        if (!indexValue(h.normalized_value)) throw new Error('Invalid held reading');
        heldYesterday[String(h.category)] = h.normalized_value;
      }

      validatedSignals = successfulSignals.filter((signal) => {
        const key = `${signal.source}_${signal.category}`;
        const d = anomalyDecision(signal.normalized_value, history[key] || [], heldYesterday[key] ?? null);
        if (d.action === 'confirm') {
          console.log(`[Anomaly Guard] ${key}: ${signal.normalized_value} confirms yesterday's held ${d.held}; accepted as a level change (z ${d.z})`);
          signal.metadata = { ...(signal.metadata || {}), guard: 'confirmed_level_change', held_yesterday: d.held, z: d.z };
          return true;
        }
        if (d.action === 'hold') {
          console.warn(`[Anomaly Guard] HELD ${key}: ${signal.normalized_value} is ${d.z} sd from ${d.mean} (sd ${d.sd}); scored only if tomorrow confirms it`);
          heldRows.push({
            date: today, source: 'guard_held', signal_type: 'candidate', category: key,
            normalized_value: signal.normalized_value, raw_value: signal.raw_value,
            metadata: { source: signal.source, category: signal.category, z: d.z, mean: d.mean, sd: d.sd },
          });
          return false;
        }
        return true;
      });
      const held = successfulSignals.length - validatedSignals.length;
      if (held > 0) console.log(`[Anomaly Guard] Held ${held} reading(s) for confirmation`);
    }

    // Defensive layer: never persist a supply reading that measured nothing (raw_value 0).
    // A collector can return HTTP 200 with an empty body (success === true) yet contain no
    // profiles/listings; that is the soft-failure that floored the talent-availability index.
    // calculate-fwi also excludes these, but dropping them here keeps the signals table clean
    // so an empty reading can never influence the supply average.
    // Not for the official series: bls_incorporated's raw value is a
    // year-over-year change and is negative in a falling month (-3.73 on the
    // 2026-10-26 seam day, dropped here and its health marked failed while the
    // score used the vote rebuilt from the release record).
    const OFFICIAL_SUPPLY = ['census_bfs_pbs', 'bls_incorporated'];
    const cleanedSignals = validatedSignals.filter(signal => {
      // Never score an aggregate containing observations the guard removed.
      if (signal.category === 'aggregate' && ['adzuna', 'serpapi_jobs', 'serpapi_linkedin'].includes(signal.source) &&
          successfulSignals.some(s => s.source === signal.source && s.category !== 'aggregate' && !validatedSignals.includes(s))) return false;
      if (signal.signal_type === 'supply' && !OFFICIAL_SUPPLY.includes(signal.source) && (signal.raw_value == null || signal.raw_value <= 0)) {
        console.log(`[Persist] dropping empty supply signal ${signal.source}/${signal.category} (raw_value=${signal.raw_value})`);
        return false;
      }
      return true;
    });

    const signalRecords = cleanedSignals.map(signal => ({
      date: today, source: signal.source, signal_type: signal.signal_type,
      category: signal.category, normalized_value: signal.normalized_value,
      raw_value: signal.raw_value, metadata: signal.metadata || {}
    }));

    stage = 'storage';
    // If another writer committed a matching row after the claim, let
    // the unique key reject the batch. Do not change the original evidence.
    const store = (rows: Record<string, unknown>[]) => force
      ? supabase.from('signals').upsert(rows, { onConflict: 'date,source,signal_type,category' })
      : supabase.from('signals').insert(rows);
    const observations = [...signalRecords, ...heldRows];
    if (observations.length) {
      const { error } = await store(observations);
      if (error) throw error;
      records = observations.length;
    }
    const promoted = await persistFree(supabase, today, claim.free, [...freeResults.keep, ...freeResults.held], freeResults.errors);
    records += promoted.inserted.length;
    details.held_count = heldRows.length + promoted.inserted.filter(row => row.source === 'guard_held').length;
    stage = 'source health';
    if (claim.free.length) {
      details.free_errors = freeResults.errors;
      if (!await writePromotedHealth(supabase, claim.free, promoted.measured,
          freeResults.errors, 'ingest-signals')) healthErrors.push(...claim.free);
    }

    // trial_trends, promoted at the seam: today's Trends reading against its own
    // previous 28 calendar days, through the same guard, with its own health row.
    if (retiredNow && (wanted('trial_trends') || rescoreRaw !== null)) {
      const rawTrends = rescoreRaw ?? cleanedSignals.find(s => s.source === 'trial_trends_raw' && s.raw_value > 0)?.raw_value;
      let trendsError: string | undefined = rawTrends ? undefined : dataForSeoTrendsResult?.error ?? 'no Trends reading collected today';
      let wrote: string[] = [];
      try {
        const r = rawTrends ? await trendsRowFor(supabase, today, rawTrends) : null;
        if (rawTrends && !r) trendsError = 'too little trailing history to score';
        if (r) {
          const { keep, held } = await guardPromoted(supabase, [r], today);
          const { error } = await store([...keep, ...held].map(row => ({ ...row })));
          if (error) trendsError = 'Could not save the measured Trends value';
          else { wrote = keep.map(k => k.source); records += keep.length + held.length; }
          if (held.length) trendsError = `held by the anomaly guard (z ${held[0].metadata.z})`;
        }
      } catch { trendsError = 'Trends history could not be verified'; }
      if (trendsError) details.trends_error = trendsError;
      if (!await writePromotedHealth(supabase, ['trial_trends'], wrote, { trial_trends: trendsError }, 'ingest-signals')) {
        healthErrors.push('trial_trends');
      }
    }

    const persistedSources = new Set(signalRecords.map(r => r.source));
    const now = new Date().toISOString();
    const healthyRows: Array<Record<string, unknown>> = [];
    const failedRows: Array<Record<string, unknown>> = [];
    for (const src of Object.keys(weightsFor(today))) {
      const srcSignals = allSignals.filter(s => s.source === src);
      if (srcSignals.length === 0) continue;
      const errors = srcSignals.filter(s => !s.success);
      const claimedSuccess = srcSignals.some(s => s.success);
      const refused = errors.some(s => ACCOUNT_REFUSAL.test(s.error ?? ''));
      if (claimedSuccess && persistedSources.has(src)) {
        const dropped = srcSignals.filter(s => s.category !== 'aggregate' && s.success && !cleanedSignals.includes(s)).length;
        if (errors.length || dropped) {
          healthyRows.push({ source: src, pipeline: 'fwi', last_checked: now, last_success: now, status: 'degraded',
            error_count: errors.length + dropped, metadata: { last_error: refused ? 'Provider credentials rejected for one or more roles' : 'Some observations were unavailable or held', ...providerMetadata(src) }, updated_at: now });
          continue;
        }
        healthyRows.push({ source: src, pipeline: 'fwi', last_checked: now, last_success: now, status: 'healthy', error_count: 0, metadata: { last_error: null, ...providerMetadata(src) }, updated_at: now });
      } else if (claimedSuccess) {
        // Reported success, persisted nothing. `last_success` is deliberately
        // omitted so the prior genuine success is preserved and the staleness
        // clock keeps running.
        const dropped = srcSignals.filter(s => s.success).length;
        console.log(`[Health] ${src} reported success but persisted 0 rows (${dropped} dropped)`);
        failedRows.push({ source: src, pipeline: 'fwi', last_checked: now, status: 'failed', error_count: dropped, metadata: { last_error: `Collector reported success but no reading survived validation: ${dropped} signal(s) dropped as empty or out-of-range`, ...providerMetadata(src) }, updated_at: now });
      } else {
        failedRows.push({ source: src, pipeline: 'fwi', last_checked: now, status: 'failed', error_count: errors.length, metadata: { last_error: errors.find(s => ACCOUNT_REFUSAL.test(s.error ?? ''))?.error ?? errors[0]?.error ?? null, ...providerMetadata(src) }, updated_at: now });
      }
    }
    // Keyed by (pipeline, source) from migration 024; a failed write is logged, not silent.
    for (const batch of [healthyRows, failedRows]) {
      if (!batch.length) continue;
      const { error: healthError } = await supabase.from('data_source_health').upsert(batch, { onConflict: 'pipeline,source' });
      if (healthError) {
        for (const row of batch) {
          const source = String(row.source);
          healthErrors.push(source);
          pending.push({ source, checked: now, status: row.status as HealthReceipt['status'], count: Number(row.error_count),
            refused: ACCOUNT_REFUSAL.test(String((row.metadata as { last_error?: string })?.last_error)) });
        }
        details.pending_health = pending;
      }
    }
    // From the seam the retired inputs are not collected, so their health rows
    // would sit stale forever. Removed here, every run, idempotently, rather
    // than by a migration someone has to remember to apply after the first v2
    // run (Krish, 2026-10-23: this has to be antifragile, not schedule-bound).
    if (retiredNow) {
      const { error: cleanupError } = await supabase.from('data_source_health').delete()
        .eq('pipeline', 'fwi').in('source', [...leftAtSeam]);
      if (cleanupError) healthErrors.push('retired sources');
    }

    // Confidence counts persisted current measurements, once per weighted
    // source. Context can contribute to completeness but never to the index.
    stage = 'persisted coverage';
    const persisted = await signalWindow(supabase, { from: today });
    for (const { source } of signalRecords.filter(r => Object.hasOwn(RELEASE_DAY, r.source))) {
      const delivered = persisted.filter(r => r.source === source);
      if (delivered.length !== 1 || !matchesMonthlyRecord(delivered[0], true)) {
        throw new Error('Cannot reproduce the stored monthly observation');
      }
    }
    const acceptedRows = distinctObservations(persisted);
    const measured = dailySourceValue(acceptedRows);
    // Some of an input's searches can fail while the input still counts. Say
    // which ones, so a day measured on fewer searches is never read as whole.
    const partial = partialInputs(acceptedRows, dataForSeoTrendsResult?.success ? dataForSeoTrendsResult.metadata : undefined);
    details.partial_day = Object.keys(partial).length > 0;
    if (details.partial_day) details.partial = partial;
    const weighted = new Set(acceptedRows.filter(r => Object.hasOwn(weightsFor(today), r.source) &&
      indexValue(r.normalized_value) && Number.isFinite(r.raw_value) &&
      (!retiredNow || !Object.hasOwn(V2_SOURCES, r.source) || Object.hasOwn(measured, r.source))).map(r => String(r.source)));
    const successfulSources = [...weighted].sort();
    confidence = calculateWeightedConfidence(successfulSources, today);
    details.successful_sources = successfulSources;
    const readHealth = () => orderedRows<Status>((start, end) => supabase.from('data_source_health')
      .select('source,status,last_checked,last_success', { count: 'exact' })
      .eq('pipeline', 'fwi').order('source').range(start, end), row => row.source).catch(() => null);
    let checks = await readHealth();
    if (retiredNow && backstop && checks) {
      stage = 'source health';
      const restored = await repairHealth(supabase, today, weighted, checks, claim.health, new Set(attempted));
      if (restored.length) {
        details.health_restored = restored;
        checks = await readHealth();
      }
    }
    if (!checks) {
      healthErrors.push('health verification');
      checks = [];
    }
    const snapshot = checks;
    const confirmed = snapshot.filter(row => weighted.has(row?.source) && verified(row, today) &&
      snapshot.filter(other => other.source === row.source).length === 1);
    if (retiredNow) {
      for (const source of weighted) {
        if (!confirmed.some(row => row.source === source) && !healthErrors.includes(source)) healthErrors.push(source);
      }
    }
    const healthyCount = new Set(confirmed.filter(row => row.status === 'healthy').map(row => row.source)).size;
    const missing = Object.keys(weightsFor(today)).filter(source => !weighted.has(source));
    const degraded = healthyCount !== Object.keys(weightsFor(today)).length || healthErrors.length > 0;
    details.missing = missing;
    details.degraded = degraded;
    details.healthy_sources = healthyCount;
    details.health_errors = healthErrors;
    if ((!repair && signalRecords.length < 2) || (retiredNow && !Object.keys(measured).length)) {
      throw new Error('Insufficient validated observations to publish');
    }

    stage = 'calculation';
    const fwiResult = await writeScore(supabase, today, force, repair !== null, SUPABASE_URL, callerAuth);
    details.fwi_result = { date: today, overall_score: fwiResult.overall_score, kept: !!fwiResult.kept };
    const unresolved = attempted.filter(source => !weighted.has(source));
    if (unresolved.length) {
      details.unresolved = unresolved;
      stage = 'recovery';
      throw new Error('Unresolved inputs: ' + unresolved.join(', '));
    }
    if (healthErrors.length) {
      stage = 'source health';
      throw new Error('Could not persist source health');
    }
    if (backstop) {
      stage = 'live receipt';
      const settled = await reconcileLive(supabase, today, ask);
      details.reconciled_live_receipts = settled.recovered;
      if (settled.lost.length) details.lost_live_requests = settled.lost;
    }
    if (Object.values(live).some(state => state === 'unconfirmed' || state === 'unknown')) {
      stage = 'live receipt';
      throw new Error('Unconfirmed live request. Reconcile the receipt before retrying.');
    }
    stage = 'receipt';
    if (claim.metadata.cycle_id) {
      // Preserve unrounded coverage and the exact committed evidence so a
      // retry from this same parent can safely continue before commentary.
      details.confidence = confidence;
      details.signals_collected = signalRecords.length;
      details.fwi_result = { ...fwiResult, official_supply_error: undefined };
    }
    const saved = await finishCollection(supabase, claim, records, confidence, details, null);
    if (!saved) throw new Error('Cannot confirm completion receipt');
    return Response.json({
      success: true, date: today, signals_collected: signalRecords.length, signals_failed: failedSignals.length,
      records_inserted: records, sources_healthy: healthyCount, confidence, fwi_result: fwiResult,
      degraded, missing, ...(details.partial_day ? { partial } : {}),
      ...(backstop ? { repair: attempted, recovered: attempted.filter(source => weighted.has(source)) } : {}),
    }, { headers: corsHeaders });
  } catch (error) {
    const reason = messageOf(error);
    console.error(`[Pipeline] ${stage} failed:`, reason);
    const saved = await finishCollection(supabase, claim, records, confidence,
      { ...details, failed_stage: stage }, reason).catch(() => false);
    return Response.json({
      success: false, date: today, error: reason, stage, receipt_saved: saved,
      retry_suppressed: true, records_inserted: records, ...(details.unresolved ? { unresolved: details.unresolved } : {}), timestamp: new Date().toISOString(),
    }, { status: 502, headers: corsHeaders });
  }
});
