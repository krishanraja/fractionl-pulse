import { addDays, METHOD_V2_EFFECTIVE, PILLAR_WEIGHTS, V2_SOURCES } from '../../supabase/functions/_shared/fwi-method.ts';
import { archiveReading, change, comparableDay, publishedReading, type ArchiveRow } from '../../supabase/functions/_shared/published.ts';
import { calendarDay, fraction } from '../../supabase/functions/_shared/reading.ts';
import { interpretationBasis } from '../../supabase/functions/_shared/interpretation.ts';
import type { FWIData } from './types.ts';

// Null means the latest publication. An invalid pin is kept distinct so
// that a mistyped link can never silently resolve to a different reading.
export function requestedDay(params: URLSearchParams, now = new Date()): string | null {
  const dates = params.getAll('week');
  if (!dates.length) return null;
  const day = dates[0];
  return dates.length === 1 && calendarDay(day) && day <= now.toISOString().slice(0, 10) ? day : '';
}

export function dashboardReading(rows: unknown, now = new Date(), target: string | null = null): FWIData | null {
  // The database returns newest first. Never silently replace a rejected
  // headline with the next good row and present that as a successful refresh.
  if (!Array.isArray(rows)) return null;
  const pinned = target !== null;
  const row = rows[0];
  if (pinned ? !archiveReading(row, now) || row.date !== target : !publishedReading(row, now)) return null;
  const latest: ArchiveRow = row;
  const archivedEstimate = latest.metadata?.data_quality?.supply === 'simulated_estimate';
  const byDate = new Map<string, unknown>();
  for (const row of rows) {
    const day = row?.date;
    if (!calendarDay(day)) continue;
    if (day > latest.date) return null;
    byDate.set(day, byDate.has(day) ? null : row);
  }
  if (!byDate.get(latest.date)) return null;
  const cutoff = addDays(latest.date, -30);
  const prior = byDate.get(cutoff);
  const previous = !archivedEstimate && latest.momentum_score !== null && comparableDay(
    { ...latest, momentum_score: latest.momentum_score }, prior, now,
  ) ? prior : null;
  const comparable = previous && (previous.date >= METHOD_V2_EFFECTIVE) === (latest.date >= METHOD_V2_EFFECTIVE)
    ? previous : null;
  const recent = Array.from({ length: 7 }, (_, i) => addDays(latest.date, i - 6));
  const measured = recent.flatMap(day => {
    const row = byDate.get(day);
    return row === latest || publishedReading(row, now) ? [row as ArchiveRow] : [];
  });
  const metadata = latest.metadata;
  const weights = latest.weights;
  const weightKnown = weights && fraction(weights.demand) && fraction(weights.supply) &&
    fraction(weights.culture) && Math.abs(weights.demand + weights.supply + weights.culture - 1) < 1e-6;
  const votes = latest.date >= METHOD_V2_EFFECTIVE ? metadata!.votes! : null;
  return {
    asOf: latest.date,
    pinned,
    archiveSupply: latest.date < METHOD_V2_EFFECTIVE ? metadata?.data_quality?.supply : undefined,
    basis: pinned || latest.momentum_score === null ? null :
      interpretationBasis({ ...latest, momentum_score: latest.momentum_score }, previous),
    weights: weightKnown ? weights : PILLAR_WEIGHTS,
    weightKnown: Boolean(weightKnown),
    receipt: votes ? {
      possible: Object.keys(V2_SOURCES).length,
      count: votes.length,
      link: metadata!.method!.link_offset,
      votes: votes.map(v => ({ source: v.source, date: v.as_of, carried: v.carried })),
    } : null,
    days: measured.map(r => ({
      date: r.date,
      overall: r.overall_score,
      range: r.metadata?.band ? { low: r.metadata.band.low, high: r.metadata.band.high } : null,
      coverage: r.confidence,
      votes: r.date >= METHOD_V2_EFFECTIVE && Array.isArray(r.metadata?.votes)
        ? r.metadata!.votes!.map(v => ({ source: v.source, pillar: v.pillar, value: v.value, date: v.as_of, carried: v.carried }))
        : [],
    })),
    monthly: {
      dates: measured.map(r => r.date),
      months: measured.map(r => r.date.slice(0, 7)),
      confidence: measured.map(r => r.confidence),
      overall: measured.map(r => r.overall_score),
      demand: measured.map(r => r.demand_score),
      supply: measured.map(r => r.supply_score),
      culture: measured.map(r => r.momentum_score),
    },
    today: {
      overall: latest.overall_score,
      range: metadata?.band ? { low: metadata.band.low, high: metadata.band.high } : null,
      delta30d: change(latest.overall_score, previous?.overall_score),
      comparedWith: previous ? { date: previous.date, overall: previous.overall_score } : null,
      demand: { score: latest.demand_score, delta30d: change(latest.demand_score, comparable?.demand_score) },
      culture: { score: latest.momentum_score, delta30d: change(latest.momentum_score, comparable?.momentum_score) },
      supply: { score: latest.supply_score, delta30d: change(latest.supply_score, comparable?.supply_score) },
    },
    movers: [],
  };
}

// Keep one slot per calendar day, including unavailable or invalid readings.
// A fixed minimum spread makes a one-point move feel small even on quiet weeks.
export function chartWeek(data: FWIData) {
  const { overall, dates } = data.monthly;
  const floor = Math.min(...overall);
  const ceiling = Math.max(...overall);
  const span = Math.min(100, Math.max(20, ceiling - floor + 4));
  const low = Math.max(0, Math.min(100 - span, (floor + ceiling - span) / 2));
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(data.asOf, i - 6);
    const value = overall[dates.indexOf(date)] ?? null;
    return {
      date, value, x: (i + 0.5) * 100 / 7,
      y: value === null ? null : 95 - (value - low) * 90 / span,
    };
  });
}
