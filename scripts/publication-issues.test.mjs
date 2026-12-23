import assert from 'node:assert/strict';
import test from 'node:test';
import { host as issueHost, http } from './fixtures/issue-host.mjs';
import { needsReport, report } from './publication-issues.cjs';
import { VOTERS } from '../supabase/functions/_shared/source-health.ts';
import { findAtBar } from './input-watch-lib.mjs';

const date = '2026-12-22';
const summary = { date, recorded: { date, score: 9.5 }, streak_days_at_10: 0, streak_target_days: 30 };

const human = { login: 'another-user' };
const stateLabel = 'pulse-status';

function observation({ failed = false, pending = [], refused = [], missed = [], unknown = [], below = {} } = {}) {
  const sources = VOTERS.map(source => ({
    source,
    state: unknown.includes(source) ? 'unverified' :
      [...refused, ...missed, ...pending].includes(source) ? 'failed' : 'healthy',
    alert: refused.includes(source) ? 'account' : missed.includes(source) ? 'missed' : null,
  }));
  const inputs = Object.fromEntries(sources.map(s => {
    const count = 30 - (below[s.source] ?? (s.state === 'healthy' ? 30 : 28));
    const from = s.state === 'healthy' ? 2 : 0;
    const days = Array.from({ length: count }, (_, i) =>
      new Date(Date.parse(date) - (from + i) * 86400000).toISOString().slice(0, 10)).sort();
    s.last_reading = from ? date : '2026-12-20';
    s.health_status = s.state;
    return [s.source, { delivered: 30 - count, missed: days }];
  }));
  const alerts = sources.filter(s => s.alert).map(s => ({ source: s.source, rule: s.alert }));
  const held = [...refused, ...missed, ...pending];
  const watch = {
    date, alerts, receipt: { kind: 'input-watch', date, sources }, body: 'An input failed.',
    bar: { inputs: findAtBar({ inputs }), body: 'Delivery below threshold.' },
    recovery: { complete: !unknown.length && !held.length, unverified: unknown, pending: held },
  };
  const check = { exit: failed ? 1 : 0,
    text: (failed ? 'FAIL  Dated document\n0/1' : 'PASS  Dated document\n1/1') + ' publication checks passed for ' + date };
  return {
    date, summary, watch, check, cite: { ...summary, inputs, score: 8.5 },
    render: ({ check, open, saved }) => [saved ? '## Recorded 9.5 / 10 on ' + date + ' · streak' : 'Unconfirmed', check,
      open?.map(i => '#' + i.number).join(', ') ?? 'List missing'].join('\n'),
  };
}

function host() {
  const fixture = issueHost();
  return { ...fixture, run: data => report(fixture.API, data), due: () => needsReport(fixture.API, summary) };
}

const missed = { missed: ['trial_trends'], below: { trial_trends: 22, serpapi_linkedin: 17, trial_wikipedia: 26, sec_edgar: 27 } };
const prior = f => f.add(stateLabel, 'Pulse status (rewritten daily)', '21 December');

test('reads outlast a nine-second issue outage and keep the publication and input alerts independent', async () => {
  const f = host();
  prior(f);
  f.faults.before = () => { if (f.waits.reduce((n, d) => n + d, 0) < 10000) throw http(503); };
  await f.run(observation({ ...missed, failed: true }));
  assert.deepEqual(f.waits, [1000, 3000, 9000]);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.failed, ['Publication check failed.']);
  assert.deepEqual(f.outputs.map(([k]) => k), ['publication', 'input']);
  assert.match(f.all(stateLabel)[0].body, /#2, #3, #4/);
  assert.equal(await f.due(), false);
});

test('a saved score alone cannot suppress repair after all four issue labels return 503', async () => {
  const f = host(), old = prior(f);
  f.faults.before = () => { throw http(503); };
  await f.run(observation(missed));
  assert.deepEqual(f.writes, []);
  assert.equal(old.body, '21 December');
  assert.ok(f.waits.reduce((n, d) => n + d, 0) <= 45000);
  assert.equal(f.failed.length, 1);
  assert.deepEqual([...new Set(f.reads.map(r => r.tag))].sort(), ['input-bar', 'input-failure', 'publication-check', stateLabel]);
  f.faults.before = () => {};
  assert.ok(await f.due());
  await f.run({ ...observation(missed), repair: true });
  assert.deepEqual(f.outputs, []);
  assert.match(old.body, /9.5 \/ 10 on 2026-12-22/);
  assert.match(old.body, /#2, #3/);
  assert.match(f.all('input-bar')[0].title, /serpapi_linkedin, trial_trends, trial_wikipedia, sec_edgar/);
  assert.equal(f.all('input-failure').length, 1);
  assert.ok(f.pinned.has(old.number));
  const count = f.writes.length;
  assert.equal(await f.due(), false);
  assert.equal(f.writes.length, count);
  assert.ok(f.all(stateLabel)[0].body.endsWith('<!-- pulse-report:2026-12-22:9.5:0:30 -->'));
});

for (const error of [http(401), http(403), http(429, '120'), http(503, '90'), http(400)]) {
  test('never spin on authorisation, permanent failures or long server waits • ' + error.status, async () => {
    const f = host();
    f.faults.before = () => { throw error; };
    await assert.rejects(f.due());
    assert.deepEqual(f.waits, []);
    assert.deepEqual(f.writes, []);
  });
}

test('honour a short retry-after on rate limits and recover a read interrupted by a reset', async () => {
  const f = host(), errors = [http(429, '5'), Object.assign(new Error(), { code: 'ECONNRESET' })];
  f.faults.before = () => { if (errors.length) throw errors.shift(); };
  assert.ok(await f.due());
  assert.deepEqual(f.waits, [5000, 3000]);
});

test('lost label, create, update, pin, comment and close replies each cause one write', async () => {
  const f = host();
  f.faults.after = () => { throw http(502); };
  await f.run(observation({ ...missed, failed: true }));
  await f.run(observation({ ...missed, failed: true }));
  await f.run(observation());
  await f.run(observation());
  assert.deepEqual(f.errors, []);
  assert.equal(await f.due(), false);
  assert.equal(f.writes.filter(w => w.kind === 'create').length, 4);
  assert.equal(f.writes.filter(w => w.kind === 'label').length, 4);
  assert.equal(f.writes.filter(w => w.kind === 'pin').length, 1);
  assert.equal(f.writes.filter(w => w.kind === 'comment').length, 3);
  assert.equal(f.writes.filter(w => w.kind === 'close').length, 3);
  assert.equal(f.writes.filter(w => w.kind === 'edit').length, 1);
});

test('a lost readback cannot give a completion stamp and a later run finds the existing alert', async () => {
  const f = host();
  f.faults.before = (kind, label) => { if (kind === 'get' && label === 'input-failure') throw http(403); };
  await f.run(observation(missed));
  assert.equal(f.failed.length, 1);
  assert.match(f.all(stateLabel)[0].body, /Reporting incomplete/);
  assert.ok(await f.due());
  f.faults.before = () => {};
  await f.run({ ...observation(missed), repair: true });
  assert.equal(await f.due(), false);
  assert.equal(f.all('input-failure').length, 1);
  assert.deepEqual(f.comments, []);
  assert.deepEqual(f.outputs, []);
});

test('no unverified health, unknown date, empty evidence or conflicting receipt closes an issue', async () => {
  const f = host();
  await f.run(observation(missed));
  for (const item of [
    observation({ unknown: ['newsapi'] }),
    { ...observation(), watch: null },
    { ...observation(), check: null, watch: { ...observation().watch, date: '2026-12-21' } },
    { ...observation(), cite: { inputs: {}, date } },
    { ...observation(), watch: { ...observation().watch, alerts: [{ source: 'newsapi', rule: 'account' }] } },
  ]) {
    await f.run(item);
    assert.equal(f.all('input-failure')[0].state, 'open');
    assert.equal(f.all('input-bar')[0].state, 'open');
    assert.ok(await f.due());
  }
  await f.run(observation({ pending: ['newsapi'] }));
  assert.equal(f.all('input-failure')[0].state, 'open');
  await f.run(observation());
  assert.equal(f.all('input-failure')[0].state, 'closed');
  assert.equal(await f.due(), false);
});

test('one account refusal opens a named issue without a paid investigation, and another cause remains visible', async () => {
  const f = host();
  await f.run(observation({ refused: ['newsapi'] }));
  assert.deepEqual(f.outputs, []);
  assert.match(f.all('input-failure')[0].title, /Provider refused Pulse: newsapi/);
  await f.run(observation(missed));
  await f.run(observation(missed));
  assert.equal(f.comments.length, 1);
  assert.match(f.comments[0].body, /trial_trends-missed/);
  assert.deepEqual(f.outputs, []);
});

test('a pull request or issue with the same label is never closed, and a reader cannot suppress a bot comment', async () => {
  const f = host();
  const pr = f.add('publication-check', 'Publication check failed 2026-12-21', '', { pull_request: {} });
  const manual = f.add('publication-check', 'Manual review', '', { user: human });
  const thread = f.add('publication-check', 'Publication check failed 2026-12-21', 'Original');
  f.comments.push({ issue_number: thread.number, user: human, body: '<!-- pulse-issue:2026-12-22:resolved -->' });
  await f.run(observation());
  assert.equal(pr.state, 'open');
  assert.equal(manual.state, 'open');
  assert.equal(thread.state, 'closed');
  assert.equal(f.comments.length, 2);
  assert.equal(await f.due(), false);
});

test('ambiguous ownership, duplicate bot threads or missing issue evidence prevent an all-clear', async () => {
  for (const extra of [{ user: human }, {}, { user: null }, { assignees: [] }]) {
    const f = host();
    f.add('input-failure', 'Index input down: a', 'First');
    f.add('input-failure', 'Index input down: b', 'Other', extra);
    await f.run(observation());
    assert.ok(f.all('input-failure').every(i => i.state === 'open'));
    assert.equal(f.failed.length, 1);
    assert.ok(await f.due());
  }
});

test('a nonzero result, missing lines, a mismatched date or an interrupted run cannot close a publication incident', async () => {
  const f = host();
  await f.run(observation({ failed: true }));
  const check = observation().check;
  for (const bad of [{ ...check, exit: 1 }, null, { exit: 0, text: check.text.split('\n')[1] },
    { exit: 0, text: check.text.replace(date, '2026-12-21') }]) {
    await f.run({ ...observation(), check: bad });
    assert.equal(f.all('publication-check')[0].state, 'open');
    assert.ok(await f.due());
  }
});

test('failed persistence exposes the scorer issue and the diagnostic without claiming a completed report', async () => {
  const f = host();
  await f.run({ ...observation(), summary: null });
  assert.deepEqual(f.outputs.map(([k]) => k), ['scorer']);
  assert.match(f.all(stateLabel)[0].body, /Unconfirmed/);
  assert.ok(await f.due());
  assert.equal(f.failed.length, 1);
});

test('an eventually consistent issue list cannot claim there is nothing to fix', async () => {
  const f = host();
  const original = f.API.github.paginate;
  f.API.github.paginate = async (...args) => {
    const items = await original(...args);
    return args[1].labels === 'input-failure' ? [] : items;
  };
  await f.run(observation(missed));
  assert.match(f.all(stateLabel)[0].body, /List missing/);
  assert.equal(f.failed.length, 1);
  assert.ok(await f.due());
  f.API.github.paginate = original;
  await f.run({ ...observation(missed), repair: true });
  assert.equal(f.all('input-failure').length, 1);
  assert.equal(await f.due(), false);
});

test('verify ownership and visible score again before skipping an already marked report', async () => {
  const f = host();
  await f.run(observation());
  const issue = f.all(stateLabel)[0];
  assert.equal(await f.due(), false);
  f.pinned.clear();
  assert.equal(await f.due(), false);
  assert.ok(f.pinned.has(issue.number));
  issue.body = issue.body.replace('Recorded 9.5', 'Recorded 10');
  assert.equal(await f.due(), true);
  issue.assignees = [];
  await assert.rejects(f.due(), /Ambiguous owner/);
});

test('a missing diagnostic identifies the gap and leaves yesterday in the log', async () => {
  const f = host();
  prior(f);
  await f.run({ ...observation(), cite: null });
  assert.match(f.all(stateLabel)[0].body, /Current diagnostic unavailable/);
  assert.ok(await f.due());
  assert.equal(f.failed.length, 1);
});

test('a healthy receipt cannot close a thread against a missed day or contradictory coverage', async () => {
  for (const bad of ['missed today','understated count','missing monthly vote','different day','old list','different bar']) {
    const f = host();
    await f.run(observation(missed));
    const conflict = observation({ below: { trial_trends: 26 } });
    const t = conflict.cite.inputs.trial_trends;
    if (bad === 'missed today') t.missed.splice(-1,1,date);
    if (bad === 'understated count') t.missed.splice(0);
    if (bad === 'missing monthly vote') conflict.cite.inputs.census_bfs_pbs.voted_today = false;
    if (bad === 'different day') conflict.watch.receipt.sources[0].last_reading = '2026-12-20';
    if (bad === 'old list') conflict.watch.receipt.sources[0].health_status = 'failed';
    if (bad === 'different bar') conflict.watch.bar.inputs[0].delivered = 10;
    await f.run(conflict);
    assert.equal(f.all('input-failure')[0].state,'open',bad);
    assert.equal(f.failed.length, 1, bad);
    assert.ok(await f.due(), bad);
  }
});
