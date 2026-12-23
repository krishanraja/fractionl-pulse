// A monthly file can be revised after publication. Keep just the dated
// measurements that produced this vote, including the prior-year levels
// for each BLS percentage. No copy of an entire upstream response.
import { officialMonths, officialScore, yoy, type SignalRow } from './fwi-method.ts';
import { RELEASE_DAY, type Point } from './official-supply.ts';
import { calendarDay } from './reading.ts';

type Source = keyof typeof RELEASE_DAY;
type Snapshot = {
  version: 1;
  source: Source;
  levels: [string, number][];
  z: number;
};
export const MONTHLY_FIELDS = 'period:metadata->>period,official_record:metadata->official_record';

const valid = (p: Point) => typeof p?.period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p.period) &&
  Number.isFinite(p.value) && p.value >= 0;

export function monthlyRecord(source: Source, points: Point[], day: string) {
  if (!calendarDay(day) || !Object.hasOwn(RELEASE_DAY, source) || !points.every(valid) ||
      new Set(points.map(p => p.period)).size !== points.length) return null;
  const census = source === 'census_bfs_pbs';
  const data = census ? points : yoy(points);
  const eligible = officialMonths(data, day, RELEASE_DAY[source]);
  const scored = officialScore(eligible, day, RELEASE_DAY[source]);
  if (!scored) return null;

  const used = new Set<string>();
  for (const { period } of eligible) {
    used.add(period);
    if (!census) used.add(String(Number(period.slice(0, 4)) - 1) + period.slice(4));
  }
  const levels = points.filter(p => used.has(p.period)).sort((a, b) => a.period.localeCompare(b.period));
  const record: Snapshot = {
    version: 1, source, levels: levels.map(p => [p.period, p.value]), z: scored.z,
  };
  return {
    score: scored.score, raw: census ? scored.value : Math.round(scored.value * 100) / 100,
    period: scored.period, record,
  };
}

type Observed = Pick<SignalRow, 'source' | 'date' | 'normalized_value' | 'raw_value' | 'metadata'> &
  { period?: unknown; official_record?: unknown };

// Earlier collectors recorded only the period, value and score. Continue
// checking those against the available release separately. Never construct
// an original series from a later file or accept a malformed snapshot.
export function matchesMonthlyRecord(row: Observed, required = false): boolean {
  if (!Object.hasOwn(RELEASE_DAY, row.source)) return true;
  const value = row.official_record ?? row.metadata?.official_record;
  if (value == null) return !required;
  const record = value as Partial<Snapshot>;
  if (record.version !== 1 || record.source !== row.source || !Array.isArray(record.levels) ||
      record.levels.length > 74 || !record.levels.every(p => Array.isArray(p) && p.length === 2)) return false;
  const points = record.levels.map(([period, value]) => ({ period, value }));
  const result = monthlyRecord(record.source, points, row.date);
  return !!result && result.raw === row.raw_value && result.score === row.normalized_value &&
    result.period === (row.period ?? row.metadata?.period) && result.record.z === record.z &&
    result.record.levels.length === points.length &&
    result.record.levels.every(([period], i) => period === points[i].period);
}
