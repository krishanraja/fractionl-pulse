import { COMPLETENESS_WEIGHTS_V2, V2_SOURCES } from './fwi-method.ts';
import { instant, isDueReading, publicationDay, verifiedTime } from './reading.ts';

export const TRACKED = Object.keys(COMPLETENESS_WEIGHTS_V2);
export const VOTERS = Object.keys(V2_SOURCES);
export type SourceCheck = {
  source: string;
  status: string;
  last_checked: string | null;
  last_success: string | null;
};
export type SourceState = 'healthy' | 'failed' | 'degraded' | 'late' | 'unknown' | 'missing' | 'conflict';

// A usable receipt must describe a real success no later than the check.
// The run may be degraded if it only obtained part of the expected data.
export function verifiedDelivery(row: { last_checked?: unknown; last_success?: unknown }, day: string, now = new Date()) {
  const checked = instant(row.last_checked), success = instant(row.last_success);
  return checked !== null && success !== null && success <= checked &&
    verifiedTime(row.last_checked, day, now) && verifiedTime(row.last_success, day, now);
}

function state(rows: SourceCheck[], day: string, now: Date): SourceState {
  if (!rows.length) return 'missing';
  if (rows.length > 1) return 'conflict';
  const r = rows[0], checked = instant(r.last_checked), success = instant(r.last_success);
  if (checked === null || checked > now.getTime() || (success !== null && success > checked)) return 'unknown';
  if (['failed', 'error', 'down'].includes(r.status)) return 'failed';
  if (['degraded', 'stale'].includes(r.status)) return 'degraded';
  if (r.status !== 'healthy' || success === null) return 'unknown';
  if (!verifiedDelivery(r, day, now)) return 'late';
  return 'healthy';
}

export function sourceChecks(input: SourceCheck[], readingDay?: string | null, now = new Date()) {
  // A fresh early publication already needs today's receipts. An overdue
  // headline cannot lower the bar for a source to count as healthy.
  const day = readingDay && isDueReading(readingDay, now) ? readingDay : publicationDay(now);
  return TRACKED.map(source => {
    const rows = input.filter(r => r?.source === source);
    const checked = rows.length === 1 ? instant(rows[0].last_checked) : null;
    const success = rows.length === 1 ? instant(rows[0].last_success) : null;
    const validCheck = checked !== null && checked <= now.getTime();
    return {
      source,
      pillar: VOTERS.includes(source) ? V2_SOURCES[source] : 'context' as const,
      status: state(rows, day, now),
      checked: validCheck ? new Date(checked).toISOString() : null,
      success: validCheck && success !== null && success <= checked ? new Date(success).toISOString() : null,
    };
  });
}
