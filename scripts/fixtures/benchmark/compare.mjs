// A deterministic fixture evaluator, deliberately outside the app graph.
// There is no real-data mode, file parser, export endpoint or account lookup.
import { addDays } from '../../../supabase/functions/_shared/fwi-method.ts';
import { buyer, mode, reviewDay, selections, fixture } from './fixtures.mjs';

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

const has = (object, key) => Object.hasOwn(object, key);
const safeObject = value => !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const fields = (value, allow) => safeObject(value) && Object.keys(value).every(key => allow.includes(key));
const complete = (value, allow) => fields(value, allow) && allow.every(key => has(value, key));
const topKeys = ['mode', 'cutoff', 'generated', 'feeds', 'partners', 'rows'];
const partnerKeys = ['partner', 'group', 'market', 'operations', 'source', 'annualEngagements', 'roles', 'specialist',
  'dedicatedResearchTeam', 'rights', 'effective', 'expires', 'active', 'reviewed', 'disposition', 'through', 'missingDays'];
const rowKeys = ['partner', 'mandate', 'sourceRow', 'revision', 'replaces', 'operation', 'observed',
  'country', 'role', 'model', 'opened', 'accepted', 'cancelled', 'outcome', 'currency', 'feeUnit',
  'feeBand', 'expectedDays', 'actualDays', 'verified', 'origin'];
const roles = ['CFO', 'CMO', 'COO', 'CRO', 'CTO', 'CEO'];
const orgCode = value => typeof value === 'string' && /^FX(?:0[1-9]|[1-9]\d)$/.test(value);
const positive = n => Number.isSafeInteger(n) && n > 0;
const withheld = reason => ({ status: 'withheld', reason, synthetic: true });
const belongs = (row, tuple) => row.country === tuple[0] && row.role === tuple[1] && row.model === tuple[2];
const approved = (partner, day) =>
  complete(partner, partnerKeys) && orgCode(partner.partner) && orgCode(partner.group) &&
  ['UK', 'US'].includes(partner.market) &&
  ['collective', 'marketplace', 'placement'].includes(partner.operations) &&
  ['ATS', 'CRM', 'marketplace'].includes(partner.source) &&
  Number.isSafeInteger(partner.annualEngagements) && partner.annualEngagements >= 50 &&
  Array.isArray(partner.roles) && new Set(partner.roles).size >= 2 && [...partner.roles].every(r => roles.includes(r)) &&
  partner.specialist === true && partner.dedicatedResearchTeam === false &&
  partner.active === true && partner.reviewed === true && partner.disposition === 'allowed' &&
  partner.rights === 'aggregate-fill-speed' && calendarDay(partner.effective) && calendarDay(partner.expires) &&
  partner.effective <= day && day < partner.expires;

export function yearStart(end) {
  if (!calendarDay(end)) throw new Error('Invalid close date');
  const previous = String(Number(end.slice(0, 4)) - 1) + end.slice(4);
  return addDays(calendarDay(previous) ? previous : previous.slice(0, 8) + '28', 1);
}

function validRow(r, partner, asOf, today) {
  if (!complete(r, rowKeys) || !partner || !partner.roles.includes(r.role) || partner.source !== r.origin || r.verified !== true ||
      !['replace', 'remove'].includes(r.operation) || !positive(r.revision) || r.replaces !== r.revision - 1 ||
      !calendarDay(r.observed) || r.observed > today || r.observed < r.opened ||
      !['UK', 'US'].includes(r.country) || !roles.includes(r.role) || !['fractional', 'interim'].includes(r.model) ||
      r.currency !== (r.country === 'UK' ? 'GBP' : 'USD') || r.feeUnit !== (r.model === 'fractional' ? 'month' : 'day') ||
      !['B1', 'B2', 'B3'].includes(r.feeBand) || !positive(r.expectedDays) || r.expectedDays > 1095 ||
      !calendarDay(r.opened) || r.opened > asOf || r.opened < partner.effective) return false;
  const dated = date => calendarDay(date) && date >= r.opened && date <= asOf && date <= r.observed;
  if (r.outcome === 'open') return r.accepted === null && r.cancelled === null && r.actualDays === null;
  if (r.outcome === 'cancelled') return r.accepted === null && dated(r.cancelled) && r.actualDays === null;
  return r.outcome === 'accepted' && r.cancelled === null && dated(r.accepted) &&
    (r.actualDays === null || (positive(r.actualDays) && r.actualDays <= 1095 &&
      addDays(r.accepted, r.actualDays) <= asOf && addDays(r.accepted, r.actualDays) <= r.observed));
}

function canonicalRows(input, firms, today) {
  // Do not filter bad revisions before choosing the winner. A broken correction
  // quarantines the mandate, never resurrecting the previously plausible row.
  const grouped = new Map(), sourceRows = new Map(), disputed = new Set();
  for (const r of input.rows) {
    if (!fields(r, rowKeys) || !orgCode(r.partner) || !firms.has(r.partner) ||
        typeof r.mandate !== 'string' || !/^SYN-M\d{6}$/.test(r.mandate) ||
        typeof r.sourceRow !== 'string' || !/^SYN-R\d{6}$/.test(r.sourceRow)) return null;
    const key = r.partner + '/' + r.sourceRow;
    const earlier = sourceRows.get(key);
    if (earlier && earlier !== r.mandate) {
      disputed.add(r.mandate);
      disputed.add(earlier);
    }
    sourceRows.set(key, r.mandate);
    if (!grouped.has(r.mandate)) grouped.set(r.mandate, []);
    grouped.get(r.mandate).push(r);
  }

  const rows = [];
  const audit = { received: input.rows.length, duplicates: 0, replaced: 0, removed: 0, quarantined: 0, acceptedRows: 0 };
  for (const [key, versions] of grouped) {
    const first = versions[0], unique = new Map();
    let corrupt = disputed.has(key);
    for (const version of versions) {
      if (first.partner !== version.partner || first.sourceRow !== version.sourceRow ||
          !validRow(version, firms.get(version.partner), input.cutoff, today)) { corrupt = true; break; }
      const existing = unique.get(version.revision);
      if (existing) {
        if (!rowKeys.every(k => existing[k] === version[k])) { corrupt = true; break; }
        audit.duplicates++;
      }
      unique.set(version.revision, version);
    }
    let last;
    for (let i = 1; i <= unique.size; i++) {
      const next = unique.get(i);
      if (!next || (i === 1 && next.operation === 'remove') || last?.operation === 'remove' || (last && next.observed < last.observed)) { corrupt = true; break; }
      last = next;
    }
    // A still-open case needs a dated observation at least through day 30,
    // or through the cutoff if it is too new to enter the comparison.
    const short = last?.operation !== 'remove' && last?.outcome === 'open' &&
      last.observed < input.cutoff && last.observed < addDays(last.opened, 30);
    if (corrupt || !last || short) { audit.quarantined++; continue; }
    audit.replaced += unique.size - 1;
    if (last.operation === 'remove') { audit.removed++; continue; }
    rows.push({ ...last, control: firms.get(last.partner).group });
  }
  audit.acceptedRows = rows.length;
  return { rows, audit };
}

function disclosureSafe(records, rule) {
  if (records.length < rule.minRecords) return false;
  const totals = new Map();
  for (const r of records) totals.set(r.control, (totals.get(r.control) ?? 0) + 1);
  return totals.size >= 3 && Math.max(...totals.values()) / records.length <= rule.maxShare;
}

// This check measures dataset sufficiency only. It never authorises a release.
// The legal minimum is unknown. These additional controls are fixture settings.
export function datasetSize(groups, engagements) {
  return Number.isSafeInteger(groups) && groups >= 10 && Number.isSafeInteger(engagements) && engagements >= 500;
}
const acceptanceAge = r => r.accepted == null ? Infinity : (Date.parse(r.accepted) - Date.parse(r.opened)) / 86400000;
const intervals = [7, 14, 30, Infinity];
function aggregate(rows) {
  const counts = intervals.slice(0, 3).map(day => rows.filter(r => acceptanceAge(r) <= day).length);
  return { denominator: rows.length, counts };
}

export function evaluate(input, rule, options = {}) {
  const now = safeObject(options) && !has(options, 'today') ? reviewDay : options?.today;
  const viewer = safeObject(options) && !has(options, 'viewer') ? buyer : options?.viewer;
  const hold = reason => ({ report: () => withheld(reason), audit: { status: 'blocked', reason } });
  // Even an old or partially malformed feed can convey a withdrawal.
  if (Array.isArray(input?.partners) && input.partners.some(p => p?.disposition === 'withdrawn')) return hold('permission');
  if (!complete(rule, ['mode', 'minRecords', 'maxShare', 'disclosureReview']) || rule.mode !== mode ||
      rule.disclosureReview !== 'fixture-only' || !positive(rule.minRecords) || rule.minRecords < 10 ||
      !Number.isFinite(rule.maxShare) || rule.maxShare <= 0 || rule.maxShare > 0.5) return hold('policy');
  if (!complete(input, topKeys) || input.mode !== mode || !Array.isArray(input.partners) ||
      !Array.isArray(input.rows) || !Array.isArray(input.feeds)) return hold('schema');
  if (!calendarDay(now) || now < '2025-01-01' || !calendarDay(input.cutoff) || input.cutoff !== addDays(now, -1) ||
      !calendarDay(input.generated) || input.generated !== now) return hold('stale');

  const firms = new Map();
  for (const partner of input.partners) {
    if (!approved(partner, now) || firms.has(partner.partner)) return hold('permission');
    firms.set(partner.partner, partner);
  }
  for (const partner of firms.values()) {
    // Canonical group labels may refer to another partner, never a chain.
    const parent = firms.get(partner.group);
    if (parent && parent.group !== partner.group) return hold('permission');
    if (partner.through !== input.cutoff) return hold('stale');
    if (!Array.isArray(partner.missingDays) || partner.missingDays.length !== 0) return hold('gap');
  }
  if (viewer !== buyer || !firms.has(viewer)) return hold('access');
  const asOf = input.cutoff;
  const from = yearStart(asOf), thru = addDays(input.cutoff, -30);
  const expected = (Date.parse(input.cutoff) - Date.parse(from)) / 86400000 + 1;
  const feeds = new Set(input.feeds);
  if (input.feeds.length !== expected || feeds.size !== expected ||
      [...feeds].some(d => !calendarDay(d) || d < from || d > input.cutoff)) return hold('gap');
  if (!input.rows.length) return hold('empty');

  const canonical = canonicalRows(input, firms, now);
  if (!canonical) return hold('schema');
  const { rows, audit } = canonical;
  // A conflict or a missing revision can change the denominator. The whole
  // fixed edition is paused until adjudicated, with no prior value returned.
  if (audit.quarantined) return { ...hold('quality'), audit };
  const mature = rows.filter(r => r.opened >= from && r.opened <= thru);
  const group = firms.get(viewer).group;
  const cells = new Map();
  const usable = [];
  for (const [key, tuple] of Object.entries(selections)) {
    const match = mature.filter(r => belongs(r, tuple));
    // Membership in a control group gives no right to read its books.
    // Affiliates count on neither side of this buyer's comparison.
    const own = match.filter(r => r.partner === viewer);
    const peers = match.filter(r => r.control !== group);
    // Check differences between adjacent columns and the residual too.
    // A masked cumulative total is recoverable from the other columns.
    const bins = intervals.map((end, i) => peers.filter(r => acceptanceAge(r) > (intervals[i - 1] ?? -1) && acceptanceAge(r) <= end));
    const safe = disclosureSafe(peers, rule) && bins.every(bin => disclosureSafe(bin, rule));
    if (!safe || own.length < rule.minRecords) continue;
    usable.push(...own.concat(peers).filter(r => r.outcome === 'accepted'));
    cells.set(key, { own, peers });
  }
  const groups = new Set(usable.map(r => r.control)).size;
  const enough = datasetSize(groups, usable.length);
  const report = key => {
    if (typeof key !== 'string' || !has(selections, key)) return withheld('scope');
    if (!enough) return withheld('coverage');
    const cell = cells.get(key);
    if (!cell) return withheld('privacy');
    // The sole browser projection. No rows, per-firm metrics, arbitrary slices,
    // price data, hidden counts, eligibility margins or historic releases.
    return { status: 'ready', synthetic: true, from, thru, asOf,
      own: aggregate(cell.own), peers: aggregate(cell.peers), firms: new Set(cell.peers.map(r => r.control)).size };
  };
  return { report, audit: { ...audit, mature: mature.length, qualifyingEngagements: usable.length,
    independentGroups: groups, simulatedSizeCheck: enough, productionEligible: false } };
}

// Independently regenerate the signed-off synthetic source register for this
// closed edition. In real life this must come from separate systems of record.
// A missing whole record, key rotation or changed control map triggers review,
// even after starting a new process. Revisions keep the original record.
function recordVersion(row) {
  return JSON.stringify(rowKeys.map(key => row[key]));
}
function sourceRegister(input) {
  const sources = input.rows.filter(r => r.revision === 1)
    .map(recordVersion);
  return JSON.stringify({
    controls: input.partners.map(p => [p.partner, p.group].join('/')).sort(),
    records: [...new Set(sources)].sort(),
  });
}
function peerEdition(evaluated) {
  const peers = {};
  for (const key of Object.keys(selections)) {
    const result = evaluated.report(key);
    if (result.status === 'ready') peers[key] = { asOf: result.asOf, peers: result.peers, firms: result.firms };
  }
  return Object.keys(peers).length ? JSON.stringify(peers) : null;
}

// A release goes through this additional check. evaluate() alone is a
// diagnostic. A changed peer cut can expose an individual by differencing.
// The reference is fixed by the generator, never supplied by the caller.
export function reviewSession(rule) {
  const approved = fixture();
  const register = sourceRegister(approved);
  const reference = peerEdition(evaluate(approved, rule));
  let generation = 0, pending = 0, view, suspended = false;
  // All accepted revisions stay immutable within a review. A replacement
  // snapshot must include the chain even if the denominator is unchanged.
  let acceptedChanges = new Set();
  const read = key => {
    if (suspended) return withheld('permission');
    if (pending) return withheld('loading');
    return view?.(key) ?? withheld('empty');
  };
  const load = async (loadFixture, options) => {
    if (suspended) return false;
    const ticket = ++generation;
    pending++;
    view = undefined;
    try {
      const input = await loadFixture();
      const evaluated = evaluate(input, rule, options);
      if (evaluated.audit.reason === 'permission') suspended = true;
      if (ticket !== generation || suspended) return false;
      const peers = peerEdition(evaluated);
      const changes = peers ? new Set(input.rows.filter(r => r.revision > 1).map(recordVersion)) : null;
      if (peers && (reference !== peers || register !== sourceRegister(input) ||
        [...acceptedChanges].some(r => !changes.has(r)))) {
        view = () => withheld('review');
        return false;
      }
      if (changes) acceptedChanges = changes;
      view = evaluated.report;
      return Boolean(peers) && pending === 1;
    } catch {
      if (ticket === generation) view = () => withheld('unavailable');
      return false;
    } finally {
      pending--;
    }
  };
  return { read, load };
}
