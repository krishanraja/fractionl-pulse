import { fetchOfficialSeries, RELEASE_DAY } from '../supabase/functions/_shared/official-supply.ts';
import { officialScore, yoy } from '../supabase/functions/_shared/fwi-method.ts';
import { flaggedObservation } from '../supabase/functions/_shared/reading.ts';
import { matchesMonthlyRecord } from '../supabase/functions/_shared/monthly-record.ts';
import { MONTHLY } from './observations.mjs';

// Retry each source independently. A refusal is a lack of evidence, not
// evidence of a different value. Never write revised figures to the archive.
async function load(source) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { points } = await fetchOfficialSeries(source);
      const series = source === 'bls_incorporated' ? yoy(points) : points;
      if (!series.length) throw new Error('empty release record');
      return [source, { series }];
    } catch (e) {
      if (attempt === 3) return [source, { error: e.message }];
      await new Promise(resolve => setTimeout(resolve, attempt * 20000));
    }
  }
}

export async function releaseRecords() {
  return Object.fromEntries(await Promise.all(MONTHLY.map(load)));
}

// Prefer the actual stored calculation for a carried input. For older
// observations without it, compare the original day with the available
// series and flag any discrepancy for review. Never rewrite the vote.
export function releaseChecks(reading, rows, records) {
  const votes = Array.isArray(reading?.contributors) ? reading.contributors : [];
  const results = [];
  for (const source of MONTHLY) {
    const vote = votes.find(v => v?.source === source && v.scored !== false);
    if (!vote) continue;
    const day = vote.asOf;
    const stored = Array.isArray(rows) ? rows.filter(r => r?.source === source && r.date === day) : [];
    const row = stored[0];
    if (vote.carried && stored.length === 1 && !flaggedObservation(row) &&
        row.normalized_value === vote.value && matchesMonthlyRecord(row, true)) continue;
    const series = records[source]?.series;
    const release = series && officialScore(series, day, RELEASE_DAY[source]);
    const raw = source === 'bls_incorporated' && release ? Math.round(release.value * 100) / 100 : release?.value;
    const issue = stored.length !== 1 || flaggedObservation(row) || !Number.isFinite(row.raw_value) ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.period) ? 'missing or ambiguous stored release' :
      !release ? 'release unavailable' :
      release.period !== row.period ? 'period changed' :
      raw !== row.raw_value ? 'raw value changed' :
      release.score !== vote.value || row.normalized_value !== release.score ? 'vote differs from release' : null;
    results.push({ day, source, issue });
  }
  return results;
}
