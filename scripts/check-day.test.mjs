import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDay } from './check-day.mjs';

test('an on-time run judges its own day', () => {
  assert.equal(checkDay(new Date('2026-12-09T09:15:00Z')), '2026-12-09');
  assert.equal(checkDay(new Date('2026-12-08T21:19:01Z')), '2026-12-08');
});

test('a run GitHub started after midnight judges the day before', () => {
  assert.equal(checkDay(new Date('2026-12-10T00:00:23Z')), '2026-12-09');
  assert.equal(checkDay(new Date('2026-12-02T06:50:12Z')), '2026-12-01');
  assert.equal(checkDay(new Date('2027-01-01T08:59:59Z')), '2026-12-31');
});
