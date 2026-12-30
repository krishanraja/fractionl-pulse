// Citability and publication must judge the same signals as calculate-fwi.
import { addDays, methodFor, V2_SOURCES, dailySourceValue } from '../supabase/functions/_shared/fwi-method.ts';
import { calendarDay, flaggedObservation, indexValue, validBand } from '../supabase/functions/_shared/reading.ts';

export const MONTHLY = ['census_bfs_pbs', 'bls_incorporated'];

export { validContributors } from '../supabase/functions/_shared/public-reading.ts';

export function historyGaps(history, date, seam) {
  const days = new Map();
  for (const row of history) {
    if (!calendarDay(row?.date) || flaggedObservation(row)) continue;
    const valid = row.date >= seam ? row.method === methodFor(row.date).id && validBand(row.overall, row.band) : indexValue(row.overall);
    // Two incompatible observations for one date are not one reliable reading.
    days.set(row.date, !days.has(row.date) && valid);
  }
  return Array.from({ length: 30 }, (_, i) => addDays(date, i - 29)).filter(day => !days.get(day));
}

export function dailyEvidence(rows, source, today) {
  const byDay = new Map();
  for (const row of rows) {
    if (row.source !== source || !calendarDay(row.date) || row.date > today) continue;
    if (!byDay.has(row.date)) byDay.set(row.date, []);
    byDay.get(row.date).push(row);
  }
  const values = new Map();
  for (const [day, batch] of byDay) {
    const value = dailySourceValue(batch, methodFor(today).id)[source];
    if (value !== undefined) values.set(day, value);
  }
  const missed = Array.from({ length: 30 }, (_, i) => addDays(today, i - 29)).filter(day => !values.has(day));
  const delivered = 30 - missed.length;
  const span = 28;
  const start = addDays(today, 1 - span);
  const inWindow = [...values].filter(([day]) => day >= start)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([day, value]) => [day, value.toFixed(1)]);
  const distinct = new Set(inWindow.map(([, value]) => value));
  const judgeable = inWindow.length >= 14 || [...values.keys()].some(day => day <= start);
  // Conditional diagnostic only. Continuing at the latest observed level
  // loses the last contrast when its date falls out of the calendar window.
  const latest = inWindow.at(-1)?.[1];
  const contrast = judgeable && inWindow.findLast(([, value]) => value !== latest);
  return {
    pillar: V2_SOURCES[source], delivered, pct: Math.round(delivered / 30 * 1000) / 10, missed,
    misses_left: Math.max(0, 3 - missed.length), movement_window_days: span, distinct_values: distinct.size,
    moved: distinct.size > 1, judgeable,
    movement_lost_if_flat_on: contrast ? addDays(contrast[0], span) : null,
    stored_days: inWindow.length, clear_on: missed.length > 3 ? addDays(missed.at(-4), 30) : null,
  };
}
