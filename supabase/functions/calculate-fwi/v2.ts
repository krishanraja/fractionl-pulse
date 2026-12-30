// FWI methods v2 and v3 (methodFor picks by date), for target dates from
// METHOD_V2_EFFECTIVE (2026-10-26).
// Days before the seam are computed by index.ts exactly as before; this file
// never touches them. Method and rulings: ../_shared/fwi-method.ts and
// docs/CITABILITY.md "Rulings".
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  COMPLETENESS_WEIGHTS_V2, coverageFor, EVIDENCE_DAYS, HELD_ROLES, LINK_WINDOW_DAYS, METHOD_V2_EFFECTIVE,
  METHOD_V2_ID, METHOD_V3_ID, methodFor, PILLAR_WEIGHTS, RETIRED_AT_V2, roleHold,
  addDays, band, compositeFromVotes, linkOffset, officialScore, votesFor, yoy,
  dailySourceValue, distinctObservations, type SignalRow, V2_SOURCES,
} from '../_shared/fwi-method.ts';
import { MEASUREMENT_FLAGS, calendarDay, flaggedObservation, indexValue, validBand } from '../_shared/reading.ts';
import { signalWindow } from '../_shared/signal-window.ts';
import { linkedMethod } from '../_shared/published.ts';
import { label, storedResult, type SeamRecord } from '../_shared/calculation.ts';
import { RELEASE_DAY, fetchOfficialSupply } from '../_shared/official-supply.ts';

export { COMPLETENESS_WEIGHTS_V2 } from '../_shared/fwi-method.ts';

async function signalsBetween(supabase: SupabaseClient, from: string, to: string): Promise<SignalRow[]> {
  const rows = await signalWindow(supabase, { from, through: to });
  return distinctObservations(rows);
}

// Only the historical window for the once-only link can be reconstructed.
// From the seam onward, live votes must have passed the collector's anomaly
// and release checks. A second fetch here could turn a hold into a vote.
async function officialRows(stored: SignalRow[], from: string, to: string): Promise<{ rows: SignalRow[]; via: Record<string, string> | null; error?: string }> {
  const have = new Set(stored.filter(r => indexValue(r.normalized_value) && Number.isFinite(r.raw_value))
    .map(r => `${r.date}|${r.source}`));
  const held = stored.filter(r => r.source === 'guard_held');
  const missing = (d: string, src: string) => !have.has(`${d}|${src}`) &&
    !held.some(r => r.date === d && r.category.startsWith(src + '_'));
  if (from >= METHOD_V2_EFFECTIVE) return { rows: [], via: null };
  try {
    const off = await fetchOfficialSupply();
    const blsYoy = yoy(off.bls_incorporated);
    const rows: SignalRow[] = [];
    for (let d = from; d <= to && d < METHOD_V2_EFFECTIVE; d = addDays(d, 1)) {
      const c = officialScore(off.census_bfs_pbs, d, RELEASE_DAY.census_bfs_pbs);
      if (c && missing(d, 'census_bfs_pbs')) rows.push({ date: d, source: 'census_bfs_pbs', category: 'naics54_applications', raw_value: c.value, normalized_value: c.score });
      const b = officialScore(blsYoy, d, RELEASE_DAY.bls_incorporated);
      if (b && missing(d, 'bls_incorporated')) rows.push({ date: d, source: 'bls_incorporated', category: 'incorporated_self_employed_yoy', raw_value: b.value, normalized_value: b.score });
    }
    return { rows, via: off.via };
  } catch (e) {
    return { rows: [], via: null, error: (e as Error).message };
  }
}

// The link offset is measured once, on the first v2 run, over the 28 published
// days before the seam, and then read back from the seam day's row forever.
async function fixedLink(supabase: SupabaseClient): Promise<SeamRecord | null> {
  // The earliest v2 row holds the record: normally the seam day itself, or the
  // first day after it if the seam day's run failed.
  const { data: first, error } = await supabase.from('fwi_scores').select('metadata')
    .gte('date', METHOD_V2_EFFECTIVE).order('date').limit(1).maybeSingle();
  if (error) throw error;
  if (!first) return null;
  if (flaggedObservation(first)) throw new Error('Unmeasured method link');
  const existing = (first?.metadata as { method?: SeamRecord } | null)?.method;
  if (!linkedMethod(existing)) {
    throw new Error('Existing method link cannot be verified');
  }
  return existing;
}

async function seamRecord(supabase: SupabaseClient, rows: SignalRow[]): Promise<SeamRecord> {

  const { data: prior, error } = await supabase.from('fwi_scores').select(`date, overall_score, ${MEASUREMENT_FLAGS}`)
    .lt('date', METHOD_V2_EFFECTIVE).order('date', { ascending: false }).limit(LINK_WINDOW_DAYS);
  if (error) throw error;
  const published = Object.fromEntries((prior || []).filter(r => !flaggedObservation(r) && calendarDay(r.date) && indexValue(r.overall_score)).map(r => [r.date, r.overall_score]));
  const v2raw: Record<string, number> = {};
  for (const d of Object.keys(published)) {
    const votes = votesFor(d, rows);
    if (votes.length) v2raw[d] = compositeFromVotes(votes).raw;
  }
  const { offset, n } = linkOffset(published, v2raw);
  if (n < LINK_WINDOW_DAYS - 3) throw new Error(`seam link window has ${n} usable days, needs ${LINK_WINDOW_DAYS - 3}`);
  const days = Object.keys(published).sort();
  return { id: METHOD_V2_ID, effective: METHOD_V2_EFFECTIVE, link_offset: offset, link_window: { first: days[0], last: days.at(-1)!, n }, computed_at: new Date().toISOString() };
}

function heldRoles(date: string, rows: SignalRow[]) {
  const byDay = Object.groupBy(rows, r => r.date) as Record<string, SignalRow[]>;
  return Object.keys(HELD_ROLES).flatMap(source => roleHold(date, source, byDay)
    .filter(r => r.asOf !== date).map(r => ({ source, role: r.role, as_of: r.asOf })));
}

export async function calculateV2(supabase: SupabaseClient, targetDate: string, opts: { dryRun?: boolean; force?: boolean } = {}) {
  if (!opts.dryRun && !opts.force) {
    const { data, error } = await supabase.from('fwi_scores').select('*').eq('date', targetDate).maybeSingle();
    if (error) throw error;
    if (data) return { status: 200, body: storedResult(data, targetDate, true) };
  }
  const method = methodFor(targetDate);
  // v3 carries its measured link in the method module. v2 reads it back from
  // the first v2 row, or measures it once when no such row exists.
  const link: SeamRecord | null = method.id === METHOD_V2_ID ? await fixedLink(supabase)
    : { ...method, computed_at: new Date().toISOString() };
  const linkFrom = addDays(METHOD_V2_EFFECTIVE, -(LINK_WINDOW_DAYS + 3));
  const start = !link && linkFrom < targetDate ? linkFrom : targetDate;
  const from = addDays(start, -EVIDENCE_DAYS);
  const stored = await signalsBetween(supabase, from, targetDate);
  const todays = stored.filter((r) => r.date === targetDate);
  if (todays.length === 0) return { status: 404, body: { error: 'No signals found', date: targetDate, method: method.id } };
  if (!Object.keys(dailySourceValue(todays, method.id)).length) {
    return { status: 422, body: { error: 'No current measured source votes', date: targetDate, method: method.id } };
  }
  const official = link ? { rows: [], via: null, error: undefined } : await officialRows(stored, from, targetDate);
  const rows = [...stored, ...official.rows];

  const votes = votesFor(targetDate, rows);
  const seam = link ?? await seamRecord(supabase, rows);
  const c = compositeFromVotes(votes);
  // The storage contract admits unmeasured supply with redistributed
  // weight. Both of the other pillars are mandatory, including in preview.
  if (c.pillars.demand == null || c.pillars.culture == null) {
    return { status: 422, body: { error: 'Insufficient demand or culture evidence', date: targetDate, method: method.id } };
  }
  const linked = Math.round((c.raw + seam.link_offset) * 10) / 10;
  const overall = Math.round(linked);
  const b = band(votes, seam.link_offset, targetDate);
  if (!validBand(overall, b)) {
    return { status: 422, body: { error: 'Index or band outside the publication range', date: targetDate, method: method.id } };
  }
  const round = (x: number | null) => (x == null ? null : Math.round(x));

  const arrived = [...new Set([
    ...votes.filter(v => !v.carried).map(v => v.source),
    ...todays.filter(r => !Object.hasOwn(V2_SOURCES, r.source) && Object.hasOwn(COMPLETENESS_WEIGHTS_V2, r.source) &&
      indexValue(r.normalized_value) && Number.isFinite(r.raw_value)).map(r => r.source),
  ])];
  const confidence = coverageFor(arrived);
  const count = (p: string) => votes.filter((v) => v.pillar === p).length;

  const record = {
    date: targetDate,
    overall_score: overall,
    demand_score: round(c.pillars.demand),
    supply_score: round(c.pillars.supply),
    momentum_score: round(c.pillars.culture),
    weights: c.weights,
    confidence,
    notes: `${label(overall)} - ${votes.length} source votes (method ${method.id})`,
    metadata: {
      method: seam,
      band: { low: b.low, high: b.high, method: 'interquartile range of 500 seeded draws resampling each pillar\'s source votes' },
      raw_composite: c.raw,
      linked_composite: linked,
      pillars_unrounded: c.pillars,
      display_weights: PILLAR_WEIGHTS,
      votes: votes.map((v) => ({ source: v.source, pillar: v.pillar, value: Math.round(v.value * 10) / 10, as_of: v.asOf, carried: v.carried })),
      sources: arrived,
      retired_at_seam: RETIRED_AT_V2,
      official_supply_via: official.via,
      official_supply_error: official.error ?? null,
      has_supply_data: c.pillars.supply != null,
      data_quality: {
        supply: c.pillars.supply != null ? 'measured' : 'unmeasured',
        demand_signal_count: count('demand'),
        supply_signal_count: count('supply'),
        culture_signal_count: count('culture'),
        carried_votes: votes.filter((v) => v.carried).map((v) => v.source),
        // v3 only: which roles stood on an earlier answer, and its date.
        ...(method.id === METHOD_V3_ID ? { held_roles: heldRoles(targetDate, rows) } : {}),
      },
    },
  };

  // Fail before touching storage if the candidate would be withheld by readers.
  const preview = storedResult(record, targetDate, false, true);
  if (opts.dryRun) return { status: 200, body: preview };

  const roleNames: Record<string, string> = { cfo: 'Fractional CFO', cmo: 'Fractional CMO', cto: 'Fractional CTO', coo: 'Fractional COO', cro: 'Fractional CRO', ceo: 'Interim CEO' };
  const roles = todays.filter(r => r.source === 'adzuna' && Object.hasOwn(roleNames, r.category) &&
    indexValue(r.normalized_value) && Number.isFinite(r.raw_value));
  const avg = roles.length ? roles.reduce((s, r) => s + Number(r.normalized_value), 0) / roles.length : 0;
  const movers = roles.map(r => ({
    skill: roleNames[r.category], signal_type: 'demand',
    change_pct: avg > 0 ? Math.round(((Number(r.normalized_value) - avg) / avg) * 100) : 0,
    note: `${r.raw_value} jobs · Adzuna role score versus the daily role mean`,
  })).sort((a, b2) => Math.abs(b2.change_pct) - Math.abs(a.change_pct)).slice(0, 5).map((m, i) => ({ ...m, rank: i + 1 }));

  const { data: receipt, error } = await supabase.rpc('publish_fwi_v2', {
    p_score: record, p_movers: movers, p_force: opts.force === true,
  });
  if (error) throw error;
  if (!receipt?.record || typeof receipt.kept !== 'boolean') throw new Error('Missing publication receipt');
  return { status: 200, body: storedResult(receipt.record, targetDate, receipt.kept) };
}
