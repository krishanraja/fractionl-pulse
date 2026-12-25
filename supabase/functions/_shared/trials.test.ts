import assert from 'node:assert/strict';
import test from 'node:test';
import { V2_SOURCES } from './fwi-method.ts';
import { FRACTIONAL_WORK, TRIALS, braveItems, logScale } from './trials.ts';

test('no trial is a composite input or a held-out anchor', () => {
  const anchors = ['bls', 'fred', 'census_acs', 'sec_exec_transitions'];
  for (const t of TRIALS) {
    assert.equal(t.source in V2_SOURCES, false, t.source);
    assert.equal(anchors.includes(t.source), false, t.source);
    assert.ok(t.source.startsWith('trial_'));
  }
});

test('log scale: 0 is 0, the anchor is 100, and it never exceeds the bounds', () => {
  assert.equal(logScale(0, 200), 0);
  assert.equal(logScale(200, 200), 100);
  assert.equal(logScale(5000, 200), 100);
  assert.equal(logScale(-3, 200), 0);
  assert.ok(logScale(10, 200) > logScale(9, 200), 'a cap at 10 would show here as movement stopping, not as a fixed value');
});

test('the Podchaser relevance filter keeps fractional-work shows and drops the fuzzy matches (2026-10-23 sample)', () => {
  for (const t of ['The Fractional CTO Podcast', 'Fractional Leaders', 'Diary of a fractional executive', 'Own the P&L: a fractional CFO on margins']) assert.ok(FRACTIONAL_WORK.test(t), t);
  for (const t of ['Sex, Death & Olive Oil', 'AI and Autism', 'The Fractional Dad', 'fractional ownership of jets']) assert.equal(FRACTIONAL_WORK.test(t), false, t);
});

import { trailingZScore } from './trials.ts';

test('Trends rescored on its own history moves where the floored normalizer could not', () => {
  const trailing = [3.4, 2.6, 2.7, 3.4, 3.2, 4.2, 3.5, 3.4, 2.6, 3.7];
  const low = trailingZScore(2.6, trailing), high = trailingZScore(5.3, trailing);
  assert.ok(low != null && high != null && high > low, `${low} vs ${high}`);
  assert.equal(trailingZScore(3.0, [3, 3, 3, 3, 3, 3, 3]), null, 'a constant history gives no score, not a fake 50');
  assert.equal(trailingZScore(3.0, [3, 4]), null, 'too little history gives no score');
});

import { REPLACED_AT_V2, RETIRED_AT_V2 } from './fwi-method.ts';
import { PROMOTED } from './trials.ts';

test('promoted trials are composite inputs; what they replaced and what was retired are not (Ruling, Krish, 2026-10-23)', () => {
  for (const s of PROMOTED) assert.ok(s in V2_SOURCES, s);
  for (const s of [...REPLACED_AT_V2, ...RETIRED_AT_V2]) assert.equal(s in V2_SOURCES, false, s);
  assert.equal(TRIALS.some((t) => PROMOTED.includes(t.source)), false, 'a promoted input is no longer on trial');
});

import { latestCompleteWindow } from './trials.ts';

test('a pageview window moves back when the last day is not published yet, and says where it ends', () => {
  const views: Record<string, number> = {};
  for (let d = 10; d <= 20; d++) views[`2026-12-${d}`] = d;
  // 2026-12-21, 05:40 UTC: the window should end on the 20th, and does when that day is there.
  assert.deepEqual(latestCompleteWindow(views, '2026-12-20', 7, 2), { sum: 14 + 15 + 16 + 17 + 18 + 19 + 20, end: '2026-12-20' });
  delete views['2026-12-20'];
  assert.equal(latestCompleteWindow(views, '2026-12-20', 7, 0), null, 'the one window tried before stored nothing');
  assert.deepEqual(latestCompleteWindow(views, '2026-12-20', 7, 2), { sum: 13 + 14 + 15 + 16 + 17 + 18 + 19, end: '2026-12-19' });
  // A gap inside the series is a gap, not a late last day: nothing complete, nothing stored.
  delete views['2026-12-16'];
  assert.equal(latestCompleteWindow(views, '2026-12-20', 7, 2), null);
});

test('a Brave answer that found nothing is a measured zero, an unreadable one is not', () => {
  const found = [{ url: 'https://example.com' }];
  assert.deepEqual(braveItems({ type: 'search', query: { original: 'q' }, web: { results: found } }), found);
  assert.deepEqual(braveItems({ type: 'news', query: { original: 'q' }, results: [] }), []);
  // Brave omits `web` when the web search has no result (trial_reddit, 2026-12-24).
  assert.deepEqual(braveItems({ type: 'search', query: { original: 'q' } }), []);
  for (const bad of [null, {}, { type: 'search' }, { type: 'ErrorResponse' }, { type: 'news', query: { original: 'q' } },
    { type: 'search', query: { original: 'q' }, web: {} }, { type: 'search', query: { original: 'q' }, web: { results: 'x' } }]) {
    assert.equal(braveItems(bad as never), null, JSON.stringify(bad));
  }
});
