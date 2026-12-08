// The typed source registry: one entry per input either pipeline writes, saying
// what it is a measurement of. Pulse pipeline repair plan of 2026-12-08, section B.
//
// Membership (which pillar a source votes in) is not restated here: it is read
// from V2_SOURCES, RETIRED_AT_V2 and REPLACED_AT_V2 in fwi-method.ts and from
// TRIALS in trials.ts, so the method stays the one home of that fact. What this
// adds is what nothing else records: the cadence a reader should expect, when
// emptiness is normal rather than a failure, and the metric's unit and
// definition, which the export (pulse-export) and the audit receipts carry.
//
// bls_incorporated, inspected 2026-12-08: the raw value is the year-over-year
// percentage change in the BLS CPS incorporated self-employed level (FRED
// LNU02048984, not seasonally adjusted), so it is negative in a falling month and
// is exempt from the "empty supply" drop in ingest-signals (OFFICIAL_SUPPLY). It is
// monthly: between releases the same period is carried forward, which is not a
// stale input. Its unit is pct_yoy, not a count.

import { REPLACED_AT_V2, RETIRED_AT_V2, V2_SOURCES } from './fwi-method.ts';
import { PROMOTED, TRIAL_SOURCES } from './trials.ts';

export type Pipeline = 'fwi' | 'content_radar';
export type Cadence = 'daily' | 'weekly' | 'monthly';
export type Membership = 'composite' | 'trial' | 'retired' | 'replaced' | 'radar' | 'context';

export interface Metric {
  /** Unit of raw_value. normalized_value is always index_0_100. */
  unit: string;
  /** What raw_value counts or measures, in one line. */
  definition: string;
  /** How the value is obtained: a slug a downstream store can key on. */
  method: string;
  /** Can raw_value be negative or zero and still be a reading? */
  signed?: boolean;
  /** A count that can equal the request depth is a cap, not a level (see depthReceipt). */
  depthCapped?: boolean;
}

export interface SourceEntry {
  source: string;
  pipeline: Pipeline;
  cadence: Cadence;
  /** Days without a new reading before a reader should call it stale. */
  staleAfterDays: number;
  /** Why an empty day is normal, when it is. Absent means empty is a failure. */
  expectedEmpty?: string;
  metric: Metric;
}

const FWI: SourceEntry[] = [
  { source: 'adzuna', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 2,
    metric: { unit: 'job_postings', definition: 'Adzuna US postings matching six fractional executive role searches', method: 'adzuna-search-count' } },
  { source: 'serpapi_jobs', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 2,
    metric: { unit: 'job_listings', definition: 'Google Jobs listings returned per role search at the recorded depth (DataForSEO)', method: 'dataforseo-google-jobs', depthCapped: true } },
  { source: 'sec_edgar', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 2,
    metric: { unit: 'filings', definition: 'SEC Form D filings matching technology terms in the trailing 90 days', method: 'sec-efts-form-d-90d' } },
  { source: 'serpapi_linkedin', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 2,
    metric: { unit: 'profiles_estimated', definition: 'Google estimated result total for site:linkedin.com/in fractional role searches (not a count of returned items)', method: 'dataforseo-organic-estimate' } },
  { source: 'census_bfs_pbs', pipeline: 'fwi', cadence: 'monthly', staleAfterDays: 45,
    expectedEmpty: 'monthly release; the latest published period is carried between releases',
    metric: { unit: 'business_applications', definition: 'Census BFS business applications, NAICS 54, seasonally adjusted', method: 'census-bfs-naics54-sa' } },
  { source: 'bls_incorporated', pipeline: 'fwi', cadence: 'monthly', staleAfterDays: 45,
    expectedEmpty: 'monthly release; the latest published period is carried between releases',
    metric: { unit: 'pct_yoy', definition: 'Year-over-year % change in BLS CPS incorporated self-employed level (FRED LNU02048984, NSA)', method: 'bls-cps-incorporated-yoy', signed: true } },
  { source: 'newsapi', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 2,
    metric: { unit: 'articles', definition: 'NewsAPI articles matching fractional executive terms', method: 'newsapi-everything-count' } },
  { source: 'trial_hn_wide', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 2,
    metric: { unit: 'stories_and_comments', definition: 'Hacker News stories and comments matching fractional phrases over the 30 days ending each date', method: 'hn-algolia-30d' } },
  { source: 'trial_wikipedia', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 3,
    metric: { unit: 'pageviews_per_day', definition: 'Mean daily Wikipedia pageviews over 7 days for interim and fractional executive pages', method: 'wikimedia-pageviews-7d' } },
  { source: 'trial_trends', pipeline: 'fwi', cadence: 'daily', staleAfterDays: 2,
    metric: { unit: 'search_interest', definition: 'Google Trends interest for fractional terms, scored against its own trailing 28 days', method: 'dataforseo-trends-z28', signed: true } },
];

// The radar's sources are weekly document harvests, not measurements.
const RADAR: SourceEntry[] = [
  'serpapi_related', 'serpapi_paa', 'google_autocomplete', 'newsapi', 'mediastack', 'guardian',
  'brave_news', 'brave_web', 'reddit', 'hn', 'ats_boards', 'youtube', 'marketplace',
].map((source) => ({
  source, pipeline: 'content_radar' as const, cadence: 'weekly' as const, staleAfterDays: 8,
  metric: { unit: 'documents', definition: 'documents harvested for the weekly Content Radar', method: 'content-radar-harvest' },
}));

export const SOURCE_REGISTRY: readonly SourceEntry[] = [...FWI, ...RADAR];

export function entryFor(pipeline: Pipeline, source: string): SourceEntry | undefined {
  return SOURCE_REGISTRY.find((e) => e.pipeline === pipeline && e.source === source);
}

/** Where an index source stands in the method today. */
export function membership(source: string): Membership {
  if (source in V2_SOURCES) return 'composite';
  if ((RETIRED_AT_V2 as readonly string[]).includes(source)) return 'retired';
  if ((REPLACED_AT_V2 as readonly string[]).includes(source)) return 'replaced';
  if (PROMOTED.includes(source) || TRIAL_SOURCES.includes(source) || source.startsWith('trial_')) return 'trial';
  return 'context';
}

/** Every composite input has a registry entry; the test enforces it. */
export function unregisteredCompositeInputs(): string[] {
  return Object.keys(V2_SOURCES).filter((s) => !entryFor('fwi', s));
}
