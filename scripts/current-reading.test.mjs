import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { reading } from './fixtures/reading.mjs';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';
import { comparableDay, publishedReading } from '../supabase/functions/_shared/published.ts';
import { citingDay } from './reading-evidence.mjs';
import { datedMovers } from '../supabase/functions/_shared/movers.ts';

let current, previous, movers, history, calls, elapsed;
const fixture = edgeFixture(({ table, op, filters }) => {
  assert.equal(op, 'read');
  calls.push({ table, filters });
  if (table === 'movers') { fixture.now += elapsed; return movers; }
  assert.equal(table, 'fwi_scores');
  if (filters.some(([op]) => op === 'gte')) {
    const offset = filters.find(([op]) => op === 'range')?.[1] ?? 0;
    return { data: history.slice(offset,offset+2), count: history.length };
  }
  if (filters.some(([op]) => op === 'eq')) return previous;
  return { data: current };
});
await fixture.load('fwi-api');
async function get(path = 'current') {
  const response = await globalThis.fixtureHandler(new Request(origin + '/functions/v1/fwi-api/' + path));
  return { status: response.status, cache: response.headers.get('cache-control'), ...await response.json() };
}
test.beforeEach(() => {
  fixture.now = Date.parse(today + 'T09:10:00Z');
  calls = [];
  elapsed = 0;
  current = reading();
  previous = { data: reading(addDays(today, -30), { shift: -1 }) };
  movers = { data: [{ date: today, skill: 'Fractional CFO', signal_type: 'demand', change_pct: 0, note: 'At the mean' }] };
  history = [previous.data, current];
});

test('reads the exact UTC pair, keeps observed zero, returns the dated band and daily cutoff', async () => {
  const v = await get();
  assert.equal(v.status, 200);
  assert.equal(v.score.display, '49 (44 to 54)');
  assert.equal(v.score.delta30d, 1);
  assert.equal(v.score.delta30dComparedWith, '2026-11-22');
  assert.deepEqual(calls[1].filters.find(([op]) => op === 'eq'), ['eq', 'date', '2026-11-22']);
  assert.equal(v.meta.nextUpdate, '2026-12-23T09:00:00.000Z');
  assert.equal(v.meta.freshness, 'current');
  assert.equal(v.meta.dataCompleteness, 0.93);
  assert.equal(v.meta.moversStatus, 'available');
  assert.equal(v.topMovers[0].changePct, 0);
  assert.match(v.cache, /max-age=300/);
  previous.data = reading(addDays(today, -30));
  assert.equal((await get()).score.delta30d, 0);
});

test('an older reading stays dated, its delta is anchored to that reading and it cannot be cached as live', async () => {
  current = reading('2026-12-16');
  previous.data = reading('2026-11-16', { shift: 2 });
  const v = await get();
  assert.equal(v.meta.freshness, 'stale');
  assert.equal(v.score.delta30d, -2);
  assert.equal(v.score.delta30dComparedWith, '2026-11-16');
  assert.equal(v.meta.dataSource, 'stale');
  assert.equal(v.cache, 'no-store');
});

test('the full citation matches the dated link, coverage and label without replacing the short citation', async () => {
  const v = await get();
  const link = 'https://pulse.fractionl.ai/?week=2026-12-22';
  assert.equal(v.meta.citationUrl, link);
  assert.equal(v.meta.citation, 'Fractional Working Index (FWI), Pulse by Fractionl: 49 (44 to 54) on 22 December 2026. ' + link);
  assert.equal(v.meta.fullCitation, 'Fractional Working Index (FWI), Pulse by Fractionl. 49 (band 44 to 54), Stable, as of 22 December 2026. Data coverage 93%. ' + link);
  assert.equal(citingDay(v), true);
  for (const overrides of [{ citationUrl:null }, { fullCitation:'' }, { freshness:'stale' },
    { citationUrl:link.replace('22','21') }, { dataCompleteness:0.8 },
    { fullCitation:v.meta.fullCitation.replace('Stable','Growing') }]) {
    assert.equal(citingDay({ ...v, meta:{ ...v.meta, ...overrides } }), false);
  }
});

test('an in-flight reading returns the date due when the final supporting query completes', async () => {
  current = reading('2026-12-21');
  fixture.now = Date.parse(today + 'T08:59:59.900Z');
  elapsed = 120;
  const v = await get();
  assert.equal(v.meta.dueDate, today);
  assert.match(v.meta.fullCitation, /^Historical reading\. .*21 December 2026.*week=2026-12-21$/);
  assert.equal(citingDay(v), true);
  assert.equal(v.meta.freshness, 'stale');
  assert.equal(v.meta.nextUpdate, '2026-12-23T09:00:00.000Z');
  assert.equal(v.cache, 'no-store');
});

test('a cache hit cannot outlive the 09:00 UTC date change', async () => {
  current = reading('2026-12-21');
  fixture.now = Date.parse(today + 'T08:59:58Z');
  const v = await get();
  assert.equal(v.meta.freshness, 'current');
  assert.match(v.cache, /max-age=2,/);
  fixture.now += 2000;
  assert.equal((await get()).meta.freshness, 'stale');
});

for (const [name, mutate] of Object.entries({
  'missing level': r => { r.overall_score = null; },
  'out of range': r => { r.overall_score = 202; },
  'future date': r => { r.date = '2026-12-23'; },
  'invalid date': r => { r.date = '2026-12-32'; },
  'missing demand': r => { r.demand_score = null; },
  'missing culture': r => { r.momentum_score = null; },
  'unsupported supply': r => { r.supply_score = null; },
  'inflated coverage': r => { r.confidence = 1; },
  'reversed limits': r => { r.metadata.band = { low: 54, high: 44 }; },
  'impossible band': r => { r.metadata.band = { low: 39, high: 55 }; },
  'legacy fallback': r => { r.metadata = {}; },
  'bad link': r => { r.metadata.method.link_offset = -1; },
  'duplicate vote': r => { r.metadata.votes.push(r.metadata.votes[0]); },
  'missing vote': r => { r.metadata.votes.pop(); },
  'unreported carry': r => { r.metadata.data_quality.carried_votes = []; },
  'corrupt pillar': r => { r.demand_score = 83; },
  'wrong weight': r => { r.weights.supply = 0; },
})) {
  test('withhold current and isolate invalid comparison • ' + name, async () => {
    mutate(current);
    const v = await get();
    assert.equal(v.status, 503);
    assert.equal(v.cache, 'no-store');
    assert.equal(v.score, undefined);
    assert.equal(calls.length, 1);
    current = reading();
    mutate(previous.data);
    const result = await get();
    assert.equal(result.status, 200);
    assert.equal(result.score.delta30d, null);
    assert.equal(result.score.delta30dComparedWith, null);
  });
}
test('the exact date, observed on a compatible link, is required', async () => {
  for (previous of [{ data: null }, { error: { message: 'unreachable' } },
    { data: reading('2026-11-21') }, { data: reading('2026-12-21') },
    { data: reading('2026-11-22', { offset: -8 }) }]) {
    const v = await get();
    assert.equal(v.score.delta30d, null);
    assert.equal(v.score.delta30dComparedWith, null);
  }
});
test('a real zero and legitimately unmeasured supply remain valid', async () => {
  current = reading(today, { constant: 9.5, withoutSupply: true });
  const v = await get();
  assert.equal(v.score.display, '0 (0 to 0)');
  assert.equal(v.score.components.supply.status, 'excluded');
  assert.equal(v.score.components.supply.score, null);
  assert.equal(v.score.components.supply.weight, 0);
  assert.equal(v.score.components.demand.weight, 0.625);
});
test('existing v1 levels keep their original precision and no band', async () => {
  const legacy = { ...current, date: '2026-10-15', metadata: {}, overall_score: 43.2 };
  assert.equal(publishedReading(legacy), true);
  assert.equal(comparableDay(reading('2026-11-14'), legacy), true);
  current = legacy;
  previous.data = { ...legacy, date: '2026-09-15', overall_score: 44.4 };
  const v = await get();
  assert.equal(v.score.display, '43.2');
  assert.equal(v.score.band, null);
  assert.equal(v.score.delta30d, -1.2);
});
test('a failed or malformed register is distinguishable from no observations', async () => {
  const one = movers.data[0];
  for (const patch of [{ change_pct: null }, { change_pct: NaN }, { date: '2026-12-21' }, { skill: '  ' },
    { note: {} }, { signal_type: 'other' }]) {
    assert.equal(datedMovers([{ ...one, ...patch }], today), null);
  }
  assert.equal(datedMovers([one, one], today), null);
  movers = { error: { message: 'offline' } };
  assert.equal((await get()).meta.moversStatus, 'unavailable');
  movers = { data: [] };
  assert.equal((await get()).meta.moversStatus, 'empty');
});
test('history preserves v1 gaps and excludes invalid v2 rows with a count', async () => {
  const legacy = { ...current, date: '2026-10-25', momentum_score: null, overall_score: 44.1, metadata: {} };
  history.unshift(legacy, { ...current, date: '2026-10-27', metadata: {} });
  const v = await get('history?months=3');
  assert.equal(v.meta.unverifiedRows, 1);
  assert.deepEqual(v.history.map(r => r.overall), [44.1, 48, 49]);
  assert.equal(v.history[0].culture, null);
});
test('months at the end of March start at the end of February, including leap years', async () => {
  for (const [year, date] of [[2028, '29'], [2029, '28']]) {
    fixture.now = Date.parse(year + '-03-31T23:14:05Z');
    const v = await get('history?months=1');
    assert.equal(v.meta.from, year + '-02-' + date);
  }
});
test('no latest row offers a dated next step without claiming a pipeline failure', async () => {
  current = null;
  const v = await get();
  assert.equal(v.status, 404);
  assert.equal(v.next_collection, '2026-12-23T09:00:00.000Z');
  assert.equal(v.score, undefined);
});

test('historical supply estimates are labelled in history and unavailable as a current or comparison reading', async () => {
  const estimated = { ...reading(),date:'2026-03-03',metadata:{data_quality:{supply:'simulated_estimate'}} };
  assert.equal(publishedReading(estimated), false);
  assert.equal(comparableDay({ ...estimated, date:'2026-04-02', metadata:{} },estimated),false);
  history=[estimated];
  const v=await get('history?months=12');
  assert.equal(v.history.length,1);
  assert.equal(v.history[0].dataQuality.supply,'simulated_estimate');
  assert.match(v.meta.note,/simulated/i);
  assert.doesNotMatch(v.meta.note,/no reading is restated/i);
});
test('a legacy label cannot bypass missing measurement checks or upgrade an estimate', async () => {
  const legacy={ ...reading(), date:'2026-04-30',metadata:{} };
  history=[
    {...legacy, metadata:{synthetic:true}},
    {...legacy, date:'2026-05-01', metadata:{data_quality:{supply:'measured',supply_simulation_tag:'generated'}}},
    {...legacy, date:'2026-05-02', confidence:null},
    {...legacy, date:'2026-05-03', metadata:{data_quality:{supply:'unmeasured'}}},
    {...legacy, date:'2026-05-04', supply_score:200},
    {...current,metadata:{...current.metadata,data_quality:{...current.metadata.data_quality,supply:'simulated_estimate'}}},
  ];
  const v=await get('history?months=12');
  assert.equal(v.meta.unverifiedRows,history.length);
  assert.deepEqual(v.history,[]);
});

test('a self-consistent shift of the published v2 base is refused even when the votes and band add up',async()=>{
  current=reading(today,{offset:-1.5});
  assert.equal(publishedReading(current),false);
  assert.equal((await get()).status,503);
});

for (const [name, status, triggered] of [
  ['success',200,true],['duplicate',200,false],['pending',202,false],['unconfirmed',502,false],
  ['failed status',502,false],['contradiction',502,false],['missing score',502,false],
  ['unsettled',502,false],['conflicting duplicate',502,false],['offline',502,false],['unauthorized',401,false],['stale',502,false],
]) {
  test('service trigger reports actual child work • ' + name, async () => {
    const requests = [];
    fixture.fetch = async (url,opts) => {
      requests.push({url,opts});
      if (name==='offline') throw new Error('simulated internal incident');
      if (name==='unconfirmed') return new Response('Unparseable');
      if (name==='failed status') return Response.json({error:'simulated internal incident'},{status:503});
      if (name==='conflicting duplicate') return Response.json({date:today,skipped:true,reason:'collection_in_flight'});
      if (name==='duplicate' || name==='pending') return Response.json({
        date:today, ok:true, skipped:true, reason:name==='pending'?'collection_in_flight':'already_collected_today',
      },{status:name==='pending'?202:200});
      return Response.json({
        date:name==='stale'?addDays(today,-1):today, success:name!=='contradiction', confidence:1,
        sources_healthy:14,signals_collected:23,records_inserted:23,
        fwi_result:name==='missing score'?undefined:{
          success:true, date:today, method:'fwi-v2-2026-10-26', dry_run:false,
          overall_score:49, confidence:1, band:{low:44,high:54},
        },
      },{status:name==='unsettled'?202:200});
    };
    const url=origin+'/functions/v1/fwi-api/trigger';
    const response=await globalThis.fixtureHandler(new Request(url,{
      method:'POST',headers:name==='unauthorized'?{}:{Authorization:'Bearer test-service'},
    }));
    const value=await response.json();
    assert.equal(response.status,status,JSON.stringify(value));
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.equal(value.triggered,triggered);
    assert.doesNotMatch(JSON.stringify(value),/test-service|simulated internal incident/);
    assert.equal(requests.length,name==='unauthorized'?0:1);
    if (requests.length) {
      assert.equal(new URL(requests[0].url).searchParams.get('date'),today);
      assert.ok(requests[0].opts.signal);
    }
  });
}

test('public reads reject other methods before metering, and HEAD matches GET without a body', async () => {
  for (const path of ['current', 'history', '']) {
    const url = origin + '/functions/v1/fwi-api' + (path ? '/' + path : '');
    for (const method of ['POST','PUT','PATCH','DELETE']) {
      const response = await globalThis.fixtureHandler(new Request(url, { method, headers:{'x-api-key':'unused'} }));
      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'GET, HEAD, OPTIONS');
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    const options = await globalThis.fixtureHandler(new Request(url, { method:'OPTIONS' }));
    assert.equal(options.headers.get('access-control-allow-methods'), 'GET, HEAD, OPTIONS');
  }
  assert.equal(calls.length,0);
  const url = origin + '/functions/v1/fwi-api/current';
  const head = await globalThis.fixtureHandler(new Request(url, { method:'HEAD' }));
  assert.equal(head.headers.get('x-fwi-score'), '49');
  assert.equal(await head.text(), '');
  current = null;
  const missing = await globalThis.fixtureHandler(new Request(url, { method:'HEAD' }));
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.equal(await missing.text(), '');
});

test('public method and correction details preserve provenance without exposing new internal fields', async () => {
  const diagnostic = { internal:'do-not-forward' };
  const {method,data_quality:quality} = current.metadata;
  method.computed_at = '2026-10-26T06:01:12.968Z';
  Object.assign(method,diagnostic);
  Object.assign(method.link_window,diagnostic);
  Object.assign(quality,diagnostic,{demand_signal_count:3,culture_signal_count:4,supply_signal_count:3});
  const legacyQuality = {
    supply:'simulated_estimate', supply_simulation_tag:'simulated_supply_backfill_2026_06_05',
    cleanup:'placeholder_nulled_2026-06-02', original_overall_score:30.7, original_supply_score:10,
    original_weights:{demand:0.625,supply:0,culture:0.375},
  };
  history.unshift({...previous.data,date:'2026-03-03',metadata:{data_quality:structuredClone(legacyQuality)}});
  const legacy = history[0].metadata.data_quality;
  Object.assign(legacy,diagnostic);
  Object.assign(legacy.original_weights,diagnostic);
  const body = await get();
  const archive = await get('history?months=12');
  assert.equal(archive.meta.unverifiedRows,0);
  assert.equal(body.meta.method.computed_at,method.computed_at);
  assert.deepEqual(archive.history.at(-1).dataQuality.carried_votes,['trial_trends']);
  assert.equal(archive.history.at(-1).dataQuality.demand_signal_count,3);
  assert.deepEqual(archive.history[0].dataQuality,legacyQuality);
  assert.doesNotMatch(JSON.stringify([body,archive]),/do-not-forward/);
  Object.assign(legacy,{cleanup:'do-not-forward',original_weights:diagnostic,supply_simulation_tag:'do-not-forward'});
  method.computed_at = diagnostic;
  assert.doesNotMatch(JSON.stringify([await get(),await get('history?months=12')]),/do-not-forward/);
});

for(const field of ['demand_signal_count','supply_signal_count','culture_signal_count']) {
  test('rejects a contradictory ' + field + ' in current and historical readings', async () => {
    current.metadata.data_quality[field] = 9;
    assert.equal((await get()).status,503);
    assert.equal((await get('history')).meta.unverifiedRows,1);
  });
}

test('history excludes dates outside the requested range and does not count them as observations', async () => {
  history.unshift(reading('2026-11-21'));
  const first=await get('history?months=1');
  assert.equal(first.meta.from,'2026-11-22');
  assert.equal(first.meta.dataPoints,2);
  assert.equal(first.meta.unverifiedRows,1);
  assert.deepEqual(first.history.map(r=>r.date),['2026-11-22',today]);
});

test('history rejects ambiguous duplicate dates and out-of-order results, including within one page', async () => {
  for (const pair of [[current,current], [current,previous.data]]) {
    history = pair;
    const result = await get('history');
    assert.equal(result.status,503);
    assert.equal(result.cache,'no-store');
    assert.equal(result.history,undefined);
  }
});

test('history cannot be cached through the cutoff or as fresh after an overdue publication', async () => {
  fixture.now=Date.parse('2026-12-23T08:59:58.000Z');
  assert.match((await get('history')).cache,/max-age=2,/);
  fixture.now+=2000;
  assert.equal((await get('history')).cache,'no-store');
  history=[];
  assert.equal((await get('history')).cache,'no-store');
});

test('the inclusive history window expires when its UTC end date changes', async () => {
  fixture.now=Date.parse(today+'T23:59:56Z');
  const v=await get('history?months=1');
  assert.equal(v.meta.to,today);
  assert.match(v.cache,/max-age=4,/);
});
