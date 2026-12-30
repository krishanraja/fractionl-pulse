import { publishedReading } from './published.ts';
import { METHOD_V2_EFFECTIVE, methodFor, validVotes } from './fwi-method.ts';
import { flaggedObservation, fraction, indexValue, validBand } from './reading.ts';

export interface SeamRecord { id: string; effective: string; link_offset: number; link_window: { first: string; last: string; n: number }; computed_at: string }

export const label = (score: number) =>
  score >= 75 ? 'Surging' : score >= 60 ? 'Growing' : score >= 45 ? 'Stable' : score >= 30 ? 'Cooling' : 'Contracting';

// Return the committed row even if another request won the date between
// our read and the atomic write. Never mix a new band with the original score.
export function storedResult(record: Record<string, unknown>, day: string, kept: boolean, dryRun = false) {
  // Historical v2 simulations predate the link and can never be committed.
  // A normal run, including a replay, must meet the same evidence contract
  // as a public read even if the transport and the database returned success.
  if (day >= METHOD_V2_EFFECTIVE ? !publishedReading(record) : !dryRun) {
    throw new Error('Cannot verify the dated publication receipt');
  }
  const md = record.metadata as { method?: SeamRecord; band?: unknown; votes?: unknown; official_supply_via?: unknown; official_supply_error?: unknown } | null;
  if (!md || flaggedObservation(record) || md.method?.id !== methodFor(day).id || record.date !== day || !fraction(record.confidence) ||
      !indexValue(record.overall_score) || !validBand(record.overall_score, md.band) ||
      !Array.isArray(md.votes) || !validVotes(md.votes, day, 'stored') || !md.votes.some(v => !v.carried)) {
    throw new Error('Cannot verify the dated publication receipt');
  }
  return {
    success: true, dry_run: dryRun, kept, date: day, method: md.method.id,
    overall_score: record.overall_score, band: { low: md.band.low, high: md.band.high }, label: label(record.overall_score),
    demand_score: record.demand_score, supply_score: record.supply_score, momentum_score: record.momentum_score,
    confidence: record.confidence, link_offset: md.method.link_offset, link_window: md.method.link_window,
    votes: md.votes, official_supply_via: md.official_supply_via, official_supply_error: md.official_supply_error ?? null,
  };
}

// Check the response against an independent read of the committed day.
// JSONB may reorder object properties, so compare typed fields directly.
export function samePublication(reply: unknown, saved: ReturnType<typeof storedResult>): boolean {
  const value = reply as Partial<typeof saved>;
  return value?.date === saved.date && value.method === saved.method &&
    value.dry_run === false && value.kept === saved.kept &&
    value.overall_score === saved.overall_score && value.confidence === saved.confidence &&
    value.demand_score === saved.demand_score && value.momentum_score === saved.momentum_score &&
    value.supply_score === saved.supply_score && value.band?.low === saved.band.low && value.band.high === saved.band.high &&
    value.link_offset === saved.link_offset && value.link_window?.n === saved.link_window.n &&
    value.link_window.first === saved.link_window.first && value.link_window.last === saved.link_window.last &&
    validVotes(value.votes, saved.date, 'stored') && value.votes?.length === saved.votes.length &&
    saved.votes.every(v => value.votes!.some(r => r.source === v.source && r.pillar === v.pillar &&
      r.value === v.value && r.as_of === v.as_of && r.carried === v.carried));
}
