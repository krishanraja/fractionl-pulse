// Read-only trial comparisons use the published votes on each day. A source
// name starting with trial_ does not tell us whether that source already votes.
import {
  CARRY_FORWARD_DAYS, METHOD_V2_EFFECTIVE, V2_SOURCES, addDays, compositeFromVotes,
} from '../supabase/functions/_shared/fwi-method.ts';
import { TRIAL_DEPTH, validJobCount } from '../supabase/functions/_shared/job-search.ts';
import { ROLES } from '../supabase/functions/_shared/role-windows.ts';
import { TRIALS, SCALE_FULL, logScale } from '../supabase/functions/_shared/trials.ts';
import { calendarDay, flaggedObservation, indexValue, isDueReading } from '../supabase/functions/_shared/reading.ts';
import { publishedReading } from '../supabase/functions/_shared/published.ts';

export const TRIAL_LOOKBACK = 70;
const categories = {
  trial_google_jobs: Object.keys(ROLES),
  trial_brave_news: ['distinct_sites_7d'],
  trial_brave_web: ['results_7d'],
  trial_reddit: ['results_30d'],
};
const average = a => a.reduce((s,x) => s + x, 0) / a.length;
const round = x => Math.round(x * 10) / 10;
function spread(xs) {
  const changes = xs.slice(1).map((x, i) => x - xs[i]);
  const mean = average(changes);
  return round(Math.sqrt(average(changes.map(x => (x - mean) ** 2))));
}

export function relevanceCheck(trial, reviews, day) {
  if (!trial.textMatch) return { pass:true, note:'No text match required' };
  const list = reviews.filter(r => r?.source === trial.source && calendarDay(r.date) && r.date <= day)
    .sort((a,b) => b.date.localeCompare(a.date));
  const row = list[0];
  if (!row || row.date === list[1]?.date) return { pass:false, note:'Needs one dated relevance review' };
  const { sampled, relevant, top_publisher_share: share } = row;
  if (!Number.isInteger(sampled) || sampled < 1 || sampled > 50 || !Number.isInteger(relevant) ||
      relevant < 0 || relevant > sampled || !(Number.isFinite(share) && share >= 0 && share <= 1)) {
    return { pass:false, note:'Invalid relevance evidence' };
  }
  const publisher = trial.singleSite || row.publisher_rule_met_by_design === true || share <= .5;
  const expires = addDays(row.date, 60);
  return {
    pass: Boolean(day <= expires && relevant / sampled >= .8 && publisher),
    note: `${relevant}/${sampled} relevant on ${row.date}. ${day > expires ? 'Expired' : 'Valid through'} ${expires}.` +
      (publisher ? '' : ' One publisher exceeds half the sample.'),
  };
}

function observation(row, trial) {
  if (row.signal_type !== 'candidate' || flaggedObservation(row) || !Number.isSafeInteger(row.raw_value) ||
      (trial.source === 'trial_google_jobs' && !validJobCount(row.category, row.raw_value, true)) ||
      row.raw_value < 0 || !indexValue(row.normalized_value) ||
      row.normalized_value !== logScale(row.raw_value, SCALE_FULL[trial.source])) return null;
  const flag = key => row[key] ?? row.metadata?.[key];
  const backfilled = flag('backfilled') ?? false;
  if (typeof backfilled !== 'boolean' || (backfilled && trial.backfill === 'none')) return null;
  const flags = ['at_cap','capped','truncated'].map(flag).filter(v => v != null);
  if (!flags.length || !flags.every(v => typeof v === 'boolean')) return null;
  const capped = flags.includes(true) || row.normalized_value === 100 ||
    (trial.source === 'trial_google_jobs' && row.raw_value === TRIAL_DEPTH);
  return { raw: row.raw_value, value: row.normalized_value, backfilled, capped };
}

export function trialSeries(trial, raw, day) {
  const fields = categories[trial.source];
  if (!fields || !TRIALS.some(t => t.source === trial.source) || Object.hasOwn(V2_SOURCES, trial.source)) {
    throw new Error('Expected a registered candidate outside the current index');
  }
  const since = addDays(day, -TRIAL_LOOKBACK);
  const recent = addDays(day, -27);
  const byDay = new Map();
  for (const row of raw) {
    if (row?.source !== trial.source || !calendarDay(row.date) || row.date < since || row.date > day ||
        !fields.includes(row.category)) continue;
    if (!byDay.has(row.date)) byDay.set(row.date, new Map());
    const batch = byDay.get(row.date), candidate = observation(row, trial);
    // A contradiction invalidates the role for this day, even if a third
    // copy agrees with one of the first two.
    if (!batch.has(row.category)) batch.set(row.category, candidate);
    else if (JSON.stringify(batch.get(row.category)) !== JSON.stringify(candidate)) batch.set(row.category, null);
  }
  const values = new Map();
  const moved = new Map(fields.map(k => [k, new Set()]));
  let atCap = 0, live = 0, recentDays = 0;
  for (const [date, batch] of byDay) {
    const rows = fields.map(f => batch.get(f));
    if (date >= recent) atCap += rows.filter(v => v?.capped).length;
    // Never attribute changed role mix to movement.
    if (!rows.every(Boolean)) continue;
    if (date >= recent) {
      for (const field of fields) moved.get(field).add(batch.get(field).value);
      recentDays++;
    }
    if (!rows.some(r => r.backfilled)) live++;
    values.set(date, average(rows.map(r => r.value)));
  }
  const frozen = fields.filter(k => moved.get(k).size < 2);
  return { values, live, recentDays, atCap, frozen, incomplete: byDay.size - values.size };
}

function weekly(values) {
  const series = new Map();
  for (const [date, value] of values) {
    const prior = values.get(addDays(date, -7));
    if (prior !== undefined) series.set(date, value - prior);
  }
  return series;
}
function pearson(a, b) {
  const dates = [...a.keys()].filter(date => b.has(date)).sort();
  const n = dates.length;
  if (n < 10) return { r:null, n, reason:'insufficient pairs' };
  const x = dates.map(d => a.get(d)), y = dates.map(d => b.get(d));
  if (new Set(x).size === 1 || new Set(y).size === 1) return { r:null, n, reason:'constant series' };
  const mx = average(x), my = average(y);
  let nu = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    nu += (x[i] - mx) * (y[i] - my);
    dx += (x[i] - mx) ** 2;
    dy += (y[i] - my) ** 2;
  }
  const r = nu / Math.sqrt(dx * dy);
  return Number.isFinite(r) ? { r, n } : { r:null, n, reason:'unmeasurable change' };
}

export function compareSeries(mine, peers, change = true) {
  const target = change ? weekly(mine) : mine;
  const all = Object.entries(peers).map(([against, series]) => ({
    against, ...pearson(target, change ? weekly(series) : series),
  }));
  const unavailable = all.filter(row => row.r === null);
  const worst = all.filter(row => row.r !== null).sort((a,b) => Math.abs(b.r) - Math.abs(a.r))[0];
  const pass = worst && Math.abs(worst.r) >= .8 ? false : !worst || unavailable.length ? null : true;
  return {
    pass, unavailable,
    max: worst ? { ...worst, r: Math.round(worst.r * 1000) / 1000 } : null,
  };
}

export function archiveVotes(scores, now) {
  const latest = scores[0]?.date;
  if (!isDueReading(latest, now)) throw new Error('No current publication for the trial gate');
  const byDate = new Map();
  const peers = Object.fromEntries(Object.keys(V2_SOURCES).map(key => [key, new Map()]));
  for (const row of scores) {
    if (!calendarDay(row?.date) || row.date > latest || byDate.has(row.date)) throw new Error('Ambiguous publication dates');
    if (row.date < METHOD_V2_EFFECTIVE || row.date < addDays(latest, -TRIAL_LOOKBACK)) continue;
    if (!publishedReading(row, now)) throw new Error('Unverified published votes on ' + row.date);
    const votes = row.metadata.votes.map(({as_of, ...v}) => ({...v,asOf:as_of}));
    byDate.set(row.date, votes);
    // A carry-forward is known evidence about an earlier date. Repetition
    // cannot supply another independent pair to the change comparison.
    for (const v of votes) if (!v.carried) peers[v.source].set(row.date, v.value);
  }
  for (let i = 0; i < 28; i++) {
    if (!byDate.has(addDays(latest, -i))) throw new Error('Incomplete 28-day baseline');
  }
  return { latest, byDate, peers };
}

export function trialImpact(trial, values, published) {
  const before = [], after = [], changed = [];
  let carried = 0;
  for (let n = 27; n >= 0; n--) {
    const date = addDays(published.latest, -n);
    const votes = published.byDate.get(date);
    if (!votes?.length || votes.some(v => v.source === trial.source)) return null;
    let asOf = null;
    for (let i = 0; i < CARRY_FORWARD_DAYS; i++) {
      const candidate = addDays(date, -i);
      if (values.has(candidate)) { asOf = candidate; break; }
    }
    if (!asOf || !indexValue(values.get(asOf))) return null;
    if (asOf !== date) carried++;
    // Vary only the candidate. Preserve the approved weights, carried inputs,
    // LinkedIn median and the exact supply releases used on the published day.
    const revised = votes.filter(v => v.source !== trial.replaces);
    revised.push({ source: trial.source, pillar: trial.pillar, value: values.get(asOf), asOf, carried: asOf !== date });
    const a = compositeFromVotes(votes), b = compositeFromVotes(revised);
    if (b.pillars.demand === null || b.pillars.culture === null) return null;
    before.push(a.raw);
    after.push(b.raw);
    changed.push(b.raw - a.raw);
  }
  return {
    days: before.length, carried_days: carried, mean_shift: round(average(changed)),
    max_abs_shift: round(Math.max(...changed.map(Math.abs))),
    sd_daily_change_before: spread(before), sd_daily_change_after: spread(after),
  };
}

export function evaluateTrials(scores, signals, reviews, now = new Date()) {
  const published = archiveVotes(scores, now);
  const {latest} = published;
  const results = TRIALS.map(t => {
    const peers = { ...published.peers };
    if (t.replaces) delete peers[t.replaces];
    const data = trialSeries(t, signals, latest);
    const dates = [...data.values.keys()].sort();
    const rel = relevanceCheck(t, reviews, latest);
    const changes = compareSeries(data.values, peers);
    const impact = trialImpact(t, data.values, published);
    const gate = {
      '0 measures the thing': rel.pass,
      '1 dated provenance': dates.length >= 28,
      '2 it moves': data.recentDays >= 14 && !data.frozen.length && !data.atCap,
      '3 adds information': changes.pass,
      '4 not an anchor': Object.hasOwn(categories, t.source),
      '5 impact measured': impact !== null,
      '6 Krish rules': null,
    };
    return {
      source:t.source, pillar:t.pillar, replaces:t.replaces ?? null, what:t.what,
      days:dates.length, live_days:data.live, first:dates[0] ?? null, last:dates.at(-1) ?? null,
      recent_days:data.recentDays, incomplete_days:data.incomplete,
      frozen_categories:data.frozen, at_cap_rows:data.atCap, relevance:rel.note,
      max_r:compareSeries(data.values, peers, false).max, max_r_weekly_change:changes.max,
      unverified_comparisons:changes.unavailable, impact, gate,
      ready_for_ruling:Object.entries(gate).filter(([k]) => !k.startsWith('6')).every(([,value]) => value === true),
    };
  });
  return {
    as_of:latest, results,
    note:'Impact uses 28 archived v2 vote sets. Shift is measured before linking and whole-number rounding. This does not change the published index.',
  };
}
