// An interpretation belongs to a particular publication, including its
// comparison date and role register. A correction can leave the index and
// coverage unchanged. Never use either number as a revision identifier.
import type { PublishedRow } from './published.ts';
import type { Movement } from './movers.ts';
import { ROLES } from './role-windows.ts';
import { instant, isDueReading, type Calculation } from './reading.ts';

export const VALID_FOR = 12 * 60 * 60 * 1000;
const categories = ['summary', 'opportunity', 'trend', 'recommendation'] as const;
type Category = typeof categories[number];
export type Interpretation = {
  type: Category; title: string; body: string; confidence: number; relatedSignals: string[];
};
type Cache = {
  context?: unknown; generated_at?: unknown; valid_until?: unknown; insights_json?: unknown;
};

// These are primitive arrays so a JSONB round trip cannot change the key
// order used in comparisons. The caller has verified the published row and
// the exact, comparable 30-day observation (or its absence).
export function interpretationBasis(row: PublishedRow, prior: PublishedRow | null) {
  const md = row.metadata;
  const m = md?.method;
  if (!md?.band || !m?.link_window || !md.votes?.length || !row.weights) return null;
  const w = m.link_window;
  return {
    date: row.date, fwi_score: row.overall_score, coverage: row.confidence,
    band: { low: md.band.low, high: md.band.high },
    link: [m.id, m.link_offset, w.first, w.last, w.n],
    levels: [row.demand_score, row.supply_score, row.momentum_score],
    weights: [row.weights.demand, row.weights.supply, row.weights.culture],
    comparison: prior ? [prior.date, prior.overall_score] : [],
    votes: md.votes.map(v => [v.source, v.pillar, v.as_of, v.value, v.carried] as const)
      .sort(([a], [b]) => a.localeCompare(b, 'en')),
  };
}
export type Basis = NonNullable<ReturnType<typeof interpretationBasis>>;
const roleLabels = new Set<string>(Object.values(ROLES));
export function withRoles(basis: Basis | null | undefined, movers: Movement[] | null | undefined) {
  if (!basis || !movers || movers.length > roleLabels.size ||
      movers.some(m => m.type !== 'demand' || !roleLabels.has(m.skill) ||
        !Number.isFinite(m.change_pct) || m.change_pct < -100 || m.change_pct > 500)) return null;
  if (movers.length && !basis.votes.some(([id,,,, held]) => id === 'adzuna' && !held)) return null;
  return {
    ...basis,
    roles: movers.map(m => [m.skill, m.change_pct] as const).sort(([a], [b]) => a.localeCompare(b, 'en')),
  };
}
export type Evidence = NonNullable<ReturnType<typeof withRoles>>;

export function sameBasis(candidate: unknown, expected: Basis): boolean {
  const data = candidate as Partial<Basis> | null;
  if (data?.date !== expected.date || data.fwi_score !== expected.fwi_score ||
      data.coverage !== expected.coverage || data.band?.low !== expected.band.low ||
      data.band.high !== expected.band.high) return false;
  return (['link', 'levels', 'weights', 'comparison', 'votes'] as const).every(key =>
    Array.isArray(data[key]) && JSON.stringify(data[key]) === JSON.stringify(expected[key]));
}

export function sameEvidence(candidate: unknown, expected: Evidence): boolean {
  const data = candidate as Partial<Evidence> | null;
  return sameBasis(data, expected) && Array.isArray(data?.roles) &&
    JSON.stringify(data.roles) === JSON.stringify(expected.roles);
}

export const freshInputs = (basis: Basis) =>
  basis.votes.flatMap(([id,,,, held]) => held ? [] : [id]);

// No inferred confidence, invented titles or uncited cards. Model output
// cannot set the coverage of the index. Stored items must agree with it.
export function verifiedItems(value: unknown, coverage: number, allowed: Set<string>, stored = true) {
  if (!Array.isArray(value) || value.length !== categories.length) return null;
  const result: Interpretation[] = [];
  for (const type of categories) {
    const item = value.find(x => x?.type === type);
    if (!item || (stored && item.confidence !== coverage) ||
        typeof item.title !== 'string' || !item.title.trim() || item.title.length > 120 ||
        typeof item.body !== 'string' || !item.body.trim() || item.body.length > 700 ||
        !Array.isArray(item.relatedSignals) || !item.relatedSignals.length || item.relatedSignals.length > 11 ||
        !item.relatedSignals.every((id: unknown) => typeof id === 'string' && allowed.has(id))) return null;
    result.push({
      type, title: item.title.trim(), body: item.body.trim(), confidence: coverage,
      relatedSignals: [...new Set<string>(item.relatedSignals)],
    });
  }
  return result;
}

export function validTimes(cache: Cache, date: string, now: Date) {
  const start = instant(cache.generated_at), end = instant(cache.valid_until);
  return isDueReading(date, now) && start !== null && end !== null &&
    new Date(start).toISOString().slice(0, 10) === date && start <= now.getTime() &&
    end > now.getTime() && end - start <= VALID_FOR;
}

export function currentInterpretation(row: unknown, evidence: Evidence | null, now = new Date()) {
  const cache = row as Cache | null;
  if (!cache || !evidence || !validTimes(cache, evidence.date, now) ||
      !sameEvidence(cache.context, evidence)) return null;
  const insights = verifiedItems(cache.insights_json, evidence.coverage,
    new Set([...freshInputs(evidence), evidence.date]));
  if (!insights) return null;
  return {
    insights, generated_at: cache.generated_at as string, valid_until: cache.valid_until as string,
  };
}

// The scheduler has the calculation receipt, not the full evidence query.
// Still require a complete, in-date, attributable set matching that receipt.
export function interpretationReceipt(value: unknown, score: Calculation, now = new Date()) {
  const info = value as Cache & {
    ok?: unknown; cached?: unknown; persisted?: unknown; date?: unknown; insights?: unknown;
    fwi_score?: unknown; band?: { low?: unknown; high?: unknown }; coverage?: unknown;
  };
  const votes = (score as Calculation & {votes?: {source: string; carried: boolean}[]}).votes;
  if (!info || info.ok !== true || (info.cached !== true && info.persisted !== true) ||
      info.date !== score.date || info.fwi_score !== score.overall_score ||
      info.band?.low !== score.band.low || info.band.high !== score.band.high ||
      info.coverage !== score.confidence || !validTimes(info, score.date, now)) return false;
  const refs = Array.isArray(votes)
    ? votes.flatMap(v => v?.carried === false && typeof v.source === 'string' ? [v.source] : []) : [];
  return !!verifiedItems(info.insights, score.confidence, new Set([score.date, ...refs]));
}
