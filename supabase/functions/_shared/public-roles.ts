// One set of checks for a role quoted in static HTML or a shared link.
// A previous API omitted sample days and the previous source mix. Its
// levels can be quoted with counts, but it cannot support a trend claim.
import { validJobCount } from './job-search.ts';
import { addDays } from './fwi-method.ts';
import { label } from './calculation.ts';
import { calendarDay, flaggedObservation, indexValue, isDueReading } from './reading.ts';
import { ROLE_SOURCES, roleHistoryStart, ROLES, roleWindows, WINDOW_DAYS } from './role-windows.ts';
import type { Snapshot } from './public-reading.ts';

type RoleReport = ReturnType<typeof roleWindows>;
type Lane = RoleReport['roles'][number];
type Report = RoleReport & {
  freshness?: string;
  overall?: {
    asOf: string;
    score: number;
    scoreDisplay: number;
    band: string;
    range?: { low: number; high: number };
    confidence: number;
    demand: number;
    supply: number | null;
    culture: number;
  };
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const level = (n: unknown) => n === null || indexValue(n) && n === round1(n);
const known = (role: string) => typeof role === 'string' && Object.prototype.hasOwnProperty.call(ROLES, role);

function sample(sources: string[], observations: number, days: number | undefined, measured: boolean) {
  if (
    !Array.isArray(sources) || !sources.every((s) => ROLE_SOURCES.includes(s)) ||
    sources.length !== new Set(sources).size || !Number.isInteger(observations)
  ) return false;
  if (!measured) return sources.length === 0 && observations === 0 && (days === 0 || days === undefined);
  if (!sources.length || observations < sources.length || observations > sources.length * WINDOW_DAYS) return false;
  return days === undefined || (Number.isInteger(days) && days >= 1 && days <= WINDOW_DAYS &&
    observations >= days && observations <= days * sources.length);
}

function validLane(r: Lane, start: string, end: string, detailed: boolean) {
  if (
    !r || flaggedObservation(r) || !known(r.role) || r.label !== ROLES[r.role] ||
    r.slug !== `fractional-${r.role}` || !level(r.demand) || !level(r.prevDemand) ||
    !sample(r.sources, r.observations, r.observedDays, r.demand !== null) ||
    !Array.isArray(r.postings) || r.postings.length !== r.sources.length
  ) return false;
  const display = r.demand === null ? null : Math.round(r.demand);
  if (r.demandDisplay !== display || r.band !== (display === null ? null : label(display))) return false;
  for (const source of r.sources) {
    const p = r.postings.find((p) => p?.source === source);
    if (
      !p || flaggedObservation(p) || !Number.isSafeInteger(p.count) || p.count < 0 ||
      (source === 'serpapi_jobs' && !validJobCount(r.role, p.count)) || !calendarDay(p.date) ||
      p.date < start || p.date > end
    ) return false;
  }
  const change = r.demand === null || r.prevDemand === null ? null : round1(r.demand - r.prevDemand);
  const direction = change === null ? null : change > 0.5 ? 'rising' : change < -0.5 ? 'falling' : 'flat';
  if (r.change7d !== change || r.direction !== direction) return false;
  if (!detailed) return true;
  if (
    r.observedDays === undefined || r.priorObservedDays === undefined ||
    !sample(r.priorSources, r.priorObservations, r.priorObservedDays, r.prevDemand !== null)
  ) return false;
  const switched = ROLE_SOURCES.some((s) => r.priorSources.includes(s) !== r.sources.includes(s));
  return r.sourceMixChanged === (change !== null && switched);
}

function sameMarket(o: Report['overall'], reading: Snapshot | null) {
  if (
    !reading || !o || flaggedObservation(o) || o.asOf !== reading.asOf ||
    o.score !== reading.score || o.scoreDisplay !== reading.score || o.band !== reading.label ||
    o.confidence !== reading.coverage || o.demand !== reading.components.demand.score ||
    o.supply !== reading.components.supply.score || o.culture !== reading.components.culture.score
  ) return false;
  return o.range === undefined || (o.range?.low === reading.band.low && o.range.high === reading.band.high);
}

export function roleSnapshot(value: unknown, now = new Date(), market: Snapshot | null = null) {
  const d = value as Report | null;
  if (
    !d || flaggedObservation(d) || !isDueReading(d.asOf, now) ||
    d.freshness !== undefined && d.freshness !== 'current' ||
    d.windowDays !== WINDOW_DAYS || d.window?.to !== d.asOf || d.window?.from !== addDays(d.asOf, 1 - WINDOW_DAYS) ||
    d.priorWindow?.from !== roleHistoryStart(d.asOf) || d.priorWindow?.to !== addDays(d.asOf, -WINDOW_DAYS) ||
    !Array.isArray(d.roles) || d.roles.length !== Object.keys(ROLES).length
  ) return null;

  const detailed = d.freshness !== undefined || d.roles.some((r) =>
    r?.observedDays !== undefined ||
    r?.priorSources !== undefined || r?.sourceMixChanged !== undefined ||
    r?.priorObservedDays !== undefined || r?.priorObservations !== undefined
  );
  if (
    !d.roles.every((r) => validLane(r, d.window.from, d.asOf, detailed)) ||
    new Set(d.roles.map((r) => r.role)).size !== d.roles.length
  ) return null;
  const levels = d.roles.flatMap((r) => r.demand === null ? [] : [r.demand]);
  const mean = levels.length ? round1(levels.reduce((sum, x) => sum + x, 0) / levels.length) : null;
  if (
    d.rolesMeasured !== levels.length || d.roleAverage !== mean ||
    d.roleAverageDisplay !== (mean === null ? null : Math.round(mean))
  ) return null;
  for (const { demand, rank, vsRoleAverage } of d.roles) {
    if (
      rank !== (demand === null ? null : 1 + levels.filter((n) => n > demand).length) ||
      vsRoleAverage !== (demand === null || mean === null ? null : round1(demand - mean))
    ) return null;
  }
  const roles = d.roles.map((r) => {
    const limit = r.demand === null
      ? null
      : r.prevDemand === null
      ? 'No reading in the previous week.'
      : !detailed
      ? 'The earlier source mix is unavailable, so no change is quoted.'
      : r.sourceMixChanged
      ? 'The sources changed between weeks, so no change is quoted.'
      : r.observedDays < 2 || r.priorObservedDays < 2
      ? 'One week has just one day of evidence. No change is quoted.'
      : null;
    return {
      ...r,
      asOf: d.asOf,
      limit,
      observedDays: detailed ? r.observedDays : null,
      tied: r.rank !== null && d.roles.some((other) => other !== r && other.rank === r.rank),
      change7d: limit ? null : r.change7d,
      direction: limit ? null : r.direction,
    };
  });
  return {
    roles,
    rolesMeasured: d.rolesMeasured,
    roleAverage: mean,
    asOf: d.asOf,
    from: d.window.from,
    prior: d.priorWindow,
    overall: market?.asOf === d.asOf && sameMarket(d.overall, market) ? market : null,
  };
}
