import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { trendsRowFor } from '../supabase/functions/_shared/promoted.ts';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const [checkJob] = read('.github/workflows/publication-check.yml').split('\n  investigate:\n');
const steps = checkJob.split(/\n {6}- /).slice(1).map((text) => ({
  text,
  name: text.match(/^(?: {8})?name: (.+)$/m)?.[1] ?? '',
  id: text.match(/^ {8}id: (\S+)$/m)?.[1],
  mayContinue: /^ {8}continue-on-error: true/m.test(text),
}));
const at = (name) => {
  const i = steps.findIndex((s) => s.name === name);
  assert.notEqual(i, -1, `no step named "${name}"`);
  return i;
};

test('a step allowed to continue after an error still turns the run red', () => {
  assert.deepEqual(steps.flatMap(s => s.id ? [s.id] : []), ['check', 'cite', 'record', 'drop', 'watch', 'report']);
  // The steps context holds only steps that have an id.
  assert.deepEqual(steps.filter((s) => s.mayContinue && !s.id).map((s) => s.name), []);
  const last = steps.at(-1);
  assert.match(last.text, /if: always\(\) && contains\(steps\.\*\.outcome, 'failure'\)/);
  assert.match(last.text, /^ {10}exit 1$/m);
  assert.equal(last.mayContinue, false);
});

test('the shared reporter runs after the input watch even on a previous failure', () => {
  const i = at('Reconcile the publication, scorer and input issues and verify the pinned status');
  assert.ok(i > at('Watch the index inputs'));
  assert.ok(i < at('Fail the run if any step above failed'));
  assert.match(steps[i].text, /if: always\(\)/);
  assert.match(steps[i].text, /await run\(\{ github, context, core \}\);/);
  assert.match(steps[i].text, /CHECK_EXIT: .*steps.check.outputs.exit_code/);
  assert.match(steps[i].text, /WATCH_OUTCOME: .*steps.watch.outcome/);
  assert.match(steps[i].text, /RECORD_OUTCOME: .*steps.record.outcome/);
  assert.match(checkJob, /steps.report.outputs.publication .*steps.drop.outputs.issue .*steps.report.outputs.scorer .*steps.report.outputs.input/);
  assert.doesNotMatch(checkJob, /gh issue list|issues\.createComment|issues\.update/);
});

test('the Methodology drawer states the 08:00 rule that /methodology states', () => {
  const drawer = read('src/components/MethodologyDrawer.tsx');
  assert.match(read('content/pages/methodology.md'), /A published reading does not change that day/);
  assert.doesNotMatch(drawer, /if the first fails/);
  assert.match(drawer, /asks once more for any input that stored nothing/);
  assert.match(drawer, /never changes a reading already published that day/);
});

test('the backstop and primary wait on the same group and read the branch tip', () => {
  for (const wf of [checkJob, read('.github/workflows/citability-record.yml')]) {
    assert.match(wf, /group: citability-record\s+cancel-in-progress: false/);
    assert.match(wf, /uses: actions\/checkout@v4\s+with:\s+ref: /);
    assert.match(wf, /timeout-minutes: 15/);
  }
});

test('only successful persistence can announce a new score and trigger catch-up reporting', () => {
  const byId = id => steps.find(step => step.id === id).text;
  for (const step of [byId('drop'), read('.github/workflows/citability-record.yml')]) {
    assert.match(step, /if: steps.record.outcome == 'success'/);
    assert.match(step, /fromRecord\(\{ github, context, core \}, process.env.SCORE_DATE\)/);
    assert.doesNotMatch(step, /appended/);
  }
  const secondary = read('.github/workflows/citability-record.yml');
  assert.match(secondary, /if: always\(\) && steps.record.outcome == 'success'/);
  assert.match(secondary, /await run\(\{ github, context, core \}, true\);/);
  assert.match(secondary, /steps.report.outputs.receipt == 'true'/);
  assert.doesNotMatch(secondary, /ANTHROPIC_API_KEY|claude-code-action|investigate:/);
});

test('Trends counts observed days in the last 28 calendar days, ignoring older or simulated rows', async () => {
  const today = '2026-12-22';
  const measure = (n, value) => ({ date: addDays(today, -n), raw_value: value,
    source: 'trial_trends_raw', category: 'search_interest', signal_type: 'candidate' });
  const data = [1, 4, 9, 12, 17, 21].map((n, i) => measure(n, 48 + i));
  const client = {
    from: () => ({
      select() { return this; },
      in() { return this; },
      gte(_, date) { this.from = date; return this; },
      lte(_, date) { this.to = date; return this; },
      order() { return this; },
      range(start, end) {
        const rows = data.filter(row => row.date >= this.from && row.date <= this.to);
        return { data: rows.slice(start, end + 1), count: rows.length };
      },
    }),
  };
  data.push(measure(29, 99), { ...measure(19, 92), simulated: true });
  assert.equal(await trendsRowFor(client, today, 51), null);
  data.push(measure(28, 54));
  const measured = await trendsRowFor(client, today, 51);
  assert.equal(measured.metadata.trailing_days, 7);
  assert.equal(measured.normalized_value, 50);
  data.forEach(row => { row.raw_value = 51; });
  assert.equal(await trendsRowFor(client, today, 51), null);
  for (const page of ['src/components/MethodologyDrawer.tsx', 'content/pages/methodology.md']) {
    assert.match(read(page), /previous 28 calendar days/);
    assert.match(read(page), /at least seven measured days with some variation/);
  }
});
