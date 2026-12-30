// One anonymous upstream read per call. Verify the returned evidence at
// receipt time. A successful HTTP status can also be an HTML fallback.
import { label } from '../_shared/calculation.ts';
import { addDays, CARRY_FORWARD_DAYS, MEDIAN_VOTE_SOURCES, METHOD_V2_EFFECTIVE, methodId, V2_SOURCES } from '../_shared/fwi-method.ts';
import { historyStart } from '../_shared/http-input.ts';
import { validTimes, verifiedItems } from '../_shared/interpretation.ts';
import { citationText, SITE } from '../_shared/publication.ts';
import { citingDay, exactChange, supportedReading } from '../_shared/public-reading.ts';
import { archiveReading } from '../_shared/published.ts';
import { briefFreshness } from '../_shared/radar-health.ts';
import { calendarDay, flaggedObservation, fraction, indexValue, instant, isDueReading, validBand } from '../_shared/reading.ts';
import { inputNames } from '../_shared/input-names.ts';
import { ROLES } from '../_shared/role-windows.ts';
import { TRACKED, VOTERS } from '../_shared/source-health.ts';
import { CAVEAT, METHOD_URL, ROLE_NOTE, type WeeklyBrief } from '../_shared/weekly-brief.ts';
import { type Fields, object } from './protocol.ts';

const dayOf = (now: Date) => now.toISOString().slice(0, 10);
const status = (day: string, now: Date) => isDueReading(day, now) ? 'current' : 'stale';
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const optional = (n: unknown) => n === null || indexValue(n);
const source = (key: unknown) => typeof key === 'string' && Object.hasOwn(V2_SOURCES, key);

export function market(body: unknown, now: Date) {
  if (!supportedReading(body) || !citingDay(body, now)) return false;
  const { meta, score } = body;
  return meta.version === '2.0' && meta.asOf <= dayOf(now) && meta.freshness === status(meta.asOf, now) &&
    meta.dataSource === (meta.freshness === 'stale' ? 'stale' : meta.dataCompleteness >= 0.75 ? 'live' : 'partial') &&
    !!meta.fullCitation && !!meta.citationUrl && score.label === label(score.overall) &&
    ((score.delta30d === null && score.delta30dComparedWith === null) || exactChange(body));
}

// History is a projection. It lacks individual votes, so verify its dates,
// limits and quality labels without pretending to re-run the calculation.
function historical(row: unknown, from: string, to: string, now: Date) {
  if (!object(row) || flaggedObservation(row) || !calendarDay(row.date) || row.date < from || row.date > to ||
      !indexValue(row.overall) || row.label !== label(row.overall) || !indexValue(row.demand) ||
      !optional(row.supply) || !fraction(row.confidence)) return false;
  const q = row.dataQuality;
  if (q !== null && (!object(q) || flaggedObservation(q))) return false;
  if (row.date < METHOD_V2_EFFECTIVE) {
    return row.method === 'fwi-v1' && row.band === null && archiveReading({
      date: row.date, confidence: row.confidence, overall_score: row.overall, demand_score: row.demand,
      supply_score: row.supply, momentum_score: row.culture, metadata: { data_quality: q },
    }, now);
  }
  return row.method === methodId(row.date) && validBand(row.overall, row.band) && !flaggedObservation(row.band) &&
    indexValue(row.culture) && object(q) && q.supply_simulation_tag == null &&
    (q.supply === undefined || q.supply === (row.supply === null ? 'unmeasured' : 'measured')) &&
    (q.culture === undefined || q.culture === 'measured') && Array.isArray(q.carried_votes) &&
    q.carried_votes.every(source) && new Set(q.carried_votes).size === q.carried_votes.length;
}

export function marketHistory(body: Fields, months: number, now: Date) {
  const { meta, history } = body;
  const from = historyStart(now, months), to = dayOf(now);
  if (!object(meta) || meta.period !== `${months} months` || meta.from !== from || meta.to !== to ||
      !Array.isArray(history) || meta.dataPoints !== history.length || !count(meta.unverifiedRows) ||
      history.length + meta.unverifiedRows > 1 + (Date.parse(to) - Date.parse(from)) / 86400000) return false;
  return history.every((row, i) => historical(row, from, to, now) && (i === 0 || row.date > history[i - 1].date));
}

function comparison(levels: Fields, prior: unknown, changes: unknown, date: string) {
  if (!object(changes) || (prior !== null && (!calendarDay(prior) || prior >= date))) return false;
  for (const pillar of ['overall', 'demand', 'supply', 'culture']) {
    const value = changes[pillar];
    const level = levels[pillar];
    if (prior === null || level === null || (pillar !== 'overall' && methodId(prior) !== methodId(date))) {
      if (value !== null) return false;
    } else if (value === null && pillar === 'supply') {
      continue; // The previous reading can lack supply.
    } else if (!indexValue(level) || typeof value !== 'number' || !indexValue(level - value) ||
        (prior >= METHOD_V2_EFFECTIVE && !Number.isInteger(value))) return false;
  }
  return true;
}

const roleLabels = new Set<string>(Object.values(ROLES));

export function verifiedWeekly(value: unknown, now: Date): value is WeeklyBrief {
  if (!object(value) || flaggedObservation(value)) return false;
  const { date, overall, band, confidence, carried, week, movers, movers_status: state, insights, votes_cast: votes } = value;
  if (!calendarDay(date) || date < METHOD_V2_EFFECTIVE || date > dayOf(now) || value.freshness !== status(date, now) ||
      !indexValue(overall) || !validBand(overall, band) || flaggedObservation(band) || !fraction(confidence) ||
      !indexValue(value.demand) || !optional(value.supply) || !indexValue(value.culture) ||
      value.method !== methodId(date) || value.url !== `${SITE}/?week=${date}` ||
      value.citation !== citationText(date, overall, band, confidence, now) || value.methodology_url !== METHOD_URL ||
      value.tracked_inputs !== TRACKED.length || value.source_count_note !== CAVEAT ||
      (value.sources_healthy !== null && (!count(value.sources_healthy) ||
        value.sources_healthy > TRACKED.length || value.freshness !== 'current')) ||
      !object(week) || (week.compared_with !== null && week.compared_with !== addDays(date, -7)) ||
      !comparison(value, week.compared_with, week.delta, date) ||
      !comparison(value, value.previous_date, value.delta, date) ||
      !count(votes) || votes < 2 || votes > VOTERS.length || !Array.isArray(carried) || carried.length >= votes) return false;

  const held = new Set<string>();
  for (const v of carried) {
    if (!object(v) || typeof v.source !== 'string' || !source(v.source) || held.has(v.source) ||
        v.name !== inputNames[v.source] || !calendarDay(v.as_of) || v.as_of >= date ||
        v.as_of <= addDays(date, -(MEDIAN_VOTE_SOURCES[v.source] ?? CARRY_FORWARD_DAYS))) return false;
    held.add(v.source);
  }
  if (!Array.isArray(movers) || movers.length > 5 || new Set(movers.map(m => m?.skill)).size !== movers.length ||
      (movers.length ? state !== 'available' || held.has('adzuna') : state !== 'empty' && state !== 'unavailable') ||
      !movers.every((m, i) => m.date === date && m.rank === i + 1 && roleLabels.has(m.skill) &&
        m.signal_type === 'demand' && m.note === ROLE_NOTE && Number.isFinite(m.change_pct) &&
        m.change_pct >= -100 && m.change_pct <= 500)) return false;

  if (!Array.isArray(insights)) return false;
  const generated_at = value.insights_generated_at, valid_until = value.insights_until;
  if (!insights.length) return generated_at === null && valid_until === null;
  return validTimes({ generated_at, valid_until }, date, now) &&
    !!verifiedItems(insights, confidence, new Set([date, ...VOTERS.filter(id => !held.has(id))]));
}

// Editorial tools remain distinct from market evidence. Never turn a last
// good week into a new week after its advertised expiry.
export function editorial(body: Fields, radar: boolean, now: Date) {
  const meta = radar ? body.meta : body;
  return object(meta) && calendarDay(meta.as_of) && meta.as_of === body.week_start && meta.as_of === meta.week_start &&
    meta.as_of <= dayOf(now) && instant(meta.valid_until) !== null && typeof meta.valid_until === 'string' &&
    meta.freshness === briefFreshness(meta.valid_until, now) &&
    Array.isArray(body.rising_topics) && body.rising_topics.length > 0 &&
    body.rising_topics.every(t => object(t) && typeof t.label === 'string' && !!t.label.trim() && indexValue(t.radar_score)) &&
    Array.isArray(body.breakout_questions) && Array.isArray(body.priority_angles);
}

export function editorialMarkdown(text: string, freshness: string | null, now: Date) {
  const match = /^(?:> Stale: [^\n]+\n\n)?# Fractional Content Radar: week of (\d{4}-\d\d-\d\d)\n/.exec(text);
  return !!match && calendarDay(match[1]) && match[1] <= dayOf(now) &&
    (freshness === 'fresh' || freshness === 'stale') && (freshness === 'stale') === text.startsWith('> Stale:') &&
    text.includes('\n## Rising topics\n') && text.includes('\n## Priority angles\n') && text.includes('\n## Skip (saturated)\n');
}
