import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';
import { buyer, fixture, cutoff, policy, replacement, reviewDay, scenario, selections } from './fixtures/benchmark/fixtures.mjs';
import { datasetSize, evaluate, reviewSession, yearStart } from './fixtures/benchmark/compare.mjs';

const id = 'uk-cfo';
const report = (data, rule = policy, options) => evaluate(data, rule, options).report(id);
function hidden(result, reason) {
  assert.deepEqual(result, { status: 'withheld', synthetic: true, reason });
  assert.doesNotMatch(JSON.stringify(result), /denominator|counts|FX\d|SYN-|feeBand|firms|peers|B1/);
}
test('the UK decision keeps every mature mandate, including open and cancelled cases', () => {
  const input = fixture();
  const { report: read, audit } = evaluate(input, policy);
  const r = read(id);
  assert.deepEqual(r.own, { denominator: 80, counts: [8, 20, 40] });
  assert.deepEqual(r.peers, { denominator: 400, counts: [40, 160, 260] });
  assert.deepEqual([r.firms, r.from, r.thru, r.asOf], [10, '2025-12-22', '2026-11-21', cutoff]);
  const own = input.rows.filter(x => x.partner === buyer && x.role === 'CFO' && x.country === 'UK');
  assert.equal(own.filter(r => r.outcome === 'accepted').length, 48);
  assert.ok(own.some(r => r.outcome === 'cancelled') && own.some(r => r.outcome === 'open'));
  assert.deepEqual([audit.independentGroups, audit.qualifyingEngagements, audit.productionEligible], [11, 844, false]);
  assert.equal(audit.mature, 1328);
  assert.deepEqual(read('us-cfo').own, { denominator: 60, counts: [9, 24, 42] });
  assert.deepEqual(read('us-cto').peers, { denominator: 200, counts: [40, 80, 120] });
  assert.doesNotMatch(JSON.stringify(r), /SYN-|FX\d|currency|feeBand|sourceRow|origin|mandate|revision/);
});

test('cohort and commercial rules are independent and inclusive at the agreed dataset boundary', () => {
  for (const [n, records, enough] of [[10, 499, false], [9, 500, false], [10, 500, true], [11, 600, true], [10, Infinity, false]]) {
    assert.equal(datasetSize(n, records), enough);
  }
  const input = fixture();
  // Two affiliated organisations do not add a buyer or a peer.
  input.partners[1].group = buyer;
  const ten = evaluate(input, policy);
  assert.equal(ten.audit.independentGroups, 10);
  assert.equal(ten.report(id).firms, 9);
  assert.deepEqual(ten.report(id).own, { denominator: 80, counts: [8, 20, 40] });
  assert.equal(ten.audit.qualifyingEngagements, 772);
  assert.equal(ten.report(id).peers.denominator, 360);
  input.partners[2].group = buyer;
  hidden(report(input), 'coverage');
  const thin = fixture();
  thin.rows = thin.rows.filter(r => belongs(r, 'uk-cfo') || belongs(r, 'uk-cto'));
  assert.equal(evaluate(thin, policy).audit.qualifyingEngagements, 348);
  hidden(report(thin), 'coverage');
});

function belongs(r, key) {
  const [country, role, model] = selections[key];
  return country === r.country && role === r.role && model === r.model;
}

test('only explicitly chosen synthetic cases can be evaluated', () => {
  const input = fixture();
  hidden(evaluate(input, undefined).report(id), 'policy');
  for (const change of [{ minRecords: 0 }, { minRecords: 9 }, { maxShare: 1 }, { mode: 'live' }, { disclosureReview: null }]) {
    hidden(report(input, { ...policy, ...change }), 'policy');
  }
  hidden(report({ ...input, mode: 'real' }), 'schema');
  for (const viewer of ['FX02', null, undefined, false]) hidden(report(input, policy, { viewer }), 'access');
  for (const bad of ['UK', 'toString', 'uk-cfo+us-cfo', 'all', { country: 'UK' }]) {
    hidden(evaluate(input, policy).report(bad), 'scope');
  }
  input.rows[0].client = 'EXTRA FIELD';
  hidden(report(input), 'schema');
});

test('permission expiry, missing terms, common-control eligibility and business-fit failures stop intake', () => {
  for (const change of [
    { rights: 'unknown' }, { reviewed: false }, { active: false }, { disposition: 'withdrawn' },
    { effective: addDays(reviewDay, 1) }, { expires: reviewDay }, { market: 'CA' },
    { roles: ['CFO', 'CFO'] }, { annualEngagements: 49 }, { specialist: false },
    { dedicatedResearchTeam: true }, { group: '' }, { source: 'email' }, { partner: 'FX02' },
  ]) {
    const input = fixture();
    Object.assign(input.partners[0], change);
    hidden(report(input), 'permission');
  }
});

test('closed UTC dates, leap years, source gaps, future snapshots and stale corrections', () => {
  assert.equal(yearStart('2024-02-29'), '2023-03-01');
  assert.equal(yearStart('2025-02-28'), '2024-02-29');
  assert.equal(yearStart('2026-01-01'), '2025-01-02');
  for (const [name, reason] of [['stale', 'stale'], ['missing', 'gap'], ['empty', 'empty'], ['withdrawn', 'permission']]) {
    hidden(report(scenario(name)), reason);
  }
  const input = fixture();
  hidden(report(input, policy, { today: addDays(reviewDay, 2) }), 'stale');
  hidden(report(input, policy, { today: cutoff }), 'stale');
  input.partners[3].missingDays.push('2026-08-10');
  hidden(report(input), 'gap');
  input.partners[3].missingDays = [];
  input.feeds[0] = input.feeds[1];
  hidden(report(input), 'gap');
});

test('a 30-day observation period is mandatory, with day 30 inclusive', () => {
  const input = fixture();
  const extra = (n, age, fill = null) => ({
    ...input.rows[0], mandate: 'SYN-M98000' + n, sourceRow: 'SYN-R98000' + n, opened: addDays(cutoff, -age),
    accepted: fill === null ? null : addDays(cutoff, fill - age), actualDays: null,
    outcome: fill === null ? 'open' : 'accepted',
  });
  input.rows.push(extra(1, 30, 30), extra(2, 29, 1), extra(3, 31, 31), extra(4, 365, 3), extra(5, 364, 0));
  assert.deepEqual(report(input).own, { denominator: 83, counts: [9, 21, 42] });
});

test('two organisations, a thin bin or a dominant firm suppress the entire result', () => {
  const input = fixture();
  const snapshot = evaluate(input, policy);
  hidden(snapshot.report('uk-cto'), 'privacy'); // 80 peer cases across only two organisations
  hidden(snapshot.report('uk-coo'), 'privacy'); // only 8 across four
  hidden(snapshot.report('us-ceo'), 'privacy');
  // Bring in a third with enough in each disjoint bucket.
  const extra = input.rows.filter(r => belongs(r, 'uk-cto') && r.partner === 'FX02').map((r, i) => ({
    ...r, mandate: 'SYN-M9' + String(i).padStart(5, '0'), sourceRow: 'SYN-R9' + String(i).padStart(5, '0'),
    partner: 'FX04', origin: input.partners[3].source,
  }));
  input.rows.push(...extra);
  assert.equal(evaluate(input, policy).report('uk-cto').firms, 3);
  // Just two firms now account for the entire first week, even though the
  // three firms together still exceed the whole-cohort disclosure threshold.
  for (const row of extra.slice(0, 4)) row.accepted = addDays(row.opened, 8);
  hidden(evaluate(input, policy).report('uk-cto'), 'privacy');
  const dominant = fixture();
  dominant.rows = dominant.rows.filter(r => !belongs(r, 'uk-cfo') ||
    [buyer, 'FX02', 'FX03', 'FX04'].includes(r.partner));
  const first = dominant.rows.filter(r => belongs(r, 'uk-cfo') && r.partner === 'FX02');
  for (const n of [6, 7]) first.forEach((r, i) => dominant.rows.push({
    ...r, mandate: 'SYN-M' + n + String(i).padStart(5, '0'), sourceRow: 'SYN-R' + n + String(i).padStart(5, '0'),
  }));
  // Without a safe UK cohort the two US cohorts contribute only 496.
  // Add verified US engagements to exercise the portfolio boundary too.
  const more = dominant.rows.filter(r => belongs(r, 'us-cfo') && r.partner === buyer && r.outcome === 'open');
  for (let i = 0; i < 4; i++) {
    const row = more[i];
    Object.assign(row, { accepted: addDays(row.opened, 35), outcome: 'accepted' });
    const snap = evaluate(dominant, policy);
    assert.equal(snap.audit.qualifyingEngagements, 497 + i);
    hidden(snap.report(id), i < 3 ? 'coverage' : 'privacy');
    if (i === 3) assert.equal(snap.report('us-cfo').status, 'ready');
  }
});

test('corrections, duplicates and a replay commute without double counting', () => {
  const input = scenario('corrected');
  input.rows.push(...structuredClone(input.rows));
  input.rows.reverse();
  const result = evaluate(input, policy);
  assert.deepEqual(result.report(id).own, { denominator: 80, counts: [8, 24, 44] });
  assert.deepEqual(result.report(id).peers, report(fixture()).peers);
  assert.equal(result.audit.duplicates, 1332);
  assert.equal(result.audit.replaced, 4);
  assert.equal(result.audit.qualifyingEngagements, 844);
  assert.deepEqual(evaluate(input, policy).report(id), result.report(id));
});

test('a tombstone excludes the mandate, including its older values', () => {
  const input = fixture();
  const removed = replacement(input.rows[0], { operation: 'remove' });
  input.rows.push(removed, structuredClone(removed));
  const snap = evaluate(input, policy);
  assert.deepEqual(snap.report(id).own, { denominator: 79, counts: [7, 19, 39] });
  assert.equal(snap.audit.removed, 1);
  assert.equal(snap.audit.qualifyingEngagements, 843);
  input.rows.push(replacement(removed, { operation: 'replace' }));
  hidden(report(input), 'quality');
});

test('conflicting mandates, multiple origins and recycled source keys are quarantined', () => {
  for (const change of [
    { accepted: '2026-04-01' }, { partner: 'FX04' }, { mandate: 'SYN-M880000' }, { sourceRow: 'SYN-R880000' },
  ]) {
    const input = fixture();
    input.rows.push({ ...input.rows[0], ...change });
    hidden(report(input), 'quality');
  }
});

test('invalid latest versions cannot fall back to a prior plausible measurement', () => {
  for (const change of [
    { origin: 'CRM' }, { verified: false }, { feeUnit: 'day' }, { feeBand: null },
    { currency: 'USD' }, { accepted: '2026-11-31' }, { accepted: '2025-01-05' }, { observed: '2026-12-23' },
    { country: 'EU' }, { opened: 'future' }, { actualDays: -1 }, { outcome: 'shortlisted' },
    { revision: 3, replaces: 2 }, { revision: 2, replaces: 0 }, { expectedDays: 0 },
  ]) {
    const input = fixture();
    const updated = { ...replacement(input.rows[0]), ...change };
    if (change.origin) updated.origin = 'ATS';
    input.rows.push(updated);
    hidden(report(input), 'quality');
  }
});

test('fail closed during refresh, recover from a gap, and never revive revoked permission from an old response', async () => {
  const session = reviewSession(policy);
  const load = name => session.load(() => scenario(name));
  assert.ok(await load('current'));
  assert.equal(await load('missing'), false);
  hidden(session.read(id), 'gap');
  assert.equal(await session.load(() => { throw new Error('offline'); }), false);
  hidden(session.read(id), 'unavailable');
  assert.ok(await load('corrected'));
  assert.equal(session.read(id).own.counts[2], 44);
  let done;
  const pending = session.load(() => new Promise(resolve => { done = resolve; }));
  hidden(session.read(id), 'loading');
  assert.equal(await load('withdrawn'), false);
  hidden(session.read(id), 'permission');
  done(fixture());
  assert.equal(await pending, false);
  assert.equal(await load('current'), false);
  hidden(session.read(id), 'permission');
});

test('no differencing between successive displays of changed peer counts', async () => {
  const session = reviewSession(policy);
  assert.ok(await session.load(fixture));
  const input = fixture();
  const row = input.rows.find(r => r.partner === 'FX02' && belongs(r, id));
  input.rows.push(replacement(row, { accepted: addDays(row.opened, 32) }));
  assert.equal(report(input).peers.counts[2], 259);
  assert.equal(await session.load(() => input), false);
  hidden(session.read(id), 'review');
});

test('holes in a calendar, insufficient observation and unbacked deletions block the edition', () => {
  const input = fixture();
  delete input.feeds[20];
  hidden(report(input), 'gap');
  const slots = fixture();
  delete slots.partners[0].roles[1];
  hidden(report(slots), 'permission');
  const partial = fixture();
  const row = partial.rows.find(r => r.outcome === 'open');
  row.observed = addDays(row.opened, 29);
  hidden(report(partial), 'quality');
  row.observed = addDays(row.opened, 30);
  assert.equal(report(partial).status, 'ready');
  row.operation = 'remove';
  hidden(report(partial), 'quality');
});

test('peer records in cells without a comparable own book cannot qualify the edition', () => {
  const input = fixture();
  input.rows = input.rows.filter(r => belongs(r, id) || (belongs(r, 'us-cto') && r.partner !== buyer));
  for (const row of input.rows.filter(r => r.partner === buyer && r.outcome === 'open').slice(0, 12)) {
    Object.assign(row, { outcome: 'accepted', accepted: row.opened });
  }
  assert.equal(input.rows.filter(r => r.outcome === 'accepted').length, 500);
  const snapshot = evaluate(input, policy);
  assert.equal(snapshot.audit.qualifyingEngagements, 360);
  hidden(snapshot.report(id), 'coverage');
});

test('late withdrawals override newer responses, earlier stale partners and missing days', async () => {
  for (const field of ['generated', 'partners', 'feeds']) {
    const test = scenario('withdrawn');
    if (field === 'generated') test.generated = cutoff;
    if (field === 'partners') test.partners[0].through = addDays(cutoff, -5);
    if (field === 'feeds') test.feeds.pop();
    const session = reviewSession(policy);
    let deliver;
    const delayed = session.load(() => new Promise(resolve => { deliver = resolve; }));
    assert.equal(await session.load(fixture), false);
    hidden(session.read(id), 'loading');
    deliver(test);
    assert.equal(await delayed, false);
    hidden(session.read(id), 'permission');
    assert.equal(await session.load(fixture), false);
    hidden(session.read(id), 'permission');
  }
});

test('separate review sessions reject changed peers, missing keys and new identities for old rows', async () => {
  for (const alter of [
    input => { input.rows.splice(input.rows.findIndex(r => r.outcome === 'open'), 1); },
    input => { input.rows.push({ ...input.rows[0], mandate: 'SYN-M800011', sourceRow: 'SYN-R800011' }); },
    input => { input.partners[1].group = buyer; },
    input => {
      const row = input.rows.find(r => r.partner === 'FX02' && belongs(r, id));
      input.rows.push(replacement(row, { accepted: addDays(row.opened, 32) }));
    },
  ]) {
    const input = fixture();
    alter(input);
    assert.equal(report(input).status, 'ready');
    const session = reviewSession(policy);
    assert.equal(await session.load(() => input), false);
    hidden(session.read(id), 'review');
    assert.equal(await session.load(() => scenario('corrected')), true);
    assert.equal(session.read(id).own.counts[2], 44);
  }
});

test('the fixture register prevents silent rewriting and rollback of an accepted correction', async () => {
  const session = reviewSession(policy);
  const edited = fixture();
  const row = edited.rows.find(r => r.partner === buyer && r.outcome === 'open');
  Object.assign(row, { accepted: row.opened, outcome: 'accepted' });
  assert.equal(await session.load(() => edited), false);
  hidden(session.read(id), 'review');
  const corrected = scenario('corrected');
  assert.ok(await session.load(() => corrected));
  assert.equal(await session.load(fixture), false);
  hidden(session.read(id), 'review');
  const changed = structuredClone(corrected);
  changed.rows.at(-1).accepted = addDays(changed.rows.at(-1).opened, 13);
  assert.equal(await session.load(() => changed), false);
  hidden(session.read(id), 'review');
  assert.ok(await session.load(() => corrected));
  assert.deepEqual(session.read(id).own.counts, [8, 24, 44]);
});

test('the local review consumes the restricted projection for every scenario', async () => {
  const { cases, project } = await import('./fixtures/benchmark/replay.mjs');
  for (const name of cases) {
    const reports = await project(name);
    assert.doesNotMatch(JSON.stringify(reports), /FX\d|SYN-|row|audit|qualifying|partner|mandate|fee|group/i);
    for (const [key, r] of Object.entries(reports)) {
      if (['current', 'corrected'].includes(name) && ['uk-cfo', 'us-cfo', 'us-cto'].includes(key)) {
        assert.equal(r.status, 'ready');
        continue;
      }
      hidden(r, r.reason);
    }
  }
});

test('ten firms with fifty cases each have no allowance for an immature or removed acceptance', () => {
  const book = fixture();
  book.partners = book.partners.slice(0, 10);
  // Build a limiting case with 25 CFO assignments in each of two countries,
  // balanced across all four intervals. Only matched, mature cases qualify.
  book.rows = book.partners.flatMap(p => {
    p.annualEngagements = 50;
    return ['UK', 'US'].flatMap(country => book.rows
      .filter(r => r.partner === p.partner && r.role === 'CFO' && r.country === country)
      .slice(0, 25)
      .map((r, i) => ({ ...r, accepted: addDays(r.opened, [6, 10, 23, 25, 35][i % 5]),
        actualDays: null, cancelled: null, outcome: 'accepted' })));
  });
  const full = evaluate(book, policy);
  assert.equal(full.audit.qualifyingEngagements, 500);
  assert.equal(full.audit.independentGroups, 10);
  assert.equal(full.report(id).status, 'ready');
  assert.equal(full.report('us-cfo').status, 'ready');
  assert.equal(full.audit.productionEligible, false);
  const young = structuredClone(book);
  const opened = addDays(cutoff, -29);
  Object.assign(young.rows[0], { opened, accepted: addDays(opened, 6) });
  const removed = structuredClone(book);
  removed.rows.push(replacement(removed.rows[0], { operation: 'remove' }));
  for (const changed of [young, removed]) {
    const check = evaluate(changed, policy);
    assert.equal(check.audit.qualifyingEngagements, 499);
    for (const key of ['uk-cfo', 'us-cfo']) hidden(check.report(key), 'coverage');
  }
});
