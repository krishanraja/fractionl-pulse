import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';
import { calendarDay, isDueReading, validBand } from '../supabase/functions/_shared/reading.ts';
import { dailyDiscrepancies } from './reading-evidence.mjs';
import { dailyEvidence, historyGaps, validContributors } from './observations.mjs';
import { VOTERS } from '../supabase/functions/_shared/source-health.ts';
import { recoveryEvidence } from './input-watch-lib.mjs';

const date = '2026-12-22';
const row = (n, value, category = 'cfo') => ({
  date: addDays(date, n), source: 'adzuna', category, raw_value: 400, normalized_value: value,
});
const filled = Array.from({ length: 30 }, (_, i) => row(-i, 50));

test('a carried profile median keeps the publication window and verifies the actual last measurement', () => {
  const source = 'serpapi_linkedin';
  const vote = { source, name: 'Profiles', pillar: 'supply', value: 60, asOf: addDays(date, -3), carried: true };
  const current = { meta: { asOf: date }, contributors: [vote] };
  const profile = (n, value) => ({ ...row(n, value), source });
  // Only 20, 60 and 80 enter the median. 99 is too old and 1 and 5 are repairs.
  const rows = [profile(-14, 99), profile(-13, 20), profile(-4, 60), profile(-3, 80),
    profile(-2, 1), profile(0, 5)];
  assert.deepEqual(dailyDiscrepancies(current, rows), []);
  assert.deepEqual(dailyDiscrepancies(current, rows.filter(r => r.date !== addDays(date, -13))), [source]);
  // A coincidentally equal median from a different date cannot stand in for the original.
  const changed = [profile(-7, 60), profile(-4, 60), profile(-3, 60)];
  assert.deepEqual(dailyDiscrepancies(current, changed), []);
  assert.deepEqual(dailyDiscrepancies(current, changed.slice(0, 2)), [source]);
  assert.deepEqual(dailyDiscrepancies(current, [...changed, profile(-3, 20)]), [source]);
  assert.deepEqual(dailyDiscrepancies(current, [{ ...changed[2], estimated: true }]), [source]);
});

test('28 observed calendar days include today, exclude the 29th and use one vote per source', () => {
  for (const i of [-28, -27, 0, 1]) {
    const rows = filled.filter(r => r.date !== addDays(date, i));
    const { delivered, moved, distinct_values } = dailyEvidence([...rows, row(i, 35)], 'adzuna', date);
    assert.equal(delivered, 30);
    assert.equal(moved, i === -27 || i === 0);
    assert.equal(distinct_values, moved ? 2 : 1);
  }
  const grouped = dailyEvidence([...filled, row(-5, 10, 'aggregate')], 'adzuna', date);
  assert.equal(grouped.moved, false);
  assert.equal(grouped.judgeable, true);
});

test('nulls, dates outside the window, invalid values and empty supply are neither movement nor delivery', () => {
  const rows = [null, '', 101, -1, NaN, '54', Infinity].map((v, i) => row(-i, v));
  const empty = dailyEvidence([...rows, row(1, 53)], 'adzuna', date);
  assert.equal(empty.delivered, 0);
  assert.equal(empty.judgeable, false);
  const source = 'serpapi_linkedin';
  const withRaw = [null, 0, -1, 2].map((v, i) => ({ ...row(-i, 44), source, raw_value: v }));
  assert.equal(dailyEvidence(withRaw, source, date).delivered, 1);
  assert.equal(dailyEvidence([row(0, 0)], 'adzuna', date).delivered, 1);
});

test('delivery survives exactly three missed dates. The fourth gives the earliest clear date', () => {
  const three = dailyEvidence(filled.slice(3), 'adzuna', date);
  assert.deepEqual([three.delivered, three.misses_left, three.clear_on], [27, 0, null]);
  const four = dailyEvidence(filled.slice(4), 'adzuna', date);
  assert.deepEqual([four.delivered, four.clear_on], [26, addDays(date, 27)]);
});

test('calendar coverage rejects empty, malformed, duplicate, future and unbounded observations', () => {
  const now = new Date(date + 'T07:59:00Z');
  assert.equal(calendarDay('2028-02-29'), true);
  for (const d of [null, '', '2027-02-29', '2026-12-23', '2027-13-99', '2026-12-22T01:00:00Z']) {
    assert.equal(isDueReading(d, now), false);
  }
  assert.equal(isDueReading(date, now), true);
  assert.equal(isDueReading(addDays(date, -1), now), true);
  assert.equal(isDueReading(addDays(date, -1), new Date(date + 'T09:00Z')), false);
  const band = { low: 46, high: 58 };
  for (const bad of [146, null, -1, '50', 50.2, 40, 60]) assert.equal(validBand(bad, band), false);
  for (const bad of [null, { low: null, high: 90 }, { low: 50, high: 101 }, { low: 54, high: 40 }]) {
    assert.equal(validBand(50, bad), false);
  }
  const history = filled.map(r => ({ date: r.date, method:'fwi-v2-2026-10-26', overall: 50, band }));
  const gaps = rows => historyGaps(rows, date, '2026-10-26');
  assert.deepEqual(gaps(history), []);
  for (const method of ['fwi-v1',null,undefined,'wrong']) {
    const changed=structuredClone(history);
    changed[3].method=method;
    assert.deepEqual(gaps(changed),[changed[3].date]);
  }
  assert.deepEqual(gaps([history[0], ...history]), [date]);
  assert.deepEqual(gaps([{ date }, ...history.slice(1)]), [date]);
});

test('publication needs actual, dated votes and identifiable held inputs', () => {
  const good = { source: 'newsapi', name: 'News', value: 51, pillar: 'culture', asOf: date, carried: false };
  assert.equal(validContributors([good], date), true);
  assert.equal(validContributors([{ ...good, asOf: addDays(date, -6), carried: true }], date), true);
  for (const patch of [{ source: 'other' }, { value: null }, { asOf: null }, { asOf: addDays(date, 1) },
    { value:51.01 }, { asOf: addDays(date, -7), carried: true }, { carried: true }, { pillar: 'supply' }]) {
    assert.equal(validContributors([{ ...good, ...patch }], date), false);
  }
  for (const list of [[], [null], [good, good], [{ ...good, scored: false }]]) {
    assert.equal(validContributors(list, date), false);
  }
});

test('only verified delivery closes an incident. Empty health, no release and single misses stay open', () => {
  const now = new Date(date + 'T09:00:00Z');
  const h = { source: 'newsapi', status: 'healthy', last_success: date+'T06:00:00Z', last_checked: date+'T06:05:00Z' };
  const others = VOTERS.filter(source=>source!==h.source);
  const inputs=Object.fromEntries(others.map(source => [source, {missed:[],delivered:30}]));
  const statuses=others.map(source=>({ ...h, source }));
  const check = (health, input = { missed: [], delivered: 30 }) =>
    recoveryEvidence({ today: date, inputs: {...inputs, newsapi: input}, health: [...statuses,...health], now });
  assert.deepEqual(recoveryEvidence({today:date,inputs,health:[...statuses,h],now}).unverified,['newsapi']);
  for (const patch of [
    {last_success:date}, {last_checked:date}, {last_checked:date+'T09:00:20Z'}, {last_success:date+'T06:06:00Z'},
  ]) assert.deepEqual(check([{ ...h, ...patch }]).unverified,['newsapi']);
  for (const missed of [[date,date],[addDays(date,1)],[addDays(date,-30)],['bad']]) {
    assert.equal(check([h],{missed,delivered:30-missed.length}).complete,false);
  }
  assert.equal(check([{...h,last_success:date+'T06:30:00+01:00'}]).complete,true);
  assert.equal(check([h]).complete, true);
  assert.equal(check([h], { missed: [date], delivered: 29 }).complete, false);
  for (const rows of [[], [h, h], [{ ...h, last_checked: addDays(date, -1) }], [{ ...h, last_checked: 'bad' }]]) {
    assert.deepEqual(check(rows).unverified, ['newsapi']);
  }
  assert.deepEqual(check([h], { error: 'unavailable' }).unverified, ['newsapi']);
  assert.equal(check([h], { missed: [], delivered: 30, voted_today: false }).complete, false);
});

test('the last different daily value expires on its 28th following date even with perfect delivery', () => {
  const measured = items => dailyEvidence(items, 'adzuna', date);
  const step = filled.map(r => ({ ...r, normalized_value: r.date === date ? 35 : 50 }));
  assert.equal(measured(step).movement_lost_if_flat_on, addDays(date, 27));
  const dip = filled.map(r => ({ ...r, normalized_value: r.date === addDays(date, -27) ? 35 : 50 }));
  assert.equal(measured(dip).movement_lost_if_flat_on, addDays(date, 1));
  assert.equal(measured(filled).movement_lost_if_flat_on, null);
  assert.equal(measured([]).movement_lost_if_flat_on, null);
  assert.equal(measured([row(-4, 70), row(-5, 90)]).movement_lost_if_flat_on, null);
  // Use rounded daily aggregates and actual dates. A missing day cannot extend the window.
  const partial = [...filled.slice(4), row(-3, 35), row(-2, 50.01), row(1, 81)];
  assert.equal(measured(partial.reverse()).movement_lost_if_flat_on, addDays(date, 25));
  assert.equal(measured([...partial, row(-3, 37)]).movement_lost_if_flat_on, null);
});

test('the conditional date matches advancing the existing daily check until movement stops', () => {
  for (let gap = 0; gap < 4; gap++) {
    for (let age = gap + 1; age <= 27; age++) {
      const history = filled.slice(gap).map(r => r.date === addDays(date, -age)
        ? { ...r, normalized_value: 20 } : r);
      const current = dailyEvidence(history, 'adzuna', date);
      assert.ok(current.moved && current.judgeable);
      const future = Array.from({length: 28}, (_, i) => row(i + 1, 50));
      const loss = future.find(r => !dailyEvidence([...history, ...future], 'adzuna', r.date).moved);
      assert.equal(current.movement_lost_if_flat_on, loss.date);
    }
  }
});
