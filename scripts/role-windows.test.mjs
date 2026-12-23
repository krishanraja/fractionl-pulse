import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { reading } from './fixtures/reading.mjs';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';
import { weeklyChange } from '../src/lib/weeklyRole.ts';
import { roleWindows } from '../supabase/functions/_shared/role-windows.ts';

function row(n, level, source = 'adzuna', category = 'cfo', raw = source === 'serpapi_jobs' ? 10 : 27) {
  return { source, category, date: addDays(today, -n), normalized_value: level, raw_value: raw };
}
const first = rows => roleWindows(rows,today).roles[0];
test('two adjacent days are observations in one week', () => {
  const role = first([row(0,77),row(1,70)]);
  assert.equal(role.demand,73.5);
  assert.equal(role.observations,2);
  assert.equal(role.observedDays,2);
  assert.equal(role.change7d,null);
  assert.equal(role.direction,null);
});
test('windows use fixed inclusive UTC dates and an equal vote per observed source', () => {
  const result = roleWindows([row(0,90),row(6,70),row(4,10,'serpapi_jobs'),row(7,50),row(13,30),row(14,80),row(-1,100)], today);
  assert.deepEqual(result.window,{from:'2026-12-16',to:'2026-12-22'});
  assert.deepEqual(result.priorWindow,{from:'2026-12-09',to:'2026-12-15'});
  const role = result.roles[0];
  assert.equal(role.demand,45);
  assert.equal(role.band,'Stable');
  assert.equal(role.prevDemand,40);
  assert.equal(role.change7d,5);
  assert.equal(role.observations,3);
  assert.equal(role.priorObservations,2);
  assert.equal(role.sourceMixChanged,true);
  assert.equal(role.postings.length,2);
  assert.equal(role.postings.find(p=>p.source==='adzuna').date,today);
});
test('a duplicate and an overlap cannot turn two feeds into a unique job count', () => {
  const a=row(0,72),b=row(0,43,'serpapi_jobs');
  const result = first([a,{...a},b,row(2,70),row(2,71)]);
  assert.equal(result.observedDays,1);
  assert.equal(result.observations,2);
  assert.equal(result.demand,57.5);
  assert.equal(result.demandDisplay,58);
  assert.deepEqual(result.postings.map(p=>p.count),[27,10]);
});
for(const [name,bad] of Object.entries({
  'missing value': row(0,null),
  'text':row(0,'52'),
  'infinite':row(0,Infinity),
  'beyond the first Google Jobs page':row(0,88,'serpapi_jobs','cfo',11),
  'invalid count':row(0,88,'adzuna','cfo',-1),
  'fractional count':row(0,88,'adzuna','cfo',1.6),
  'missing count':row(0,88,'adzuna','cfo',null),
  'out of range':row(0,101),
  'retired source': row(0,81,'brave_talent'),
  'aggregate': row(0,56,'adzuna','aggregate'),
  'bad date':{...row(0,86),date:'2026-12-34'},
  'stale':row(30,77),
  'future':row(-1,99),
})) test('no substitution for ' + name, () => {
  const result=roleWindows([bad,row(0,91,'adzuna','cto'),row(7,56)],today);
  const role=result.roles[0];
  assert.equal(role.demand,null);
  assert.equal(role.change7d,null);
  assert.equal(role.rank,null);
  assert.equal(role.postings.length,0);
  assert.equal(result.rolesMeasured,1);
  assert.equal(result.roleAverage,91);
});
test('real zeros count, tied readings share a rank and display labels follow whole levels', () => {
  const {roles,rolesMeasured,roleAverage}=roleWindows([row(0,44.6),row(2,44.6,'adzuna','cmo'),row(3,0,'adzuna','cto',0)], today);
  assert.equal(roles[0].band,'Stable');
  assert.equal(roles[2].demand,0);
  assert.equal(roles[2].postings[0].count,0);
  assert.equal(rolesMeasured,3);
  assert.equal(roleAverage,29.7);
  assert.deepEqual(roles.map(r=>r.rank),[1,1,3,null,null,null]);
});
let score, signals, calls;
const fixture=edgeFixture(request=>{
  calls.push(request);
  if (request.table !== 'signals') return score;
  if (typeof signals === 'function') return signals(request);
  return {count:signals.data?.length,...signals};
});
await fixture.load('fwi-roles');
async function get(){
  const response=await globalThis.fixtureHandler(new Request(origin+'/functions/v1/fwi-roles'));
  return {status:response.status,cache:response.headers.get('cache-control'),...await response.json()};
}
test('handler uses the latest verified reading as its anchor, never the last role row',async()=>{
  calls=[];score={data:reading()};signals={data:[row(30,91)]};
  const result=await get();
  assert.equal(result.asOf,today);
  assert.equal(result.freshness,'current');
  assert.equal(result.rolesMeasured,0);
  assert.equal(result.overall.score,49);
  assert.deepEqual(result.overall.range,{low:44,high:54});
  assert.ok(calls[1].filters.some(([op,col,value])=>op==='gte'&&col==='date'&&value==='2026-12-09'));
  assert.ok(calls[1].filters.some(([op,col,value])=>op==='lte'&&col==='date'&&value===today));
  score={data:reading('2026-12-14')};signals={data:[row(0,76)]};
  const old=await get();
  assert.equal(old.rolesMeasured,0);
  assert.equal(old.freshness,'stale');
  assert.equal(old.cache,'no-store');
});
test('server caps do not remove the second week or bias its mean', async () => {
  calls=[];score={data:reading()};
  const rows = Array.from({ length:14 }, (_, i) => [row(i,i<7?70:30),row(i,i<7?90:50,'serpapi_jobs')]).flat();
  signals = request => {
    const start = request.filters.find(([op]) => op === 'range')[1];
    assert.ok(request.filters.some(([op,,args]) => op === 'select' && args?.count === 'exact'));
    return {data:rows.slice(start,start + 9),count:rows.length};
  };
  const result = await get();
  assert.equal(result.status, 200);
  assert.equal(result.roles[0].demand, 80);
  assert.equal(result.roles[0].prevDemand, 40);
  assert.equal(result.roles[0].change7d, 40);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[1].filters.filter(([op]) => op === 'order').map(([,key]) => key), ['date','source','category']);
  for(const fault of ['incomplete','changed','repeated','excess']) {
    signals = request => {
      const start = request.filters.find(([op]) => op === 'range')[1];
      if (fault === 'excess') return {data:rows,count:169};
      if (!start) return {data:rows.slice(0,14),count:28};
      return {data:fault === 'repeated'?rows.slice(0,14):rows.slice(14),
        count:fault === 'incomplete'?null:fault === 'changed'?29:28};
    };
    const refused = await get();
    assert.equal(refused.status, 503, fault);
    assert.equal(refused.roles, undefined);
  }
});

test('a failed read does not become an empty market',async()=>{
  calls=[];score={data:reading()};signals={error:{message:'offline'}};
  assert.equal((await get()).status,503);
  signals={data:Array(500).fill(row(0,70))};
  assert.equal((await get()).status,503);
  score={data:{...reading(),overall_score:null}};signals={data:[row(0,70)]};
  const result=await get();
  assert.equal(result.status,503);
  assert.equal(result.roles,undefined);
});

test('weekly comparison keeps a measured zero and a genuine small move', () => {
  const compared = n => first([row(0,n), row(1,n), row(7,0), row(8,0)]);
  assert.deepEqual(weeklyChange(compared(0)), {value:0, text:'0.0'});
  assert.deepEqual(weeklyChange(compared(0.1)), {value:0.1, text:'+0.1'});
  assert.deepEqual(weeklyChange(first([row(0,50),row(2,50),row(10,60),row(13,55)])), {value:-7.5, text:'-7.5'});
});
test('the comparison can be withheld without losing a measured week', () => {
  const rows = [row(0,76),row(1,70),row(7,55),row(8,55)];
  for (const [input,reason] of [
    [rows.slice(2), 'No reading'], [rows.slice(0,2), 'No prior week'],
    [rows.slice(1), 'Limited history'], [rows.slice(0,3), 'Limited history'],
    [[...rows,row(0,60,'serpapi_jobs')], 'Sources changed'],
  ]) {
    const measured = first(input);
    assert.deepEqual(weeklyChange(measured), {value:null, text:reason});
    if (reason!=='No reading') assert.ok(measured.demand > 0);
  }
});
