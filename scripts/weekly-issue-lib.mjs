// What the weekly pipeline audit carries from one issue to the next.
//
// The audit opened a new issue every Monday and closed none, so by December
// nineteen were open and nothing said which findings were new and which had
// been failing since August. Each new issue now counts the weeks a finding has
// been open, and the older issues are closed with a link to it.
// Used by .github/workflows/weekly-pipeline-audit.yml. Pure: no network.

const STATE = /<!-- weeks-open (\{.*?\}) -->/;

/** One key per red or amber finding. Numbers are dropped so "3 inputs" and "2 inputs" are the same finding. */
export function findings(text) {
  return [...String(text || '').matchAll(/^\s*(?:🔴|🟡) \[([a-z]+)\] (.+)$/gmu)]
    .map(([, area, title]) => ({ title: `[${area}] ${title.trim()}`, key: `[${area}] ${title.trim().replace(/\d+(?:\.\d+)?/g, '#')}` }));
}

/** Weeks each of this week's findings has been open, this week included. */
export function weeksOpen(report, previousBody, sameWeek = false) {
  const recorded = String(previousBody || '').match(STATE);
  let before = Object.fromEntries(findings(previousBody).map((f) => [f.key, 1]));
  if (recorded) {
    try {
      const saved = JSON.parse(recorded[1]);
      if (saved && typeof saved === 'object') before = saved;
    } catch { /* Retain the visible findings when a legacy marker is malformed. */ }
  }
  return findings(report).map(f => {
    const old = before[f.key];
    const count = Number.isSafeInteger(old) && old > 0 ? old : 0;
    return { ...f, weeks: count && sameWeek ? count : count + 1 };
  });
}

/** The section and hidden record the new issue ends with. */
export function weeksSection(report, previousBody, sameWeek = false) {
  const open = weeksOpen(report, previousBody, sameWeek);
  const old = open.filter((f) => f.weeks > 1).sort((a, b) => b.weeks - a.weeks);
  return [
    '### Still failing from earlier weeks',
    ...(old.length ? old.map((f) => `- ${f.weeks} weeks running: ${f.title}`) : ['- None. Every finding above is new this week.']),
    '',
    `<!-- weeks-open ${JSON.stringify(Object.fromEntries(open.map((f) => [f.key, f.weeks]))).replaceAll('-->', '')} -->`,
  ].join('\n');
}

/** Earlier open issues a new weekly issue replaces: same label, opened by the workflow, older number. */
export function replacedBy(newNumber, openIssues) {
  return openIssues.filter((i) => !i.pull_request && i.number < newNumber && i.user?.login === 'github-actions[bot]')
    .sort((a, b) => b.number - a.number);
}
