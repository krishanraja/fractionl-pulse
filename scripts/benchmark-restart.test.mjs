import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buyer, reviewDay, selections } from './fixtures/benchmark/fixtures.mjs';
import { newExercise, record, readExercise } from './fixtures/benchmark/journal.mjs';
import { cases, project } from './fixtures/benchmark/replay.mjs';

const key = 'uk-cfo';
const read = dir => readExercise(dir, key, buyer, reviewDay);
const file = dir => join(dir, 'review.sqlite');
const hidden = (actual, reason) => assert.deepEqual(actual, { status: 'withheld', reason, synthetic: true });
function exercise(t) {
  const dir = newExercise();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function run(dir, sample, id) {
  for (const action of ['start', 'finish']) assert.equal(record(dir, action, sample, id), 'recorded');
}

// Each invocation starts a new Node process. Only the exercise path and fixed
// controls cross this boundary. No in-memory state is inherited.
const invoke = promisify(execFile);
async function restart(dir, ...action) {
  const module = new URL('./fixtures/benchmark/journal.mjs', import.meta.url);
  const { stdout } = await invoke(process.execPath, ['--input-type=module', '-e', `
    import { readExercise, record } from ${JSON.stringify(module.href)};
    const [dir, ...action] = JSON.parse(process.argv[1]);
    const value = action.length ? record(dir, ...action) : await readExercise(dir, 'uk-cfo', 'FX01', '2026-12-22');
    console.log(JSON.stringify(value));
  `, JSON.stringify([dir, ...action])], { timeout: 30000 });
  return JSON.parse(stdout);
}

test('corrections survive a restart, a failed refresh and delivery of the old version', async t => {
  const dir = exercise(t);
  hidden(await read(dir), 'empty');
  run(dir, 'current', 1);
  const before = await restart(dir);
  assert.deepEqual(before.own, { counts: [8, 20, 40], denominator: 80 });
  assert.equal(await restart(dir, 'start', 'corrected', 2), 'recorded');
  hidden(await restart(dir), 'loading');
  assert.equal(record(dir, 'finish', 'current', 2), 'conflict');
  hidden(await read(dir), 'loading');
  assert.equal(await restart(dir, 'finish', 'corrected', 2), 'recorded');
  const after = await restart(dir);
  assert.deepEqual(after.own, { counts: [8, 24, 44], denominator: 80 });
  assert.deepEqual(after.peers, before.peers);
  run(dir, 'offline', 3);
  hidden(await restart(dir), 'unavailable');
  run(dir, 'current', 4);
  hidden(await restart(dir), 'review');
  run(dir, 'corrected', 5);
  assert.deepEqual(await restart(dir), after);
});

test('concurrent starts and completions persist once, regardless of lost confirmations', async t => {
  const dir = exercise(t);
  for (const action of ['start', 'finish']) {
    const attempts = await Promise.all(Array.from({ length: 4 }, () => restart(dir, action, 'current', 1)));
    assert.deepEqual(attempts.sort(), ['duplicate', 'duplicate', 'duplicate', 'recorded']);
    assert.equal(record(dir, action, 'corrected', 1), 'conflict');
  }
  const db = new DatabaseSync(file(dir), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM events').get().n, 3);
  } finally {
    db.close();
  }
  assert.deepEqual(await read(dir), (await project('current'))[key]);
  assert.doesNotMatch(readFileSync(file(dir), 'latin1'), /SYN-|FX\d|mandate|denominator|peer|fee|outcome/i);
});

test('late withdrawal wins over interrupted work and replays across new processes', async t => {
  const dir = exercise(t);
  run(dir, 'current', 1);
  assert.equal(record(dir, 'start', 'corrected', 2), 'recorded');
  assert.equal(await restart(dir, 'finish', 'withdrawn', 1), 'recorded');
  assert.equal(await restart(dir, 'finish', 'corrected', 2), 'closed');
  assert.equal(await restart(dir, 'start', 'current', 3), 'closed');
  assert.equal(record(dir, 'start', 'withdrawn', 3), 'duplicate');
  hidden(await restart(dir), 'permission');
  for (const choice of Object.keys(selections)) hidden(await readExercise(dir, choice, buyer, reviewDay), 'permission');
});

test('any withdrawal or new pending case arriving during recomputation hides the result', async t => {
  for (const sample of ['withdrawn', 'stale']) {
    const dir = exercise(t);
    run(dir, 'corrected', 1);
    const result = read(dir);
    assert.equal(record(dir, 'start', sample, 2), 'recorded');
    hidden(await result, sample === 'withdrawn' ? 'permission' : 'loading');
  }
});

test('only fixed cases, the named viewer, the exact date and allowed selections can show figures', async t => {
  const dir = exercise(t);
  for (const bad of [null, 'real', ['current'], {}, '', 'UK-CFO', 1]) {
    assert.equal(record(dir, 'start', bad, 1), 'invalid');
  }
  for (const bad of [null, true, 0, 1.1, 2, '1', undefined]) {
    assert.equal(record(dir, 'start', 'current', bad), 'invalid');
  }
  assert.equal(record(dir, 'finish', 'current', 1), 'conflict');
  run(dir, 'current', 1);
  hidden(await readExercise(dir, key, 'FX02', reviewDay), 'access');
  hidden(await readExercise(dir, key, buyer), 'stale');
  hidden(await readExercise(dir, key, buyer, '2026-12-23'), 'stale');
  hidden(await readExercise(dir, 'other', buyer, reviewDay), 'scope');
  for (const choice of ['uk-cto', 'uk-coo', 'us-ceo']) {
    hidden(await readExercise(dir, choice, buyer, reviewDay), 'privacy');
  }
  for (const [i, [sample, reason]] of [['stale', 'stale'], ['missing', 'gap'], ['empty', 'empty']].entries()) {
    run(dir, sample, i + 2);
    hidden(await read(dir), reason);
  }
});

test('missing journals, damaged samples or missing withdrawals cannot fall back to a new book', async t => {
  for (const damage of ['missing', 'case', 'withdrawal']) {
    const dir = exercise(t);
    run(dir, 'corrected', 1);
    if (damage === 'missing') {
      rmSync(file(dir));
    } else {
      assert.equal(record(dir, 'start', 'withdrawn', 2), 'recorded');
      const db = new DatabaseSync(file(dir));
      try {
        assert.throws(() => db.exec("UPDATE events SET sample = 'current'"), /fixed/);
        assert.throws(() => db.exec("DELETE FROM events"), /fixed/);
        // Simulate damage even if the triggers are missing.
        if (damage === 'case') db.exec("DROP TRIGGER no_edit; UPDATE events SET sample='current' WHERE run=1");
        else db.exec("DROP TRIGGER no_delete; DELETE FROM events WHERE phase='withdraw'");
      } finally {
        db.close();
      }
    }
    assert.equal(record(dir, 'start', 'current', 2), 'unavailable');
    hidden(await restart(dir), 'unavailable');
  }
});

test('withdrawal remains available when the bounded exercise is full', async t => {
  const dir = exercise(t);
  const max = cases.length * 2;
  for (let id = 1; id <= max; id++) run(dir, 'current', id);
  assert.equal(record(dir, 'start', 'current', max + 1), 'invalid');
  assert.equal(record(dir, 'start', 'withdrawn', max + 1), 'recorded');
  hidden(await read(dir), 'permission');
});
