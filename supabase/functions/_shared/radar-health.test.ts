import assert from 'node:assert/strict';
import test from 'node:test';
import { RADAR_SOURCES, briefFreshness, radarHealthPlan, readGeneration } from './radar-health.ts';

const now = '2026-12-14T06:51:00.000Z';
const base = { sources: RADAR_SOURCES, skipped: [] as string[], diag: {} as Record<string, string>, now };

test('the radar never writes the index row for a composite input it also harvests (newsapi)', () => {
  const plan = radarHealthPlan({ ...base, produced: { newsapi: 12, reddit: 5 }, existing: [{ source: 'newsapi', pipeline: 'fwi' }, { source: 'reddit', pipeline: 'content_radar' }] });
  const written = [...plan.healthy, ...plan.failed, ...plan.idle].map((r) => r.source);
  assert.equal(written.includes('newsapi'), false);
  assert.deepEqual(plan.notOwned, [{ source: 'newsapi', owner: 'fwi', produced: 12 }]);
  assert.ok(plan.healthy.some((r) => r.source === 'reddit' && r.pipeline === 'content_radar'));
});

test('newsapi stays the index\'s even when its row is missing or was taken over earlier', () => {
  for (const existing of [[], [{ source: 'newsapi', pipeline: 'content_radar' }]]) {
    const plan = radarHealthPlan({ ...base, produced: { newsapi: 3 }, existing });
    assert.deepEqual(plan.notOwned.map((r) => r.source), ['newsapi']);
  }
});

test('a row another pipeline owns is left alone, even for a source not in the composite', () => {
  const plan = radarHealthPlan({ ...base, produced: { guardian: 4 }, existing: [{ source: 'guardian', pipeline: 'fwi' }], indexOwned: [] });
  assert.deepEqual(plan.notOwned, [{ source: 'guardian', owner: 'fwi', produced: 4 }]);
});

test('a radar source that produced nothing is failed, keeps its last success and says why', () => {
  const plan = radarHealthPlan({ ...base, produced: {}, diag: { serpapi_related: 'provider=dataforseo credentials=set docs=0' }, existing: [{ source: 'serpapi_related', pipeline: 'content_radar' }] });
  const row = plan.failed.find((r) => r.source === 'serpapi_related');
  assert.ok(row);
  assert.equal(row.status, 'failed');
  assert.equal('last_success' in row, false, 'the failed batch must not overwrite the last genuine success');
  assert.equal((row.metadata as Record<string, unknown>).last_error, 'provider=dataforseo credentials=set docs=0');
  const bare = plan.failed.find((r) => r.source === 'youtube');
  assert.equal((bare?.metadata as Record<string, unknown>).last_error, 'no document collected this week');
});

test('a source switched off on purpose is neither healthy nor failed', () => {
  const plan = radarHealthPlan({ ...base, produced: {}, skipped: ['marketplace'], existing: [] });
  const row = plan.idle.find((r) => r.source === 'marketplace');
  assert.equal(row?.status, 'unknown');
  assert.equal(plan.failed.some((r) => r.source === 'marketplace'), false);
  assert.equal('last_success' in (row as object), false);
});

test('every radar source gets exactly one outcome', () => {
  const plan = radarHealthPlan({ ...base, produced: { hn: 2 }, skipped: ['youtube'], existing: [{ source: 'newsapi', pipeline: 'fwi' }] });
  const all = [...plan.healthy, ...plan.failed, ...plan.idle].map((r) => r.source as string).concat(plan.notOwned.map((r) => r.source));
  assert.deepEqual([...all].sort(), [...RADAR_SOURCES].sort());
});

test('generation: HTTP 200 with ok:false is a failure, not a success', () => {
  const g = readGeneration(200, { ok: false, week_start: '2026-12-14', error: 'insufficient_docs', docs: 3 });
  assert.equal(g.outcome, 'failed');
  assert.equal(g.outcome === 'failed' && g.reason, 'insufficient_docs');
  assert.equal(readGeneration(200, { ok: false, error: 'no_topics_parsed' }).outcome, 'failed');
});

test('generation: errors, timeouts and unreadable bodies are failures', () => {
  assert.equal(readGeneration(500, { error: 'OpenAI: rate limit' }).outcome, 'failed');
  assert.equal(readGeneration(200, null).outcome, 'failed');
  const timeout = readGeneration(null, null, 'The signal has been aborted');
  assert.equal(timeout.outcome === 'failed' && timeout.reason, 'The signal has been aborted');
});

test('generation: a fresh run and a cached week are both delivered', () => {
  assert.equal(readGeneration(200, { ok: true, cached: false, topics: 9 }).outcome, 'generated');
  assert.equal(readGeneration(200, { ok: true, cached: true }).outcome, 'cached');
});

test('brief freshness follows valid_until', () => {
  const at = new Date('2026-12-14T12:00:00Z');
  assert.equal(briefFreshness('2026-12-20T06:51:00Z', at), 'fresh');
  assert.equal(briefFreshness('2026-12-13T06:51:00Z', at), 'stale');
  assert.equal(briefFreshness(null, at), 'unknown');
  assert.equal(briefFreshness('not a date', at), 'unknown');
});
