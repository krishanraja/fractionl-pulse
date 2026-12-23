// What the 08:00 backstop still has to collect.
//
// The 06:00 run counts as done once it stores any row, so the backstop skipped
// every day from 2026-11-24 while single inputs were missing: SEC EDGAR on 2, 9
// and 17 December, Google Trends on 30 November, 5 and 14 December. Each was a
// day the citability score lost and a second try might have saved.
//
// An input the anomaly guard held was collected, so it is never asked for
// again: a second request would be shopping for a reading that passes.
import { V2_SOURCES } from './fwi-method.ts';

/** The only caller that repairs. A retry seconds after 06:00 would meet the same outage. */
export const BACKSTOP_CALLER = 'pg_cron_backstop';

// Scored inputs that collect-trials owns, at 05:40.
const COLLECTED_ELSEWHERE = ['trial_wikipedia', 'trial_hn_wide'];
// trial_trends is worked out from the raw Trends reading; the raw row is what
// shows whether the provider was read.
const RAW_ROW: Record<string, string> = { trial_trends: 'trial_trends_raw' };

export interface StoredRow { source: string; metadata?: { source?: unknown } | null }

/** The scored inputs this day's run asked for and stored nothing for. */
export function missingInputs(rowsToday: StoredRow[]): string[] {
  const got = new Set<string>();
  for (const r of rowsToday) got.add(r.source === 'guard_held' ? String(r.metadata?.source ?? '') : r.source);
  return Object.keys(V2_SOURCES)
    .filter((s) => !COLLECTED_ELSEWHERE.includes(s))
    .filter((s) => !got.has(s) && !got.has(RAW_ROW[s] ?? s));
}

/** The scored input a collected row belongs to. */
export const scoredSource = (source: string): string => (source === 'trial_trends_raw' ? 'trial_trends' : source);

/**
 * Whether a run may write the day's score. A reading is public the moment it is
 * stored: the API serves it at once and the site is rebuilt at 06:40. So a day
 * that already has a score keeps it, and an input the backstop collects at
 * 08:00 counts only towards later days (the seven-day hold and the trailing
 * windows). ?force=true is a person's deliberate recalculation.
 *
 * `scored` is null when the stored score could not be read. A first run then
 * calculates, or the day would have no reading; a run that knows an earlier run
 * finished does not, because it would be guessing with a published number.
 */
export function mayWriteScore(o: { force: boolean; scored: boolean | null; earlierRunFinished: boolean }): boolean {
  if (o.force) return true;
  if (o.scored === null) return !o.earlierRunFinished;
  return !o.scored;
}
