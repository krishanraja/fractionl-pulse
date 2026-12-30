import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DataForSeoError,
  DEEP_JOBS_TIMEOUT_MS,
  LINKEDIN_TIMEOUT_MS,
  TRENDS_TIMEOUT_MS,
  dataForSeoGet,
  dataForSeoPost,
  parseGoogleJobs,
  parseOrganicCount,
  parsePeopleAlsoAsk,
  parseRelatedQueries,
  parseTrendsSeries,
  recentTermAverage,
  requireTaskResult,
  validateDataForSeoEnvelope,
} from './dataforseo.ts';

test('parses valid Trends, related-query, organic, PAA, and Jobs fixtures', () => {
  const graphTask = {
    status_code: 20000,
    result: [{ items: [{ type: 'google_trends_graph', data: [{ values: [25, 50] }, { values: [30, 60] }] }] }],
  };
  assert.deepEqual(parseTrendsSeries(graphTask), [[25, 50], [30, 60]]);

  // Absence stays absent. A null value, and every value inside a period Google
  // marks missing_data, must come back as null rather than 0 — a 0 here is a
  // measured floor and would be averaged in as a real reading.
  const sparseTask = {
    status_code: 20000,
    result: [{ items: [{ type: 'google_trends_graph', data: [
      { values: [10, null] },
      { values: [20, 40], missing_data: true },
      { values: [{ value: null }, { value: 60 }] },
    ] }] }],
  };
  assert.deepEqual(parseTrendsSeries(sparseTask), [[10, null], [null, null], [null, 60]]);

  // The tail average skips unmeasured points instead of counting them as zero.
  const sparse = parseTrendsSeries(sparseTask);
  assert.equal(recentTermAverage(sparse, 0, 4), 10);
  assert.equal(recentTermAverage(sparse, 1, 4), 60);
  assert.equal(recentTermAverage([[null, null]], 0, 4), null);

  const relatedTask = {
    status_code: 20000,
    result: [{ items: [{
      type: 'google_trends_queries_list',
      data: {
        top: [{ query: 'fractional cfo cost', value: 80 }],
        rising: [{ query: 'fractional ai officer', value: 120 }],
      },
    }] }],
  };
  assert.deepEqual(parseRelatedQueries(relatedTask), [
    { query: 'fractional cfo cost', value: 80 },
    { query: 'fractional ai officer', value: 120 },
  ]);

  const organicTask = {
    status_code: 20000,
    result: [{
      se_results_count: 321,
      items: [{ type: 'people_also_ask', items: [{ title: 'What does a fractional CFO cost?', url: 'https://example.com' }] }],
    }],
  };
  assert.equal(parseOrganicCount(organicTask), 321);
  assert.deepEqual(parsePeopleAlsoAsk(organicTask), [{ question: 'What does a fractional CFO cost?', url: 'https://example.com' }]);

  const jobsTask = { status_code: 20000, result: [{ items: [{ type: 'google_jobs', title: 'Fractional CFO' }] }] };
  assert.equal(parseGoogleJobs(jobsTask).length, 1);
});

test('accepts valid empty results without inventing data', () => {
  const emptyTask = { status_code: 20000, result: [{ items: [], se_results_count: 0 }] };
  assert.deepEqual(parseTrendsSeries(emptyTask), []);
  assert.deepEqual(parseRelatedQueries(emptyTask), []);
  assert.deepEqual(parsePeopleAlsoAsk(emptyTask), []);
  assert.deepEqual(parseGoogleJobs(emptyTask), []);
  assert.equal(parseOrganicCount(emptyTask), 0);
});

test('rejects missing tasks', () => {
  assert.throws(
    () => validateDataForSeoEnvelope({ status_code: 20000, tasks: [] }),
    /did not contain any tasks/,
  );
});

test('rejects delayed or missing task results', () => {
  assert.throws(
    () => requireTaskResult({ status_code: 20000, result: null }),
    /missing or delayed/,
  );
});

test('does not retry a rate-limited paid POST', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ status_code: 40203, status_message: 'Rate limit exceeded', tasks: [] }), { status: 429 });
  };
  await assert.rejects(
    dataForSeoPost('/serp/google/organic/live/advanced', [{ keyword: 'fractional CFO' }],
      { login: 'login', password: 'password' }, { fetchImpl }),
    (error: unknown) => error instanceof DataForSeoError && error.httpStatus === 429,
  );
  assert.equal(calls, 1);
});

test('rejects HTTP 200 when a task has an error status', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    status_code: 20000,
    status_message: 'Ok.',
    tasks_error: 1,
    tasks: [{ status_code: 40501, status_message: 'Invalid Field', result: null }],
  }), { status: 200 });
  await assert.rejects(
    dataForSeoPost('/keywords_data/google_trends/explore/live', [{ keywords: ['fractional CFO'] }],
      { login: 'login', password: 'password' }, { fetchImpl }),
    /DataForSEO task failed \(40501\)/,
  );
});

test('depthReceipt tells a provider cap from a measured count', async () => {
  const { depthReceipt } = await import('./dataforseo.ts');
  assert.deepEqual(depthReceipt(10, 10), { requested_depth: 10, returned_count: 10, at_cap: true, truncated: true });
  assert.deepEqual(depthReceipt(10, 7), { requested_depth: 10, returned_count: 7, at_cap: false, truncated: false });
  assert.deepEqual(depthReceipt(100, 100).at_cap, true);
  assert.equal(depthReceipt(Number.NaN, 4).at_cap, false);
});

test('parseOrganicItemsCount counts the page, not the estimate', async () => {
  const { parseOrganicItemsCount, parseOrganicCount } = await import('./dataforseo.ts');
  const task = { status_code: 20000, result: [{ se_results_count: 5400, items: [{}, {}, {}] }] };
  assert.equal(parseOrganicItemsCount(task as never), 3);
  assert.equal(parseOrganicCount(task as never), 5400);
});

test('JOBS_REQUEST keeps production at depth 10 in the US', async () => {
  const { JOBS_REQUEST, TRIAL_DEPTH } = await import('./dataforseo.ts');
  assert.equal(JOBS_REQUEST.depth, 10);
  assert.equal(JOBS_REQUEST.location_code, 2840);
  assert.equal(TRIAL_DEPTH, 100);
});

test('vendor failure messages keep a checked numeric status only', () => {
  for (const code of [40210, 40101, 40300, 50000, -1, 'DO_NOT_RETAIN', null]) {
    for (const task of [true, false]) {
      const error = { status_code: code, status_message: 'DO_NOT_RETAIN' };
      assert.throws(() => validateDataForSeoEnvelope((task ? { status_code: 20000, tasks: [error] } : error) as never),
        (e: unknown) => {
          assert.ok(e instanceof DataForSeoError);
          assert.equal(e.statusCode, typeof code === 'number' && code > 0 ? code : undefined);
          assert.doesNotMatch(e.message + JSON.stringify(e), /DO_NOT_RETAIN/);
          return true;
        });
    }
  }
});

test('slow DataForSEO reads get the time they need, inside the ingest budget', async (t) => {
  const asked: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { asked.push(ms); return new AbortController().signal; });
  const login = { login: 'a', password: 'b' };
  const fetchImpl = (async () => Response.json({ status_code: 20000, tasks: [{ status_code: 20000, result: [] }] })) as typeof fetch;
  await dataForSeoPost('/x', [{}], login, { fetchImpl });
  await dataForSeoPost('/x', [{}], login, { fetchImpl, timeoutMs: TRENDS_TIMEOUT_MS });
  await dataForSeoGet('/x', login, { fetchImpl });
  await dataForSeoGet('/x', login, { fetchImpl, timeoutMs: DEEP_JOBS_TIMEOUT_MS });
  assert.deepEqual(asked, [25000, TRENDS_TIMEOUT_MS, 15000, DEEP_JOBS_TIMEOUT_MS]);

  const source = (name: string) => readFileSync(new URL(`../${name}/index.ts`, import.meta.url), 'utf8');
  const ingest = source('ingest-signals');
  const budget = Number(ingest.match(/PER_COLLECTOR_MS = ([\d_]+)/)?.[1].replaceAll('_', ''));
  assert.ok(TRENDS_TIMEOUT_MS > 25000 && TRENDS_TIMEOUT_MS < budget, `trends ${TRENDS_TIMEOUT_MS}, budget ${budget}`);
  assert.ok(LINKEDIN_TIMEOUT_MS > 25000 && LINKEDIN_TIMEOUT_MS < budget, `linkedin ${LINKEDIN_TIMEOUT_MS}, budget ${budget}`);
  assert.match(ingest, /organic\/live\/advanced'[\s\S]{0,400}timeoutMs: LINKEDIN_TIMEOUT_MS/);
  assert.match(ingest, /google_trends\/explore\/live'[\s\S]{0,600}timeoutMs: TRENDS_TIMEOUT_MS/);
  assert.match(source('collect-trials'), /task_get\/advanced[^\n]*timeoutMs: DEEP_JOBS_TIMEOUT_MS/);
});
