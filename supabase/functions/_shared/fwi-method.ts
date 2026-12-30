// FWI method v2, effective 2026-10-26. Pure functions, no I/O, so the same
// arithmetic runs in calculate-fwi, in node:test and in scripts/seam-impact.mjs.
//
// Rulings (Krish, 2026-10-23), docs/CITABILITY.md "Rulings":
//   1. Nine inputs that never moved leave the composite (RETIRED_AT_V2).
//   2. One vote per source; a missing source holds its last vote up to 7 days.
//   3. Supply = two official monthly series + the LinkedIn proxy on a 14-day median.
//   4. Chain-linked at the seam with a fixed additive offset measured over the
//      28 published days before it; every surface shows a whole number + band.
// Days before METHOD_V2_EFFECTIVE are never recomputed with this method.

import { validJobCount } from './job-search.ts';
import { calendarDay, flaggedObservation, indexValue } from './reading.ts';

export const METHOD_V2_EFFECTIVE = '2026-10-26';
export const METHOD_V2_ID = 'fwi-v2-2026-10-26';

// Method v3 (Ruling, Krish, 2026-12-30), docs/DATA_QUALITY_STRATEGY.md section 7:
//   1. LinkedIn profiles score on a log scale that tops out at 1,000,000, not
//      10,000. Every role had scored 100 every day since late November.
//   2. A role missing from LinkedIn or Adzuna keeps its own last answer for up
//      to 7 days, so the vote no longer moves because a role failed to answer.
// Its link is measured over the 28 published days before the seam, which do not
// all exist until 10 January. While V3_LINK is null, v3 is off and every date
// keeps v2. To switch it on: node scripts/seam-v3.mjs, then paste its record.
export interface MethodLink {
  id: string; effective: string; link_offset: number;
  link_window: { n: number; first: string; last: string };
}
export const METHOD_V3_EFFECTIVE = '2027-01-11';
export const METHOD_V3_ID = 'fwi-v3-2027-01-11';
export const V3_LINK: MethodLink | null = null;
export const V2_LINK: MethodLink = {
  id: METHOD_V2_ID, effective: METHOD_V2_EFFECTIVE, link_offset: -9.5,
  link_window: { n: 28, first: '2026-09-28', last: '2026-10-25' },
};
// In date order. A reading must carry the record of the method for its date.
export const METHODS: MethodLink[] = V3_LINK ? [V2_LINK, V3_LINK] : [V2_LINK];
export const methodFor = (day: string): MethodLink => METHODS.filter(m => m.effective <= day).pop() ?? V2_LINK;
export const methodId = (day: string) => day < METHOD_V2_EFFECTIVE ? 'fwi-v1' : methodFor(day).id;

export const PILLAR_WEIGHTS = { demand: 0.5, supply: 0.2, culture: 0.3 } as const;
export type Pillar = keyof typeof PILLAR_WEIGHTS;

// serpapi_trends joined the list later the same day: the audit gate added in
// this change found its normalized vote fixed at the normalizer floor of 5 since
// 2026-08-14 (raw 2.6 to 5.3). Ruling (Krish, 2026-10-23): retire it at the same seam.
export const RETIRED_AT_V2 = [
  'brave_news', 'brave_web', 'reddit', 'brave_talent',
  'guardian', 'mediastack', 'podchaser', 'gofractional', 'serpapi_trends',
] as const;

// The composite inputs from the seam, and the pillar each one votes in. A source
// not listed here never enters the composite, whatever its signal_type says.
export const V2_SOURCES: Record<string, Pillar> = {
  adzuna: 'demand',
  serpapi_jobs: 'demand',
  sec_edgar: 'demand',
  serpapi_linkedin: 'supply',
  census_bfs_pbs: 'supply',
  bls_incorporated: 'supply',
  newsapi: 'culture',
  // Folded into the seam the same day (Ruling, Krish, 2026-10-23), each having
  // passed the trial lane's gate (docs/CITABILITY.md): corrected or rescored
  // versions collected by collect-trials, under their trial ids so their
  // backfilled history stays attached.
  trial_hn_wide: 'culture',        // replaces hn
  trial_wikipedia: 'culture',      // replaces wikipedia_pageviews
  trial_trends: 'culture',         // Google Trends rescored on its own history
};

// Completeness weights from the seam. The nine retired inputs leave; the two
// official supply series take the retired supply sources' share, so supply
// keeps 0.17 of the denominator. Context inputs still count, as in v1. The
// promoted trial inputs take the weights of what they replaced, and Trends its
// v1 weight back (Ruling, Krish, 2026-10-23).
export const COMPLETENESS_WEIGHTS_V2: Record<string, number> = {
  adzuna: 0.12, serpapi_jobs: 0.07, sec_edgar: 0.09,
  serpapi_linkedin: 0.06, census_bfs_pbs: 0.06, bls_incorporated: 0.05,
  newsapi: 0.04, trial_hn_wide: 0.01, trial_wikipedia: 0.06, trial_trends: 0.05,
  bls: 0.04, fred: 0.01, census_acs: 0.01, openalex: 0.02,
};

export function coverageFor(arrived: string[]): number {
  const weights = COMPLETENESS_WEIGHTS_V2;
  const total = Object.values(weights).reduce((s, w) => s + w, 0);
  const got = [...new Set(arrived)].reduce((s, src) => s + (Object.prototype.hasOwnProperty.call(weights, src) ? weights[src] : 0), 0);
  return Math.round((got / total) * 100) / 100;
}

// Inputs that leave the composite at the seam because a corrected version
// replaces them (not retired as uninformative; see RETIRED_AT_V2).
export const REPLACED_AT_V2 = ['hn', 'wikipedia_pageviews'] as const;

export const CARRY_FORWARD_DAYS = 7;
export const MEDIAN_VOTE_SOURCES: Record<string, number> = { serpapi_linkedin: 14 };
export const LINK_WINDOW_DAYS = 28;
// The roles v3 holds, and the days of rows a vote can rest on: a 14-day median
// whose oldest day can hold a role from 6 days before it.
export const HELD_ROLES: Record<string, string[]> = {
  adzuna: ['cfo', 'cmo', 'cto', 'coo', 'cro', 'ceo'],
  serpapi_linkedin: ['cfo', 'cmo', 'cto', 'coo'],
};
export const EVIDENCE_DAYS = 14 + CARRY_FORWARD_DAYS - 1;
export const profileScore = (count: number) => Math.min(100, Math.round(Math.log10(count + 1) / 6 * 100));
export const BOOTSTRAP_DRAWS = 500;

export interface SignalRow {
  date: string;
  source: string;
  category: string;
  signal_type?: string;
  metadata?: Record<string, unknown> | null;
  raw_value: number | null;
  normalized_value: number | null;
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const DAY = 86400000;
export const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

// One value per source per day: the mean of its rows that day. Role rows win
// over an 'aggregate' row the same source also writes, so the aggregate is not
// counted on top of the roles it summarises. An empty reading from a count
// proxy (raw <= 0) carries no information and is dropped, as in v1; this does
// not apply to a series whose raw value is a change and can be negative.
export const EMPTY_MEANS_MISSING = ['serpapi_linkedin'];

// A source gets one observation per UTC date and category. An exact
// duplicate adds no weight. Conflicting copies cannot be ordered safely.
export function distinctObservations(rows: SignalRow[]): SignalRow[] {
  const seen = new Map<string, SignalRow | null>();
  const unreliableTotals = new Set<string>();
  for (const row of rows) {
    if (!row || flaggedObservation(row) || typeof row.source !== 'string' ||
        typeof row.category !== 'string' || !row.category.trim()) continue;
    const key = JSON.stringify([row.date, row.source, row.category]);
    const prior = seen.get(key);
    if (row.source === 'serpapi_jobs' && row.date >= METHOD_V2_EFFECTIVE &&
        !validJobCount(row.category, row.raw_value)) {
      // This day's aggregate may contain the same invalid count. It
      // cannot rescue an otherwise unsupported day. Keep sound peers.
      unreliableTotals.add(row.date);
      seen.set(key, null);
    } else if (prior === undefined) seen.set(key, row);
    else if (!prior || prior.raw_value !== row.raw_value || prior.normalized_value !== row.normalized_value) {
      seen.set(key, null);
    }
  }
  return [...seen.values()].filter((row): row is SignalRow => row !== null &&
    !(row.source === 'serpapi_jobs' && row.category === 'aggregate' && unreliableTotals.has(row.date)));
}

export function dailySourceValue(rows: SignalRow[], method = METHOD_V2_ID): Record<string, number> {
  const v3 = method === METHOD_V3_ID;
  const by: Record<string, { roles: number[]; agg: number[] }> = {};
  for (const r of distinctObservations(rows)) {
    if (!Object.prototype.hasOwnProperty.call(V2_SOURCES, r.source)) continue;
    if (!Number.isFinite(r.raw_value)) continue;
    if (EMPTY_MEANS_MISSING.includes(r.source) && (r.raw_value == null || !Number.isFinite(r.raw_value) || r.raw_value <= 0)) continue;
    let v = r.normalized_value;
    if (v == null || !Number.isFinite(v) || v < 0 || v > 100) continue;
    if (v3 && HELD_ROLES[r.source] && !HELD_ROLES[r.source].includes(r.category)) continue;
    if (v3 && r.source === 'serpapi_linkedin') v = profileScore(r.raw_value!);
    const b = (by[r.source] ||= { roles: [], agg: [] });
    (r.category === 'aggregate' ? b.agg : b.roles).push(v);
  }
  const out: Record<string, number> = {};
  for (const [src, b] of Object.entries(by)) {
    const vals = b.roles.length ? b.roles : b.agg;
    if (vals.length) out[src] = mean(vals);
  }
  return out;
}

export interface SourceVote { source: string; pillar: Pillar; value: number; asOf: string; carried: boolean }

// Internal score metadata carries snake_case dates, the public contract
// uses asOf. Both must respect the same inclusion and hold windows.
export function validVotes(votes: unknown, day: string, format: 'api' | 'stored'): boolean {
  if (!calendarDay(day) || !Array.isArray(votes) || !votes.length) return false;
  const seen = new Set<string>();
  for (const vote of votes) {
    if (!vote || flaggedObservation(vote) || typeof vote.source !== 'string' || !Object.prototype.hasOwnProperty.call(V2_SOURCES, vote.source) ||
        seen.has(vote.source) || V2_SOURCES[vote.source] !== vote.pillar || !indexValue(vote.value) ||
        !Number.isInteger(vote.value * 10)) return false;
    const asOf = format === 'api' ? vote.asOf : vote.as_of;
    if (!calendarDay(asOf) || asOf > day || vote.carried !== (asOf !== day) ||
        asOf <= addDays(day, -(MEDIAN_VOTE_SOURCES[vote.source] ?? CARRY_FORWARD_DAYS))) return false;
    seen.add(vote.source);
  }
  return true;
}

// v3: each role's newest value in the 7 days ending on `date`.
export function roleHold(date: string, source: string, byDay: Record<string, SignalRow[]>) {
  const roles: Array<{ role: string; value: number; asOf: string }> = [];
  for (const role of HELD_ROLES[source]) {
    for (let i = 0; i < CARRY_FORWARD_DAYS; i++) {
      const asOf = addDays(date, -i);
      const rows = (byDay[asOf] ?? []).filter(r => r.source === source && r.category === role);
      const value = dailySourceValue(rows, METHOD_V3_ID)[source];
      if (value !== undefined) { roles.push({ role, value, asOf }); break; }
    }
  }
  return roles;
}

// Votes for `date`, from rows covering at least the EVIDENCE_DAYS ending on it.
export function votesFor(date: string, rows: SignalRow[], method = methodFor(date).id): SourceVote[] {
  const byDay: Record<string, SignalRow[]> = {};
  for (const r of rows) if (calendarDay(r.date) && r.date <= date) (byDay[r.date] ||= []).push(r);
  const daily: Record<string, Record<string, number>> = {};
  for (const [d, rs] of Object.entries(byDay)) daily[d] = dailySourceValue(rs, method);
  const votes: SourceVote[] = [];
  for (const [source, pillar] of Object.entries(V2_SOURCES)) {
    const window = MEDIAN_VOTE_SOURCES[source];
    const held = method === METHOD_V3_ID && HELD_ROLES[source];
    if (held && !window) {
      const roles = roleHold(date, source, byDay);
      if (roles.length) {
        const asOf = roles.map(r => r.asOf).sort().pop()!;
        votes.push({ source, pillar, value: mean(roles.map(r => r.value)), asOf, carried: asOf !== date });
      }
      continue;
    }
    if (window) {
      const vals: number[] = []; let last: string | null = null;
      for (let i = 0; i < window; i++) {
        const d = addDays(date, -i); const v = daily[d]?.[source];
        // A day counts only when at least one role answered on it.
        if (v !== undefined) { vals.push(held ? mean(roleHold(d, source, byDay).map(r => r.value)) : v); last ||= d; }
      }
      if (vals.length) votes.push({ source, pillar, value: median(vals), asOf: last!, carried: last !== date });
      continue;
    }
    for (let i = 0; i < CARRY_FORWARD_DAYS; i++) {
      const d = addDays(date, -i); const v = daily[d]?.[source];
      if (v !== undefined) { votes.push({ source, pillar, value: v, asOf: d, carried: i > 0 }); break; }
    }
  }
  return votes;
}

// The published as-of date is a per-source cutoff. Ignore any later
// repairs, but require the actual cited date and value. Keep the median
// window anchored to the reading day, even if the latest profile is older.
export function unsupportedVotes(day: string, votes: SourceVote[], rows: SignalRow[]): string[] {
  if (!validVotes(votes, day, 'api')) return ['unverifiable'];
  const last = new Map(votes.map(v => [v.source, v.asOf]));
  const eligible = rows.filter(row => row && row.date <= (last.get(row.source) ?? ''));
  const observed = new Map(votesFor(day, eligible).map(v => [v.source, v]));
  return votes.flatMap(v => {
    const measured = observed.get(v.source);
    return measured && measured.asOf === v.asOf && Math.round(measured.value * 10) / 10 === v.value
      ? [] : [v.source];
  });
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export interface Composite {
  raw: number;                       // unlinked composite, 0.1 precision
  pillars: Record<Pillar, number | null>;
  weights: Record<Pillar, number>;   // effective weights (supply redistributed if absent)
}

export function compositeFromVotes(votes: SourceVote[]): Composite {
  const byPillar: Record<Pillar, number[]> = { demand: [], supply: [], culture: [] };
  for (const v of votes) byPillar[v.pillar].push(v.value);
  const pillars = {
    demand: byPillar.demand.length ? r1(mean(byPillar.demand)) : null,
    supply: byPillar.supply.length ? r1(mean(byPillar.supply)) : null,
    culture: byPillar.culture.length ? r1(mean(byPillar.culture)) : null,
  };
  const present = (Object.keys(PILLAR_WEIGHTS) as Pillar[]).filter((p) => pillars[p] != null);
  const total = present.reduce((s, p) => s + PILLAR_WEIGHTS[p], 0);
  const weights = { demand: 0, supply: 0, culture: 0 } as Record<Pillar, number>;
  for (const p of present) weights[p] = PILLAR_WEIGHTS[p] / total;
  const raw = r1(present.reduce((s, p) => s + (pillars[p] as number) * weights[p], 0));
  return { raw, pillars, weights };
}

// The chain link: mean of (published - v2 raw) over the window. Additive and
// fixed once measured, so v2 differences carry through unscaled.
export function linkOffset(published: Record<string, number>, v2raw: Record<string, number>): { offset: number; n: number } {
  const gaps = Object.keys(published).filter((d) => d in v2raw).map((d) => published[d] - v2raw[d]);
  return { offset: gaps.length ? r1(mean(gaps)) : 0, n: gaps.length };
}

// Deterministic PRNG so a band never moves when nothing moved.
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Band: interquartile range of the linked composite when each pillar's votes
// are resampled with replacement. It says how much the reading depends on which
// sources voted; it is not a confidence interval on the market.
export function band(votes: SourceVote[], offset: number, date: string, draws = BOOTSTRAP_DRAWS): { low: number; high: number } {
  const rand = mulberry32(Number(date.replace(/-/g, '')));
  const byPillar: Record<Pillar, SourceVote[]> = { demand: [], supply: [], culture: [] };
  for (const v of votes) byPillar[v.pillar].push(v);
  const out: number[] = [];
  for (let i = 0; i < draws; i++) {
    const sample: SourceVote[] = [];
    for (const vs of Object.values(byPillar)) for (let k = 0; k < vs.length; k++) sample.push(vs[Math.floor(rand() * vs.length)]);
    out.push(compositeFromVotes(sample).raw + offset);
  }
  out.sort((a, b) => a - b);
  return { low: Math.round(out[Math.floor(0.25 * draws)]), high: Math.round(out[Math.floor(0.75 * draws)]) };
}

// Same three-calendar-month limit as the citability release check.
export function currentRelease(period: string, day: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !calendarDay(day)) return false;
  const [y, m] = period.split('-').map(Number);
  const [year, month] = day.split('-').map(Number);
  const lag = (year - y) * 12 + month - m;
  return lag >= 1 && lag <= 3;
}

// Use the periods eligible on this date in the supplied release. Historical
// files can change, even after a period became eligible.
export function officialMonths(series: Array<{ period: string; value: number }>, date: string, releaseDay: number) {
  const known = series
    .filter((p) => {
      const [y, m] = p.period.split('-').map(Number);
      const rel = new Date(Date.UTC(y, m, releaseDay)).toISOString().slice(0, 10); // month m is 1-based: Date.UTC month m = next month
      return rel <= date && Number.isFinite(p.value);
    })
    .sort((a, b) => a.period.localeCompare(b.period));
  if (known.length < 13 || !currentRelease(known.at(-1)!.period, date) ||
      new Set(known.map(p => p.period)).size !== known.length) return [];
  return known.slice(-37);
}

// Score the latest month against up to 36 earlier observations.
export function officialScore(
  series: Array<{ period: string; value: number }>, date: string, releaseDay: number,
): { score: number; period: string; value: number; z: number } | null {
  const known = officialMonths(series, date, releaseDay);
  if (!known.length) return null;
  const latest = known.at(-1)!;
  const trail = known.slice(0, -1).map((p) => p.value);
  const m = mean(trail);
  const sd = Math.sqrt(mean(trail.map((x) => (x - m) ** 2)));
  if (!sd) return null;
  const z = (latest.value - m) / sd;
  return { score: Math.max(0, Math.min(100, Math.round(50 + 10 * z))), period: latest.period, value: latest.value, z: Math.round(z * 100) / 100 };
}

// Year-over-year percentage change, for a series published unadjusted
// (seasonality in a level would read as supply moving with the calendar).
export function yoy(series: Array<{ period: string; value: number }>): Array<{ period: string; value: number }> {
  const by = Object.fromEntries(series.map((p) => [p.period, p.value]));
  return series.flatMap((p) => {
    const [y, m] = p.period.split('-');
    const prev = by[`${Number(y) - 1}-${m}`];
    return prev ? [{ period: p.period, value: ((p.value - prev) / prev) * 100 }] : [];
  });
}

export const formatReading = (overall: number, b?: { low: number; high: number } | null) =>
  b ? `${Math.round(overall)} (${b.low} to ${b.high})` : `${Math.round(overall)}`;
