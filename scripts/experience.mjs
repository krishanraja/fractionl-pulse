// Local review of an isolated HTML candidate. No deployment or remote state.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, dirname, sep, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = resolve(import.meta.dirname, '..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const digest = content => createHash('sha256').update(content).digest('hex');
export const hashFile = path => digest(readFileSync(path));
const nonempty = v => typeof v === 'string' && !!v.trim();
const profile = json(join(here, 'design/experience-quality.json'));
const checkFile = (root, path) => {
  assert.ok(nonempty(path), 'No evidence path');
  const file = realpathSync(resolve(root, path));
  assert.ok(file.startsWith(realpathSync(root) + sep), 'Evidence must stay within the review');
  return file;
};

export function validateProfile(p = profile) {
  const scripts = json(join(here, 'package.json')).scripts;
  for (const path of [p.state, p.feedback]) checkFile(here, path);
  for (const name of ['checks', 'browser', 'readiness', 'presentation']) {
    const command = /^npm run ([\w:-]+)$/.exec(p.commands[name])?.[1];
    assert.ok(command && nonempty(scripts[command]), 'Missing executable ' + name);
    if (name === 'readiness' || name === 'presentation') {
      assert.equal(scripts[command], 'node scripts/experience.mjs ' + (name === 'readiness' ? 'inspect' : 'present'));
    }
  }
  for (const name of ['product', 'implementation', 'continuity', 'data', 'approval']) assert.ok(nonempty(p.owners[name]));
  for (const scope of ['public', 'evidence', 'isolated']) assert.ok(p.surfaces[scope].length > 0);
  assert.ok(p.releaseDevices.length >= 5 && p.widths.includes(320) && p.widths.includes(1920));
  assert.ok(p.continuity.length >= 5 && p.feedbackFields.length >= 12);
  assert.ok(Object.keys(p.blind).length >= 2 && new Set(p.coverage).size === 15);
  assert.deepEqual(new Set(Object.values(p.blind).flat()), new Set(p.coverage));
  assert.equal(new Set(p.readiness).size, 18);
  for (const key of ['identity', 'keyboard', 'motion', 'forward', 'reverse', 'suppression']) assert.ok(p.readiness.includes(key));
  return p;
}

function attached(root, item) {
  const file = checkFile(root, item.file);
  assert.equal(hashFile(file), item.digest, 'Changed evidence ' + item.file);
  return file;
}

export function validateReceipt({ candidate, html, receipt, nonce, root, now = Date.now() }) {
  // The live process supplies a fresh nonce. A cached green file cannot stand
  // in for running the checks on the page being shown.
  assert.ok(nonempty(nonce) && nonce === receipt.nonce, 'Unrelated runtime');
  assert.equal(candidate, digest(html), 'Changed source');
  assert.equal(receipt.candidate, candidate, 'Wrong candidate');
  assert.ok(Number.isFinite(receipt.time) && now >= receipt.time && now - receipt.time <= 3600000, 'Stale inspection');
  assert.doesNotMatch(html, /<(?:iframe|frame|embed|object)\b/i, 'Use a single document');
  assert.equal(receipt.scrollContexts, 1);
  const observations = json(attached(root, receipt.runtime));
  assert.ok(observations.nonce === nonce && observations.candidate === candidate);
  for (const key of profile.readiness) {
    const result = observations.checks[key];
    assert.ok(result && result.length && result.every(r => r.ok === true && nonempty(r.proof)), 'Missing or failed ' + key);
  }
  for (const width of profile.widths) {
    for (const direction of ['a', 'b', 'c']) {
      const row = observations.views.find(v => v.width === width && v.direction === direction);
      assert.ok(row && row.checked === true, 'Missing viewport ' + width + direction);
      attached(root, row);
    }
  }
  return true;
}

export function validateDecision(candidate, decision, feedback, root) {
  assert.equal(decision.candidate, candidate);
  assert.ok(nonempty(decision.next) && !Array.isArray(decision.next));
  assert.equal(decision.stage, 'design review');
  assert.deepEqual(decision.conflicts, []);
  assert.deepEqual(decision.omissions, []);
  for (const field of ['source', 'scope', 'outcome', 'evidence', 'status']) assert.ok(profile.continuity.includes(field));
  const decisions = feedback.items;
  for (const note of decisions) {
    for (const key of profile.feedbackFields) assert.ok(nonempty(note[key]), 'Unresolved field ' + key);
    assert.ok(note.status === 'owner-accepted' || (note.classification === 'mechanical' && note.status === 'verified'),
      'Unresolved feedback');
    assert.ok(decision.continuity.some(i => i.source === note.source && i.outcome === note.outcome), 'Unreconciled note');
  }
  assert.ok(decision.continuity.length);
  for (const item of decision.continuity) {
    for (const key of profile.continuity) assert.ok(nonempty(item[key]), 'Missing continuity ' + key);
    assert.equal(item.status, 'verified');
    assert.ok(existsSync(checkFile(root, item.evidence)));
  }
  const names = new Set();
  for (const [role, coverage] of Object.entries(profile.blind)) {
    const entry = decision.reviews[role];
    const info = json(attached(root, entry));
    assert.equal(info.candidate, candidate, 'Wrong review target');
    assert.equal(info.role, role);
    assert.ok(nonempty(info.reviewer) && !names.has(info.reviewer), 'Separate reviewers required');
    names.add(info.reviewer);
    assert.equal(info.blocking.length, 0);
    for (const discipline of coverage) assert.ok(nonempty(info.observations[discipline]), 'Missing ' + discipline);
  }
  return true;
}

async function main() {
  const [, , mode, name] = process.argv;
  if (!['inspect', 'present'].includes(mode) || !name) throw new Error('Supply an isolated local HTML review');
  const p = validateProfile();
  const path = realpathSync(name);
  const html = readFileSync(path, 'utf8');
  const candidate = digest(html);
  const root = dirname(path), nonce = randomUUID();
  // Check the executable page in a new, network-isolated browser every time.
  const { inspect } = await import('./experience-browser.mjs');
  const out = join(root, 'checks', nonce);
  mkdirSync(out, { recursive: true });
  const result = await inspect({ path, candidate, nonce, out, profile: p, hashFile });
  writeFileSync(join(out, 'observations.json'), JSON.stringify(result, null, 2));
  const receipt = { time: Date.now(), candidate, nonce, scrollContexts: result.scrollContexts,
    runtime: { file: 'observations.json', digest: hashFile(join(out, 'observations.json')) } };
  writeFileSync(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2));
  console.log(out, candidate, result.views.length + ' captures');
  for (const [key, checks] of Object.entries(result.checks)) {
    const failed = checks.filter(row => !row.ok);
    if (failed.length) console.error(key, failed.length, failed.slice(0, 5));
  }
  validateReceipt({ candidate, html, receipt, nonce, root: out });
  assert.equal(hashFile(path), candidate);
  if (mode === 'present') {
    validateDecision(candidate, json(join(root, 'decision.json')), json(join(here, p.feedback)), root);
    console.log('Inspected for design choice only', path);
  } else console.log('Runtime checks passed. Independent design review is separate.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
