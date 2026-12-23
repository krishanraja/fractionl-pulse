// Daily publication alerts, also used by the three record backstops.
// All inputs come from this job's checkout and public checks. No second
// score is ever written to the log. No investigation starts in a backstop.
const { execFileSync, spawnSync } = require('node:child_process');
const { readFileSync, writeFileSync, appendFileSync } = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const { issueBook, bot } = require('./issue-receipts.cjs');
const { savedScore } = require('./citability-notices.cjs');

const title = 'Pulse status (rewritten daily)';
const incident = 'publication-check', inputs = 'input-failure', bar = 'input-bar', status = 'pulse-status';
const colours = { [bar]: 'fbca04', [status]: '0e8a16', citability: 'd93f0b' };
const openers = {
  [status]: t => t === title,
  [incident]: t => t.startsWith('Publication check failed '),
  [inputs]: t => /^(?:Provider refused Pulse|Index input down): /.test(t),
  [bar]: t => t.startsWith('Inputs at or below their delivery bar: '),
  citability: t => t.startsWith('Citability scorer failed '),
};
const marker = s => `<!-- pulse-report:${s.date}:${s.recorded.score}:${s.streak_days_at_10}:${s.streak_target_days} -->`;
const clean = s => String(s).replace(/[\n\r\t]/g, ' ').replace(/@/g, '@\u200b').replace(/[<>`]/g, '').slice(0, 360);
const issueBody = (date, cause) => `<!-- pulse-issue:${date}:${cause} -->`;

async function owned(book, label) {
  const found = (await book.list(label)).filter(i => openers[label](i.title));
  const managed = found.filter(i => bot(i) && i.assignees?.some(a => a.login === 'krishanraja'));
  if (managed.length > 1 || found.length !== managed.length) throw new Error(`Ambiguous owner for ${label}`);
  return managed[0];
}

// Only skip the expensive checks for a confirmed report on the same first
// score. Reading the log alone cannot tell us if any of the issues reached GitHub.
async function needsReport(host, summary) {
  const book = issueBook(host);
  const current = await owned(book, status);
  const heading = `## Recorded ${summary.recorded.score} / 10 on ${summary.date} `;
  if (!current?.body?.startsWith(heading) || !current.body.trim().endsWith(marker(summary))) return true;
  await book.pin(current);
  return false;
}

function publication(check, date) {
  const { text, exit } = check || {};
  const lines = String(text ?? '').trim().split('\n');
  const pass = lines.filter(l => l.startsWith('PASS  ')), fail = lines.filter(l => l.startsWith('FAIL  '));
  const valid = pass.length + fail.length > 0 && String(exit) === (fail.length ? '1' : '0') &&
    lines.at(-1) === `${pass.length}/${pass.length + fail.length} publication checks passed for ${date}`;
  return {
    verified: valid, ok: valid && fail.length === 0,
    text: valid ? [...pass, ...fail, lines.at(-1)].map(clean).join('\n') : 'The publication check could not be verified. See the run log.',
  };
}

// The watch reports the latest health read. The separate scored inputs
// tell us which dates actually delivered. Neither can close an incident alone.
function deliveredToday(row, input, date) {
  if (row.state !== 'healthy' || row.health_status !== 'healthy' || row.last_reading !== date ||
      !input || input.error || input.voted_today === false || !Array.isArray(input.missed) ||
      input.delivered !== 30 - input.missed.length || new Set(input.missed).size !== input.missed.length) return false;
  const first = new Date(Date.parse(date) - 29 * 86400000).toISOString().slice(0, 10);
  return input.missed.every(day => typeof day === 'string' && day >= first && day < date &&
    /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day);
}

function inputReport(w, cite, date) {
  const sources = w?.receipt?.sources;
  const names = Object.keys(cite?.inputs || {});
  const same = (a, b) => isDeepStrictEqual([...a].sort(), [...b].sort());
  const r = w?.recovery;
  if (w?.date !== date || cite?.date !== date || w.receipt?.date !== date || w.receipt.kind !== 'input-watch' ||
      names.length !== 10 || !Array.isArray(sources) || !same(names, sources.map(s => s.source)) ||
      !Array.isArray(w.alerts) || !Array.isArray(w.bar?.inputs) || !Array.isArray(r?.unverified) ||
      !Array.isArray(r.pending) || r.complete !== (!r.unverified.length && !r.pending.length) ||
      (r.complete && (w.health_error || w.receipt.health_error || w.alerts.length ||
        sources.some(s => !deliveredToday(s, cite.inputs[s.source], date)))) ||
      w.bar.inputs.some(i => i.delivered !== cite.inputs[i.source]?.delivered ||
        !isDeepStrictEqual(i.missed, cite.inputs[i.source]?.missed || [])) ||
      (w.alerts.length && !w.body?.trim()) || (w.bar.inputs.length && !w.bar.body?.trim()) ||
      !same(w.alerts.map(a => a.source + ':' + a.rule), sources.filter(s => s.alert).map(s => s.source + ':' + s.alert)) ||
      !same(w.bar.inputs.map(i => i.source), names.filter(n => Number.isInteger(cite.inputs[n]?.delivered) && cite.inputs[n].delivered <= 27))) {
    throw new Error('Unverified input report');
  }
  return w;
}

// Try each report even if another label is unavailable. A complete report
// can describe a failed publication. In that case the check still ends red.
async function report(host, { date, summary, cite, watch, check, render, repair = false }) {
  const { context, core } = host;
  const run = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
  const book = issueBook(host);
  const errors = [];
  // The issue number read back after a write must also be reflected in
  // the list we give the operator. A stale list leaves the report pending.
  const expected = new Map();
  const confirm = issue => {
    expected.set(issue.number, issue.state === 'open' ? clean(issue.title) : null);
    return issue;
  };
  const failed = cause => { errors.push(cause); core.error(cause); };
  const attempt = async (task, fn) => {
    try { return await fn(); }
    catch (e) { failed(`Unable to confirm ${task}${e.status ? ' (HTTP ' + e.status + ')' : ''}.`); }
  };
  const start = async (label, name, body) => confirm(await book.create(label, colours[label] || 'b60205', name, body));
  const raise = async (label, name, cause, text, output) => {
    const issue = await owned(book, label);
    const stamp = issueBody(date, cause);
    if (issue) return book.comment(confirm(issue), date, stamp, `Still failing on ${date}.\n\n${text}`);
    const made = await start(label, name, stamp + '\n' + text);
    if (output && !repair) core.setOutput(output, String(made.number));
  };
  const close = async (label, issue, text) => {
    if (!issue) return;
    await book.comment(issue, date, issueBody(date, 'resolved'), text);
    confirm(await book.update(label, issue, { state: 'closed', state_reason: 'completed' }));
  };

  const saved = summary?.date === date && summary.recorded?.date === date;
  if (!saved) {
    failed('The first score is unconfirmed. Check the daily log.');
    await attempt('the scorer incident', () => raise('citability', 'Citability scorer failed ' + date, 'score',
      `The daily score or its commit failed. Verify docs/citability-log.jsonl before counting the streak. [Check the run](${run}).`, 'scorer'));
  }
  const result = publication(check, date);
  if (!result.verified) failed('The publication evidence is missing or inconsistent.');
  await attempt('the publication issue', async () => {
    if (result.ok) return close(incident, await owned(book, incident), `Passing again on ${date}. [Check the run](${run}).`);
    await raise(incident, 'Publication check failed ' + date, result.verified ? 'publication' : 'unconfirmed',
      [`[Check the run](${run}).`, '', '```', result.text, '```', '',
        'See `docs/CITABILITY.md` for the method. A later passing check closes this issue.'].join('\n'), 'publication');
  });

  const w = await attempt('the input receipt', () => inputReport(watch, cite, date));
  if (w) {
    if (w.recovery.unverified.length) failed('Unverified inputs include ' + w.recovery.unverified.join(', ') + '.');
    await attempt('the input incident', async () => {
      if (!w.alerts.length) {
        if (!w.recovery.complete) return;
        return close(inputs, await owned(book, inputs), `Every index input delivered on ${date}. Closing.`);
      }
      const names = w.alerts.map(a => a.source).join(', ');
      const refused = w.alerts.some(a => a.rule === 'account');
      const cause = w.alerts.map(a => a.source + '-' + a.rule).sort().join(',');
      await raise(inputs, `${refused ? 'Provider refused Pulse' : 'Index input down'}: ${names} (${date})`, cause, w.body,
        w.alerts.some(a => a.rule === 'missed') ? 'input' : null);
    });
    if (!w.recovery.unverified.length) await attempt('the delivery bar', async () => {
      const issue = await owned(book, bar);
      if (!w.bar.inputs.length) return close(bar, issue, `Every index input has a miss to spare on ${date}. Closing.`);
      const heading = `Inputs at or below their delivery bar: ${w.bar.inputs.map(i => i.source).join(', ')}`;
      if (issue) return confirm(await book.update(bar, issue, { title: heading, body: w.bar.body }));
      await start(bar, heading, w.bar.body);
    });
  }

  const open = await attempt('the list of open issues', async () => {
    const issues = new Map();
    for (const label of [incident, 'citability', inputs, bar]) {
      for (const i of await book.list(label)) issues.set(i.number, { number: i.number, title: clean(i.title) });
    }
    for (const [number, heading] of expected) {
      if ((issues.get(number)?.title ?? null) !== heading) throw new Error('Inconsistent issue list');
    }
    return [...issues.values()].sort((a, b) => a.number - b.number);
  });
  await attempt('the pinned status', async () => {
    const canRender = cite?.date === date && (!saved || isDeepStrictEqual(summary.recorded, cite.recorded));
    if (!canRender) failed('Current diagnostic unavailable or does not match the recorded day.');
    const text = canRender ? render({ check: result.text, open: open ?? null, saved }).trim() :
      `## Current diagnostic unavailable on ${date}\n\n[Check the daily run](${run}) and the committed log before counting the streak.`;
    if (!text) throw new Error('Empty status');
    const tail = errors.length ? '**Reporting incomplete.** ' + errors.join(' ') : marker(summary);
    const body = text + '\n\n' + tail;
    const previous = await owned(book, status);
    const current = previous ? await book.update(status, previous, { title, body }) : await start(status, title, body);
    await book.pin(current);
  });
  if (errors.length || !result.ok) core.setFailed(errors.length ? 'Daily reporting is incomplete.' : 'Publication check failed.');
  return { errors, passed: result.ok };
}


// Use the Node version provided by setup-node, including when the action
// runtime cannot import the type-stripped TypeScript used by the public checks.
function diagnostic(script, ...args) {
  const result = spawnSync('node', ['scripts/' + script, ...args], {
    encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'inherit'],
  });
  return { exit: result.status, text: result.stdout || '' };
}
function readJSON(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

async function run(host, repair = false) {
  const { core } = host;
  const env = process.env;
  const date = execFileSync('node', ['--input-type=module', '-e',
    "import { publicationDay } from './scripts/publication-day.mjs'; console.log(publicationDay())"], { encoding: 'utf8' }).trim();
  if (env.SCORE_DATE && env.SCORE_DATE !== date) throw new Error('Publication date changed during this job. Recheck the day now due.');
  let summary = null;
  if (env.RECORD_OUTCOME === 'success') {
    try { summary = savedScore(date); }
    catch { core.warning('The checked-out record could not be verified. Inspect the scorer step.'); }
  }
  if (repair) {
    if (!summary) throw new Error('Repair requires a confirmed daily record');
    if (!await needsReport(host, summary)) {
      core.info('The first score and daily issue report are already confirmed.');
      return;
    }
    core.info('Delayed or incomplete reporting. Rechecking public evidence without recording another score.');
  }
  let check, cite, watch;
  if (repair) {
    check = diagnostic('publication-check.mjs');
    // A backstop which just recorded the day already obtained these inputs.
    cite = readJSON('cite.json');
    if (!cite) {
      const fresh = diagnostic('citability.mjs', '--json');
      if (fresh.exit === 0) {
        writeFileSync('cite.json', fresh.text);
        cite = readJSON('cite.json');
      }
    }
    if (cite?.date === date) {
      const result = diagnostic('input-watch.mjs', 'cite.json');
      if (result.exit === 0) {
        writeFileSync('watch.json', result.text);
        watch = readJSON('watch.json');
        if (watch?.receipt) core.setOutput('receipt', 'true');
      }
    }
  } else {
    try { check = { exit: env.CHECK_EXIT, text: readFileSync('check.txt', 'utf8') }; } catch { check = null; }
    cite = readJSON('cite.json');
    if (env.WATCH_OUTCOME === 'success') watch = readJSON('watch.json');
  }
  return report(host, { date, summary, cite, watch, check, repair, render({ check, open, saved }) {
    writeFileSync('checked.txt', check);
    writeFileSync('open.json', JSON.stringify(open));
    writeFileSync('reported.json', JSON.stringify({ ...cite, ...summary }));
    const body = execFileSync('node', ['scripts/status-issue.mjs', 'reported.json', 'checked.txt', 'open.json'], {
      encoding: 'utf8', env: { ...env, RECORD_OUTCOME: saved ? 'success' : 'failure' },
    });
    appendFileSync(env.GITHUB_STEP_SUMMARY, body);
    return body;
  } });
}

module.exports = { needsReport, report, run };
