import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, V2_SOURCES } from '../supabase/functions/_shared/fwi-method.ts';
import { TRIALS, SCALE_FULL, logScale } from '../supabase/functions/_shared/trials.ts';
import { ROLES } from '../supabase/functions/_shared/role-windows.ts';
import { reading } from './fixtures/reading.mjs';
import { publicRows } from './public-rows.mjs';
import {
  archiveVotes, compareSeries, evaluateTrials, relevanceCheck, trialImpact, trialSeries,
} from './trial-evidence.mjs';

const day = '2026-12-22', now = new Date(day + 'T09:00:00Z');
const date = n => addDays(day, -n);
const scores = Array.from({length: 35}, (_, i) => reading(date(i)));
const published = archiveVotes(scores, now);
const jobs = TRIALS.find(t => t.source === 'trial_google_jobs');
const news = TRIALS.find(t => t.source === 'trial_brave_news');
const pick = (n, raw, trial = news, category = 'distinct_sites_7d') => ({
  date:date(n), source:trial.source, category, signal_type:'candidate',
  raw_value:raw, normalized_value:logScale(raw, SCALE_FULL[trial.source]), capped:false,
});
const series = Array.from({length: 35}, (_, n) => pick(n, 7 + n%9));
const sample = { source:news.source, date:date(60), sampled:25, relevant:20, top_publisher_share:.5 };

test('published votes are the fixed baseline including earlier trial promotions', () => {
  const names=published.byDate.get(day).map(x=>x.source);
  assert.deepEqual(names.sort(),Object.keys(V2_SOURCES).sort());
  for (const source of ['trial_trends','trial_wikipedia','trial_hn_wide']) {
    assert.ok(names.includes(source));
  }
  assert.equal(published.peers.trial_trends.size,0);
  assert.equal(published.peers.trial_wikipedia.size,35);
  const baseline = structuredClone(published);
  const sources = structuredClone(V2_SOURCES);
  const result = evaluateTrials(scores,series,[sample],now);
  const candidate = result.results.find(r=>r.source===news.source);
  assert.equal(candidate.gate['3 adds information'],null);
  assert.equal(candidate.gate['6 Krish rules'],null);
  assert.equal(candidate.ready_for_ruling,false);
  assert.equal(candidate.impact.days,28);
  assert.deepEqual(published,baseline);
  assert.deepEqual(V2_SOURCES,sources);
});

test('replacing a source with its existing value has exactly zero impact', () => {
  const value=scores[0].metadata.votes.find(v=>v.source===jobs.replaces).value;
  const same=new Map(scores.map(row=>[row.date,value]));
  const impact=trialImpact(jobs,same,published);
  assert.deepEqual(impact,{days:28,carried_days:0,mean_shift:0,max_abs_shift:0,sd_daily_change_before:0,sd_daily_change_after:0});
  // A 30-unit change in one of three demand votes contributes five points.
  assert.equal(trialImpact(jobs,new Map(scores.map(row=>[row.date,value+30])),published).mean_shift,5);
});

test('an impact needs 28 supported comparisons and never carries a candidate for seven missing dates', () => {
  const full = new Map(scores.map(row => [row.date,44]));
  for(let i=0; i<6; i++) full.delete(date(i));
  assert.equal(trialImpact(news,full,published).carried_days,6);
  full.delete(date(6));
  assert.equal(trialImpact(news,full,published), null);
  assert.equal(trialImpact(news,new Map(),published),null);
});

for (const [reason, broken] of [
  ['yesterday after the cutoff',scores.slice(1)],['no data',[]],['duplicate', [...scores,scores[0]]],
  ['calendar gap',scores.filter((_,i)=>i!==8)],['future',[reading(date(-1)),...scores]],
  ['missing published evidence',[{...scores[0],metadata:{}},...scores.slice(1)]],
]) {
  test('the trial gate declines '+reason,()=>assert.throws(()=>archiveVotes(broken,now)));
}

test('an incomplete six-role job sample never looks like a change in demand',()=>{
  const complete=Object.keys(ROLES).map(k=>pick(1,40,jobs,k));
  const missing=complete.slice(0,5).map(x=>({...x,date:day}));
  const result=trialSeries(jobs,[...complete,...missing],day);
  assert.equal(result.incomplete,1);
  assert.equal(result.values.size,1);
  assert.equal(result.values.get(date(1)),complete[0].normalized_value);
  assert.equal(result.values.has(day),false);
  assert.throws(()=>trialSeries({...jobs,source:'serpapi_linkedin'},[],day));
});

test('two count formats from one source cannot create movement by changing the denominator',()=>{
  const row=pick(0,8);
  const result=trialSeries(news,[row,pick(0,16,news,'articles_7d'),row],day);
  assert.equal(result.values.get(day),row.normalized_value);
  const conflict = trialSeries(news,[row,pick(0,12),row],day);
  assert.equal(conflict.values.size,0);
  assert.equal(conflict.incomplete,1);
});

for(const patch of [
  {simulated:true},{estimated:true},{metadata:{synthetic:true}},{backfilled:true},{raw_value:null},
  {normalized_value:0},{signal_type:'demand'},{capped:null},{capped:'false'},{raw_value:1.25},
]){
  test('invalid dated provenance cannot qualify '+JSON.stringify(patch),()=>{
    assert.equal(trialSeries(news,[{...pick(0,8),...patch}],day).values.size,0);
  });
}

test('the Brave capped flag, job depth, scale ceiling and duplicate indicators count',()=>{
  const rows=series.map((r,i)=>i===2?{...r,capped:true}:r);
  const result=evaluateTrials(scores,rows,[sample],now).results.find(t=>t.source===news.source);
  assert.equal(result.gate['2 it moves'],false);
  assert.equal(result.at_cap_rows,1);
  assert.equal(trialSeries(news,[pick(0,50)],day).atCap,1);
  assert.equal(trialSeries(jobs,[pick(0,100,jobs,'cto')],day).atCap,1);
  const over=Object.keys(ROLES).map(k=>pick(1,k==='cto'?101:8,jobs,k));
  assert.equal(trialSeries(jobs,over,day).values.size,0);
  assert.equal(trialSeries(news,[{...pick(1,9),metadata:{at_cap:true}}],day).atCap,1);
});

test('the relevance sample expires after day 60 and ambiguous or impossible counts cannot pass',()=>{
  assert.equal(relevanceCheck(news,[sample],day).pass,true);
  assert.equal(relevanceCheck(news,[sample],date(-1)).pass,false);
  assert.equal(relevanceCheck(news,[sample,sample],day).pass,false);
  for (const update of [
    {date:date(-1)},{date:'2026-11-35'},{sampled:0},{sampled:51},{relevant:26},{relevant:19},
    {top_publisher_share:.51},{top_publisher_share:null},
  ]) assert.equal(relevanceCheck(news,[{...sample,...update}],day).pass,false);
  assert.equal(relevanceCheck(news,[{...sample,top_publisher_share:.75,publisher_rule_met_by_design:true}],day).pass,true);
});

test('a single good correlation cannot substitute for a missing peer or a constant change series',()=>{
  const series=fn=>new Map(Array.from({length:35},(_,i)=>[date(i),fn(i)]));
  const mine=series(i=>i*i),peer=series(i=>Math.sin(i*2));
  assert.equal(compareSeries(mine,{peer}).pass,true);
  const missing=compareSeries(mine,{peer,flat:series(i=>i),empty:new Map()});
  assert.equal(missing.pass,null);
  assert.deepEqual(missing.unavailable.map(x=>x.reason),['constant series','insufficient pairs']);
  const same=compareSeries(mine,{peer,mine,empty:new Map()});
  assert.equal(same.pass,false);
  assert.equal(same.max.r,1);
  assert.equal(same.max.n,28);
  const gap=new Map(mine);gap.delete(date(10));
  assert.equal(compareSeries(mine,{gap}).max.n,26);
});

const sb = {url:'https://fixture.invalid',key:'synthetic-public'};
const path='signals?select=source&order=date.asc,id.asc';
const page=(list,range)=>Response.json(list, { headers:range?{'Content-Range':range}:{} });
test('the public read follows the reported offsets through short pages',async()=>{
  const offsets=[];
  const result=await publicRows(sb,path,async (url,init)=>{
    offsets.push(url.searchParams.get('offset'));
    assert.equal(init.headers.Prefer,'count=exact');
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    assert.ok(init.signal);
    return offsets.length===1?page([1,2],'0-1/3'):page([3],'2-2/3');
  });
  assert.deepEqual(offsets,['0','2']);
  assert.deepEqual(result,[1,2,3]);
  assert.deepEqual(await publicRows(sb,path,async()=>page([],'*/0')),[]);
});
for(const range of ['0-0/2','1-1/3','1-1/*','1-2/2','1-1/1','', '*/0']){
  test('a changing, repeated or incomplete terminal range is refused '+range,async()=>{
    let n=0;
    await assert.rejects(publicRows(sb,path,async()=>n++?page([2],range):page([1],'0-0/2')),/range/);
    assert.equal(n,2);
  });
}
test('bounded pages cannot turn an endless read into a green audit',async()=>{
  let n=0;
  await assert.rejects(publicRows(sb,path,async()=>{
    const id=n++;return page([id],`${id}-${id}/101`);
  }),/Page limit/);
  assert.equal(n,100);
});
