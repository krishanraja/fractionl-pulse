// Controls for the input watch, built from the 2026-11-13 DataForSEO outage.
// Run with `npm run test:watch`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCOUNT_REFUSAL, alertBody, barBody, findAtBar, findInputAlerts, publicHealth } from './input-watch-lib.mjs';

const TODAY = '2026-11-13';
const healthy = (source) => ({ source, status: 'healthy', last_success: `${TODAY}T06:01:04Z`, last_checked: `${TODAY}T06:01:04Z`, metadata: { last_error: null } });
const failed = (source, last_error, extra = {}) => ({ source, status: 'failed', last_success: '2026-11-12T06:00:49Z', last_checked: `${TODAY}T06:01:04Z`, metadata: { last_error, ...extra } });
const LOGIN_401 = 'DataForSEO HTTP 401: You are not authorized to access this resource. See your login details here: https://app.dataforseo.com/api-access .';

test('a provider refusing the login alerts on the first day', () => {
  const alerts = findInputAlerts({
    today: TODAY,
    inputs: { serpapi_linkedin: { missed: [TODAY] }, adzuna: { missed: [] } },
    health: [failed('serpapi_linkedin', LOGIN_401, { provider: 'dataforseo' }), healthy('adzuna')],
  });
  assert.deepEqual(alerts.map((a) => [a.source, a.rule, a.provider]), [['serpapi_linkedin', 'account', 'dataforseo']]);
});

test('a single ordinary miss is noise, two in a row is an incident', () => {
  const health = [failed('serpapi_jobs', 'No prepared DataForSEO Jobs tasks for 2026-11-13')];
  assert.deepEqual(findInputAlerts({ today: TODAY, inputs: { serpapi_jobs: { missed: [TODAY] } }, health }), []);
  const two = findInputAlerts({ today: TODAY, inputs: { serpapi_jobs: { missed: ['2026-11-12', TODAY] } }, health });
  assert.deepEqual(two.map((a) => a.rule), ['missed']);
});

test('misses that are not consecutive and current do not alert', () => {
  const inputs = { newsapi: { missed: ['2026-11-01', '2026-11-02', '2026-11-11'] } };
  assert.deepEqual(findInputAlerts({ today: TODAY, inputs, health: [healthy('newsapi')] }), []);
});

test('a stale refusal does not alert once the input has recovered', () => {
  const recovered = { ...failed('serpapi_linkedin', LOGIN_401), status: 'healthy', last_success: `${TODAY}T06:01:04Z` };
  assert.deepEqual(findInputAlerts({ today: TODAY, inputs: { serpapi_linkedin: { missed: [] } }, health: [recovered] }), []);
  const old = { ...failed('serpapi_linkedin', LOGIN_401), last_checked: '2026-11-10T06:00:00Z' };
  assert.deepEqual(findInputAlerts({ today: TODAY, inputs: { serpapi_linkedin: { missed: [] } }, health: [old] }), []);
});

test('a missing health row still lets the missed rule fire', () => {
  const alerts = findInputAlerts({ today: TODAY, inputs: { trial_trends: { missed: ['2026-11-12', TODAY] } }, health: [] });
  assert.deepEqual(alerts.map((a) => [a.rule, a.detail]), [['missed', 'no row collected and no error recorded']]);
});

test('the refusal pattern separates account failures from transient ones', () => {
  for (const e of [LOGIN_401, 'DataForSEO request failed (40100): You are not authorized', 'DataForSEO HTTP 402: Payment Required',
    'DataForSEO task failed (40210): insufficient funds', 'HTTP 403 Forbidden', 'Invalid API key', 'DataForSEO credentials are not configured']) {
    assert.ok(ACCOUNT_REFUSAL.test(e), e);
  }
  for (const e of ['HTTP 429 Too Many Requests', 'HTTP 503 Service Unavailable', 'no Trends reading collected today',
    'No prepared DataForSEO Jobs tasks for 2026-11-13', 'zero works across all phrases', '403 results returned']) {
    assert.ok(!ACCOUNT_REFUSAL.test(e), e);
  }
});

test('the issue body says what only Krish can do and escapes table pipes', () => {
  const body = alertBody({ today: TODAY, alerts: [
    { source: 'serpapi_linkedin', rule: 'account', detail: LOGIN_401, last_success: '2026-11-12', provider: 'dataforseo' },
    { source: 'trial_trends', rule: 'missed', detail: 'a | b', last_success: '2026-11-12', provider: null },
  ] });
  assert.match(body, /only Krish can fix this/);
  assert.match(body, /Missed today and yesterday/);
  assert.match(body, /a \\\| b/);
  assert.doesNotMatch(body, /\u2014/, 'no em dashes');
});

test('inputs that miss single days are listed once they have no miss left (2026-12-21)', () => {
  const inputs = {
    adzuna: { delivered: 30, missed: [], clear_on: null },
    sec_edgar: { delivered: 27, missed: ['2026-12-02', '2026-12-09', '2026-12-17'], clear_on: null },
    trial_wikipedia: { delivered: 26, missed: ['2026-11-25', '2026-12-01', '2026-12-10', '2026-12-21'], clear_on: '2026-12-25' },
    census_bfs_pbs: { error: 'unreadable' },
  };
  const atBar = findAtBar({ inputs });
  assert.deepEqual(atBar.map((a) => [a.source, a.below]), [['trial_wikipedia', true], ['sec_edgar', false]]);
  const body = barBody({ today: '2026-12-21', atBar, health: [{ source: 'sec_edgar', metadata: { last_error: 'a | b' } }] });
  assert.match(body, /`trial_wikipedia` \| 26 \| \*\*below\*\* .* 2026-12-25/);
  assert.match(body, /a \\\| b/);
  assert.deepEqual(findAtBar({ inputs: { adzuna: inputs.adzuna } }), []);
});

test('27 deliveries remain eligible while the warning asks for vigilance', () => {
  const atBar=findAtBar({inputs:{newsapi:{delivered:27, missed:['2026-12-01','2026-12-02','2026-12-03']}}});
  const body=barBody({today:'2026-12-22',atBar});
  assert.equal(atBar.length,1);
  assert.equal(atBar[0].below,false);
  assert.match(body,/0 below.*1 exactly at/);
  assert.match(body,/27 passes the delivery test/);
  assert.doesNotMatch(body,/cannot start or hold/);
});

test('older provider responses do not travel with the issue or receipt', () => {
  for (const [detail, expected, account] of [
    ['HTTP 401 received from example.invalid/NOT_FOR_DISPLAY', 'HTTP 401', true],
    ['HTTP 429 seen, NOT_FOR_DISPLAY', 'HTTP 429', false],
    ['HTTP 503 received, NOT_FOR_DISPLAY', 'HTTP 503', false],
    ['Unknown connection reason NOT_FOR_DISPLAY', 'Provider connection failed', false],
    ['held by the anomaly guard (z 14.8)', 'held by the anomaly guard (z 14.8)', false],
    ['DataForSEO task failed (40210): NOT_FOR_DISPLAY', 'DataForSEO request failed (40210)', true],
  ]) {
    const source = 'serpapi_jobs';
    const row = publicHealth({ ...failed(source, detail), metadata: { provider: 'NOT_FOR_DISPLAY', last_error: detail } });
    assert.equal(row.metadata.last_error, expected);
    const a = findInputAlerts({ today: TODAY, inputs: { [source]: { missed: [TODAY] } }, health: [row] });
    assert.equal(a[0]?.rule === 'account', account);
    const atBar = findAtBar({ inputs: { [source]: { delivered: 27 } } });
    const report = barBody({ today: TODAY, atBar, health: [row] });
    assert.doesNotMatch(JSON.stringify([row, a, report]), /NOT_FOR_DISPLAY/);
  }
});

// DataForSEO Appendix, Errors, checked 22 Dec 2026. These are response
// codes inside the JSON envelope, independent of the transport status.
for (const [code, account, reason] of [
  [40100, true, 'not authorised'], [40101, false, 'internal search engine error'],
  [40102, false, 'no results'], [40103, false, 'execution failed'],
  [40104, true, 'verification required'], [40105, false, 'deleted task'],
  [40106, false, 'partial results'], [40107, false, 'timeout'],
  [40200, true, 'payment required'], [40201, true, 'access paused'],
  [40202, false, 'rate limit'], [40203, true, 'cost limit'],
  [40204, true, 'subscription required'], [40205, false, 'hourly duplicate limit'],
  [40206, false, 'daily duplicate limit'], [40207, true, 'address restriction'],
  [40208, true, 'account blocked'], [40209, false, 'concurrent query limit'],
  [40210, true, 'insufficient funds'],
]) {
  test(`DataForSEO ${code} • ${reason}`, () => {
    const source = 'serpapi_linkedin';
    const health = [publicHealth(failed(source, `DataForSEO request failed (${code}): untrusted diagnostic`))];
    for (const missed of [[TODAY], ['2026-11-12', TODAY]]) {
      const alerts = findInputAlerts({ today: TODAY, inputs: { [source]: { missed } }, health });
      assert.deepEqual(alerts.map(a => a.rule), account ? ['account'] : missed.length === 2 ? ['missed'] : []);
    }
    assert.doesNotMatch(JSON.stringify(health), /untrusted/);
  });
}
