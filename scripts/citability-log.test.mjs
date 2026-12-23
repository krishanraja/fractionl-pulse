import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reconcile } from './citability-log.mjs';

function temporaryLog(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pulse-score-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'days.jsonl');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') });
  writeFileSync(file, JSON.stringify(day('2026-10-26', 9)) + '\n');
  return file;
}

function day(date, score = 10) {
  const points = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, i ? 1 : score - 9]));
  return { date, score, points, as_of: date, reading: '49 (44 to 54)', gaps: score === 10 ? [] : ['1: missing date'] };
}

test('missing due day and missing middle day break a streak, including over year end', t => {
  const file = temporaryLog(t);
  reconcile(file, day('2026-12-31'), true);
  const missing = reconcile(file, day('2027-01-01'), false);
  assert.equal(missing.recorded, null);
  assert.equal(missing.streak_days_at_10, 0);
  t.mock.timers.setTime(Date.parse('2027-01-02T09:00:00Z'));
  const recovery = reconcile(file, day('2027-01-02'), true);
  assert.equal(recovery.previous_score, null);
  assert.equal(recovery.streak_days_at_10, 1);
  t.mock.timers.setTime(Date.parse('2027-01-03T09:00:00Z'));
  assert.equal(reconcile(file, day('2027-01-03'), true).streak_days_at_10, 2);
});

test('corrected rerun leaves first score, alert and operator report intact', t => {
  const file = temporaryLog(t);
  reconcile(file, day('2026-12-31'), true);
  t.mock.timers.setTime(Date.parse('2027-01-01T09:00:00Z'));
  const first = reconcile(file, day('2027-01-01', 9), true);
  assert.equal(first.previous_score, 10);
  assert.equal(first.appended, true);
  const before = readFileSync(file, 'utf8');
  const revised = day('2027-01-01');
  const rerun = reconcile(file, revised, true);
  assert.equal(rerun.appended, false);
  assert.equal(rerun.streak_days_at_10, 0);
  assert.equal(readFileSync(file, 'utf8'), before);
  writeFileSync(file + '.json', JSON.stringify({ ...revised, ...rerun, inputs: {} }));
  writeFileSync(file + '.txt', '10/10 publication checks passed');
  const report = execFileSync(process.execPath, ['scripts/status-issue.mjs', file + '.json', file + '.txt'], { encoding: 'utf8' });
  assert.match(report, /9 \/ 10 on 2027-01-01/);
  assert.match(report, /1: missing date/);
  assert.match(report, /current check 10\/10/);
  assert.match(report, /The first score for the day still determines the streak/);
  assert.match(report, /Every point scores 1/);
});

test('malformed evidence and duplicate dates block writes. A clean retry records once', t => {
  const file = temporaryLog(t);
  t.mock.timers.setTime(Date.parse('2027-03-01T09:00:00Z'));
  const good = day('2027-02-28');
  const line = JSON.stringify(good);
  for (const contents of ['{', line + '\n' + line, JSON.stringify({ ...good, score: 9 })]) {
    writeFileSync(file, contents);
    assert.throws(() => reconcile(file, day('2027-03-01'), true));
    assert.equal(readFileSync(file, 'utf8'), contents);
  }
  writeFileSync(file, line);
  assert.throws(() => reconcile(file, day('2027-02-29'), true));
  for (const appended of [true, false]) {
    const result = reconcile(file, day('2027-03-01'), true);
    assert.equal(result.appended, appended);
    assert.equal(result.streak_days_at_10, 2);
    assert.equal(result.recorded_days, 2);
  }
});

test('a runner-local streak is never announced as durable after persistence fails', t => {
  const file = temporaryLog(t);
  t.mock.timers.setTime(Date.parse('2026-12-22T09:00:00Z'));
  const revised = day('2026-12-22');
  writeFileSync(file + '.json', JSON.stringify({ ...revised, ...reconcile(file, revised, true), inputs: {} }));
  writeFileSync(file + '.txt', '11/11 publication checks passed');
  const report = execFileSync(process.execPath, ['scripts/status-issue.mjs', file + '.json', file + '.txt'], {
    encoding: 'utf8', env: { ...process.env, RECORD_OUTCOME: 'failure' },
  });
  assert.match(report, /streak unverified/);
  assert.doesNotMatch(report, /The streak is running/);
});

test('a late check may cross midnight, never the 09:00 UTC cutoff or a missing day in the log', t => {
  const file = temporaryLog(t);
  const before = readFileSync(file, 'utf8');
  const observed = day('2026-12-31');
  t.mock.timers.setTime(Date.parse('2027-01-01T09:00:00.000Z'));
  assert.throws(() => reconcile(file, observed, true), /day changed/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(existsSync(file + '.pending'), false);
  t.mock.timers.setTime(Date.parse('2027-01-01T08:59:59.999Z'));
  assert.equal(reconcile(file, observed, true).appended, true);
  const after = readFileSync(file, 'utf8');
  assert.equal(after, before + JSON.stringify(observed) + '\n');
  t.mock.timers.setTime(Date.parse('2026-12-30T10:00:00Z'));
  assert.throws(() => reconcile(file, day('2026-12-30'), true), /before the latest/);
  assert.equal(readFileSync(file, 'utf8'), after);
});

test('an interrupted competing writer owns its pending file and cannot damage the last complete score', t => {
  const file = temporaryLog(t);
  const before = readFileSync(file, 'utf8');
  writeFileSync(file + '.pending', '{"date":');
  assert.throws(() => reconcile(file, day('2026-12-31'), true), { code: 'EEXIST' });
  assert.equal(readFileSync(file + '.pending', 'utf8'), '{"date":');
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(reconcile(file, day('2026-12-31'), false).recorded, null);
});

test('an empty, reordered or contradictory log cannot award streak credit or accept a new day', t => {
  const file = temporaryLog(t);
  const valid = day('2026-12-29');
  const record = () => reconcile(file, day('2026-12-31'), true);
  for (const invalid of [
    { ...valid, as_of: null, reading: null },
    { ...valid, as_of: '2026-12-28' },
    { ...valid, as_of: '2026-12-30' },
    { ...valid, reading: '49 (52 to 54)' },
    { ...valid, gaps: ['1: stale'] },
    { ...day('2026-12-29', 9), gaps: [] },
    { ...day('2026-12-29', 9), gaps: ['2: wrong point'] },
  ]) {
    writeFileSync(file, JSON.stringify(invalid));
    assert.throws(record, /Invalid daily/);
    assert.equal(readFileSync(file, 'utf8'), JSON.stringify(invalid));
  }
  writeFileSync(file, JSON.stringify(day('2026-12-30')) + '\n' + JSON.stringify(valid));
  assert.throws(record, /Out-of-order/);
  writeFileSync(file, '');
  assert.throws(record, /Missing citability history/);
  rmSync(file);
  assert.throws(record, { code: 'ENOENT' });
  assert.equal(existsSync(file), false);
});

test('missing or prior evidence can still record an honest failed freshness point', t => {
  const file = temporaryLog(t);
  const failed = day('2026-12-31', 9);
  const result = reconcile(file, { ...failed, as_of: null, reading: null }, true);
  assert.equal(result.recorded.score, 9);
  assert.equal(result.streak_days_at_10, 0);
  t.mock.timers.setTime(Date.parse('2027-01-01T11:00:00Z'));
  assert.equal(reconcile(file, { ...failed, date: '2027-01-01' }, true).appended, true);
});

test('the internal report separates delivery recovery from a possible loss of movement', t => {
  const file = temporaryLog(t);
  const record = day('2026-12-31', 9);
  const inputs = {
    trial_trends: { delivered: 22, moved: true, judgeable: true, movement_window_days: 28,
      clear_on: '2027-01-16', movement_lost_if_flat_on: '2027-01-15' },
    bls_incorporated: { delivered: 30, moved: true, judgeable: true, movement_window_days: 62 },
    serpapi_linkedin: { delivered: 17, moved: false, judgeable: true, movement_window_days: 28 },
  };
  writeFileSync(file + '.json', JSON.stringify({ ...record, recorded: record, inputs, streak_days_at_10: 0 }));
  writeFileSync(file + '.txt', '23/23 publication checks passed');
  const report = execFileSync(process.execPath, ['scripts/status-issue.mjs', file + '.json', file + '.txt'], { encoding: 'utf8' });
  assert.match(report, /Delivery clears.*Movement lost if flat/);
  assert.match(report, /trial_trends.*2027-01-16.*2027-01-15/);
  assert.match(report, /bls_incorporated.*release series/);
  assert.match(report, /serpapi_linkedin.*no.*already flat/);
  assert.match(report, /28 days/);
});
