import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { today, edgeFixture } from './fixtures/edge.mjs';
import { reading } from './fixtures/reading.mjs';

const score = reading(today);
const items = ['summary', 'trend', 'opportunity', 'recommendation'].map(type =>
  ({ type, title: 'Evidence', body: 'A synthetic statement', confidence: 0.99, relatedSignals: ['newsapi'] }));
let cache, fault, requests;
const edge = edgeFixture(({ table, op, data, filters }) => {
  if (fault === table || fault === table + '.' + op) return { error: { message: 'simulated failure' } };
  if (table === 'fwi_scores') return { data: filters.some(([op]) => op === 'eq') ? [] : [score] };
  if (table === 'signals') {
    const included = filters.find(([op, key]) => op === 'in' && key === 'source')[2];
    const rows = [
      ...score.metadata.votes.map(v => ({
        source:v.source, date:v.as_of, category:v.source==='serpapi_jobs'?'cfo':'value', raw_value:10, normalized_value:v.value,
      })),
      ...['guard_held', 'trial_brave_news', 'trial_trends'].map(source =>
        ({ date:today, source, category:'value', raw_value:1, normalized_value:51 })),
    ].filter(r => included.includes(r.source)).map(r => ({...r, signal_type:'candidate'}));
    return { data: rows, count: rows.length };
  }
  if (table === 'pipeline_runs') return { data:{id:'attempt-id'} };
  if (table === 'cached_insights') {
    if (op === 'insert') cache = data;
    return { data: cache };
  }
  if (table === 'movers') return { data: [] };
  throw new Error('Unexpected query ' + table);
}, {
  OPENAI_API_KEY: 'fixture', RESEND_API_KEY: 'fixture', ALERT_EMAILS: 'primary@example.invalid',
  ALERT_FROM: 'sender@example.invalid', ALERT_FALLBACK_TO: 'secondary@example.invalid',
});
const generate = await edge.load('generate-pulse-insights');
const send = await edge.load('send-pipeline-alert');
const payload = { severity: 'warning', subject: 'Check <fixture>', details: { Input: 'A & B' } };
beforeEach(() => {
  cache = null;
  fault = null;
  requests = [];
  edge.fetch = async (url, options) => {
    const data = JSON.parse(options.body);
    requests.push(data);
    if (new URL(url).hostname === 'api.resend.com') {
      if (fault === 'unverified' && requests.length === 1) return new Response('not verified', { status: 403 });
      return Response.json(fault === 'no-id' ? {} : { id: 'ack' });
    }
    assert.equal(new URL(url).hostname, 'api.openai.com');
    const insights = structuredClone(items);
    if (fault === 'held source') insights[0].relatedSignals = ['trial_trends'];
    if (fault === 'duplicate type') insights[0].type = 'trend';
    if (fault === 'unknown source') insights[0].relatedSignals = ['guard_held'];
    if (fault === 'missing body') insights[0].body = '';
    if (fault === 'missing type') insights.pop();
    return Response.json({ choices: [{ finish_reason: fault === 'truncated' ? 'length' : 'stop',
      message: { content: JSON.stringify({ insights }) } }] });
  };
});
test('dated supporting evidence, actual coverage, and one metered attempt across a cache replay', async () => {
  const initial = await generate();
  assert.equal(initial.body.date, today);
  assert.equal(initial.body.persisted, true);
  assert.ok(initial.body.insights.every(i => i.confidence === score.confidence));
  assert.deepEqual(cache.context.signal_sources,
    score.metadata.votes.filter(v=>!v.carried).map(v=>v.source).sort());
  assert.ok(!cache.context.signal_sources.includes('trial_trends'));
  assert.equal((await generate()).body.cached, true);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(requests[0].messages[1].content, /guard_held|trial_brave_news/);
});
for (const field of ['date', 'band', 'coverage', 'fwi_score']) {
  test(`a stale ${field} cannot return a cached interpretation`, async () => {
    await generate();
    cache.context[field] = null;
    const refreshed = await generate();
    assert.equal(refreshed.code,409);
    assert.equal(refreshed.body.cached, false);
    assert.equal(requests.length, 1);
  });
}
for (const scenario of ['signals', 'cached_insights.read', 'movers', 'fwi_scores']) {
  test(`no provider request on missing evidence (${scenario})`, async () => {
    fault = scenario;
    assert.ok((await generate()).code >= 400);
    assert.equal(requests.length, 0);
  });
}
test('a wrong date cannot trigger commentary', async () => {
  assert.equal((await generate('?date=2026-12-21')).code, 409);
  assert.equal(requests.length, 0);
});
for (const scenario of ['unknown source', 'held source', 'duplicate type', 'truncated', 'missing type', 'missing body', 'cached_insights.insert']) {
  test(`no success or persisted commentary after ${scenario}`, async () => {
    fault = scenario;
    assert.notEqual((await generate()).body.ok, true);
    assert.equal(cache, null);
    assert.equal(requests.length, 1);
  });
}
test('alert transport requires an acceptance ID and sends at most one ambiguous attempt', async () => {
  fault = 'no-id';
  assert.equal((await send('', payload)).body.ok, false);
  assert.equal(requests.length, 1);
  assert.match(requests[0].html, /Check &lt;fixture&gt;/);
  assert.match(requests[0].html, /A &amp; B/);
});
test('a known unverified sender uses the existing fallback once', async () => {
  fault = 'unverified';
  const result = await send('', payload);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.id, 'ack');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].to, ['secondary@example.invalid']);
});
