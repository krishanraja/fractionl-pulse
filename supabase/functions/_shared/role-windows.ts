import { validJobCount } from './job-search.ts';
import { addDays } from './fwi-method.ts';
import { calendarDay, flaggedObservation, indexValue } from './reading.ts';
import { orderedRows, signalIdentity, type PageReader } from './ordered-rows.ts';
import { label } from './calculation.ts';

export const ROLES = {
  cfo: 'Fractional CFO', cmo: 'Fractional CMO', cto: 'Fractional CTO',
  coo: 'Fractional COO', cro: 'Fractional CRO', ceo: 'Interim CEO',
} as const;
export const ROLE_SOURCES = ['adzuna', 'serpapi_jobs'];
export const WINDOW_DAYS = 7;
export const roleHistoryStart = (date: string) => addDays(date, 1 - 2 * WINDOW_DAYS);
type Role = keyof typeof ROLES;
type Row = { date: string; source: string; category: Role; raw_value: number; normalized_value: number };
const round1 = (n: number) => Math.round(n * 10) / 10;
const mean = (ns: number[]) => ns.reduce((s, n) => s + n, 0) / ns.length;

// A row is a measured role on one source and UTC day. Repeated copies count
// once. With conflicting copies the observation is ambiguous and is excluded.
function measurements(input: unknown[], from: string, to: string) {
  const seen = new Map<string, Row | null>();
  for (const item of input) {
    const r = item as Row;
    if (!r || flaggedObservation(r) || !calendarDay(r.date) || r.date < from || r.date > to ||
        !ROLE_SOURCES.includes(r.source) || typeof r.category !== 'string' ||
        !Object.prototype.hasOwnProperty.call(ROLES, r.category)) continue;
    const key = [r.date, r.source, r.category].join('/');
    const prior = seen.get(key);
    if ((r.source === 'serpapi_jobs' && !validJobCount(r.category, r.raw_value)) ||
        !indexValue(r.normalized_value) || !Number.isSafeInteger(r.raw_value) || r.raw_value < 0 ||
        (prior !== undefined && (prior?.raw_value !== r.raw_value || prior?.normalized_value !== r.normalized_value))) {
      seen.set(key, null);
    } else seen.set(key, r);
  }
  return [...seen.values()].filter((r): r is Row => r !== null).sort((a, b) => b.date.localeCompare(a.date));
}

// Average within each source before averaging the sources. Two job feeds
// can overlap, so their raw counts stay separate and dated.
function windowScore(rows: Row[]) {
  const values: number[] = [];
  const postings: { source: string; date: string; count: number }[] = [];
  for (const source of ROLE_SOURCES) {
    const mine = rows.filter(r => r.source === source);
    if (!mine.length) continue;
    values.push(mean(mine.map(r => r.normalized_value)));
    postings.push({ source, date: mine[0].date, count: mine[0].raw_value });
  }
  return {
    score: values.length ? round1(mean(values)) : null,
    sources: postings.map(p => p.source),
    observations: rows.length,
    days: new Set(rows.map(r => r.date)).size,
    postings: postings.sort((a, b) => b.count - a.count),
  };
}

// A capped first page can resemble a full recent week and an empty
// prior one. Both the API and the browser wait for all observations.
export async function readRoleWindows(asOf: string, page: PageReader) {
  const max = 2 * WINDOW_DAYS * ROLE_SOURCES.length * Object.keys(ROLES).length;
  const rows = await orderedRows(page, signalIdentity, max);
  return roleWindows(rows, asOf);
}

export function roleWindows(input: unknown[], asOf: string) {
  if (!calendarDay(asOf) || !Array.isArray(input)) throw new Error('Role observations unavailable');
  const from = addDays(asOf, 1 - WINDOW_DAYS);
  const priorWindow = { from: roleHistoryStart(asOf), to: addDays(asOf, -WINDOW_DAYS) };
  const rows = measurements(input, priorWindow.from, asOf);
  const roles = (Object.keys(ROLES) as Role[]).map(role => {
    const mine = rows.filter(r => r.category === role);
    const current = windowScore(mine.filter(r => r.date >= from));
    const prior = windowScore(mine.filter(r => r.date < from));
    const demand = current.score, prevDemand = prior.score;
    const change7d = demand !== null && prevDemand !== null ? round1(demand - prevDemand) : null;
    const demandDisplay = demand !== null ? Math.round(demand) : null;
    return {
      role, label: ROLES[role], slug: `fractional-${role}`, demand, demandDisplay,
      band: demandDisplay === null ? null : label(demandDisplay),
      prevDemand, change7d,
      direction: change7d === null ? null : change7d > 0.5 ? 'rising' : change7d < -0.5 ? 'falling' : 'flat',
      sources: current.sources, observations: current.observations, observedDays: current.days,
      priorSources: prior.sources, priorObservations: prior.observations, priorObservedDays: prior.days,
      sourceMixChanged: change7d !== null && prior.sources.join() !== current.sources.join(),
      postings: current.postings, rank: null as number | null, vsRoleAverage: null as number | null,
    };
  });
  const levels = roles.flatMap(r => r.demand === null ? [] : [r.demand]);
  const roleAverage = levels.length ? round1(mean(levels)) : null;
  for (const role of roles) {
    const level = role.demand;
    if (level === null || roleAverage === null) continue;
    role.rank = 1 + levels.filter(n => n > level).length;
    role.vsRoleAverage = round1(level - roleAverage);
  }
  return {
    asOf, windowDays: WINDOW_DAYS, window: { from, to: asOf }, priorWindow, roles,
    rolesMeasured: levels.length, roleAverage, roleAverageDisplay: roleAverage === null ? null : Math.round(roleAverage),
  };
}
