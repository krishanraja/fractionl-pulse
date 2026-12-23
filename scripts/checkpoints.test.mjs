import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { buyer, reviewDay } from './fixtures/benchmark/fixtures.mjs';
import { cases } from './fixtures/benchmark/replay.mjs';
import { exerciseInfo, readBooks, record } from './fixtures/benchmark/journal.mjs';
import { begin, books, catalogue, change, readScreen } from './fixtures/benchmark/checkpoints/exercise.mjs';

const study = await catalogue();
const primary = 'uk-cfo';
const read = (dir, book = primary) => readScreen(dir, book, study);
const state = dir => exerciseInfo(dir);
const step = (dir, action) => assert.equal(change(dir, action, state(dir).version), 'ok');
function open(t) {
  const dir = begin();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function noFigures(view, reason) {
  assert.deepEqual(view.report, { status: 'withheld', reason, synthetic: true });
  assert.doesNotMatch(JSON.stringify(view), /previous|denominator|counts|firms|own|peers|from|asOf|thru/);
}

test('all 42 screens match a fixed case and expose only eligible aggregates', async t => {
  assert.equal(books.length, 6);
  assert.equal(cases.length, 7);
  for (const sample of cases) {
    const dir = open(t);
    if (sample !== 'current') step(dir, sample);
    for (const book of books) {
      const { version, full, sample: name, ...view } = await read(dir, book);
      assert.equal(version, state(dir).version);
      assert.ok(!full);
      assert.equal(name, sample);
      assert.deepEqual(view, study.screens[sample][book]);
      assert.deepEqual(view.report, study.reference[sample][book]);
      if (view.report.status !== 'ready') noFigures(view, view.report.reason);
      if (['current', 'corrected'].includes(name)) {
        assert.deepEqual(view.unavailable, ['uk-cto', 'uk-coo', 'us-ceo']);
      } else assert.ok(!('unavailable' in view));
      if (name === 'corrected' && book === primary) {
        assert.deepEqual(view.previous, { counts: [8, 20, 40], denominator: 80 });
        assert.deepEqual(view.report.own, { counts: [8, 24, 44], denominator: 80 });
      } else assert.ok(!('previous' in view));
    }
  }
  assert.doesNotMatch(JSON.stringify(study.screens), /FX\d|SYN-|source|row|mandate|partner|revision|audit|qualifying|fee|engagement/i);
});

test('one event number binds every book, even if the journal changes during a read', async t => {
  const dir = open(t);
  const before = await readBooks(dir, buyer, reviewDay);
  assert.equal(before.version, 3);
  assert.deepEqual(before.reports, study.reference.current);
  for (const [id, date, reason] of [[null, reviewDay, 'access'], [buyer, '2026-12-23', 'stale']]) {
    assert.deepEqual(await readBooks(dir, id, date), { status: 'withheld', synthetic: true, reason });
  }
  const late = read(dir);
  step(dir, 'corrected');
  assert.equal(await late, null);
  const after = await readBooks(dir, buyer, reviewDay);
  assert.equal(after.version, 5);
  assert.deepEqual(after.reports, study.reference.corrected);
  const turn = read(dir);
  assert.equal(change(dir, 'withdrawn', before.version), 'ok');
  noFigures(await turn, 'permission');
  assert.equal(change(dir, 'withdrawn', before.version), 'ok');
  assert.equal(state(dir).version, 6);
  assert.equal(change(dir, 'retry', 6), 'conflict');
  for (const book of books) noFigures(await read(dir, book), 'permission');
});

test('a lost response cannot undo or duplicate a correction and every retry keeps it', async t => {
  const dir = open(t);
  const version = state(dir).version;
  step(dir, 'corrected');
  for (const action of ['corrected', 'retry', 'stale']) assert.equal(change(dir, action, version), 'conflict');
  assert.equal(state(dir).version, 5);
  const fixed = (await read(dir)).report;
  for (const [name, reason] of [['missing', 'gap'], ['stale', 'stale'], ['offline', 'unavailable'], ['empty', 'empty']]) {
    step(dir, name);
    noFigures(await read(dir), reason);
    step(dir, 'retry');
    assert.deepEqual((await read(dir)).report, fixed);
    noFigures(await read(dir, 'uk-cto'), 'privacy');
  }
});

test('an interrupted case must finish or yield to withdrawal before a result can return', async t => {
  const dir = open(t);
  assert.equal(record(dir, 'start', 'corrected', 2), 'recorded');
  noFigures(await read(dir), 'pending');
  assert.equal(change(dir, 'stale', 4), 'conflict');
  step(dir, 'retry');
  assert.equal(state(dir).version, 5);
  assert.equal((await read(dir)).report.own.counts[2], 44);
  // The lower-level journal permits an operator to request the old sample.
  // The restricted session blocks the reversal. A retry restores the correction.
  for (const phase of ['start', 'finish']) assert.equal(record(dir, phase, 'current', 3), 'recorded');
  noFigures(await read(dir), 'review');
  step(dir, 'retry');
  assert.equal((await read(dir)).report.own.counts[2], 44);
  assert.equal(record(dir, 'start', 'offline', 5), 'recorded');
  step(dir, 'withdrawn');
  noFigures(await read(dir), 'permission');
});

test('the run limit is visible and withdrawal remains available at the limit', async t => {
  const dir = open(t);
  for (let i = 0; i < cases.length * 2 - 1; i++) step(dir, i % 2 === 0 ? 'missing' : 'retry');
  const count = state(dir).version;
  const view = await read(dir);
  noFigures(view, 'gap');
  assert.equal(view.full, true);
  assert.equal(change(dir, 'retry', count), 'conflict');
  assert.equal(state(dir).version, count);
  step(dir, 'withdrawn');
  noFigures(await read(dir), 'permission');
});

test('no free-form requests or out-of-edition projections are accepted', async t => {
  const dir = open(t);
  for (const key of ['__proto__', 'constructor', 'all', [], {}, null, '../']) {
    await assert.rejects(read(dir, key), /Unknown book/);
    assert.equal(change(dir, key, 3), 'invalid');
  }
  for (const v of [null, false, '3', -1, undefined, 2.7]) assert.equal(change(dir, 'retry', v), 'invalid');
  const wrong = structuredClone(study);
  wrong.reference.current[primary].own.counts[2] = 41;
  noFigures(await readScreen(dir, primary, wrong), 'review');
  assert.equal(state(dir).version, 3);
});
