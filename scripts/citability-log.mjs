// A due day without a record cannot inherit yesterday's streak. Keep a fresh
// diagnostic run separate from the first score, which is the historical fact.
import {
  closeSync, fsyncSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { requireDueDay } from './publication-day.mjs';
import { calendarDay, validBand } from '../supabase/functions/_shared/reading.ts';

function readingMatches(row) {
  if (row.as_of === null && row.reading === null) return row.points[1] === 0;
  if (!calendarDay(row.as_of) || row.as_of > row.date || (row.points[1] && row.as_of !== row.date) ||
      typeof row.reading !== 'string') return false;
  const band = /^(\d{1,3}) \((\d{1,3}) to (\d{1,3})\)$/.exec(row.reading);
  return !!band && validBand(Number(band[1]), { low: Number(band[2]), high: Number(band[3]) });
}

function validate(row) {
  const values = Array.from({ length: 10 }, (_, i) => row?.points?.[i + 1]);
  const reasons = values.map((v, i) => v < 1 ? (i + 1) + ': ' : null).filter(Boolean);
  if (!calendarDay(row?.date) || Array.isArray(row?.points) || Object.keys(row?.points ?? {}).length !== 10 ||
      !values.every(v => [0, 0.5, 1].includes(v)) || values.reduce((a, b) => a + b, 0) !== row.score ||
      !readingMatches(row) || !Array.isArray(row.gaps) || row.gaps.length !== reasons.length ||
      !reasons.every(prefix => row.gaps.some(g => typeof g === 'string' && g.startsWith(prefix) &&
        g.slice(prefix.length).trim()))) {
    throw new Error('Invalid daily citability evidence');
  }
}

export function dailyLog(file) {
  const contents = readFileSync(file, 'utf8');
  const days = new Map();
  let previous;
  for (const line of contents.split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    validate(row);
    if (days.has(row.date)) throw new Error('Duplicate citability date: ' + row.date);
    if (previous && row.date < previous) throw new Error('Out-of-order citability date: ' + row.date);
    days.set(row.date, row);
    previous = row.date;
  }
  if (!days.size) throw new Error('Missing citability history. Verify the committed log.');
  return { days, contents, last: previous };
}

// Two workflows share a GitHub concurrency group. Within one checkout this
// exclusive, same-directory file also serializes local recorders. Keep the
// old history readable until the complete new version is flushed and checked.
export function reconcile(file, observation, record) {
  validate(observation);
  const { date } = observation;
  if (!record) return { ...recordedDay(dailyLog(file).days, date), appended: false };

  const pending = file + '.pending';
  const fd = openSync(pending, 'wx', statSync(file).mode & 0o777);
  let open = true, committed = false;
  try {
    const { days, contents, last } = dailyLog(file);
    const appended = !days.has(date);
    if (date < last) throw new Error('Cannot record a day before the latest score');
    if (appended) {
      const prefix = contents.endsWith('\n') ? '' : '\n';
      const updated = contents + prefix + JSON.stringify(observation) + '\n';
      writeFileSync(fd, updated);
      fsyncSync(fd);
      if (readFileSync(pending, 'utf8') !== updated || readFileSync(file, 'utf8') !== contents) {
        throw new Error('Citability history changed while recording');
      }
    }
    closeSync(fd);
    open = false;
    // A delayed job may cross midnight, but never mix two publication days.
    requireDueDay(date);
    if (appended) {
      renameSync(pending, file);
      committed = true;
      days.set(date, observation);
    }
    return { ...recordedDay(days, date), appended };
  } finally {
    if (open) closeSync(fd);
    if (!committed) unlinkSync(pending);
  }
}

export function recordedDay(days, date) {
  if (!calendarDay(date)) throw new Error('Invalid score date');
  const offset = n => new Date(Date.parse(date) - n * 86400000).toISOString().slice(0, 10);
  let streak = 0;
  while (days.get(offset(streak))?.score === 10) streak++;
  const throughDate = [...days.keys()].filter(d => d <= date).sort();
  return {
    recorded: days.get(date) ?? null,
    previous_score: days.get(offset(1))?.score ?? null,
    streak_days_at_10: streak,
    first_10: throughDate.find(d => days.get(d).score === 10) ?? null,
    recorded_days: throughDate.length,
  };
}
