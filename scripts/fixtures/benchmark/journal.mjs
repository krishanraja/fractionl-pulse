// Restart rehearsal for the closed exercise. The only persisted inputs are
// built-in case names, their order and the edition of the generator and rules.
// No mandate, access token, report, denominator or external feed is stored.
import { DatabaseSync } from 'node:sqlite';
import { lstatSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { buyer, policy, reviewDay, scenario, selections } from './fixtures.mjs';
import { cases } from './replay.mjs';
import { reviewSession } from './compare.mjs';

const file = 'review.sqlite';
const prefix = 'pulse-rehearsal-';
const samples = new Set(cases);
// Leave room for two passes over all built-in cases, plus an unconditional withdrawal.
const maxRuns = cases.length * 2;
const maxEvents = 2 + maxRuns * 2;
const edition = createHash('sha256')
  .update(readFileSync(new URL('fixtures.mjs', import.meta.url)))
  .update(readFileSync(new URL('compare.mjs', import.meta.url)))
  .update(readFileSync(new URL('replay.mjs', import.meta.url)))
  .digest('hex');
// Detect accidental edits, even a substitution of one valid case for another.
// This checksum cannot authenticate a writer or detect a restored old database.
const checksum = (run, phase, sample) => createHash('sha256')
  .update(JSON.stringify([edition, run, phase, sample])).digest('hex');
function append(db, run, phase, sample) {
  db.prepare('INSERT INTO events(run,phase,sample,check_value) VALUES (?,?,?,?)')
    .run(run, phase, sample, checksum(run, phase, sample));
  return 'recorded';
}
const withheld = reason => ({ status: 'withheld', reason, synthetic: true });

export function newExercise() {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const db = new DatabaseSync(join(dir, file));
  try {
    db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE events (
        step INTEGER PRIMARY KEY AUTOINCREMENT,
        run INTEGER NOT NULL,
        phase TEXT NOT NULL,
        sample TEXT NOT NULL,
        check_value TEXT NOT NULL,
        UNIQUE(run, phase)
      ) STRICT;
      CREATE TRIGGER no_edit BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'fixed'); END;
      CREATE TRIGGER no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'fixed'); END;
    `);
    append(db, 0, 'open', edition);
  } finally {
    db.close();
  }
  return dir;
}

// Never initialise replacement state when an earlier journal cannot be read.
function transaction(dir, write, work) {
  if (dirname(dir) !== tmpdir() || !/^pulse-rehearsal-[a-z0-9]{6}$/i.test(basename(dir)) ||
      !lstatSync(dir).isDirectory() || !lstatSync(join(dir, file)).isFile()) throw new Error('Unknown exercise');
  const db = new DatabaseSync(join(dir, file), { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL; PRAGMA trusted_schema = OFF');
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    const rows = db.prepare('SELECT * FROM events ORDER BY step LIMIT ?').all(maxEvents);
    const last = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'events'").get()?.seq;
    if (rows.length !== last || rows[0]?.sample !== edition || rows[0].phase !== 'open' ||
        rows[0].run !== 0 || rows.some((e, i) => e.step !== i + 1 ||
          e.check_value !== checksum(e.run, e.phase, e.sample))) throw new Error('Check exercise history');

    const state = { finished: [], pending: null, withdrawn: false, last };
    for (const { run, phase, sample } of rows.slice(1)) {
      if (state.withdrawn) throw new Error('Closed exercise');
      if (phase === 'withdraw' && sample === 'withdrawn' && run === 0) {
        state.withdrawn = true;
      } else if (run !== state.finished.length + 1 || run > maxRuns || !samples.has(sample) || sample === 'withdrawn') {
        throw new Error('Unexpected case');
      } else if (!state.pending && phase === 'start') {
        state.pending = sample;
      } else if (state.pending === sample && phase === 'finish') {
        state.finished.push(sample);
        state.pending = null;
      } else {
        throw new Error('Inconsistent case history');
      }
    }
    const result = work(state, db);
    db.exec('COMMIT');
    return result;
  } finally {
    db.close();
  }
}

// Each run gets one claim and its matching completion. A late withdrawal
// supersedes even an interrupted run. No sequence number can veto it.
export function record(dir, phase, sample, run) {
  try {
    return transaction(dir, true, ({ finished, pending, withdrawn }, db) => {
      if (sample === 'withdrawn') return withdrawn ? 'duplicate' : append(db, 0, 'withdraw', sample);
      if (withdrawn) return 'closed';
      if (!['start', 'finish'].includes(phase) || !samples.has(sample) || !Number.isInteger(run) ||
          run < 1 || run > Math.min(maxRuns, finished.length + 1)) return 'invalid';
      if (run <= finished.length) return finished[run - 1] === sample ? 'duplicate' : 'conflict';
      if (phase === 'finish') return pending === sample ? append(db, run, phase, sample) : 'conflict';
      return pending ? (pending === sample ? 'duplicate' : 'conflict') : append(db, run, phase, sample);
    });
  } catch {
    return 'unavailable';
  }
}

const snapshot = dir => transaction(dir, false, state => state);

// Server-side control state only. No report is cached in the journal.
// Read all books against a single event number. Never splice six reads
// together if a correction or withdrawal could land between them.
function progress({ last, finished, pending, withdrawn }) {
  return {
    version: last, next: finished.length + 1, full: finished.length === maxRuns,
    pending, withdrawn, sample: finished.at(-1), corrected: finished.includes('corrected'),
  };
}

export const exerciseInfo = dir => progress(snapshot(dir));

export async function readBooks(dir, viewer, today) {
  if (viewer !== buyer) return withheld('access');
  if (today !== reviewDay) return withheld('stale');
  try {
    const state = snapshot(dir);
    if (state.withdrawn) return withheld('permission');
    if (state.pending) return withheld('loading');
    // Recompute outside the transaction. A new input cannot bypass the
    // accepted correction history or change the permitted peer edition.
    const session = reviewSession(policy);
    for (const sample of state.finished) {
      await session.load(() => {
        if (sample === 'offline') throw new Error('Simulated outage');
        return scenario(sample);
      });
    }
    const latest = snapshot(dir);
    if (latest.withdrawn) return withheld('permission');
    if (state.last !== latest.last) return withheld('loading');
    return {
      version: state.last,
      reports: Object.fromEntries(Object.keys(selections).map(key => [key, session.read(key)])),
    };
  } catch {
    return withheld('unavailable');
  }
}

export async function readExercise(dir, key, viewer, today) {
  const result = await readBooks(dir, viewer, today);
  if (!result.reports) return result;
  if (typeof key !== 'string' || !Object.hasOwn(result.reports, key)) return withheld('scope');
  return result.reports[key];
}
