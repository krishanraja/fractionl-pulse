// One contract for a stored reading shown to a person or served as data.
// The public checker uses the same reconstruction with API-shaped votes.
import {
  addDays, band, compositeFromVotes, coverageFor, LINK_WINDOW_DAYS, METHOD_V2_EFFECTIVE,
  METHOD_V2_ID, validVotes, V2_SOURCES, type SourceVote, type Pillar,
} from './fwi-method.ts';
import { calendarDay, flaggedObservation, fraction, indexValue, validBand } from './reading.ts';
import type { SeamRecord } from './calculation.ts';

type Method = Omit<SeamRecord, 'computed_at'> & { computed_at?: string };
type Bounds = { low: number; high: number };
type StoredVote = Omit<SourceVote, 'asOf'> & { as_of: string };
type Weights = Record<Pillar, number>;
type Levels = Record<Pillar, number | null>;
export interface PublishedRow {
  date: string;
  overall_score: number;
  demand_score: number;
  momentum_score: number;
  supply_score: number | null;
  confidence: number;
  weights?: Weights;
  metadata?: {
    method?: Method;
    band?: Bounds;
    votes?: StoredVote[];
    sources?: string[];
    has_supply_data?: boolean;
    data_quality?: {
      carried_votes?: string[];
      supply?: 'measured' | 'unmeasured' | 'simulated_estimate';
      culture?: 'measured' | 'unmeasured';
      supply_simulation_tag?: string;
      demand_signal_count?: number;
      supply_signal_count?: number;
      culture_signal_count?: number;
      cleanup?: string;
      culture_cleanup?: string;
      original_weights?: Weights;
      original_supply_score?: number;
      original_overall_score?: number;
      original_momentum_score?: number;
      overall_before_culture_cleanup?: number;
    };
  };
}

// Fixed on 26 October 2026. A replotted series can still reproduce a band
// and a total, so checking only the numeric shape cannot prove continuity.
export function linkedMethod(value: unknown): value is Method {
  const m = value as Method | undefined, w = m?.link_window;
  return m?.id === METHOD_V2_ID && m.effective === METHOD_V2_EFFECTIVE &&
    m.link_offset === -9.5 && w?.n === LINK_WINDOW_DAYS &&
    w.first === '2026-09-28' && w.last === '2026-10-25' &&
    !flaggedObservation(m) && !flaggedObservation(w);
}

// The vote values were stored to one decimal place. The published components
// and band used unrounded votes, so allow a half-point boundary to move.
export function matchesComposite(
  day: string, method: Method, votes: SourceVote[], overall: number, bounds: Bounds, levels: Levels, weights: Weights,
): boolean {
  if (!linkedMethod(method) || day < method.effective || !validBand(overall, bounds) ||
      !validVotes(votes, day, 'api') || !votes.some(v => !v.carried)) return false;
  const c = compositeFromVotes(votes);
  if (c.pillars.demand === null || c.pillars.culture === null) return false;
  for (const key of Object.keys(c.pillars) as Pillar[]) {
    const printed = levels[key], expected = c.pillars[key];
    if (!fraction(weights?.[key]) || Math.abs(weights[key] - c.weights[key]) > 1e-6) return false;
    if (expected === null ? printed !== null :
        !indexValue(printed) || !Number.isInteger(printed) || Math.abs(printed - expected) > 0.6 + 1e-9) return false;
  }
  if (Math.abs(c.raw + method.link_offset - overall) > 0.65) return false;
  const expected = band(votes, method.link_offset, day);
  return Math.abs(expected.low - bounds.low) <= 1 && Math.abs(expected.high - bounds.high) <= 1;
}

// Restated historical observations may include simulated supply or an
// unmeasured culture pillar. Preserve them only with their quality labels.
export type ArchiveRow = Omit<PublishedRow, 'momentum_score'> & { momentum_score: number | null };

function consistentQuality(row: ArchiveRow, history: boolean) {
  const q = row.metadata?.data_quality;
  if (q == null) return true;
  if (typeof q !== 'object' || Array.isArray(q) || flaggedObservation(q)) return false;
  if (q.supply_simulation_tag != null && q.supply !== 'simulated_estimate') return false;
  if (q.supply === 'simulated_estimate') {
    if (!history || row.date >= METHOD_V2_EFFECTIVE || !indexValue(row.supply_score)) return false;
  } else if (q.supply !== undefined &&
      q.supply !== (row.supply_score === null ? 'unmeasured' : 'measured')) return false;
  return q.culture === undefined || q.culture === (row.momentum_score === null ? 'unmeasured' : 'measured');
}

export function archiveReading(value: unknown, now = new Date()): value is ArchiveRow {
  const row = value as ArchiveRow | null;
  if (!row || !calendarDay(row.date)) return false;
  if (row.date >= METHOD_V2_EFFECTIVE) return publishedReading(row, now);
  return !flaggedObservation(row) && row.date <= now.toISOString().slice(0, 10) &&
    indexValue(row.overall_score) && indexValue(row.demand_score) && fraction(row.confidence) &&
    (row.supply_score === null || indexValue(row.supply_score)) &&
    (row.momentum_score === null || indexValue(row.momentum_score)) && consistentQuality(row, true) &&
    !row.metadata?.band && (!row.metadata?.method || row.metadata.method.id === 'fwi-v1');
}

export function publishedReading(value: unknown, now = new Date()): value is PublishedRow {
  const r = value as PublishedRow | null;
  if (!r || flaggedObservation(r) || !consistentQuality(r, false) || !calendarDay(r.date) || r.date > now.toISOString().slice(0, 10) ||
      !indexValue(r.overall_score) || !indexValue(r.demand_score) || !indexValue(r.momentum_score) ||
      !(r.supply_score === null || indexValue(r.supply_score)) || !fraction(r.confidence)) return false;
  const md = r.metadata;
  // Earlier readings have no link, archived votes or band. They remain
  // historical data, never a reason to relax the requirements after the seam.
  if (r.date < METHOD_V2_EFFECTIVE) return !md?.band && (!md?.method || md.method.id === 'fwi-v1');
  if (!linkedMethod(md?.method) || !md.band || !r.weights || !Array.isArray(md.votes) ||
      !validVotes(md.votes, r.date, 'stored') || !Array.isArray(md.sources) ||
      !md.sources.every(s => typeof s === 'string')) return false;
  const votes = md.votes.map(({ as_of, ...v }) => ({ ...v, asOf: as_of }));
  // Official inputs during the first days of v2 are present in the votes
  // even when the raw sources list was incomplete. Only context comes from it.
  const arrived = votes.filter(v => !v.carried).map(v => v.source);
  const context = md.sources.filter(s => !Object.prototype.hasOwnProperty.call(V2_SOURCES, s));
  if (r.confidence !== coverageFor([...arrived, ...context])) return false;
  if (md.has_supply_data !== undefined && md.has_supply_data !== (r.supply_score !== null)) return false;
  for (const pillar of ['demand', 'supply', 'culture'] as const) {
    const count = md.data_quality?.[`${pillar}_signal_count`];
    if (count !== undefined && count !== votes.filter(v => v.pillar === pillar).length) return false;
  }
  const held = md.data_quality?.carried_votes;
  const carried = votes.filter(v => v.carried);
  if (!Array.isArray(held) || held.length !== carried.length || !carried.every(v => held.includes(v.source))) return false;
  return matchesComposite(r.date, md.method, votes, r.overall_score, md.band, {
    demand: r.demand_score, supply: r.supply_score, culture: r.momentum_score,
  }, r.weights);
}

// Never substitute a neighbouring date or compare across a changed link.
// The fixed v2 seam links earlier composite levels. Component definitions
// changed at the seam, so the client omits cross-method pillar deltas.
export function comparableDay(latest: PublishedRow, previous: unknown, now = new Date()): previous is PublishedRow {
  return comparableAt(latest, previous, addDays(latest.date, -30), now);
}

export function comparableAt(latest: PublishedRow, previous: unknown, date: string, now = new Date()): previous is PublishedRow {
  if (!publishedReading(previous, now) || previous.date !== date || date >= latest.date) return false;
  if (previous.date < METHOD_V2_EFFECTIVE) return true;
  const a = latest.metadata?.method, b = previous.metadata?.method;
  return !!a && !!b && a.link_offset === b.link_offset &&
    a.link_window.first === b.link_window.first && a.link_window.last === b.link_window.last && a.link_window.n === b.link_window.n;
}

export function change(current: number | null, previous?: number | null): number | null {
  if (!indexValue(current) || !indexValue(previous)) return null;
  const value = Math.round((current - previous) * 10) / 10;
  return value === 0 ? 0 : value;
}
