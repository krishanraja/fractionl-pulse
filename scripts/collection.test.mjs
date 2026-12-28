import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { preparedJobs } from '../supabase/functions/_shared/job-receipt.ts';
import { edgeFixture, today } from './fixtures/edge.mjs';
import { parseGoogleJobs, parseOrganicCount, parseTrendsSeries } from '../supabase/functions/_shared/dataforseo.ts';

let ledger, fault, posts, writes, calls;
const edge = edgeFixture(({ table, op, data, filters }) => {
  if (fault === table || fault === `${table}.${op}`) return { error: { message: 'storage unavailable' } };
  if (table === 'pipeline_runs' && (op !== 'insert' || data.source === 'prepare-dataforseo-jobs')) {
    if (op === 'read') return { data: structuredClone(ledger) };
    if (op === 'insert' && ledger) return { error: { code: '23505', message: 'duplicate date' } };
    if (op === 'update' && filters.some(([k, col, value]) => k === 'eq' && ledger[col] !== value)) return { data: null };
    if (fault === 'trial save' && data.metadata.trial_tasks) return { error: { message: 'offline' } };
    ledger = { id: 'row-1', ...ledger, ...structuredClone(data) };
    return { data: structuredClone(ledger) };
  }
  if (op === 'read') return { data: [], count: 0 };
  writes[table] = data;
  return { data: filters.some(f => f[0] === 'select') ? data : null };
}, { DATAFORSEO_LOGIN: 'fixture', DATAFORSEO_PASSWORD: 'fixture' });

const prepare = await edge.load('prepare-dataforseo-jobs');
const collect = await edge.load('collect-trials');
const wiki = '?only=trial_wikipedia';
const hn = '?only=trial_hn_wide';
const day = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const ms = date => Date.parse(date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'));
beforeEach(() => {
  edge.now = ms(today);
  ledger = null;
  fault = '';
  posts = [];
  writes = {};
  calls = 0;
  edge.fetch = async (url, opts) => {
    const { hostname, pathname } = new URL(url);
    const i = calls++;
    if (hostname === 'hn.algolia.com') return Response.json(fault === 'missing' ? {} : { nbHits: 0 });
    if (hostname === 'wikimedia.org') {
      if (fault === 'article missing' && pathname.includes('/Fractional_executive/')) return new Response(null, { status: 404 });
      const [from, to] = pathname.split('/').slice(-2).map(ms);
      const lag = i === 0 && typeof fault === 'number' ? fault : 1;
      const items = [];
      for (let t = from; t <= Math.min(to, edge.now - lag * day); t += day) {
        items.push({ timestamp: iso(t).replaceAll('-', '') + '00', views: fault === 'null' ? null : 70 });
      }
      if (fault === 'duplicate') items.push(items[0]);
      return Response.json({ items: fault === 'empty' ? [] : items });
    }
    assert.equal(pathname, '/v3/serp/google/jobs/task_post');
    const req = JSON.parse(opts.body);
    const primary = req[0].depth === 10;
    posts.push(primary ? 'primary' : 'trial');
    const tasks = req.map(data => ({ data, status_code: 20100, id: (primary || fault === 'shared IDs' ? 'task-' : 'trial-') + data.tag.split(':').at(-1) }));
    if (fault === 'transport') throw new Error('connection interrupted');
    if (fault === 'duplicate') tasks[0].id = tasks[1].id;
    if (fault === 'wrong depth') tasks[0].data.depth = 100;
    if (fault === 'wrong country') tasks[0].data.location_code = 2826;
    if (fault === 'wrong language') tasks[0].data.language_code = 'fr';
    if (fault === 'wrong phrase') tasks[0].data.keyword = 'unrelated role';
    if (fault === 'wrong batch') tasks[0].data.tag = tasks[0].data.tag.replace('pulse:', 'pulse-trial:');
    if (fault === 'missing') tasks.pop();
    if (fault === 'mixed') tasks[2].status_code = 40000;
    if (fault === 'missing ID') delete tasks[0].id;
    if (fault === '401 with IDs') return Response.json({ tasks }, { status: 401 });
    return Response.json({ status_code: 20000, tasks: tasks.reverse() });
  };
});

test('a quiet Wikipedia page counts zero on the days it leaves out, and a late page never does', async () => {
  const { freeMeasurements } = await import('../supabase/functions/_shared/free-inputs.ts');
  const shift = (date, n) => iso(ms(date) + n * day);
  const real = globalThis.fetch;
  const read = async (views) => {
    globalThis.fetch = async (url) => {
      const [page, , from, to] = new URL(url).pathname.split('/').slice(-4);
      const items = [];
      for (let t = ms(from); t <= ms(to); t += day) {
        const n = views(page, iso(t));
        if (n) items.push({ timestamp: iso(t).replaceAll('-', '') + '00', views: n });
      }
      return Response.json({ items });
    };
    try { return await freeMeasurements('trial_wikipedia', [today]); } finally { globalThis.fetch = real; }
  };
  const quiet = page => page === 'Fractional_executive';
  // Two silent days inside the week: 7 x 20 + 5 x 7, over seven days.
  const gaps = [shift(today, -3), shift(today, -5)];
  const [row] = await read((page, d) => quiet(page) ? (gaps.includes(d) ? 0 : 7) : 10);
  assert.equal(row.raw_value, 25);
  assert.equal(row.metadata.window_end, shift(today, -1));
  // Nothing yet for the last two days: unknown, so the week ends before them.
  const [late] = await read((page, d) => quiet(page) ? (d > shift(today, -3) ? 0 : 7) : 10);
  assert.equal(late.raw_value, 27);
  assert.equal(late.metadata.window_end, shift(today, -3));
  await assert.rejects(read((page, d) => quiet(page) ? (d > shift(today, -4) ? 0 : 7) : 10), /no complete 7-day window/);
});

test('05:00 rejects unauthorized or invalid job dates before querying a provider', async () => {
  assert.equal((await prepare('', null, {})).code, 403);
  assert.equal((await prepare('?date=2026-02-29')).code, 400);
  assert.equal((await collect('?only=typo')).code, 400);
  assert.equal((await collect(wiki + '&backfill_days=-3')).code, 400);
  assert.equal(calls, 0);
});

test('05:00 matches unordered roles and reuses one batch on duplicate triggers', async () => {
  const pair = await Promise.all([prepare(), prepare()]);
  assert.equal(pair.filter(r => r.code === 200 && !r.body.idempotent).length, 1);
  assert.equal((await prepare()).body.idempotent, true);
  assert.deepEqual(posts, ['primary', 'trial']);
  for (const key of ['tasks', 'trial_tasks']) {
    assert.equal(ledger.metadata[key].length, 6);
    assert.ok(ledger.metadata[key].every(t => t.id === (key === 'tasks' ? 'task-' : 'trial-') + t.category));
  }
});

for (const name of ['missing', 'duplicate', 'missing ID', 'mixed', 'transport', 'wrong phrase', 'wrong depth', 'wrong country', 'wrong language', 'wrong batch', '401 with IDs']) {
  test(`05:00 reconciles ${name} without a second POST`, async () => {
    fault = name;
    assert.equal((await prepare()).code, 502);
    assert.equal(ledger.status, 'error');
    const received = name === 'transport' ? 0 : ['missing', 'missing ID'].includes(name) ? 5 : 6;
    assert.equal(ledger.metadata.reported_task_ids.length, received);
    assert.equal((await prepare('?retry_rejected_auth=true')).code, 409);
    assert.deepEqual(posts, ['primary']);
  });
}

test('05:00 earlier production receipts remain readable, explicit contradictions do not', async () => {
  await prepare();
  const record = ledger.metadata;
  assert.deepEqual(preparedJobs({ tasks:record.tasks },false),record.tasks);
  for(const changes of [{ request:null }, { request:{depth:10} }, { request_count:5 }, { submission_state:'unknown' }]) {
    assert.equal(preparedJobs({ ...record, ...changes },false),null);
  }
  for(const changes of [
    { trial_state:'unconfirmed' }, { trial_request:record.request }, { trial_tasks:record.tasks },
    { trial_request:{ ...record.trial_request, geography:'UK' } },
  ]) {
    assert.equal(preparedJobs({ ...record, ...changes },true),null);
    assert.deepEqual(preparedJobs({ ...record, ...changes },false),record.tasks);
  }
});

test('05:00 a trial echo reusing production IDs leaves only the primary available', async () => {
  fault = 'shared IDs';
  assert.equal((await prepare()).code, 200);
  assert.equal(ledger.metadata.trial_state, 'unconfirmed');
  assert.equal(ledger.metadata.trial_tasks, undefined);
  assert.equal(ledger.metadata.trial_reported_ids.length, 6);
  assert.equal((await prepare()).body.idempotent, true);
  assert.deepEqual(posts, ['primary', 'trial']);
});

test('05:00 two explicit repairs can claim a definitive zero-task 401 only once', async () => {
  ledger = { id: 'row-1', started_at: today + 'T04:00:00Z', status: 'error', error: 'DataForSEO HTTP 401: rejected',
    metadata: { tasks: [], target_date: today } };
  assert.equal((await prepare()).code, 409);
  const retry = '?retry_rejected_auth=true';
  const result = await Promise.all([prepare(retry), prepare(retry)]);
  assert.deepEqual(result.map(r => r.code).sort(), [200, 409]);
  assert.deepEqual(posts, ['primary', 'trial']);
});

test('05:00 missing trial receipt keeps the accepted primary batch immutable', async () => {
  fault = 'trial save';
  assert.equal((await prepare()).code, 502);
  assert.equal(ledger.status, 'success');
  assert.equal(ledger.metadata.tasks.length, 6);
  assert.equal((await prepare()).code, 409);
  assert.deepEqual(posts, ['primary', 'trial']);
});

for (const lag of [1, 2, 3]) {
  test(`05:40 takes a common complete week when one page ends ${lag} days ago`, async () => {
    fault = lag;
    assert.equal((await collect(wiki)).code, 200);
    assert.equal(writes.signals[0].raw_value, 210);
    assert.deepEqual(writes.signals[0].metadata.pages, ['Interim_management', 'Fractional_executive', 'Interim_executive']);
    assert.equal(writes.signals[0].metadata.window_end, iso(ms(today) - lag * day));
    assert.equal(writes.data_source_health[0].status, 'healthy');
  });
}

for (const problem of [4, 'article missing', 'empty', 'duplicate', 'null', 'signals.read', 'signals.upsert', 'data_source_health', 'pipeline_runs']) {
  test(`05:40 surfaces unavailable or unrecorded observations (${problem})`, async () => {
    fault = problem;
    const run = await collect(wiki);
    assert.equal(run.code, 502);
    assert.equal(run.body.ok, false);
    if (!['data_source_health', 'pipeline_runs'].includes(problem)) {
      assert.equal(writes.signals, undefined);
      assert.equal(writes.data_source_health[0].status, 'failed');
    }
    if (problem !== 'pipeline_runs') assert.equal(writes.pipeline_runs.status, 'error');
  });
}

test('05:40 a pre-promotion backfill requires dated windows and never changes today’s health', async () => {
  edge.now = ms('2026-10-26');
  fault = 3;
  const run = await collect(wiki + '&backfill_days=2');
  assert.equal(run.code, 502);
  assert.deepEqual(writes.signals.map(x => [x.date, x.metadata.window_end]), [['2026-10-24', '2026-10-23']]);
  assert.equal(writes.data_source_health, undefined);
});

test('05:40 missing HN counts are excluded, then a genuine zero is stored', async () => {
  fault = 'missing';
  assert.equal((await collect(hn)).code, 502);
  assert.equal(writes.signals, undefined);
  fault = '';
  assert.equal((await collect(hn)).code, 200);
  assert.equal(writes.signals[0].raw_value, 0);
  assert.equal(writes.data_source_health[0].status, 'healthy');
});

test('unmeasured provider results never become measured zeros', () => {
  for (const bad of [null, '', ' ', 'nan', false, -1]) {
    assert.throws(() => parseOrganicCount({ result: [{ se_results_count: bad }] }));
    const graph = { type: 'google_trends_graph', data: [{ values: [bad, 0] }] };
    assert.deepEqual(parseTrendsSeries({ result: [{ items: [graph] }] }), [[null, 0]]);
  }
  for (const invalid of [{}, { items_count: 7, items: [] }, { items_count: 0, items: [{}] },
      { items: [null] }, { items: ['position'] }, { items: {}, items_count: 0 }]) {
    assert.throws(() => parseGoogleJobs({ result: [invalid] }));
  }
  assert.equal(parseGoogleJobs({ result: [{ items: [{ title: 'CFO' }], items_count: 1 }] }).length, 1);
  assert.deepEqual(parseGoogleJobs({ result: [{ items: null, items_count: 0 }] }), []);
});

for (const [problem, manual] of [
  ['explicit zero-task 401', true],
  ['401 with no task count', false],
  ['401 with an incomplete task', false],
  ['401 with unrelated vendor code', false],
  ['401 text without a response', false],
  ['HTTP 200 refusal', false],
  ['invalid reported identifier', false],
  ['invalid response code', false],
]) {
  test(`05:00 manual repair is tied to transport and empty-task evidence • ${problem}`, async () => {
    const raw = 'DO_NOT_RETAIN in a diagnostic';
    const normal = edge.fetch;
    let n = 0;
    edge.fetch = async (url, opts) => {
      // Asking the supplier what it received is free and is not a submission.
      if (/\/(id_list|tasks_ready)$/.test(url)) return new Response(null, { status: 503 });
      n++;
      assert.equal(opts.redirect, 'error');
      if (problem === '401 text without a response') throw Error('DataForSEO HTTP 401: ' + raw);
      const tasks = problem === '401 with no task count' ? undefined :
        problem === '401 with an incomplete task' ? [{}] :
        problem === 'invalid reported identifier' ? [{ id: raw }] : [];
      const code = problem === '401 with unrelated vendor code' ? 40107 : problem === 'invalid response code' ? raw : 40100;
      return Response.json({ tasks, status_code: code, status_message: raw }, { status: problem === 'HTTP 200 refusal' ? 200 : 401 });
    };
    const attempt = await prepare();
    assert.equal(attempt.code, 502);
    assert.equal(n, 1);
    assert.doesNotMatch(JSON.stringify([attempt,ledger]), /DO_NOT_RETAIN/);
    assert.equal(ledger.metadata.rejected_without_tasks, manual);
    edge.fetch = normal;
    assert.equal((await prepare()).code, 409);
    assert.deepEqual(posts, []);
    assert.equal((await prepare('?retry_rejected_auth=true')).code, manual ? 200 : 409);
    assert.deepEqual(posts, manual ? ['primary', 'trial'] : []);
  });
}

test('a malformed trial identifier cannot become a saved role or leak vendor text', async () => {
  const normal = edge.fetch;
  edge.fetch = async (url, options) => {
    const r = await normal(url, options);
    const batch = await r.json();
    if (posts.at(-1) === 'trial') batch.tasks[0].id = 'https://example.invalid/DO_NOT_RETAIN';
    return Response.json(batch);
  };
  const result = await prepare();
  assert.equal(result.code, 200);
  assert.equal(ledger.metadata.trial_state, 'unconfirmed');
  assert.equal(ledger.metadata.trial_reported_ids.length, 5);
  assert.equal(preparedJobs(ledger.metadata, true), null);
  assert.doesNotMatch(JSON.stringify([ledger, result]), /DO_NOT_RETAIN/);
  assert.equal((await prepare()).body.idempotent, true);
  assert.deepEqual(posts, ['primary','trial']);
});
