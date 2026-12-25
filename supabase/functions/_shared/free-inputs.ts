// The 05:40 collection and the 08:00 repair must use identical evidence.
// This module has no access to paid adapters, credentials or storage.
import { addDays } from './fwi-method.ts';
import { fetchWithRetry } from './fetch-retry.ts';
import { calendarDay } from './reading.ts';
import type { PromotedRow } from './promoted.ts';
import { HN_TRIAL_PHRASES, SCALE_FULL, WIKI_TRIAL_PAGES, latestCompleteWindow, logScale } from './trials.ts';

export const FREE_PROMOTED = ['trial_wikipedia', 'trial_hn_wide'] as const;
export type FreeInput = typeof FREE_PROMOTED[number];
const headers = { 'User-Agent': 'pulse-fwi/2.0 (+https://pulse.fractionl.ai/methodology; hello@krishraja.com)' };
const ymd = (d: string) => d.replaceAll('-', '');

// ---- trial_wikipedia: mean daily views over the 7 days ending each date
async function wikiDaily(from: string, to: string, signal: AbortSignal): Promise<Record<string, number>> {
  const byDate: Record<string, number> = {};
  for (const [i, page] of WIKI_TRIAL_PAGES.entries()) {
    const r = await fetchWithRetry(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${page}/daily/${ymd(from)}/${ymd(to)}`, { headers, signal });
    if (!r.ok) throw new Error(`Wikimedia ${page} -> HTTP ${r.status}`);
    const items = (await r.json()).items;
    if (!Array.isArray(items) || !items.length) throw new Error(`Missing pageviews for ${page}`);
    const readings = new Map<string, number>();
    for (const it of items) {
      if (typeof it?.timestamp !== 'string' || !/^\d{8}00$/.test(it.timestamp) || !Number.isSafeInteger(it.views) || it.views < 0) {
        throw new Error(`Invalid daily pageviews for ${page}`);
      }
      const d = `${it.timestamp.slice(0, 4)}-${it.timestamp.slice(4, 6)}-${it.timestamp.slice(6, 8)}`;
      if (!calendarDay(d) || readings.has(d)) throw new Error(`Invalid or duplicate date for ${page}`);
      if (d >= from && d <= to) readings.set(d, it.views);
    }
    // Wikimedia leaves out a day on which a page had no views, so a gap before
    // the page's newest reading is a measured zero. Days after it stay unknown:
    // one late page must never depress the total.
    const newest = [...readings.keys()].sort().at(-1);
    for (let d = from; newest && d <= newest; d = addDays(d, 1)) {
      if (i === 0) byDate[d] = readings.get(d) ?? 0;
      else if (d in byDate) byDate[d] += readings.get(d) ?? 0;
    }
    for (const d of Object.keys(byDate)) if (!newest || d > newest) delete byDate[d];
  }
  return byDate;
}

// ---- trial_hn_wide: stories + comments over the 30 days ending each date
async function hnCount(date: string, signal: AbortSignal): Promise<number> {
  const end = Math.floor(Date.parse(date + 'T23:59:59Z') / 1000), start = end - 30 * 86400;
  let total = 0;
  for (const phrase of HN_TRIAL_PHRASES) {
    const response = await fetchWithRetry(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(`"${phrase}"`)}&advancedSyntax=true&tags=(story,comment)&hitsPerPage=0&numericFilters=created_at_i>${start},created_at_i<=${end}`, { headers, signal }, 2);
    if (!response.ok) throw new Error(`Hacker News HTTP ${response.status}`);
    const j = await response.json() as { nbHits?: number };
    if (typeof j.nbHits !== 'number' || !Number.isSafeInteger(j.nbHits) || j.nbHits < 0) throw new Error('Invalid Hacker News count');
    total += j.nbHits;
    if (!Number.isSafeInteger(total)) throw new Error('Hacker News count exceeds supported range');
  }
  return total;
}

export async function freeMeasurements(source: FreeInput, dates: string[], backfilled = false): Promise<PromotedRow[]> {
  if (!FREE_PROMOTED.includes(source) || !dates.length || !dates.every(calendarDay)) throw new Error('Invalid collection dates');
  const rows: PromotedRow[] = [];
  const signal = AbortSignal.timeout(backfilled ? 95000 : 40000);
  if (source === 'trial_hn_wide') {
    for (const date of dates) {
      const count = await hnCount(date, signal);
      rows.push({ date, source, category: 'mentions_30d', signal_type: 'candidate', raw_value: count,
        normalized_value: logScale(count, SCALE_FULL[source]), metadata: { phrases: HN_TRIAL_PHRASES, backfilled } });
    }
    return rows;
  }
  // End D-1, D-2 or D-3. Historical backfills require the exact week.
  const daily = await wikiDaily(addDays(dates[0], backfilled ? -7 : -9), addDays(dates.at(-1)!, -1), signal);
  for (const date of dates) {
    const week = latestCompleteWindow(daily, addDays(date, -1), 7, backfilled ? 0 : 2);
    if (!week) continue;
    rows.push({ date, source, category: 'interim_fractional_pages', signal_type: 'candidate',
      raw_value: Math.round(week.sum / 7), normalized_value: logScale(week.sum / 7, SCALE_FULL[source]),
      metadata: { pages: WIKI_TRIAL_PAGES, missing_pages: [], window_end: week.end, backfilled } });
  }
  if (!rows.length && !backfilled) throw new Error('Wikimedia has no complete 7-day window ending in the last three days');
  return rows;
}
