import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertDiscovery } from './agent-discovery.mjs';
import { discovery, responseCheck } from './fixtures/openapi.mjs';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { reading } from './fixtures/reading.mjs';

let scores, signals, offline;
const edge = edgeFixture(({ table, op, filters }) => {
  assert.equal(op, 'read');
  if (offline) return { error:{message:'database unavailable'} };
  if (table === 'signals') return { data:signals, count:signals.length };
  if (table === 'movers' || table === 'data_source_health') return { data:[] };
  if (table === 'cached_insights') return { data:null };
  assert.equal(table, 'fwi_scores');
  let data = scores;
  let count;
  for (const [action, name, value] of filters) {
    if (action === 'eq') data = data.filter(s => s[name] === value);
    if (action === 'gte') data = data.filter(s => s[name] >= value);
    if (action === 'lte') data = data.filter(s => s[name] <= value);
    if (action === 'order' && value.ascending) data = data.slice().reverse();
    if (action === 'limit') data = data.slice(0, name);
    if (action === 'maybeSingle') data = data[0] ?? null;
    if (action === 'range') {
      count = data.length;
      data = data.slice(name, value+1);
    }
  }
  return { data, count };
});
const handlers = new Map();
for (const name of ['fwi-api', 'fwi-roles', 'export-brief', 'fwi-feed']) {
  await edge.load(name);
  handlers.set(name, globalThis.fixtureHandler);
}
const check = responseCheck();
async function read(path, expected = 200) {
  const route = path.split('?')[0];
  const request = new Request(origin + '/functions/v1' + path);
  const response = await handlers.get(route.split('/')[1])(request);
  assert.equal(response.status, expected, path);
  return check(route, response);
}

test.beforeEach(() => {
  offline = false;
  edge.now = Date.parse(today + 'T12:00Z');
  signals = [];
  scores = [reading(today, { withoutSupply:true })];
});

test('the GET responses validate for missing supply, sparse role weeks and gaps in a stale brief', async () => {
  edge.now += 86400000;
  signals = [{ category:'cfo', source:'adzuna', date:today, raw_value:0, normalized_value:0 }];
  const current = await read('/fwi-api/current');
  assert.equal(current.meta.freshness, 'stale');
  assert.equal(current.score.components.supply.score, null);
  assert.equal(current.score.delta30d, null);
  const roles = await read('/fwi-roles');
  assert.equal(roles.rolesMeasured, 1);
  assert.equal(roles.roles[0].demand, 0);
  assert.equal(roles.roles[1].rank, null);
  const brief = await read('/export-brief?format=json');
  assert.equal(brief.week.delta.overall, null);
  assert.equal(brief.sources_healthy, null);
  assert.equal(brief.insights_until, null);
  assert.match(await read('/export-brief'), /Historical reading/);
  assert.match(await read('/fwi-feed'), /<rss version="2.0">/);
  const feed = await read('/fwi-feed?format=json');
  assert.equal(feed.items[0].published, null);
  assert.equal(feed.items[0].carried[0].source, 'trial_trends');
});

test('history validates both methods and preserves the difference between simulated and missing data', async () => {
  const early = { ...reading(), date:'2026-05-01', momentum_score:null, metadata:{
    data_quality:{ supply:'simulated_estimate', culture:'unmeasured', supply_simulation_tag:'simulated_supply_backfill_2026_06_05' },
  } };
  scores.push({ ...reading('2026-10-31'), confidence:0 }, early);
  const result = await read('/fwi-api/history?months=12');
  assert.equal(result.meta.unverifiedRows, 1);
  assert.deepEqual(result.history.map(h => h.method), ['fwi-v1','fwi-v2-2026-10-26']);
  assert.equal(result.history[0].dataQuality.supply, 'simulated_estimate');
  assert.equal(result.history[0].band, null);
  assert.equal(result.history[0].culture, null);
  assert.equal(result.history[1].supply, null);
  scores = [{...early, momentum_score:51, metadata:{sources:['sec_edgar']}}];
  assert.equal((await read('/fwi-api/current')).meta.method, null);
});

test('invalid options, missing publications and failed database reads have documented responses', async () => {
  for (const path of ['/fwi-api/history?months=x','/fwi-feed?format=xml','/export-brief?format=csv']) await read(path,400);
  scores = [];
  for (const path of ['/fwi-api/current','/export-brief','/fwi-feed']) await read(path,404);
  assert.deepEqual((await read('/fwi-api/history')).history, []);
  await read('/fwi-roles',503);
  scores = [{ ...reading(), confidence:2 }];
  for (const path of ['/fwi-api/current','/fwi-roles','/fwi-feed','/export-brief']) await read(path,503);
  offline = true;
  await read('/fwi-api/current',500);
  for (const path of ['/fwi-api/history','/fwi-roles','/fwi-feed','/export-brief']) await read(path,503);
});

test('the schema refuses an HTML shell and each documented response with a broken field', async () => {
  await assert.rejects(check('/fwi-api/current',new Response('<h1>Pulse</h1>')), /Undocumented/);
  for (const [path, edit] of [
    ['/fwi-api/current', d => { d.meta.dataCompleteness = 87; }],
    ['/fwi-api/current', d => { d.meta.asOf = '2026-02-30'; }],
    ['/fwi-api/current', d => { delete d.meta.fullCitation; }],
    ['/fwi-api/history', d => { d.history[0].dataQuality.trace = 'extra'; }],
    ['/fwi-roles', d => { d.roles.pop(); }],
    ['/export-brief?format=json', d => { d.week.delta.overall = 'unknown'; }],
    ['/fwi-feed?format=json', d => { d.items[0].url = 'invalid'; }],
  ]) {
    const body = await read(path);
    edit(body);
    await assert.rejects(check(path.split('?')[0], Response.json(body)), assert.AssertionError);
  }
});

test('the description has five credential-free GETs and only local response references', () => {
  assertDiscovery(discovery);
  for (const edit of [
    d => { d.manifest.api.url = 'https://pulse.fractionl.ai/llms.txt'; },
    d => { d.spec.paths['/fwi-api/trigger'] = {}; },
    d => { d.spec.paths['/fwi-roles'].post = {}; },
    d => { d.spec.servers = [{url:'https://example.invalid'}]; },
    d => { d.spec.paths['/fwi-api/current'].get.security = [{key:[]}]; },
    d => { d.spec.paths['/export-brief'].get.parameters[0].in = 'header'; },
    d => { d.spec.components.schemas.Coverage = {$ref:'https://example.invalid/remote.json'}; },
    d => { delete d.spec.components.schemas.CurrentReading; },
    d => { d.spec.webhooks = {}; },
    d => { d.truth.api.current = d.truth.api.feed; },
    d => { d.manifest.auth.type = 'user_http'; },
  ]) {
    const copy = structuredClone(discovery);
    edit(copy);
    assert.throws(() => assertDiscovery(copy));
  }
});
