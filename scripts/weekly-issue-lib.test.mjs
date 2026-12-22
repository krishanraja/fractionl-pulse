import assert from 'node:assert/strict';
import test from 'node:test';
import { findings, replacedBy, weeksOpen, weeksSection } from './weekly-issue-lib.mjs';

const week1 = 'FINDINGS\n  🟡 [source] trial_trends failed (7.2% of the index)\n     last_error: x\n  🔴 [surface] Public API is down (HTTP 500)\n  · [integrity] 3 surface(s) could not be assessed';
const week2 = 'FINDINGS\n  🟡 [source] trial_trends failed (6.9% of the index)\n  🟡 [quality] Completeness 0.84 is below the 0.85 target';

test('findings are the red and amber lines, matched across weeks when only the numbers differ', () => {
  assert.deepEqual(findings(week1).map((f) => f.title), ['[source] trial_trends failed (7.2% of the index)', '[surface] Public API is down (HTTP 500)']);
  assert.equal(findings(week1)[0].key, findings(week2)[0].key);
});

test('weeks are counted from the previous issue, with or without its record, and a fixed finding starts again', () => {
  assert.deepEqual(weeksOpen(week2, week1).map((f) => f.weeks), [2, 1]);
  const body2 = `${week2}\n${weeksSection(week2, week1)}`;
  assert.deepEqual(weeksOpen(week2, body2).map((f) => f.weeks), [3, 2]);
  assert.deepEqual(weeksOpen(week1, body2).map((f) => f.weeks), [3, 1]);
  assert.match(weeksSection(week2, null), /None\. Every finding above is new/);
});

test('only older issues the workflow opened are replaced', () => {
  const bot = { login: 'github-actions[bot]' };
  const open = [{ number: 9, user: bot }, { number: 5, user: bot }, { number: 4, user: { login: 'someone' } }, { number: 3, user: bot, pull_request: {} }, { number: 2, user: bot }];
  assert.deepEqual(replacedBy(9, open).map((i) => i.number), [5, 2]);
});
