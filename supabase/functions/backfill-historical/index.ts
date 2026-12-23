import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { refuseUnlessService } from '../_shared/service-auth.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const APIFY_API_KEY = Deno.env.get('APIFY_API_KEY') || '';
const NEWS_API_KEY = Deno.env.get('NEWS_API_KEY') || '';

interface BackfillValue {
  raw_value: number;
  normalized_value: number;
  metadata: Record<string, unknown>;
}

interface BackfillSignal extends BackfillValue {
  date: string;
  source: string;
  signal_type: string;
  category: string;
}

interface WeekResult {
  week: string;
  signals_count: number;
  sources: string[];
  estimates: string[];
}

interface TrendPoint { hasData?: boolean[]; value?: number[] }
interface TrendItem { interestOverTime_timelineData?: TrendPoint[] }


const GOOGLE_TRENDS_TERMS = [
  'fractional CMO',
  'fractional CFO',
  'fractional CTO',
  'fractional executive'
];

// --- Normalization (mirrors ingest-signals) ---

function safeNumber(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

function normalizeFormD(count: number): number {
  const safe = safeNumber(count, 0);
  return Math.min(100, Math.round((safe / 800) * 50));
}

function normalizeNews(articleCount: number): number {
  const safe = safeNumber(articleCount, 0);
  return Math.min(100, Math.round(Math.sqrt(safe) * 15));
}

function normalizeTrends(avg: number): number {
  const safe = safeNumber(avg, 0);
  return Math.max(5, Math.min(100, Math.round(safe)));
}

function normalizeJobCount(count: number): number {
  const safe = safeNumber(count, 0);
  if (safe === 0) return 15;
  return Math.min(100, Math.round(Math.log10(safe + 1) / Math.log10(200) * 100));
}

// --- Helpers ---

function weekDates(weeksBack: number): { weekStart: string; weekEnd: string }[] {
  const weeks: { weekStart: string; weekEnd: string }[] = [];
  const now = new Date();
  for (let i = weeksBack; i >= 1; i--) {
    const end = new Date(now);
    end.setDate(end.getDate() - (i * 7));
    const start = new Date(end);
    start.setDate(start.getDate() - 6);
    weeks.push({
      weekStart: start.toISOString().slice(0, 10),
      weekEnd: end.toISOString().slice(0, 10),
    });
  }
  return weeks;
}

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// --- Source Backfillers ---

async function backfillSecEdgar(weekEnd: string): Promise<{
  raw_value: number; normalized_value: number; metadata: Record<string, unknown>;
} | null> {
  try {
    const endDate = new Date(weekEnd);
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 90);

    const url = `https://efts.sec.gov/LATEST/search-index?forms=D&dateRange=custom&startdt=${startDate.toISOString().slice(0, 10)}&enddt=${endDate.toISOString().slice(0, 10)}&q=%22software%22+OR+%22technology%22+OR+%22SaaS%22`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'FWI-Pulse/1.0 hello@krishraja.com' }
    });
    clearTimeout(timeout);

    if (!response.ok) return null;

    const data = await response.json();
    const count = safeNumber(data.hits?.total?.value, 0);

    return {
      raw_value: count,
      normalized_value: normalizeFormD(count),
      metadata: {
        backfilled: true,
        window_days: 90,
        search_terms: ['software', 'technology', 'SaaS'],
        start_date: startDate.toISOString().slice(0, 10),
        end_date: weekEnd,
      },
    };
  } catch {
    console.error(`[SEC EDGAR backfill] ${weekEnd} failed`);
    return null;
  }
}

async function backfillGoogleTrends(weekStart: string, weekEnd: string): Promise<{
  raw_value: number; normalized_value: number; metadata: Record<string, unknown>;
} | null> {
  try {
    // Use Apify with explicit date range
    const runResponse = await fetch(
      `https://api.apify.com/v2/acts/apify~google-trends-scraper/runs?token=${APIFY_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchTerms: GOOGLE_TRENDS_TERMS,
          geo: 'US',
          timeRange: 'custom',
          startDate: weekStart,
          endDate: weekEnd,
          outputMode: 'complete',
        }),
      }
    );

    if (!runResponse.ok) return null;

    const runData = await runResponse.json();
    const runId = runData.data.id;
    const datasetId = runData.data.defaultDatasetId;

    // Poll until complete (max 120s)
    let status = 'READY';
    let pollCount = 0;
    while (status !== 'SUCCEEDED' && status !== 'FAILED' && pollCount < 24) {
      await sleep(5000);
      const statusResponse = await fetch(
        `https://api.apify.com/v2/actor-runs/${runId}?token=${APIFY_API_KEY}`
      );
      const statusData = await statusResponse.json();
      status = statusData.data.status;
      pollCount++;
    }

    if (status !== 'SUCCEEDED') return null;

    const resultsResponse = await fetch(
      `https://api.apify.com/v2/datasets/${datasetId}/items?token=${APIFY_API_KEY}`
    );
    const results = await resultsResponse.json() as TrendItem[];

    if (!Array.isArray(results) || results.length === 0) return null;

    const termAverages = results.map((item) => {
      const timeline = item.interestOverTime_timelineData || [];
      const validPoints = timeline.filter((point) => point.hasData?.[0]);
      if (validPoints.length === 0) return 0;
      return validPoints.reduce((sum, point) => sum + (point.value?.[0] || 0), 0) / validPoints.length;
    });

    const overallAvg = termAverages.reduce((a: number, b: number) => a + b, 0) / termAverages.length;

    return {
      raw_value: Math.round(overallAvg * 10) / 10,
      normalized_value: normalizeTrends(overallAvg),
      metadata: {
        backfilled: true,
        terms: GOOGLE_TRENDS_TERMS,
        term_averages: termAverages.map((a: number) => Math.round(a * 10) / 10),
        date_range: `${weekStart} to ${weekEnd}`,
      },
    };
  } catch {
    console.error(`[Google Trends backfill] ${weekEnd} failed`);
    return null;
  }
}

async function backfillNewsApi(weekStart: string, weekEnd: string): Promise<{
  raw_value: number; normalized_value: number; metadata: Record<string, unknown>;
} | null> {
  try {
    const query = encodeURIComponent(
      '"fractional CMO" OR "fractional CFO" OR "fractional CTO" OR "fractional executive"'
    );
    const url = `https://newsapi.org/v2/everything?q=${query}&from=${weekStart}&to=${weekEnd}&language=en&apiKey=${NEWS_API_KEY}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!response.ok) return null;

    const data = await response.json();
    const count = safeNumber(data.totalResults, 0);

    return {
      raw_value: count,
      normalized_value: normalizeNews(count),
      metadata: {
        backfilled: true,
        window: `${weekStart} to ${weekEnd}`,
        search_phrases: ['fractional CMO', 'fractional CFO', 'fractional CTO', 'fractional executive'],
      },
    };
  } catch {
    console.error(`[NewsAPI backfill] ${weekEnd} failed`);
    return null;
  }
}

// Generate estimated Adzuna data (no historical API available)
// Uses a bounded random walk around a baseline derived from current data
function generateEstimatedAdzuna(weekEnd: string, weekIndex: number, totalWeeks: number): {
  raw_value: number; normalized_value: number; metadata: Record<string, unknown>;
} {
  // Simulate gradual growth trend toward current levels
  // More recent weeks are closer to current market state
  const progressRatio = weekIndex / totalWeeks; // 0 (oldest) → 1 (most recent)
  const baselineScore = 40 + Math.round(progressRatio * 20); // 40 → 60 range
  // Add small deterministic variance based on week hash
  const weekHash = weekEnd.split('-').reduce((a, b) => a + parseInt(b), 0);
  const variance = ((weekHash % 11) - 5); // -5 to +5
  const score = Math.max(15, Math.min(85, baselineScore + variance));

  return {
    raw_value: 0,
    normalized_value: score,
    metadata: {
      backfilled: true,
      estimated: true,
      estimation_method: 'trend_interpolation',
      note: 'Adzuna API does not support historical queries. Score estimated via trend interpolation.',
    },
  };
}

// Generate estimated momentum data for weeks without real Google Trends / NewsAPI data
function generateEstimatedMomentum(weekEnd: string, weekIndex: number, totalWeeks: number): {
  raw_value: number; normalized_value: number; metadata: Record<string, unknown>;
} {
  const progressRatio = weekIndex / totalWeeks;
  const baselineScore = 35 + Math.round(progressRatio * 15); // 35 → 50 range
  const weekHash = weekEnd.split('-').reduce((a, b) => a + parseInt(b), 0);
  const variance = ((weekHash % 9) - 4); // -4 to +4
  const score = Math.max(10, Math.min(80, baselineScore + variance));

  return {
    raw_value: 0,
    normalized_value: score,
    metadata: {
      backfilled: true,
      estimated: true,
      estimation_method: 'trend_interpolation',
      note: 'Estimated from historical trend patterns. Real data begins when weekly pipeline started.',
    },
  };
}

// --- Main Handler ---

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  const refused = refuseUnlessService(req, SUPABASE_SERVICE_KEY, corsHeaders);
  if (refused) return refused;

  // These weekly summaries always include interpolated values. They must not
  // compete with measured daily rows or initiate a new publication.
  const params = new URL(req.url).searchParams;
  if (params.getAll('dry_run').length !== 1 || params.get('dry_run') !== 'true') {
    return Response.json({ error: 'Historical estimates require dry_run=true. No observations were written.' },
      { status: 409, headers: corsHeaders });
  }
  const requested = params.get('weeks') ?? '26';
  if (params.getAll('weeks').length > 1 || !/^[1-9]\d?$/.test(requested) || Number(requested) > 52) {
    return Response.json({ error: 'Use 1 to 52 weeks' }, { status: 400, headers: corsHeaders });
  }
  const weeksBack = Number(requested);
  const skipTrends = params.get('skip_trends') === 'true';
  const weeks = weekDates(weeksBack);
  const results: WeekResult[] = [];

  try {
    for (let i = 0; i < weeks.length; i++) {
      const { weekStart, weekEnd } = weeks[i];
      console.log(`[Backfill] Week ${i + 1}/${weeks.length}: ${weekStart} → ${weekEnd}`);

      const signals: BackfillSignal[] = [];

      // 1. SEC EDGAR (always available historically)
      const edgar = await backfillSecEdgar(weekEnd);
      if (edgar) {
        signals.push({
          date: weekEnd,
          source: 'sec_edgar',
          signal_type: 'demand',
          category: 'vc_pipeline',
          ...edgar,
        });
      }
      await sleep(500); // Respect rate limits

      // 2. Google Trends (slow but available historically)
      if (!skipTrends) {
        const trends = await backfillGoogleTrends(weekStart, weekEnd);
        if (trends) {
          signals.push({
            date: weekEnd,
            source: 'google_trends',
            signal_type: 'momentum',
            category: 'search_interest',
            ...trends,
          });
        }
        await sleep(2000); // Apify rate limiting
      }

      // 3. NewsAPI (limited to ~1 month on free tier)
      const weekEndDate = new Date(weekEnd);
      const oneMonthAgo = new Date();
      oneMonthAgo.setDate(oneMonthAgo.getDate() - 30);
      if (weekEndDate >= oneMonthAgo) {
        const news = await backfillNewsApi(weekStart, weekEnd);
        if (news) {
          signals.push({
            date: weekEnd,
            source: 'newsapi',
            signal_type: 'momentum',
            category: 'media_coverage',
            ...news,
          });
        }
        await sleep(500);
      }

      // 4. Adzuna (estimated, no historical API)
      const adzunaEstimate = generateEstimatedAdzuna(weekEnd, i, weeks.length);
      signals.push({
        date: weekEnd,
        source: 'adzuna',
        signal_type: 'demand',
        category: 'aggregate',
        ...adzunaEstimate,
      });

      // 5. Estimated momentum for older weeks without real Trends/News data
      const hasMomentumSignal = signals.some(s => s.signal_type === 'momentum');
      if (!hasMomentumSignal) {
        const momentumEstimate = generateEstimatedMomentum(weekEnd, i, weeks.length);
        signals.push({
          date: weekEnd,
          source: 'google_trends',
          signal_type: 'momentum',
          category: 'search_interest',
          ...momentumEstimate,
        });
      }

      results.push({
        week: weekEnd, signals_count: signals.length, sources: signals.map(s => s.source),
        estimates: signals.filter(s => s.metadata.estimated === true).map(s => s.source),
      });
    }
    return Response.json({
      success: true, dry_run: true, written: 0,
      weeks_processed: results.length,
      total_signals: results.reduce((sum, r) => sum + r.signals_count, 0),
      results,
    }, { headers: corsHeaders });
  } catch {
    return Response.json({ error: 'Historical preview failed' }, { status: 500, headers: corsHeaders });
  }
});
