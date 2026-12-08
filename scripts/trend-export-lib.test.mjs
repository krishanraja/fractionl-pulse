import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNK, COLLECTOR, MAX_PER_REQUEST, buildMeasurements, chunk, measurementKey, receiptFrom, refusalFor, summarise, validateAll,
} from './trend-export-lib.mjs';

const NOW = new Date('2026-12-08T10:20:00Z');
const AT = NOW.toISOString();
const row = (over = {}) => ({
  series_key: 'pulse.fwi.overall', observed_on: '2026-12-08', retrieved_at: AT, value: 47, unit: 'index_0_100',
  source: 'pulse', method: 'pulse-fwi-v2-2026-10-26', collector: COLLECTOR, ...over,
});

// ---- Receipts: a write is believed only from the body ----------------------

test('accepted only when the counts add up to what was sent and nothing was refused', () => {
  const r = receiptFrom(0, 3, { status: 200, json: { ok: true, measurements: { received: 3, inserted: 2, duplicate: 1, refused: 0, refusals: [] } } });
  assert.equal(r.state, 'accepted');
  assert.equal(r.inserted, 2);
  assert.equal(r.duplicate, 1);
});

test('HTTP 200 that refused every row is refused, with the reasons kept', () => {
  const r = receiptFrom(500, 2, { status: 200, json: { ok: true, measurements: { received: 2, inserted: 0, duplicate: 0, refused: 2, refusals: [{ index: 0, reason: 'retrieved_too_old' }, { index: 1, reason: 'invalid' }] } } });
  assert.equal(r.state, 'refused');
  assert.deepEqual(r.refusals.map((x) => x.index), [500, 501]);
  assert.equal(r.refusals[0].reason, 'retrieved_too_old');
});

test('some rows refused is partly_refused, not accepted', () => {
  const r = receiptFrom(0, 3, { status: 200, json: { ok: true, measurements: { received: 3, inserted: 2, duplicate: 0, refused: 1, refusals: [{ index: 2, reason: 'public_caller_text' }] } } });
  assert.equal(r.state, 'partly_refused');
});

test('HTTP 200 without counts, or counts that do not add up, is unverified', () => {
  assert.equal(receiptFrom(0, 3, { status: 200, json: { ok: true } }).state, 'unverified');
  assert.equal(receiptFrom(0, 3, { status: 200, json: null }).state, 'unverified');
  assert.equal(receiptFrom(0, 3, { status: 200, json: { ok: true, measurements: { received: 3, inserted: 1, duplicate: 0, refused: 0 } } }).state, 'unverified');
  assert.equal(receiptFrom(0, 3, { status: 200, json: { ok: true, measurements: { received: 2, inserted: 2, duplicate: 0, refused: 0 } } }).state, 'unverified');
  assert.equal(receiptFrom(0, 3, { status: 200, json: { ok: true, measurements: { received: 3, inserted: '3', duplicate: 0, refused: 0 } } }).state, 'unverified');
});

test('a thrown error or timeout is uncertain, never a success', () => {
  const r = receiptFrom(0, 5, { error: 'timeout' });
  assert.equal(r.state, 'uncertain');
  assert.equal(r.inserted, null);
});

test('a 5xx is uncertain (some chunks may have landed); a 4xx or ok false is refused', () => {
  assert.equal(receiptFrom(0, 5, { status: 503, json: { ok: false, error: 'store_unwritable', measurements: { received: 5, inserted: 2, duplicate: 0, refused: 0 } } }).state, 'uncertain');
  assert.equal(receiptFrom(0, 5, { status: 401, json: { ok: false, error: 'unauthorized' } }).state, 'refused');
  assert.equal(receiptFrom(0, 5, { status: 404, json: { ok: false, error: 'unknown_caller' } }).state, 'refused');
  assert.equal(receiptFrom(0, 5, { status: 429, json: null }).state, 'refused');
  assert.equal(receiptFrom(0, 5, { status: 200, json: { ok: false, error: 'empty' } }).state, 'refused');
});

test('the run is ok only when every batch was accepted and nothing was refused locally', () => {
  const ok = receiptFrom(0, 2, { status: 200, json: { ok: true, measurements: { received: 2, inserted: 2, duplicate: 0, refused: 0 } } });
  const bad = receiptFrom(2, 2, { error: 'reset' });
  assert.equal(summarise({ receipts: [ok] }).ok, true);
  assert.equal(summarise({ receipts: [ok, bad] }).ok, false);
  assert.equal(summarise({ receipts: [ok], localRefused: [{ index: 0, reason: 'invalid' }] }).ok, false);
  assert.equal(summarise({ receipts: [] }).ok, false, 'nothing sent is not a success');
  const s = summarise({ receipts: [ok, bad] });
  assert.equal(s.attempted, 4);
  assert.equal(s.inserted, 2);
  assert.deepEqual(s.states, { accepted: 1, uncertain: 1 });
});

// ---- Local validation mirrors Control Center ---------------------------------

test('a good row passes; each Control Center refusal is caught before sending', () => {
  assert.equal(refusalFor(row(), NOW), null);
  assert.equal(refusalFor(row({ collector: 'ctrl/x' }), NOW), 'collector_not_caller');
  assert.equal(refusalFor(row({ series_key: 'Pulse FWI' }), NOW), 'invalid');
  assert.equal(refusalFor(row({ value: Number.NaN }), NOW), 'invalid');
  assert.equal(refusalFor(row({ method: 'Has Spaces' }), NOW), 'invalid');
  assert.equal(refusalFor(row({ extra: 1 }), NOW), 'invalid');
  assert.equal(refusalFor(row({ retrieved_at: '2026-12-06T10:00:00Z' }), NOW), 'retrieved_too_old');
  assert.equal(refusalFor(row({ retrieved_at: '2026-12-08T11:00:00Z' }), NOW), 'retrieved_in_future');
  assert.equal(refusalFor(row({ observed_on: '2026-12-11' }), NOW), 'observed_in_future');
  assert.equal(refusalFor(row({ dims: { source: 'x'.repeat(121) } }), NOW), 'public_caller_text');
  assert.equal(refusalFor(row({ raw: { note: 'a headline someone wrote about fractional leaders and more '.repeat(3) } }), NOW), 'public_caller_text');
});

test('in-batch duplicates are dropped by the store identity', () => {
  const { valid, duplicates, refused } = validateAll([row(), row(), row({ value: 48 }), row({ collector: 'x/y' })], NOW);
  assert.equal(valid.length, 2);
  assert.equal(duplicates, 1);
  assert.equal(refused.length, 1);
  assert.notEqual(measurementKey(row()), measurementKey(row({ dims: { source: 'adzuna' } })));
});

test('chunks stay inside the per-request cap', () => {
  const rows = Array.from({ length: 1234 }, (_, i) => row({ value: i }));
  const parts = chunk(rows);
  assert.deepEqual(parts.map((p) => p.length), [CHUNK, CHUNK, 234]);
  assert.ok(CHUNK <= MAX_PER_REQUEST);
  assert.throws(() => chunk(rows, MAX_PER_REQUEST + 1));
});

// ---- What is built ------------------------------------------------------------

const fwi = {
  date: '2026-12-08', overall_score: 47, demand_score: 57, supply_score: 67, momentum_score: 51, confidence: 0.91,
  metadata: { method: { id: 'fwi-v2-2026-10-26' }, votes: [{ source: 'adzuna', carried: false }, { source: 'serpapi_linkedin', carried: true }] },
};
const health = [
  { pipeline: 'fwi', source: 'adzuna', status: 'healthy', last_success: '2026-12-08T06:01:00Z' },
  { pipeline: 'fwi', source: 'serpapi_linkedin', status: 'healthy', last_success: '2026-12-05T06:01:00Z' },
  { pipeline: 'fwi', source: 'guardian', status: 'healthy', last_success: '2026-10-01T06:01:00Z' },
  { pipeline: 'content_radar', source: 'hn', status: 'healthy', last_success: '2026-12-07T06:51:00Z' },
  { pipeline: 'content_radar', source: 'serpapi_related', status: 'healthy', last_success: '2026-11-09T06:51:00Z' },
  { pipeline: 'content_radar', source: 'youtube', status: 'failed', last_success: '2026-11-30T06:51:00Z' },
];
const brief = { week_start: '2026-12-07', doc_count: 369, topic_count: 6, question_count: 5, confidence: 0.54, generated_at: '2026-12-07T06:51:17Z', valid_until: '2026-12-14T06:51:17Z' };
const topics = [
  { week_start: '2026-12-07', taxonomy: 'ai', doc_count: 5, is_breakout: true, is_seed: false },
  { week_start: '2026-12-07', taxonomy: 'other', doc_count: 5, is_breakout: false, is_seed: false },
  { week_start: '2026-12-07', taxonomy: 'other', doc_count: 7, is_breakout: false, is_seed: false },
  { week_start: '2026-12-07', taxonomy: 'Some Model Label', doc_count: 2, is_breakout: false, is_seed: false },
];
const harvest = { week_start: '2026-12-07', total_docs: 410, deduped: 369, by_source: { hn: 40, brave_web: 120 }, generation_outcome: 'generated' };

test('builds counts and readings only, every row passing the local check', () => {
  const rows = buildMeasurements({ today: '2026-12-08', retrievedAt: AT, fwi, health, brief, topics, harvest });
  const { valid, refused } = validateAll(rows, NOW);
  assert.equal(refused.length, 0);
  assert.equal(valid.length, rows.length);
  const get = (k, dim) => rows.find((m) => m.series_key === k && (!dim || Object.entries(dim).every(([a, b]) => m.dims?.[a] === b)));
  assert.equal(get('pulse.fwi.overall').value, 47);
  assert.equal(get('pulse.fwi.overall').method, 'pulse-fwi-v2-2026-10-26');
  assert.equal(get('pulse.fwi.culture').value, 51);
  assert.equal(get('pulse.fwi.carried_votes').value, 1);
  assert.equal(get('pulse.input.lag_days', { source: 'serpapi_linkedin' }).value, 3);
  assert.equal(get('pulse.input.lag_days', { source: 'guardian' }), undefined, 'only inputs that voted');
  assert.equal(get('pulse.radar.sources_ok').value, 1);
  assert.equal(get('pulse.radar.sources_failed').value, 1);
  assert.equal(get('pulse.radar.sources_quiet').value, 1);
  assert.equal(get('pulse.radar.documents').observed_on, '2026-12-07');
  assert.equal(get('pulse.radar.brief_age_days').value, 1);
  assert.equal(get('pulse.radar.brief_stale').value, 0);
  assert.equal(get('pulse.radar.topic_documents', { taxonomy: 'other' }).value, 14, 'an unknown taxonomy counts as other, never its own label');
  assert.equal(get('pulse.radar.breakout_topics').value, 1);
  assert.equal(get('pulse.radar.harvested').value, 410);
  assert.equal(get('pulse.radar.stored').value, 369);
  assert.equal(get('pulse.radar.harvested_by_source', { source: 'brave_web' }).value, 120);
  assert.equal(get('pulse.radar.generation_ok').value, 1);
  for (const m of rows) {
    assert.equal(typeof m.value, 'number');
    for (const v of Object.values(m.dims || {})) assert.match(String(v), /^[a-z0-9_-]{1,40}$/);
  }
});

test('a failed generation is 0, a stale brief is 1, and a missing read sends nothing for its series', () => {
  const rows = buildMeasurements({
    today: '2026-12-16', retrievedAt: '2026-12-16T10:20:00Z', fwi: null, health: null,
    brief, topics: null, harvest: { ...harvest, generation_outcome: 'failed' },
  });
  assert.equal(rows.find((m) => m.series_key === 'pulse.radar.generation_ok').value, 0);
  assert.equal(rows.find((m) => m.series_key === 'pulse.radar.brief_stale').value, 1);
  assert.equal(rows.some((m) => m.series_key.startsWith('pulse.fwi.')), false);
  assert.equal(rows.some((m) => m.series_key.startsWith('pulse.input.')), false);
  assert.equal(rows.some((m) => m.series_key === 'pulse.radar.sources_ok'), false);
});

test('a null or non-numeric reading is left out, never sent as zero', () => {
  const rows = buildMeasurements({ today: '2026-12-08', retrievedAt: AT, fwi: { ...fwi, supply_score: null, confidence: 'n/a' } });
  assert.equal(rows.some((m) => m.series_key === 'pulse.fwi.supply'), false);
  assert.equal(rows.some((m) => m.series_key === 'pulse.fwi.confidence'), false);
});
