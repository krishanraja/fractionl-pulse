import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDuplicate, monthsParam } from './http-input.ts';

test('a months value that is not a whole number is refused, and the range is clamped', () => {
  assert.equal(monthsParam(null), 3);
  assert.equal(monthsParam(''), 3);
  assert.equal(monthsParam('6'), 6);
  assert.equal(monthsParam('0'), 1);
  assert.equal(monthsParam('-4'), 1);
  assert.equal(monthsParam('240'), 12);
  for (const bad of ['abc', '1e9', '3 months', 'NaN', '2.5']) assert.equal(monthsParam(bad), null, bad);
});

test('only a unique violation is a duplicate; a database fault is not', () => {
  assert.equal(isDuplicate({ code: '23505' }), true);
  for (const e of [{ code: '57014' }, { code: '42501' }, {}, null]) assert.equal(isDuplicate(e), false);
});

test('the Stripe webhook checks every subscription write', () => {
  const src = readFileSync(fileURLToPath(new URL('../stripe-webhook/index.ts', import.meta.url)), 'utf8');
  const writes = src.match(/from\('subscriptions'\)/g)!.length;
  assert.equal(src.match(/mustWrite\(await supabase\.from\('subscriptions'\)/g)?.length, writes);
});
