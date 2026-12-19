import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicationDay } from './publication-day.mjs';

test('a run before 09:00 UTC judges the day before', () => {
  assert.equal(publicationDay(new Date('2026-12-16T04:16:31Z')), '2026-12-15');
  assert.equal(publicationDay(new Date('2026-12-13T00:00:00Z')), '2026-12-12');
  assert.equal(publicationDay(new Date('2026-12-16T08:59:59Z')), '2026-12-15');
});

test('a run from 09:00 UTC judges the same day', () => {
  assert.equal(publicationDay(new Date('2026-12-16T09:00:00Z')), '2026-12-16');
  assert.equal(publicationDay(new Date('2026-12-16T19:24:57Z')), '2026-12-16');
  assert.equal(publicationDay(new Date('2026-12-31T23:59:59Z')), '2026-12-31');
});

test('the cutoff crosses month and year ends', () => {
  assert.equal(publicationDay(new Date('2027-01-01T03:00:00Z')), '2026-12-31');
  assert.equal(publicationDay(new Date('2026-03-01T08:00:00Z')), '2026-02-28');
});
