import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReceipt, sourceState } from './receipt-lib.mjs';

const today = '2026-12-08';
const ok = { status: 'healthy', last_checked: '2026-12-08T06:02:00Z' };

test('six states from the evidence', () => {
  assert.equal(sourceState({ today, source: 'adzuna', health: ok, lastReading: today }).state, 'healthy');
  assert.equal(sourceState({ today, source: 'adzuna', health: ok, lastReading: '2026-12-07' }).state, 'degraded');
  assert.equal(sourceState({ today, source: 'adzuna', health: { status: 'failed', metadata: { last_error: 'HTTP 401' } }, lastReading: today }).state, 'failed');
  assert.equal(sourceState({ today, source: 'adzuna', health: ok, lastReading: '2026-12-01' }).state, 'stale');
  assert.equal(sourceState({ today, source: 'brave_news', health: null, lastReading: null, skipped: true }).state, 'skipped');
  assert.equal(sourceState({ today, source: 'adzuna', health: undefined, lastReading: today }).state, 'unverified');
});

test('a monthly official series is not stale between releases', () => {
  assert.equal(sourceState({ today, source: 'bls_incorporated', health: ok, lastReading: '2026-11-20' }).state, 'healthy');
});

test('a failure reason is carried, and a stale input outranks a healthy row', () => {
  assert.equal(sourceState({ today, source: 'serpapi_linkedin', health: { status: 'failed', metadata: { last_error: 'timeout' } }, lastReading: today }).reason, 'timeout');
  assert.equal(sourceState({ today, source: 'serpapi_linkedin', health: ok, lastReading: '2026-11-20' }).state, 'stale');
});

test('a receipt counts every state', () => {
  const r = buildReceipt({ kind: 'test', date: today, sources: [{ source: 'a', state: 'healthy' }, { source: 'b', state: 'stale' }] });
  assert.equal(r.schema_version, 1);
  assert.deepEqual(r.counts, { healthy: 1, degraded: 0, failed: 0, stale: 1, skipped: 0, unverified: 0 });
});
