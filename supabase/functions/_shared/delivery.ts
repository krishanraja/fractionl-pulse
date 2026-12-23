// Schema v1. A consumer scans revision ids (from, through], including
// filtered rows. Its store accepts one normalized scale plus an optional
// raw scale. A preflight expiry refuses the whole revision before posting.
import { validJobCount } from './job-search.ts';
import { METHOD_V2_EFFECTIVE, validVotes, V2_SOURCES } from './fwi-method.ts';
import { linkedMethod, publishedReading } from './published.ts';
import { calendarDay, indexValue, instant } from './reading.ts';
import { type ExportRow, MAX_LIMIT, projectRevision, type RevisionRow } from './pulse-export.ts';

export const CONSUMER = /^[a-z0-9][a-z0-9_.:-]{1,79}$/;
export const PAGE_LIMIT = 20;
const MAX_UNITS = PAGE_LIMIT * MAX_LIMIT * 2;
const MAX_AGE = 36 * 3600000;
export const id = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const count = (n: unknown): n is number => id(n) && n <= MAX_UNITS;
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

// The old journal (026) never saved a vote list. Once present, the
// evidence is mandatory. A damaged correction must not advance a receipt
// as if a consumer had received a verified measurement.
const voteOrder = Object.keys(V2_SOURCES);
function consistentScore(r: RevisionRow, score: number, now: Date) {
  const m = r.metadata;
  if (r.observed_on < METHOD_V2_EFFECTIVE || !m) return true;
  if (m.method != null && !linkedMethod(m.method)) return false;
  if (!Object.hasOwn(m, 'votes')) return true;
  if (!Array.isArray(m.votes) || !validVotes(m.votes, r.observed_on, 'stored')) return false;
  // The revision journal sorts by source so a reorder is not a correction.
  // Restore calculator order for the seeded band check.
  const votes = [...m.votes].sort((a, b) => voteOrder.indexOf(a.source) - voteOrder.indexOf(b.source));
  return publishedReading({
    date: r.observed_on, overall_score: score, confidence: m.confidence,
    demand_score: m.demand_score, supply_score: m.supply_score,
    momentum_score: m.momentum_score, weights: m.weights,
    metadata: {
      method: m.method, band: m.band, votes, sources: m.sources,
      data_quality: { carried_votes: votes.filter(v => v.carried).map(v => v.source) },
    },
  }, now);
}

export function deliveryPage(value: unknown, after: number, limit: number, include: Set<string>, now = new Date()) {
  if (!Array.isArray(value) || value.length > limit) return null;
  let next = after;
  const rows: ExportRow[] = [];
  for (const r of value as RevisionRow[]) {
    const recorded = instant(r?.recorded_at);
    if (
      !r || !id(r.revision_id) || r.revision_id <= next || !calendarDay(r.observed_on) ||
      r.observed_on > now.toISOString().slice(0, 10) || recorded == null || recorded > now.getTime() ||
      !['insert', 'update', 'delete'].includes(r.op) || !['fwi_score', 'signal'].includes(r.entity) ||
      ![r.row_id, r.source, r.signal_type, r.category].every((s) => typeof s === 'string' && s.trim()) ||
      (r.metadata != null && !record(r.metadata))
    ) return null;
    next = r.revision_id;
    const row = projectRevision(r, include);
    if (!row) continue;
    if (row.measured && (
      !indexValue(row.value.normalized) || (r.raw_value != null && row.value.raw == null) ||
      (r.observed_on >= METHOD_V2_EFFECTIVE && r.source === 'serpapi_jobs' && !validJobCount(r.category, r.raw_value)) ||
      (r.entity === 'fwi_score' && !consistentScore(r, row.value.normalized, now))
    )) {
      return null;
    }
    rows.push(row);
  }
  return { rows, next, scanned: value.length };
}

export function readReceipt(body: unknown) {
  if (!record(body)) return null;
  const { consumer, from, through, tally, refused_sources: sources = [] } = body;
  if (
    typeof consumer !== 'string' || !CONSUMER.test(consumer) || !id(from) || !id(through) || through < from ||
    !record(tally) || !Array.isArray(sources) || sources.length > 200 ||
    !sources.every((s) => typeof s === 'string' && CONSUMER.test(s)) || new Set(sources).size !== sources.length
  ) return null;
  const { received, inserted, duplicate, refused, refusals = [] } = tally;
  if (
    !count(received) || !count(inserted) || !count(duplicate) || !count(refused) ||
    !Array.isArray(refusals) || refusals.length > Math.min(200, refused) ||
    !refusals.every((r) =>
      record(r) && id(r.index) && r.index < received &&
      typeof r.reason === 'string' && /^[a-z0-9_.:-]{1,80}$/i.test(r.reason)
    ) ||
    new Set(refusals.map((r) => r.index)).size !== refusals.length
  ) return null;
  const accepted = inserted + duplicate;
  if (
    received < accepted || received > accepted + refused || (from === through && (received || refused)) ||
    accepted + refused > MAX_UNITS || sources.length > refused || Boolean(refused) !== Boolean(sources.length)
  ) return null;
  return {
    consumer,
    from,
    through,
    received,
    inserted,
    duplicate,
    refused,
    sources: [...sources].sort() as string[],
    refusals: refusals.map(({ index, reason }) => ({ index, reason })),
  };
}
export type Receipt = NonNullable<ReturnType<typeof readReceipt>>;

// The daily adapter posts at most 20 pages. Validate as each page arrives
// so a full replay does not retain raw measurement metadata in memory.
export function expectedDelivery(receipt: Receipt, now = new Date()) {
  const named = new Set(receipt.sources), seen = new Set<string>();
  let units = 0, refusedCapacity = 0, oldSingle = 0, oldPair = 0;
  return {
    include(rows: ExportRow[]) {
      for (const row of rows) {
        if (row.op === 'delete') continue;
        const n = row.value.raw != null && row.value.raw_unit ? 2 : 1;
        units += n;
        if (!named.has(row.source)) continue;
        seen.add(row.source);
        refusedCapacity += n;
        if (Date.parse(row.recorded_at) < now.getTime() - MAX_AGE) {
          if (n === 2) oldPair++;
          else oldSingle++;
        }
      }
    },
    matches() {
      const postedRefusals = receipt.received - receipt.inserted - receipt.duplicate;
      const expired = receipt.refused - postedRefusals;
      const lostUnits = units - receipt.received;
      const two = lostUnits - expired, one = expired - two;
      return named.size === seen.size && refusedCapacity >= lostUnits + postedRefusals &&
        one >= 0 && two >= 0 && one <= oldSingle && two <= oldPair;
    },
  };
}
