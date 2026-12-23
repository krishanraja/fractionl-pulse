import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { addDays, COMPLETENESS_WEIGHTS_V2 } from '../supabase/functions/_shared/fwi-method.ts';
import { reading } from './fixtures/reading.mjs';
import {
  auditChecks, changedEstimates, historyDisclosure, inventoryDrift, inventoryMatches, measuredCoverage, movement, observedDays, operationalInputs,
} from './audit-evidence.mjs';

const date = '2026-12-22', now = new Date(date + 'T09:00:00Z');
const day = n => addDays(date, -n);
const stamp = date => date + 'T06:00:00Z';
const sample = (n = 0, source = 'newsapi') => ({
  date: day(n), source, raw_value: 8, normalized_value: 40, category: 'aggregate', created_at: stamp(day(n)),
});
const scores = Array.from({ length: 31 }, (_, n) => reading(day(n)));
const days = observedDays(scores, now);
const audit = rows => operationalInputs(rows, days, now);

test('the 09:00 UTC cutoff, early publication, missing day and true calendar weeks', () => {
  assert.deepEqual(days.dates, Array.from({ length: 30 }, (_, n) => day(n)));
  const early = new Date(now.getTime() - 1);
  assert.equal(observedDays(scores, early).end, day(0));
  const delayed = observedDays(scores.slice(1), early);
  assert.equal(delayed.end, day(1));
  assert.deepEqual(delayed.missing, []);
  assert.deepEqual(observedDays(scores.slice(1), now).missing, [day(0)]);
  const withGap = observedDays(scores.filter((_, index) => index !== 8), now);
  assert.equal(withGap.trend.prior7, null);
  assert.ok(Math.abs(withGap.trend.last7 - .93) < 1e-7);
  assert.deepEqual(withGap.missing, [day(8)]);
  const revised = observedDays([...scores, reading(date,{shift:1})], now);
  assert.deepEqual(revised.invalid, [day(0)]);
  assert.equal(revised.current, undefined);
});

test('a 30-day denominator excludes earlier, later and non-configured rows', () => {
  const rows = [sample(), sample(29, 'adzuna'), sample(30, 'openalex'), sample(-1, 'bls')];
  const result = audit([...rows, ...Array.from({ length: 27 }, (_, i) => sample(i, 'trial_fake_' + i))]);
  assert.equal(result.count, 29);
  assert.equal(result.outside.length, 27);
  assert.deepEqual(result.delivered.sort(), ['adzuna', 'newsapi']);
  assert.equal(result.rejected, 1);
  assert.equal(result.missing.length, 28);
});

for (const source of ['guard_held', 'fred', 'trial_trends_raw', 'census_bfs_pbs', 'sec_exec_transitions']) {
  test(source + ' alone is no proof of daily voter collection', () => {
    const inputs = audit([sample(0, source)]);
    assert.equal(inputs.missing.length, 30);
    assert.equal(inputs.latest, null);
  });
}
for (const patch of [
  { normalized_value: null }, { normalized_value: 101 }, { raw_value: null },
  { source: 'serpapi_linkedin', raw_value: 0 }, { simulated: true }, { estimated: true },
  { metadata: { synthetic: true } }, { created_at: 'unknown' }, { created_at: stamp(day(-1)) },
]) {
  test('invalid or unmeasured signals are never delivery ' + JSON.stringify(patch), () => {
    const result = audit([{ ...sample(), ...patch }]);
    assert.deepEqual(result.delivered, []);
    assert.equal(result.rejected, 1);
  });
}

test('duplicates, contradictions, legitimate zero and capped categories', () => {
  const exact = audit([sample(), sample()]);
  assert.equal(exact.window.length, 1);
  assert.equal(audit([sample(), { ...sample(), raw_value: 90 }]).window.length, 0);
  assert.equal(audit([{ ...sample(), raw_value: 0, normalized_value: 0 }]).window.length, 1);
  const roles = Array.from({length: 28}, (_, i) => [
    {...sample(i, 'adzuna'), category:'cto', normalized_value: 60},
    {...sample(i, 'adzuna'), category:'cmo', normalized_value: 60 + i},
    {...sample(i, 'serpapi_linkedin'), category:'cto', normalized_value: 100, raw_value: 50000 + i},
  ]).flat();
  roles.push({...sample(0,'adzuna'),category:'cro'});
  roles.push({...sample(28,'serpapi_linkedin'),category:'cto',normalized_value:50});
  assert.deepEqual(movement(roles, date), {frozen:['serpapi_linkedin'],capped:['adzuna: cto=60']});
});

test('when two roles offset each other the daily vote is still fixed', () => {
  const rows = Array.from({length:14},(_,i)=>[
    {...sample(i,'adzuna'), category:'cto',normalized_value:50+i},
    {...sample(i,'adzuna'), category:'cmo',normalized_value:50-i},
  ]).flat();
  assert.deepEqual(movement(rows,date),{frozen:['adzuna'],capped:[]});
});

test('coverage ignores unconfigured, duplicated and carried rows', () => {
  const row = reading();
  row.metadata.sources.push('trial_brave_web','guard_held','fred','trial_trends','trial_trends_raw');
  const arrived = measuredCoverage(row);
  assert.equal(arrived.length,13);
  assert.ok(!arrived.includes('trial_trends'));
  assert.ok(arrived.includes('fred'));
});

test('the live inventory is compared by source and pillar, independently of the v1 tables', () => {
  const document = readFileSync('docs/DATA_SOURCES_ROADMAP.md','utf8');
  assert.deepEqual(inventoryDrift(document),[]);
  assert.deepEqual(inventoryDrift(document.replace('**Demand**','**Supply**')).sort(),['adzuna','sec_edgar','serpapi_jobs']);
  assert.ok(inventoryMatches(COMPLETENESS_WEIGHTS_V2));
  assert.ok(!inventoryMatches({...COMPLETENESS_WEIGHTS_V2, adzuna:.07, serpapi_jobs:.12}));
});

test('health receipts never report an absent, duplicate, future or stale check as healthy', () => {
  const h = {source:'newsapi',last_checked:stamp(date),last_success:stamp(date),status:'healthy'};
  const result = rows => auditChecks(rows, [sample()], date, now).find(s=>s.source==='newsapi');
  assert.equal(result([h]).state,'healthy');
  for(const rows of [[],[h,h],[{...h,last_success:stamp(day(-1))}],[{...h,status:'bogus'}]]){
    assert.equal(result(rows).state,'unverified');
  }
  assert.equal(result([{...h,last_success:stamp(day(1))}]).state,'degraded');
  assert.equal(result([{...h,status:'failed'}]).state,'failed');
});

function command(scenario) {
  const proc = spawnSync(process.execPath, [
    '--import','./scripts/fixtures/audit.mjs','scripts/pipeline-audit.mjs','--json',
  ], {
    timeout: 20000, encoding:'utf8',
    env:{
      PATH:process.env.PATH, AUDIT_TODAY:date, AUDIT_CASE:scenario,
      SUPABASE_URL:'https://fixture.invalid', SUPABASE_ANON_KEY:'synthetic-public',
    },
  });
  assert.ifError(proc.error);
  assert.doesNotMatch(proc.stdout+proc.stderr,/synthetic-public|untrusted diagnostic/);
  return { code:proc.status, body:proc.stdout && JSON.parse(proc.stdout), error:proc.stderr };
}

for (const [scenario,code,reason] of [
  ['clean',0],['pages',0],['empty',2,/empty/],['late',2,/Missing verified/],
  ['gap',2,/Missing verified/],['unknown',1,/Health evidence/],
  ['only-trial',2,/measured daily voter/],['alert',1,/acceptance is unconfirmed/],
  ['hidden',2,/omits the simulated/],['missing-history',1,/history cannot confirm/],
  ['inconsistent',2,/API does not match/],['wrong-home',1,/title differs/],
]) {
  test('isolated weekly command and dated receipt for '+scenario, () => {
    const result = command(scenario);
    assert.equal(result.code,code,result.error);
    const {receipt, summary, findings}=result.body;
    assert.equal(receipt.verdict,['GREEN','AMBER','RED'][code]);
    assert.equal(receipt.date,date);
    assert.equal(receipt.sources.length,14);
    assert.equal(summary.sourcesDelivering,14);
    assert.equal(summary.sourcesConfigured,14);
    if(code===0) {
      assert.equal(summary.freshInputs,14);
      assert.equal(summary.eligibleRowsLast30d,420);
      assert.equal(summary.signalRowsLast30d,scenario==='pages'?1580:480);
    } else assert.ok(findings.some(f=>reason.test(f.title)));
  });
}
test('lost database access returns unknown status without exposing the backend response', () => {
  const result=command('crash');
  assert.equal(result.code,3);
  assert.match(result.error,/Read of signals returned HTTP 500/);
});

test('the same count on different estimated dates is still a change', () => {
  const baseline = { provenance: { days:[day(1),day(2)], fabricatedDayCount:2 } };
  assert.deepEqual(changedEstimates([day(1),day(0)],baseline),{added:[day(0)],removed:[day(2)]});
  assert.equal(changedEstimates([],null),null);
  baseline.provenance.days.push(day(1));
  assert.equal(changedEstimates([],baseline),null);
});

test('a 12-month public disclosure check is tied to the individual date, value and exact flag', () => {
  const dates = ['2024-02-28','2024-02-29','2024-03-01','2024-04-01','2024-05-01','2024-06-01'];
  const rows = new Map(dates.map(date=>[date,{date,overall_score:43.2,demand_score:54,supply_score:40,momentum_score:30}]));
  const entry = n => ({date:dates[n],overall:43.2,demand:54,supply:40,culture:30,dataQuality:{supply:'simulated_estimate'}});
  const list = [entry(1),entry(2),entry(2),{...entry(3),dataQuality:{supply:'measured',note:'estimate'}},{...entry(4),supply:50}];
  assert.deepEqual(historyDisclosure(list,rows,dates,'2025-03-01'),{
    expected:4,outside:2,missing:[dates[2],dates[5]],undisclosed:[dates[3]],mismatched:[dates[4]],
  });
});
