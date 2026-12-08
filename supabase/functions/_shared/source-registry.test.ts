import assert from 'node:assert/strict';
import test from 'node:test';
import { SOURCE_REGISTRY, entryFor, membership, unregisteredCompositeInputs } from './source-registry.ts';

test('every composite input has a registry entry with a unit and a method', () => {
  assert.deepEqual(unregisteredCompositeInputs(), []);
  for (const e of SOURCE_REGISTRY) {
    assert.ok(e.metric.unit && e.metric.definition, `${e.source} needs a unit and a definition`);
    assert.match(e.metric.method, /^[a-z0-9][a-z0-9_.:-]{1,79}$/, `${e.source} method must be a slug`);
  }
});

test('one entry per (pipeline, source); newsapi appears once in each pipeline', () => {
  const keys = SOURCE_REGISTRY.map((e) => `${e.pipeline}:${e.source}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(entryFor('fwi', 'newsapi')?.cadence, 'daily');
  assert.equal(entryFor('content_radar', 'newsapi')?.cadence, 'weekly');
});

test('bls_incorporated is a signed year-over-year change, monthly, carried between releases', () => {
  const e = entryFor('fwi', 'bls_incorporated');
  assert.equal(e?.metric.unit, 'pct_yoy');
  assert.equal(e?.metric.signed, true);
  assert.equal(e?.cadence, 'monthly');
  assert.ok(e?.expectedEmpty);
});

test('membership reads the method, not a copy of it', () => {
  assert.equal(membership('adzuna'), 'composite');
  assert.equal(membership('brave_news'), 'retired');
  assert.equal(membership('hn'), 'replaced');
  assert.equal(membership('trial_google_jobs'), 'trial');
});
