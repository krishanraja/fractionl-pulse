// The local example has no general query interface. Bind every response to
// a fixed edition and a single book. A held screen cannot carry old numbers.
import { isDeepStrictEqual } from 'node:util';
import { buyer, reviewDay, selections } from '../fixtures.mjs';
import { cases, project } from '../replay.mjs';
import { exerciseInfo, newExercise, readBooks, record } from '../journal.mjs';

export const books = Object.keys(selections);
export const actions = ['corrected', 'missing', 'stale', 'empty', 'offline', 'withdrawn', 'retry'];
const held = reason => ({ status: 'withheld', synthetic: true, reason });
const aggregate = ({ counts, denominator }) => ({ counts: [...counts], denominator });

function select(reports, book, original) {
  const r = reports[book];
  const view = { book, report: held(r.reason) };
  if (r.status === 'ready' || r.reason === 'privacy') {
    view.unavailable = books.filter(key => reports[key].reason === 'privacy');
  }
  if (r.status !== 'ready') return view;
  view.report = {
    status: 'ready', synthetic: true, from: r.from, thru: r.thru, asOf: r.asOf,
    own: aggregate(r.own), peers: aggregate(r.peers), firms: r.firms,
  };

  // Only the buyer's previous UK CFO counts may appear in the correction.
  if (original && book === 'uk-cfo') {
    const before = original[book];
    if (before.status !== 'ready' || before.own.denominator !== r.own.denominator ||
        !isDeepStrictEqual(before.peers, r.peers) || before.firms !== r.firms ||
        before.from !== r.from || before.thru !== r.thru || before.asOf !== r.asOf) {
      throw new Error('Incompatible correction');
    }
    view.previous = aggregate(before.own);
  }
  return view;
}

// Generate the offline screens and the local service's independent reference
// through the same restricted reader. No row or diagnostic crosses this seam.
export async function catalogue() {
  const reference = {};
  for (const name of cases) reference[name] = await project(name);
  const screens = {};
  for (const [name, reports] of Object.entries(reference)) {
    const previous = name === 'corrected' ? reference.current : undefined;
    screens[name] = Object.fromEntries(books.map(book => [book, select(reports, book, previous)]));
  }
  return { reference, screens };
}

export function begin() {
  const dir = newExercise();
  if (change(dir, 'retry', 1) !== 'ok') throw new Error('Cannot initialise the example');
  return dir;
}

// The expected event belongs to the page where the action was chosen.
// A lost confirmation is reconciled by reading, never by appending again.
export function change(dir, action, expected) {
  if (!actions.includes(action) || !Number.isSafeInteger(expected) || expected < 1) return 'invalid';
  const s = exerciseInfo(dir);
  if (action === 'withdrawn') {
    const result = record(dir, 'start', 'withdrawn', 0);
    return ['recorded', 'duplicate'].includes(result) ? 'ok' : 'unavailable';
  }
  if (s.withdrawn || s.version !== expected || s.full || (s.pending && action !== 'retry')) return 'conflict';
  const name = action === 'retry' ? (s.pending || (s.corrected ? 'corrected' : 'current')) : action;
  if (!s.pending && record(dir, 'start', name, s.next) !== 'recorded') return 'conflict';
  const done = record(dir, 'finish', name, s.next);
  return done === 'recorded' ? 'ok' : 'conflict';
}

export async function readScreen(dir, book, study) {
  if (!books.includes(book)) throw new Error('Unknown book');
  const state = exerciseInfo(dir);
  const { version, full, sample } = state;
  if (state.withdrawn) return { version, sample: 'withdrawn', book, report: held('permission') };
  if (state.pending || !sample) return { version, sample: 'pending', book, report: held('pending') };
  const result = await readBooks(dir, buyer, reviewDay);
  const latest = exerciseInfo(dir);
  if (latest.withdrawn) return { version: latest.version, sample: 'withdrawn', book, report: held('permission') };
  if (latest.version !== version || version !== result.version) return null;
  if (!isDeepStrictEqual(study.reference[sample], result.reports)) {
    return { version, full, sample: 'review', book, report: held('review') };
  }
  const view = select(result.reports, book, sample === 'corrected' ? study.reference.current : undefined);
  return { version, full, sample, ...view };
}
