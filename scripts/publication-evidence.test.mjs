import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const file = name => fileURLToPath(new URL(name, import.meta.url));
// Isolate the clock, fetch and process.exit. Each CLI uses a disposable
// checkout with a synthetic ledger. No network or repository log writes.
const cases = new Map(execFileSync(process.execPath, [file('./fixtures/publication.mjs')], {
  encoding: 'utf8', timeout: 30000,
}).trim().split('\n').map(line => {
  const result = JSON.parse(line);
  return [result.scenario, result];
}));

test('a published early release cannot earn or lose an official vote for yesterday', () => {
  const normal = cases.get('clean');
  assert.equal(normal.publication, true);
  assert.equal(normal.points, 10);
  assert.equal(normal.reading, '54 (53 to 57)');
  for (const scenario of ['late-bad-due', 'late-clean-due', 'late-new-data']) {
    const r = cases.get(scenario);
    assert.equal(r.latest, '2026-12-22');
    assert.equal(r.due, '2026-12-21');
    assert.equal(r.observed, r.due);
    assert.equal(r.reading, '46 (44 to 48)');
    assert.equal(r.officialMarkedCurrent, scenario !== 'late-bad-due');
    assert.equal(r.points, scenario === 'late-bad-due' ? 9.5 : 10);
    assert.equal(r.publication, true);
  }
});

test('a carried vote needs its cited observation even after a new release or a late repair', () => {
  for (const scenario of ['carry-clean', 'carry-repaired']) {
    const r = cases.get(scenario);
    assert.equal(r.publication, true);
    assert.equal(r.points, 10);
    assert.equal(r.reading, cases.get('carry-clean').reading);
  }
  for (const scenario of ['carry-conflict', 'carry-missing', 'late-carry-missing']) {
    const r = cases.get(scenario);
    assert.equal(r.publication, false);
    assert.equal(r.points, 9);
    assert.ok(r.failures[0].startsWith('3:'));
    assert.ok(r.checks.includes('all votes match their dated observations'));
  }
});

test('missing, ambiguous and corrupt due evidence never borrow the newer release', () => {
  for (const scenario of ['late-gap', 'late-corrupt', 'late-duplicate', 'late-no-votes']) {
    const r = cases.get(scenario);
    assert.equal(r.observed, null);
    assert.equal(r.reading, null);
    assert.ok(r.failures.some(g => g.startsWith('1:')));
    assert.equal(r.publication, false);
  }
  const newer = cases.get('late-newer-gap');
  assert.equal(newer.reading, '46 (44 to 48)');
  assert.equal(newer.publication, false);
  assert.ok(newer.failures.some(g => g.startsWith('9:')));
});

test('a matching monthly vote does not excuse a corrupted stored series', () => {
  const clean = cases.get('official-saved');
  const damaged = cases.get('official-saved-damaged');
  assert.equal(clean.points, 10);
  assert.equal(clean.publication, true);
  assert.equal(damaged.points, 9);
  assert.equal(damaged.publication, false);
  assert.ok(damaged.checks.includes('all votes match their dated observations'));
});

test('contradictory pillars, weights and fresh daily rows invalidate construction', () => {
  for (const scenario of ['pillars', 'wrong-weight', 'same-day-raw']) {
    const r = cases.get(scenario);
    assert.equal(r.points, 9);
    assert.ok(r.failures[0].startsWith('3:'));
    assert.equal(r.publication, false);
  }
});

test('a release read failure retries only the affected series and remains visible if unresolved', () => {
  const refused = cases.get('census-outage'), repaired = cases.get('census-transient');
  assert.deepEqual(refused.calls, { census: 3, bls: 1 });
  assert.equal(refused.points, 9.5);
  assert.match(refused.failures[0], /census_bfs_pbs: release record unreadable/);
  assert.doesNotMatch(refused.failures[0], /bls_incorporated/);
  assert.deepEqual(repaired.calls, { census: 2, bls: 1 });
  assert.equal(repaired.points, 10);
});

test('invalid or overridden dates cannot append to the log', () => {
  assert.equal(cases.get('invalid-overrides').rejected, 3);
});

test('a legacy carry still needs a verifiable original period and raw level', () => {
  for (const scenario of ['legacy-monthly','legacy-monthly-wrong-period','legacy-monthly-wrong-raw','legacy-monthly-no-period']) {
    const r = cases.get(scenario);
    assert.equal(r.publication, scenario === 'legacy-monthly', scenario);
    assert.equal(r.points, r.publication ? 9.5 : 8.5, scenario);
  }
});

test('fresh monthly evidence must agree across the dated vote, stored acquisition and release record', () => {
  for (const scenario of ['official-same-vote-wrong-period','official-stored-conflict','official-record-conflict',
    'official-revised','official-missing','official-duplicate']) {
    const r = cases.get(scenario);
    assert.equal(r.publication,false,scenario);
    assert.equal(r.points,9,scenario);
    assert.ok(r.failures.some(v=>v.startsWith('3:') && v.includes('census_bfs_pbs')),scenario);
    assert.ok(r.checks.includes('official votes match their dated evidence'));
  }
  const unavailable=cases.get('census-outage');
  assert.equal(unavailable.publication,false);
  assert.equal(unavailable.points,9.5);
  assert.equal(unavailable.failures.length,1);
});

test('a plausible historical level and band with the wrong method is a gap', () => {
  const changed=cases.get('older-wrong-method');
  assert.equal(changed.points,9);
  assert.ok(changed.failures[0].startsWith('1:'));
  assert.equal(changed.publication,false);
});

test('a permanent dated destination must work for the visible and due readings', () => {
  for (const scenario of ['citation-unavailable','citation-fallback','legacy-citation','late-citation-missing']) {
    const r=cases.get(scenario);
    assert.equal(r.points,9,JSON.stringify(r));
    assert.equal(r.publication,false,scenario);
    assert.ok(r.failures[0].startsWith('9:'),scenario);
    assert.ok(r.checks.includes('dated citation opens the verified reading'),scenario);
  }
});

test('a matching title does not override a contradictory quote or incomplete comparison', () => {
  for (const [scenario,point] of [['headline-conflict','4:'],['validation-incomplete','6:']]) {
    const r=cases.get(scenario);
    assert.equal(r.points,9,JSON.stringify(r));
    assert.ok(r.failures[0].startsWith(point),scenario);
    assert.equal(r.publication,false,scenario);
  }
});

test('the real scorer accepts a midnight delay but never joins observations across the 09:00 cutoff', () => {
  assert.deepEqual(cases.get('midnight').additions, ['2026-12-22']);
  assert.deepEqual(cases.get('cutoff').additions, []);
  for (const name of ['midnight', 'cutoff']) assert.equal(cases.get(name).pending, false);
});

test('a quoted method, change or contact must be visible, usable and internally consistent', () => {
  for (const [number, samples] of [
    [7, ['method-hidden', 'method-weight', 'method-limit']],
    [8, ['seam-contradiction', 'seam-hidden', 'seam-date']],
    [10, ['corrections-target', 'corrections-api', 'owner-footer-only']],
  ]) {
    for (const name of samples) {
      const row = cases.get(name);
      assert.equal(row?.points, 9, name);
      assert.equal(row.publication, false, name);
      assert.deepEqual(row.failures.map(g => g.split(':')[0]), [String(number)], name);
      assert.equal(row.checks.length, 1, name);
    }
  }
});
