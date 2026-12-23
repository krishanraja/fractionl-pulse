// Used by both serialized recorders via actions/github-script. A failed
// issue write can be retried even when the record already reached main.
const { execFileSync } = require('node:child_process');

function transition(summary) {
  const { date, recorded, previous_score: previous, streak_days_at_10: streak, streak_target_days: target } = summary;
  if (recorded?.date !== date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(target) || target < 1 ||
      !Number.isInteger(streak) || streak < 0 || (recorded.score === 10) !== (streak > 0)) {
    throw new Error('Unverified score transition');
  }
  let kind, note;
  if (streak === target) {
    kind = 'target';
    note = `The streak reached ${streak} consecutive days at 10/10 on ${date}. Review the next target in docs/NORTH_STAR.md.`;
  } else if (streak === 1) {
    kind = 'start';
    note = `The 10/10 streak started on ${date}. The target is ${target} consecutive days.`;
  } else if (previous === 10 && recorded.score !== 10) {
    kind = 'reset';
    note = `The streak reset on ${date} at ${recorded.score}/10. ${recorded.gaps.join('. ')}`;
  } else return null;
  return { kind, note, marker: `<!-- pulse-citability:${date}:${kind} -->` };
}

async function announce(github, context, summary) {
  const change = transition(summary);
  if (!change) return {};
  const { date, recorded } = summary;
  const { kind, marker, note } = change;
  const { owner, repo } = context.repo, issues = github.rest.issues;
  const bot = item => item.user?.login === 'github-actions[bot]';
  const stamped = item => bot(item) && item.body?.includes(marker);
  const list = (labels, state) => github.paginate(issues.listForRepo, { owner, repo, labels, state, per_page: 100 });
  const assign = { owner, repo, assignees: ['krishanraja'] };
  const ensureLabel = async (name, color) => {
    try { await issues.createLabel({ owner, repo, name, color }); }
    catch (error) {
      if (error.status !== 422 || !error.response?.data?.errors?.some(e => e.code === 'already_exists')) throw error;
    }
  };
  let created;
  if (kind === 'reset') {
    const title = `Citability fell from 10/10 on ${date}`;
    const incidents = await list('citability', 'all');
    if (!incidents.some(item => !item.pull_request && (stamped(item) || (bot(item) && item.title === title)))) {
      await ensureLabel('citability', 'd93f0b');
      const link = `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`;
      const body = [marker, note, '', '[Check the run](' + link + ')', '', '```json',
        JSON.stringify(recorded, null, 2), '```', '', 'See docs/CITABILITY.md and docs/citability-log.jsonl.'].join('\n');
      created = (await issues.create({ ...assign, title, labels: ['citability'], body })).data.number;
    }
  }

  // A closed incident is still a receipt. Also check previous status threads
  // in case one was closed or replaced between a lost response and its retry.
  const threads = (await list('pulse-status', 'all')).filter(item => !item.pull_request);
  for (const issue of threads) {
    const comments = await github.paginate(issues.listComments, {
      owner, repo, issue_number: issue.number, since: date + 'T00:00:00Z', per_page: 100,
    });
    if (comments.some(stamped)) return { created };
  }
  let status = threads.find(i => i.state === 'open');
  if (!status) {
    await ensureLabel('pulse-status', '0e8a16');
    status = (await issues.create({ ...assign, title: 'Pulse status (rewritten daily)', labels: ['pulse-status'],
      body: `The recorded score for ${date} is ${recorded.score}/10. See docs/citability-log.jsonl. The full publication check is pending.` })).data;
  }
  await issues.createComment({ owner, repo, issue_number: status.number, body: marker + '\n' + note });
  return { created };
}

function savedScore(date) {
  // Use setup-node's Node version for the shared type-stripped CLI. The
  // embedded action runtime can be older. Never notify on a dirty log.
  execFileSync('git', ['diff', '--quiet', 'HEAD', '--', 'docs/citability-log.jsonl']);
  return JSON.parse(execFileSync('node', ['scripts/citability.mjs', '--recorded', '--date=' + date], {
    encoding: 'utf8',
  }));
}

async function fromRecord({ github, context, core }, date) {
  const { created } = await announce(github, context, savedScore(date));
  if (created) core.setOutput('issue', String(created));
}

module.exports = { transition, announce, fromRecord, savedScore };
