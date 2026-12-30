// Public API response as consumed by the build, link previews and the
// publication checks. Reconstruct the composite without a privileged read.
import { addDays, coverageFor, METHOD_V2_EFFECTIVE, type Pillar, type SourceVote, validVotes } from './fwi-method.ts';
import { citationText, SITE } from './publication.ts';
import { label } from './calculation.ts';
import { linkedMethod, matchesComposite } from './published.ts';
import { calendarDay, flaggedObservation, fraction, indexValue, isDueReading, validBand } from './reading.ts';
import { TRACKED, VOTERS } from './source-health.ts';
import { inputNames } from './input-names.ts';

type Contributor = SourceVote & { name: string; scored?: boolean };
type Current = {
  meta: {
    asOf: string;
    dataCompleteness: number;
    method: unknown;
    version?: string;
    citation?: string;
    citationUrl?: string;
    fullCitation?: string;
    freshness?: string;
    dataSource?: string;
    coverageInputs?: string[];
  };
  score: {
    overall: number;
    band: { low: number; high: number };
    label?: string;
    display?: string;
    delta30d?: number | null;
    delta30dComparedWith?: string | null;
    components: Record<Pillar, { score: number | null; weight: number }>;
  };
  contributors: Contributor[];
};

export function validContributors(list: unknown, asOf: string): list is Contributor[] {
  if (!calendarDay(asOf) || !Array.isArray(list) || !list.length) return false;
  for (const c of list) {
    if (
      !c || flaggedObservation(c) || typeof c.source !== 'string' || !c.source ||
      (c.scored !== undefined && typeof c.scored !== 'boolean') || typeof c.name !== 'string' || !c.name.trim() ||
      !calendarDay(c.asOf) || c.asOf > asOf ||
      !indexValue(c.value)
    ) return false;
  }
  return validVotes(list.filter((c) => c.scored !== false), asOf, 'api');
}

export function publicationText(value: unknown) {
  const score = (value as Current | null)?.score;
  return validBand(score?.overall, score?.band)
    ? `${score!.overall} (${score!.band.low} to ${score!.band.high})`
    : null;
}

export function citingDay(value: unknown, now = new Date()) {
  const current = value as Current | undefined;
  const day = current?.meta?.asOf;
  const text = publicationText(current);
  if (!current || !calendarDay(day) || !text) return false;
  const printed = new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const base = `Fractional Working Index (FWI), Pulse by Fractionl: ${text} on ${printed}. https://pulse.fractionl.ai`;
  // The prior public API identifies the homepage. A date in the new
  // archive URL must match both the printed date and the API as-of date.
  const { meta } = current;
  if (!Object.hasOwn(meta, 'citationUrl') && !Object.hasOwn(meta, 'fullCitation')) {
    return meta.citation === base || meta.citation === `${base}/?week=${day}`;
  }
  const expected = citationText(day, current.score.overall, current.score.band, meta.dataCompleteness, now);
  return !!expected && meta.citation === `${base}/?week=${day}` &&
    meta.citationUrl === `${SITE}/?week=${day}` && meta.fullCitation === expected &&
    meta.freshness === (isDueReading(day, now) ? 'current' : 'stale');
}

export function supportedReading(value: unknown): value is Current {
  const current = value as Current | null;
  const m = current?.meta?.method;
  if (
    !current || !current.meta || flaggedObservation(current) || flaggedObservation(current.meta) ||
    flaggedObservation(current.score) || flaggedObservation(m) || !linkedMethod(m) || !publicationText(current) ||
    !validContributors(current.contributors, current.meta.asOf)
  ) return false;
  const votes = current.contributors.filter((v) => v.scored !== false);
  const { score, meta } = current;
  if (!fraction(meta.dataCompleteness) || flaggedObservation(score.band)) return false;
  if (score.label !== undefined && label(score.overall) !== score.label) return false;
  if (score.display !== undefined && score.display !== publicationText(current)) return false;
  const arrived = votes.filter((v) => !v.carried).map((v) => v.source);
  const context = TRACKED.filter((id) => !VOTERS.includes(id));
  const coverage = meta.dataCompleteness;
  if (coverage < coverageFor(arrived) || coverage > coverageFor([...arrived, ...context])) return false;
  const inputs = meta.coverageInputs;
  if (
    inputs !== undefined && (!Array.isArray(inputs) || inputs.some((id) => !TRACKED.includes(id)) ||
      new Set(inputs).size !== inputs.length || VOTERS.some((id) => inputs.includes(id) !== arrived.includes(id)) ||
      coverageFor(inputs) !== coverage)
  ) return false;
  const levels = {} as Record<Pillar, number | null>, weights = {} as Record<Pillar, number>;
  for (const key of ['demand', 'supply', 'culture'] as const) {
    if (!score.components?.[key] || flaggedObservation(score.components[key])) return false;
    levels[key] = score.components[key].score;
    weights[key] = score.components[key].weight;
  }
  return matchesComposite(meta.asOf, m, votes, score.overall, score.band, levels, weights);
}

export function exactChange({ meta, score }: Current) {
  if (!linkedMethod(meta.method)) return false;
  const comparison = score.delta30dComparedWith;
  const delta = score.delta30d;
  return comparison === addDays(meta.asOf, -30) && typeof delta === 'number' &&
    indexValue(score.overall - delta) &&
    (comparison >= METHOD_V2_EFFECTIVE
      ? Number.isInteger(delta)
      : Math.abs(delta * 10 - Math.round(delta * 10)) < 1e-8);
}

// A build started before the UTC cutoff must still use the time at which
// the response was read. Decline any unsupported quote. Older API payloads
// disclose votes but not the four context receipts, so bound their coverage.
export function currentSnapshot(value: unknown, now = new Date()) {
  if (!supportedReading(value)) return null;
  const { meta, score, contributors } = value;
  if (
    !isDueReading(meta.asOf, now) || !linkedMethod(meta.method) || meta.version !== '2.0' ||
    score.label !== label(score.overall) ||
    (meta.freshness !== undefined && meta.freshness !== 'current') ||
    (meta.dataSource !== undefined && !['live', 'partial'].includes(meta.dataSource))
  ) return null;
  const votes = contributors.filter((v) => v.scored !== false);
  const coverage = meta.dataCompleteness;
  const delta = score.delta30d;
  const comparison = score.delta30dComparedWith;
  const exact = exactChange(value);
  return {
    asOf: meta.asOf,
    score: score.overall,
    label: score.label,
    shown: publicationText(value)!,
    band: { low: score.band.low, high: score.band.high },
    coverage,
    components: { demand: score.components.demand, supply: score.components.supply, culture: score.components.culture },
    method: meta.method,
    delta: exact ? delta : null,
    comparedWith: exact ? comparison : null,
    votes: votes.length,
    carried: votes.filter((v) => v.carried).map((v) => ({ name: inputNames[v.source], date: v.asOf })),
  };
}
export type Snapshot = NonNullable<ReturnType<typeof currentSnapshot>>;
