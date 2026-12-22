import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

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
  assert.ok(steps.length > 10, `read ${steps.length} steps`);
  // The steps context holds only steps that have an id.
  assert.deepEqual(steps.filter((s) => s.mayContinue && !s.id).map((s) => s.name), []);
  const last = steps.at(-1);
  assert.match(last.text, /if: always\(\) && contains\(steps\.\*\.outcome, 'failure'\)/);
  assert.match(last.text, /^ {10}exit 1$/m);
  assert.equal(last.mayContinue, false);
});

test('the list of inputs at their bar fails the run itself, after the publication alert', () => {
  const bar = at('Keep the list of inputs at their delivery bar');
  assert.equal(steps[bar].mayContinue, false);
  assert.ok(bar > at('Open or update the failure issue'), 'a failure here would skip the publication alert');
  assert.ok(bar < at('Build the status issue body'), 'the status issue lists the open input-bar issue');
});

test('the Methodology drawer states the 08:00 rule that /methodology states', () => {
  const drawer = read('src/components/MethodologyDrawer.tsx');
  assert.match(read('content/pages/methodology.md'), /A published reading does not change that day/);
  assert.doesNotMatch(drawer, /if the first fails/);
  assert.match(drawer, /asks once more for any input that stored nothing/);
  assert.match(drawer, /never changes a reading already published that day/);
});
