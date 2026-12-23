// Body of the pinned "Pulse status" issue, rewritten every day by
// .github/workflows/publication-check.yml (Krish, 2026-10-26: one visible place
// to see where things stand, no hidden schedules to investigate).
//
//   node scripts/status-issue.mjs <citability.json> <publication-check.txt> [open-issues.json]
//
// Reads the day's citability JSON (scripts/citability.mjs --json) and the
// publication check's output; prints Markdown. Read-only.
import { readFileSync } from 'node:fs';
import { timingNote } from './streak-window.mjs';

const [citeFile, checkFile, openFile] = process.argv.slice(2);
const observation = JSON.parse(readFileSync(citeFile, 'utf8'));
const c = { ...observation, ...observation.recorded };
const persisted = !process.env.RECORD_OUTCOME || process.env.RECORD_OUTCOME === 'success';
const missing = !persisted || !observation.recorded;
const check = readFileSync(checkFile, 'utf8');
const open = openFile ? JSON.parse(readFileSync(openFile, 'utf8')) : [];
const passed = check.match(/(\d+)\/(\d+) publication checks passed/);
const failing = check.split('\n').filter((l) => l.startsWith('FAIL'));
const run = process.env.RUN_URL || '';

const streak = `${c.streak_days_at_10}${c.streak_target_days ? ` of ${c.streak_target_days}` : ''}`;
const safe = v => String(v).replace(/[\n\r]/g, ' ').replace(/@/g, '@\u200b').replace(/[<>]/g,'');
const changed = !missing && (c.score !== observation.score ||
  JSON.stringify(c.gaps) !== JSON.stringify(observation.gaps));
const gaps = data => data.gaps.length
  ? data.gaps.map(g => `- Point ${safe(g)}`).join('\n') : '- Every point scores 1.';
const flatDate = input => {
  if (input.movement_window_days === 62) return 'release series';
  if (!input.judgeable) return 'pending';
  if (!input.moved) return 'already flat';
  return input.movement_lost_if_flat_on ?? 'unknown';
};
const lines = [
  missing ? `## Daily record unconfirmed for ${c.date} · streak unverified` : `## Recorded ${c.score} / 10 on ${c.date} · streak at 10/10 for ${streak} days`,
  '',
  `**Reading:** ${c.reading ?? 'none'} (as of ${c.as_of}). **Publication check:** ${passed ? `${passed[1]}/${passed[2]} passed` : 'did not run'}.`,
  missing ? '**Diagnostic only.** Check the scorer and confirm the daily record reached the repository.' :
  timingNote(observation.outlook),
  '',
  missing ? '### Gaps in the current check' : '### Gaps in the recorded score',
  gaps(c),
  ...(changed ? ['', `### Current check scored ${observation.score}/10`,
    'This check uses the evidence available now. The first score for the day still determines the streak.', gaps(observation)] : []),
  ...(failing.length ? ['', '### Publication check failures', failing.map((f) => `- ${f.replace(/^FAIL\s+/, '')}`).join('\n')] : []),
  '',
  `### Latest diagnostic inputs (point 2) · current check ${observation.score}/10`,
  '| Input | Delivered (30 days) | Misses left | Moved | Delivery clears | Movement lost if flat |',
  '|---|---|---|---|---|---|',
  ...Object.entries(c.inputs).map(([s, i]) => `| \`${s}\` | ${i.delivered ?? '?'} | ${i.misses_left ?? '?'} | ${!i.judgeable ? 'pending' : i.moved ? 'yes' : '**no**'} | ${i.clear_on ?? '–'} | ${flatDate(i)} |`),
  '',
  'Delivery assumes no further misses. The last column gives the first date a daily input would lose variation if it repeated its latest value. The test covers 28 days. A one-day change alone cannot sustain 30 qualifying days. Monthly inputs use their release records.',
  '',
  '### Open issues needing attention',
  open === null ? '- Issue list unavailable. Check the run.' : open.length ? open.map((i) => `- #${i.number} ${i.title}`).join('\n') : '- None.',
  '',
  '---',
  run ? `[Check this run](${run}).` : 'See the daily publication workflow and the record backstops.',
  'Krish owns the open incidents. Check `docs/CITABILITY.md` and the first record in `docs/citability-log.jsonl`.',
  'A refused account alerts on day one. Two consecutive misses raise an incident. The delivery list includes inputs at 27 of 30 days or below.',
  'Only a primary run can start an investigation. The backstop repairs missing reports. This issue comments when the streak starts, reaches its target or resets.',
];
console.log(lines.join('\n'));
