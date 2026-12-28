// A paid request whose answer was lost is settled with the supplier's own list,
// never by a guess and never by paying twice. The real functions run against a
// disposable database and a made-up supplier that remembers what it received.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { edgeFixture, today } from './fixtures/edge.mjs';
import { migration, postgres, queryDatabase } from './fixtures/postgres.mjs';
import { credentials, sources } from './fixtures/providers.mjs';
import { findInputAlerts } from './input-watch-lib.mjs';
import { addDays, METHOD_V2_EFFECTIVE, METHOD_V2_ID } from '../supabase/functions/_shared/fwi-method.ts';
import { JOB_ROLES } from '../supabase/functions/_shared/job-search.ts';
import { partialInputs } from '../supabase/functions/_shared/partial.ts';

const db = await postgres();
await db.exec(migration('004'));
const query = queryDatabase(db);
const traffic = [];
let remoteFault, dbFault;
const edge = edgeFixture(request => dbFault?.(request)
  ? { error: { message: 'synthetic database failure' }, data: null } : query(request), credentials);
const prepare = await edge.load('prepare-dataforseo-jobs');
const trials = await edge.load('collect-trials');
const calculate = await edge.load('calculate-fwi');
const ingest = await edge.load('ingest-signals');
const backstop = () => ingest('?caller=pg_cron_backstop');
const at = (day, time) => { edge.now = Date.parse(`${day}T${time}:00Z`); };
edge.fetch = sources(edge, calculate, traffic, args => remoteFault?.(args));
const nativeTimer = setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => nativeTimer(fn, ms <= 5000 || [8000, 15000].includes(ms) ? 0 : ms, ...args);
after(async () => { globalThis.setTimeout = nativeTimer; await db.close(); });

const read = async sql => (await db.query(sql)).rows;
const put = async (table, data) => assert.ifError((await query({ table, op: 'insert', data, filters: [] })).error);
const yesterday = addDays(today, -1);
const TERMS = ['fractional CMO', 'fractional CFO', 'fractional CTO', 'fractional executive'];
const receipt = async () => (await read("select * from pipeline_runs where source='prepare-dataforseo-jobs'"))[0];
const run = async () => (await read("select status,error,metadata from pipeline_runs where source='ingest-signals' order by started_at desc limit 1"))[0];
const bought = (depth = 10) => edge.supplier.sent.filter(r => r.url.endsWith('/jobs/task_post') &&
  r.metadata.depth === depth && r.metadata.tag.includes(today)).map(r => r.metadata.tag.split(':').at(-1));
const posts = path => traffic.filter(r => r.method === 'POST' && r.path.endsWith(path)).length;
const batch = depth => ({ pathname, body }) => pathname.endsWith('/task_post') && body[0].depth === depth;
const sorted = JOB_ROLES.map(r => r.category).sort();

// Yesterday's identical requests: the list must show them before a missing
// request can count as missing.
function earlierRequests() {
  const row = (id, path, metadata) => ({ id, url: 'https://api.dataforseo.com' + path, datetime_posted: `${yesterday} 05:00:00 +00:00`, cost: 0.0006, metadata });
  return [
    ...JOB_ROLES.map(r => row('old-' + r.category, '/v3/serp/google/jobs/task_post',
      { tag: `pulse:${yesterday}:${r.category}`, keyword: r.phrase, depth: 10, location_code: 2840, language_code: 'en' })),
    ...['CFO', 'CMO', 'CTO', 'COO'].map(r => row('old-live-' + r, '/v3/serp/google/organic/live/advanced', { keyword: `site:linkedin.com/in "fractional ${r}"` })),
    row('old-trends', '/v3/keywords_data/google_trends/explore/live', { keywords: TERMS }),
  ];
}

beforeEach(async () => {
  traffic.length = 0;
  remoteFault = dbFault = undefined;
  await db.exec('truncate signals, fwi_scores, movers, pipeline_runs, measurement_revisions, data_source_health, cached_insights');
  await put('fwi_scores', { date: METHOD_V2_EFFECTIVE, overall_score: 50, demand_score: 50, supply_score: 50, momentum_score: 50,
    metadata: { method: { id: METHOD_V2_ID, effective: METHOD_V2_EFFECTIVE, link_offset: -9.5, link_window: { n: 28, first: '2026-09-28', last: '2026-10-25' } } } });
  await put('signals', Array.from({ length: 28 }, (_, i) => ({ date: addDays(yesterday, -i), source: 'trial_trends_raw',
    category: 'search_interest', signal_type: 'candidate', normalized_value: 24, raw_value: 18 + i % 7 })));
  edge.supplier = { sent: earlierRequests() };
  at(today, '05:00');
});

test('a lost reply is adopted from the supplier at once, by our own tags', async () => {
  edge.supplier.lose = batch(10);
  const result = await prepare();
  assert.equal(result.code, 200, JSON.stringify(result.body));
  assert.equal(result.body.recovered, 'adopted');
  const row = await receipt();
  assert.equal(row.status, 'success');
  assert.deepEqual(row.metadata.tasks.map(t => t.id).sort(), sorted.map(c => `job-pulse:${today}:${c}`));
  assert.equal(posts('/task_post'), 1);
  edge.supplier.lose = undefined;
  at(today, '06:00');
  assert.equal((await ingest()).code, 200);
  assert.equal((await read(`select 1 from signals where source='serpapi_jobs' and date='${today}'`)).length, 7);
  assert.equal(posts('/task_post'), 1);
});

test('a submission the supplier never received is bought once, 40 minutes later, and read at 06:00', async () => {
  edge.supplier.refuse = batch(10);
  assert.equal((await prepare()).code, 502);
  // Too soon to call it missing: a repeat asks, and buys nothing.
  assert.equal((await prepare()).code, 409);
  assert.equal(posts('/task_post'), 1);
  assert.equal((await receipt()).metadata.submission_state, 'unknown');
  edge.supplier.refuse = undefined;
  at(today, '05:40');
  await trials();
  const row = await receipt();
  assert.equal(row.status, 'success');
  assert.equal(row.metadata.recovered, 'resubmitted');
  assert.deepEqual(bought().sort(), sorted);
  assert.equal(posts('/task_post'), 2);
  at(today, '06:00');
  assert.equal((await ingest()).code, 200);
  assert.equal((await read(`select 1 from signals where source='serpapi_jobs' and date='${today}'`)).length, 7);
  assert.equal(posts('/task_post'), 2);
});

test('only the roles the supplier lacks are bought', async () => {
  edge.supplier.lose = batch(10);
  edge.supplier.drop = m => /:(cro|ceo)$/.test(m.tag ?? '');
  assert.equal((await prepare()).code, 502);
  edge.supplier.lose = edge.supplier.drop = undefined;
  at(today, '05:40');
  await trials();
  assert.deepEqual((await receipt()).metadata.resubmitted_roles, ['cro', 'ceo']);
  assert.deepEqual(bought().sort(), sorted);
});

test('two runs settling the same receipt buy one replacement', async () => {
  edge.supplier.refuse = batch(10);
  await prepare();
  edge.supplier.refuse = undefined;
  at(today, '05:40');
  await Promise.all([prepare(), prepare()]);
  assert.deepEqual(bought().sort(), sorted);
});

test('a second lost purchase is never followed by a third', async () => {
  edge.supplier.refuse = batch(10);
  await prepare();
  at(today, '05:40');
  await trials();
  assert.equal(posts('/task_post'), 2);
  at(today, '06:00');
  await ingest();
  at(today, '08:00');
  await backstop();
  await prepare();
  assert.equal(posts('/task_post'), 2);
  assert.equal((await receipt()).metadata.automatic_resubmissions, 1);
});

for (const [why, change] of [
  ['the list cannot be read', s => { s.unreadable = true; }],
  ['the list does not show yesterday', s => { s.sent = s.sent.filter(r => !r.url.includes('/jobs/')); }],
  ['a job request on the list has no tag', s => { s.sent.push({ ...s.sent[0], id: 'nameless', datetime_posted: `${today} 05:00:00 +00:00`, metadata: {} }); }],
  ['a listed task contradicts our request', s => { s.sent.push({ ...s.sent[0], id: 'wrong', datetime_posted: `${today} 05:00:00 +00:00`,
    metadata: { ...s.sent[0].metadata, tag: `pulse:${today}:cfo`, depth: 100 } }); }],
]) {
  test(`nothing is bought, and the input watch says so, when ${why}`, async () => {
    edge.supplier.refuse = batch(10);
    assert.equal((await prepare()).code, 502);
    edge.supplier.refuse = undefined;
    change(edge.supplier);
    at(today, '05:40');
    await trials();
    at(today, '06:00');
    await ingest();
    assert.equal(posts('/task_post'), 1);
    assert.equal((await receipt()).metadata.submission_state, 'unknown');
    const { data } = await query({ table: 'data_source_health', op: 'read', filters: [['eq', 'source', 'serpapi_jobs']] });
    assert.deepEqual(findInputAlerts({ today, inputs: { serpapi_jobs: { missed: [today] } }, health: data }).map(a => a.rule), ['unconfirmed']);
  });
}

test('a list read only in part never proves a task is missing', async () => {
  const busy = Array.from({ length: 1000 }, (_, i) => ({ id: 'other-' + i, url: 'https://api.dataforseo.com/v3/serp/google/organic/live/advanced',
    datetime_posted: `${yesterday} 04:00:00 +00:00`, cost: 0, metadata: { keyword: 'another product' } }));
  edge.supplier.sent.splice(6, 0, ...busy);
  Object.assign(edge.supplier, { lose: batch(10), unfinished: true, failsAfter: 1000 });
  assert.equal((await prepare()).code, 502);
  edge.supplier.lose = undefined;
  at(today, '05:40');
  await trials();
  assert.equal(posts('/task_post'), 1);
  // Once every page can be read, the same receipt is adopted.
  edge.supplier.failsAfter = undefined;
  assert.equal((await prepare()).body.recovered, 'adopted');
  assert.equal(posts('/task_post'), 1);
});

test('an ID the supplier gave us but does not list keeps the purchase unknown', async () => {
  edge.supplier.refuse = undefined;
  remoteFault = ({ pathname, body }) => pathname.endsWith('/task_post') && body[0].depth === 10 &&
    Response.json({ status_code: 20000, tasks: [{ id: 'orphan', status_code: 20100, data: {} }] });
  edge.supplier.drop = m => m.tag?.includes(today);
  assert.equal((await prepare()).code, 502);
  remoteFault = undefined;
  at(today, '05:40');
  await trials();
  assert.equal(posts('/task_post'), 1);
});

test('the last slot of the day does not buy a result nobody will read', async () => {
  edge.supplier.refuse = batch(10);
  await prepare();
  edge.supplier.refuse = undefined;
  at(today, '08:00');
  await backstop();
  assert.equal(posts('/task_post'), 1);
  assert.equal((await receipt()).error, 'DataForSEO never received this request');
});

test('a submission abandoned mid-way is settled too', async () => {
  dbFault = r => r.table === 'pipeline_runs' && r.op === 'update';
  assert.equal((await prepare()).code, 502);
  assert.equal((await receipt()).status, 'running');
  dbFault = undefined;
  at(today, '05:40');
  await trials();
  assert.equal((await receipt()).metadata.recovered, 'adopted');
  assert.deepEqual(bought().sort(), sorted);
});

test('a lost trial receipt is adopted and never bought again', async () => {
  edge.supplier.lose = batch(100);
  assert.equal((await prepare()).body.trial_state, 'unconfirmed');
  edge.supplier.lose = undefined;
  at(today, '05:40');
  assert.equal((await trials()).code, 200);
  const { metadata } = await receipt();
  assert.equal(metadata.trial_state, 'accepted');
  assert.equal(metadata.tasks.length, 6);
  assert.equal(posts('/task_post'), 2);
});

const trendsLost = ({ pathname }) => pathname.endsWith('/google_trends/explore/live');
const cfoLost = ({ pathname, body }) => pathname.endsWith('/organic/live/advanced') && body[0].keyword.includes('CFO');

test('a live request that never arrived is sent once more at 08:00', async () => {
  await prepare();
  at(today, '05:40'); await trials();
  at(today, '06:00');
  edge.supplier.refuse = trendsLost;
  const first = await ingest();
  assert.equal(first.body.stage, 'live receipt');
  edge.supplier.refuse = undefined;
  at(today, '08:00');
  const second = await backstop();
  assert.equal(second.code, 200, JSON.stringify(second.body));
  assert.deepEqual(second.body.recovered, ['trial_trends']);
  assert.equal(posts('/google_trends/explore/live'), 2);
  assert.equal(edge.supplier.sent.filter(r => r.url.includes('/google_trends/') && r.datetime_posted.startsWith(today)).length, 1);
});

test('a live request the supplier did receive is never sent again', async () => {
  await prepare();
  at(today, '05:40'); await trials();
  at(today, '06:00');
  edge.supplier.lose = trendsLost;
  await ingest();
  edge.supplier.lose = undefined;
  at(today, '08:00');
  const second = await backstop();
  assert.equal(second.code, 502);
  assert.deepEqual(second.body.unresolved, ['trial_trends']);
  assert.equal(posts('/google_trends/explore/live'), 1);
});

for (const [name, fault, error] of [['received', 'lose', /reply was lost/], ['never received', 'refuse', /never received/]]) {
  test(`one LinkedIn role ${name}: the receipt closes itself, nothing is bought, the day is marked partial`, async () => {
    await prepare();
    at(today, '05:40'); await trials();
    at(today, '06:00');
    edge.supplier[fault] = cfoLost;
    assert.equal((await ingest()).body.stage, 'live receipt');
    const scores = await read('select date, overall_score, metadata from fwi_scores');
    const primary = (await run()).metadata;
    assert.equal(primary.partial_day, true);
    assert.deepEqual(primary.partial, { serpapi_linkedin: { measured: 3, expected: 4, missing: ['cfo'] } });
    edge.supplier[fault] = undefined;
    at(today, '08:00');
    const second = await backstop();
    assert.equal(second.code, 200, JSON.stringify(second.body));
    const { metadata } = await run();
    assert.deepEqual(metadata.lost_live_requests, ['serpapi_linkedin/cfo']);
    assert.equal(metadata.partial_day, true);
    const row = (await read("select error from pipeline_runs where source='live-collection' and metadata->>'category'='cfo'"))[0];
    assert.match(row.error, error);
    assert.equal(posts('/organic/live/advanced'), 4);
    assert.deepEqual(await read('select date, overall_score, metadata from fwi_scores'), scores);
  });
}

test('a live request the supplier cannot confirm still fails the run', async () => {
  await prepare();
  at(today, '05:40'); await trials();
  at(today, '06:00');
  edge.supplier.refuse = cfoLost;
  await ingest();
  edge.supplier.refuse = undefined;
  edge.supplier.unreadable = true;
  at(today, '08:00');
  const second = await backstop();
  assert.equal(second.code, 502);
  assert.equal(second.body.stage, 'live receipt');
  assert.equal(posts('/organic/live/advanced'), 4);
});

test('a complete day is not marked partial, and an input with no search measured is missing, not partial', async () => {
  await prepare();
  at(today, '05:40'); await trials();
  at(today, '06:00');
  assert.equal((await ingest()).code, 200);
  const { metadata } = await run();
  assert.equal(metadata.partial_day, false);
  assert.equal(metadata.partial, undefined);
  assert.deepEqual(partialInputs([]), {});
  assert.deepEqual(partialInputs([], { terms: ['a', 'b'], term_averages: [1, null] }), { trial_trends: { measured: 1, expected: 2, missing: ['b'] } });
  assert.deepEqual(partialInputs([], { terms: ['a'], term_averages: [null] }), {});
});
