import test from 'node:test';
import assert from 'node:assert/strict';
import { readingCopy } from '../src/lib/readingCopy.ts';
import { dashboardReading, chartWeek } from '../src/lib/dashboard.ts';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';
import { reading } from './fixtures/reading.mjs';

const day = '2026-12-22';
const now = new Date(day + 'T17:00:00Z');
const older = (n, options = {}) => reading(addDays(day, -n), options);
const current = reading(day);
const prior = older(30, { shift: -1 });
const display = (...rows) => dashboardReading(rows, now);

test('measured headline, held input, weight, exact reference and observed readings are distinct', () => {
  const model = display(current, older(1), older(2), prior);
  assert.deepEqual(model.today.comparedWith, { date: '2026-11-22', overall: 48 });
  assert.equal(model.today.delta30d, 1);
  assert.equal(model.today.demand.delta30d, 2);
  assert.equal(model.today.supply.delta30d, 0);
  assert.equal(model.today.culture.delta30d, 0);
  assert.equal(model.weightKnown, true);
  assert.equal(model.receipt.link, -9.5);
  assert.equal(model.receipt.possible, 10);
  assert.equal(model.receipt.count, 10);
  assert.deepEqual(model.receipt.votes.filter(v => v.carried), [{ source: 'trial_trends', date: '2026-12-20', carried: true }]);
  assert.deepEqual(model.monthly.dates, ['2026-12-20','2026-12-21','2026-12-22']);
});
test('older days cannot replace a broken, duplicate or future headline', () => {
  for (const broken of [undefined, null, [], 0, {}, { ...current, overall_score: null },
      { ...current, confidence: 4 }, { ...current, date: '2026-02-30' }, older(-1)]) {
    assert.equal(display(broken, prior), null);
  }
  assert.equal(display(current, current), null);
  assert.equal(display(prior, current), null);
  assert.equal(display(), null);
  assert.equal(dashboardReading('not an array', now), null);
});
test('missing, ambiguous, invalid or neighbouring dates have no 30-day comparison', () => {
  for (const rows of [[], [older(1)], [older(29), older(31)], [prior,prior], [{ ...prior, metadata: null }]]) {
    const t = display(current, ...rows).today;
    assert.equal(t.delta30d, null);
    assert.equal(t.comparedWith, null);
    for(const field of ['culture','demand','supply']) assert.equal(t[field].delta30d, null);
  }
});
test('movement is anchored to a stale reading and its true comparison date', () => {
  const t = display(older(6), prior, older(36,{ shift: 2 })).today;
  assert.equal(t.delta30d, -2);
  assert.equal(t.comparedWith.date, '2026-11-16');
});
test('a linked v1 comparison never implies continuous pillar definitions', () => {
  const r = reading('2026-11-14');
  const old = { ...prior, date: '2026-10-15', metadata: {}, overall_score: 46.5 };
  const t = display(r, old).today;
  assert.equal(t.delta30d, 2.5);
  assert.equal(t.demand.delta30d, null);
});
test('unmeasured supply stays unmeasured across detail, series and comparison', () => {
  const model = display(reading(day, { withoutSupply: true }), prior);
  assert.equal(model.weights.supply, 0);
  assert.equal(model.today.supply.score, null);
  assert.equal(model.today.supply.delta30d, null);
  assert.deepEqual(model.monthly.supply, [null]);
  assert.equal(model.receipt.count, 7);
  assert.equal(model.receipt.possible, 10);
});
test('the chart spans seven calendar days, keeps real zero and marks interior gaps', () => {
  const r = reading(day, { constant: 9.5 });
  const week = chartWeek(display(r, older(2), older(3), older(3), older(4), older(7)));
  assert.deepEqual(week.map(p => p.value), [null,null,49,null,49,null,0]);
  assert.equal(week.at(-1).date, day);
  assert.equal(week[0].date, '2026-12-16');
  for (const p of week) {
    assert.ok(p.x > 0 && p.x < 100);
    assert.ok(p.value === null ? p.y === null : p.y >= 5 && p.y <= 95);
  }
});
test('a one-point movement occupies at most five percent of chart height', () => {
  const points = chartWeek(display(current, older(1, { shift: -1 })));
  assert.ok(Math.abs(points.at(-1).y - points.at(-2).y) <= 5);
});

test('a pinned date must match exactly, including if the source ignores the filter', () => {
  const target = '2026-12-21';
  for (const rows of [[],[current],[current,older(1)],[older(2)],[older(1),older(1)]]) {
    assert.equal(dashboardReading(rows,now,target),null);
  }
  const model=dashboardReading([older(1),older(31,{shift:-1})],now,target);
  assert.equal(model.asOf,target);
  assert.equal(model.today.comparedWith.date,'2026-11-21');
  assert.equal(model.pinned,true);
  assert.equal(model.basis,null);
});
test('an explicitly requested historical estimate stays labelled and cannot anchor a delta', async () => {
  const legacy={date:'2026-02-05',overall_score:46.5,demand_score:47.1,momentum_score:null,supply_score:44.2,
    confidence:0.64,weights:{demand:5/7,supply:2/7,culture:0},
    metadata:{data_quality:{supply:'simulated_estimate', culture:'unmeasured'}}};
  const previous={...legacy,date:'2026-01-06',metadata:{},momentum_score:46.7};
  assert.equal(display(legacy,previous),null);
  const result=dashboardReading([legacy,previous],now,legacy.date);
  assert.equal(result.archiveSupply,'simulated_estimate');
  assert.equal(result.today.overall,46.5);
  assert.equal(result.today.range,null);
  assert.equal(result.today.delta30d,null);
  assert.equal(result.today.culture.score,null);
  assert.equal(result.receipt,null);
  const { citation }=await import('../src/lib/citation.ts');
  assert.match(citation(result,now),/Historical.*simulated supply.*\?week=2026-02-05/i);
});
test('the chart never silently plots historical estimates alongside measured days', () => {
  const r={date:'2026-05-19',overall_score:44.5,demand_score:49,momentum_score:36,supply_score:41,confidence:0.69,metadata:{}};
  const s={...r,date:'2026-05-18',metadata:{data_quality:{supply:'simulated_estimate'}}};
  assert.deepEqual(dashboardReading([r,s],now,r.date).monthly.dates,[r.date]);
});
test('a malformed, multiple or future date is distinguishable from an ordinary visit', async () => {
  const { requestedDay }=await import('../src/lib/dashboard.ts');
  assert.equal(requestedDay(new URLSearchParams('view=data'),now),null);
  for (const value of ['','2026-12-23','2026-13-10','2026-02-30','2026-10-25&week=2026-10-25','not-a-day']) {
    assert.equal(requestedDay(new URLSearchParams('week='+value),now),'');
  }
  assert.equal(requestedDay(new URLSearchParams('week=2026-12-22&view=data'),now),'2026-12-22');
});

test('the reading separates change over time from variation across sources', () => {
  assert.deepEqual(readingCopy(display(current, prior)), {
    pair: '48 on 22 Nov and 49 on 22 Dec.',
    detail: 'Hiring activity rose 2 points over the same 30 days.',
    band: 'The reading is Stable. Its band spans Cooling to Stable.',
    carry: 'Google Trends via DataForSEO used the 20 Dec observation.',
  });
  const lower = readingCopy(display(current, older(30, { shift: 0.5 })));
  assert.match(lower.detail, /fell 1 point over/);
});
test('a gap or a change of method does not become an inferred change in demand', () => {
  const empty = readingCopy(display(current, older(29)));
  assert.match(empty.pair, /no comparable/i);
  assert.doesNotMatch(empty.detail, /unchanged|points/);
  const seam = reading('2026-10-26');
  const legacy = { date:'2026-09-26', overall_score:42.3, demand_score:46, momentum_score:38, supply_score:35, confidence:0.8 };
  const old = readingCopy(display(seam, legacy));
  assert.match(old.pair, /42.3 on 26 Sept/);
  assert.match(old.detail, /different methods/);
  assert.equal(readingCopy(display(legacy)).band, 'The reading was Cooling.');
});
test('flat, measured zero, and held inputs keep their own dates at a year boundary', () => {
  const date = '2027-01-01';
  const data = dashboardReading([reading(date, {constant:9.5}), reading('2026-12-02', {constant:9.5})], new Date(date));
  const flat = readingCopy(data);
  assert.equal(flat.pair, '0 on 2 Dec 2026 and 0 on 1 Jan.');
  assert.match(flat.detail, /unchanged/);
  assert.equal(flat.band, 'The entire band falls within Contracting.');
  assert.match(flat.carry, /30 Dec 2026/);
  assert.equal(readingCopy(display(reading(day, {carry:null}))).carry, null);
});
