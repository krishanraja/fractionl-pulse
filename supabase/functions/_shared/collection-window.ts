import { calendarDay } from './reading.ts';

// A live supplier response has no historical timestamp. Never spend the
// current day's calls on behalf of a different date, even on a forced run.
export function liveCollectionDay(params: URLSearchParams, today = new Date().toISOString().slice(0, 10)) {
  const requested = params.getAll('date');
  return !requested.length || (requested.length === 1 && requested[0] === today) ? today : null;
}

// A historical trial request has an *exclusive* end and uses dated sources
// only. Its caller checks the promotion boundary before contacting a supplier.
export function trialWindow(params: URLSearchParams, today = new Date().toISOString().slice(0, 10)) {
  const windows = params.getAll('backfill_days');
  const n = windows[0] ?? '0';
  if (windows.length > 1 || !/^(?:0|[1-9]\d?)$/.test(n) || Number(n) > 90) return null;
  if (n === '0') {
    const end = liveCollectionDay(params, today);
    return end ? { end, days: 0 } : null;
  }
  const ends = params.getAll('date');
  const end = ends[0] ?? today;
  if (ends.length > 1 || !calendarDay(end) || end > today || end < '0001-01-01') return null;
  return { end, days: Number(n) };
}
