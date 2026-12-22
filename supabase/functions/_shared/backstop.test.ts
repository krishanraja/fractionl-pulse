import assert from 'node:assert/strict';
import test from 'node:test';
import { missingInputs, scoredSource } from './backstop.ts';

const full = ['adzuna', 'serpapi_jobs', 'sec_edgar', 'serpapi_linkedin', 'census_bfs_pbs', 'bls_incorporated', 'newsapi', 'trial_trends_raw', 'trial_trends'].map((source) => ({ source }));

test('a complete day leaves the backstop nothing to do', () => {
  assert.deepEqual(missingInputs(full), []);
});

test('an input that stored nothing at 06:00 is collected again, and only that one (SEC EDGAR, 2026-12-17)', () => {
  assert.deepEqual(missingInputs(full.filter((r) => r.source !== 'sec_edgar')), ['sec_edgar']);
  assert.deepEqual(missingInputs(full.filter((r) => !r.source.startsWith('trial_trends'))), ['trial_trends']);
});

test('a held reading was collected, so it is not asked for again', () => {
  const rows = [...full.filter((r) => r.source !== 'newsapi' && r.source !== 'trial_trends'),
    { source: 'guard_held', metadata: { source: 'newsapi' } }, { source: 'guard_held', metadata: { source: 'trial_trends' } }];
  assert.deepEqual(missingInputs(rows), []);
});

test('inputs collect-trials owns are not this run\'s to repair', () => {
  assert.equal(missingInputs([]).some((s) => s === 'trial_wikipedia' || s === 'trial_hn_wide'), false);
  assert.equal(scoredSource('trial_trends_raw'), 'trial_trends');
  assert.equal(scoredSource('adzuna'), 'adzuna');
});
