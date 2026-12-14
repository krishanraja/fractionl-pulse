// Content Radar source health.
//
// data_source_health is keyed by (pipeline, source) from migration 024. Before
// that it was keyed by source alone and two pipelines wrote it: the weekly
// Content Radar harvest (Monday 06:50 UTC, after the 06:00 index ingest) took
// over the index's newsapi row each Monday, moving it out of every
// `pipeline = fwi` read and hiding a failed index collection for the day.
// Now each pipeline writes only its own rows, so the radar records every one of
// its sources under pipeline = 'content_radar', newsapi included, and the
// index's row is never touched.
//
// It also records the radar's own failures. A radar source that produced no
// document used to be left as it was, so a source that stopped delivering kept
// reading "healthy" (serpapi_related: last success 2026-11-09, still healthy on
// 2026-12-08). Now it is written as failed with the reason, and last_success is
// left out so the prior genuine success and the staleness clock survive.

// The radar's sources, in the order the harvest reports them.
export const RADAR_SOURCES = [
  'serpapi_related', 'serpapi_paa', 'google_autocomplete', 'newsapi', 'mediastack', 'guardian',
  'brave_news', 'brave_web', 'reddit', 'hn', 'ats_boards', 'youtube', 'marketplace',
] as const;

export interface RadarHealthInput {
  sources: readonly string[];
  // Documents produced this run, per source.
  produced: Record<string, number>;
  // Sources the operator switched off (SKIP_CONTENT_SOURCES).
  skipped: readonly string[];
  // Per-source diagnostics from the collectors, used as the failure reason.
  diag: Record<string, string>;
  now: string;
}

export interface RadarHealthPlan {
  healthy: Array<Record<string, unknown>>;
  failed: Array<Record<string, unknown>>;
  idle: Array<Record<string, unknown>>;
}

/** The conflict target every health writer uses from migration 024. */
export const HEALTH_CONFLICT = 'pipeline,source';

export function radarHealthPlan(input: RadarHealthInput): RadarHealthPlan {
  const plan: RadarHealthPlan = { healthy: [], failed: [], idle: [] };
  for (const source of input.sources) {
    const produced = input.produced[source] || 0;
    const base = { source, pipeline: 'content_radar', last_checked: input.now, updated_at: input.now };
    const provider = source === 'serpapi_related' || source === 'serpapi_paa' ? { provider: 'dataforseo' } : {};
    if (produced > 0) {
      plan.healthy.push({ ...base, last_success: input.now, status: 'healthy', error_count: 0,
        metadata: { last_error: null, outcome: 'delivered', docs: produced, ...provider } });
    } else if (input.skipped.includes(source)) {
      // Switched off on purpose: not a failure, and not a success either.
      plan.idle.push({ ...base, status: 'unknown', error_count: 0,
        metadata: { last_error: null, outcome: 'skipped', reason: 'listed in SKIP_CONTENT_SOURCES', ...provider } });
    } else {
      plan.failed.push({ ...base, status: 'failed', error_count: 1,
        metadata: { last_error: input.diag[source] || 'no document collected this week', outcome: 'empty', docs: 0, ...provider } });
    }
  }
  return plan;
}

// How the harvest reads the generation step's answer. HTTP 200 is not success:
// generate-content-radar answers 200 with ok:false when there are too few
// documents or the model returned nothing usable, and that week has no radar.
export type RadarGeneration =
  | { outcome: 'generated' | 'cached' | 'empty'; detail: Record<string, unknown> }
  | { outcome: 'failed'; reason: string; detail: Record<string, unknown> };

export function readGeneration(httpStatus: number | null, body: unknown, transportError?: string): RadarGeneration {
  if (transportError) return { outcome: 'failed', reason: transportError, detail: {} };
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (httpStatus === null || httpStatus < 200 || httpStatus >= 300) {
    return { outcome: 'failed', reason: String(b.error || `HTTP ${httpStatus}`), detail: b };
  }
  if (b.ok !== true) return { outcome: 'failed', reason: String(b.error || 'generation did not report ok'), detail: b };
  if(b.empty===true)return {outcome:'empty',detail:b};
  return { outcome: b.cached === true ? 'cached' : 'generated', detail: b };
}

// Freshness of the brief the content API serves. A brief past valid_until is
// still served (the last good week is useful) but says so.
export function briefFreshness(validUntil: string | null | undefined, now = new Date()): 'fresh' | 'stale' | 'unknown' {
  if (!validUntil) return 'unknown';
  const t = new Date(validUntil).getTime();
  if (!Number.isFinite(t)) return 'unknown';
  return t > now.getTime() ? 'fresh' : 'stale';
}
