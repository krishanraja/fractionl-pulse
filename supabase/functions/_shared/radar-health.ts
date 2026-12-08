// Content Radar source health, and who owns each data_source_health row.
//
// data_source_health is keyed by source alone, and two pipelines write it. The
// weekly Content Radar harvest (Monday 06:50 UTC, after the 06:00 index ingest)
// used to upsert every source that produced a document with
// pipeline = 'content_radar', on conflict source. For a source the index also
// collects (newsapi, a composite input since the seam), that took the index's
// row over each Monday: it moved out of every `pipeline = fwi` read, and its
// status and last_success were replaced by the radar's, which can hide a
// failed index collection for the rest of the day. Migration 017 already ruled
// that the index is the stricter owner of a shared row; this module enforces it.
//
// It also records the radar's own failures. A radar source that produced no
// document used to be left as it was, so a source that stopped delivering kept
// reading "healthy" (serpapi_related: last success 2026-11-09, still healthy on
// 2026-12-08). Now it is written as failed with the reason, and last_success is
// left out so the prior genuine success and the staleness clock survive.
//
// A forward migration keying the table by (pipeline, source) is the longer fix
// (Pulse pipeline repair plan of 2026-12-08, section B); until then a row has
// exactly one owner, and the radar never writes one it does not own.

import { V2_SOURCES } from './fwi-method.ts';

// The radar's sources, in the order the harvest reports them.
export const RADAR_SOURCES = [
  'serpapi_related', 'serpapi_paa', 'google_autocomplete', 'newsapi', 'mediastack', 'guardian',
  'brave_news', 'brave_web', 'reddit', 'hn', 'ats_boards', 'youtube', 'marketplace',
] as const;

export interface HealthRowOwner { source: string; pipeline: string | null }

export interface RadarHealthInput {
  sources: readonly string[];
  // Documents produced this run, per source.
  produced: Record<string, number>;
  // Sources the operator switched off (SKIP_CONTENT_SOURCES).
  skipped: readonly string[];
  // Per-source diagnostics from the collectors, used as the failure reason.
  diag: Record<string, string>;
  // The current rows for these sources, as read before writing.
  existing: readonly HealthRowOwner[];
  // The sources the index owns regardless of what the table holds today.
  indexOwned?: readonly string[];
  now: string;
}

export interface RadarHealthPlan {
  healthy: Array<Record<string, unknown>>;
  failed: Array<Record<string, unknown>>;
  idle: Array<Record<string, unknown>>;
  // Rows the radar left alone because another pipeline owns them.
  notOwned: Array<{ source: string; owner: string; produced: number }>;
}

export function radarHealthPlan(input: RadarHealthInput): RadarHealthPlan {
  const indexOwned = new Set(input.indexOwned ?? Object.keys(V2_SOURCES));
  const ownerOf = new Map(input.existing.map((r) => [r.source, r.pipeline || 'fwi']));
  const plan: RadarHealthPlan = { healthy: [], failed: [], idle: [], notOwned: [] };
  for (const source of input.sources) {
    const produced = input.produced[source] || 0;
    const owner = indexOwned.has(source) ? 'fwi' : (ownerOf.get(source) ?? 'content_radar');
    if (owner !== 'content_radar') { plan.notOwned.push({ source, owner, produced }); continue; }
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
  | { outcome: 'generated' | 'cached'; detail: Record<string, unknown> }
  | { outcome: 'failed'; reason: string; detail: Record<string, unknown> };

export function readGeneration(httpStatus: number | null, body: unknown, transportError?: string): RadarGeneration {
  if (transportError) return { outcome: 'failed', reason: transportError, detail: {} };
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (httpStatus === null || httpStatus < 200 || httpStatus >= 300) {
    return { outcome: 'failed', reason: String(b.error || `HTTP ${httpStatus}`), detail: b };
  }
  if (b.ok !== true) return { outcome: 'failed', reason: String(b.error || 'generation did not report ok'), detail: b };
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
