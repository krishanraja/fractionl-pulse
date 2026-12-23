import test from 'node:test';
import assert from 'node:assert/strict';
import { readGoal, streakWindow, timingNote } from './streak-window.mjs';
import {addDays,V2_SOURCES} from '../supabase/functions/_shared/fwi-method.ts';

const date = '2026-12-22';
const goal = {target:30,deadline:'2027-02-15'};
const clean = () => Object.fromEntries(Object.keys(V2_SOURCES).map(k=>[k,{
  moved:true,judgeable:true,missed:[],delivered:30,
}]));
const sample=()=>({
  date,score:9.5,recorded:null,streak_days_at_10:0,
  inputs:{...clean(), serpapi_linkedin:{moved:false,judgeable:true,missed:[],delivered:30},
    trial_trends:{moved:true,judgeable:true,missed:['2026-11-28','2026-11-30','2026-12-05','2026-12-14',
      '2026-12-17','2026-12-19','2026-12-21','2026-12-22'],delivered:22}},
});
test('only the founder metric block supplies the goal',()=>{
  const block='target: 8\n```yaml north-star-metric\ntarget: 19\ndeadline: 2028-02-29\n```\ntarget: 0';
  assert.deepEqual(readGoal(block),{target:19,deadline:'2028-02-29'});
  assert.deepEqual(readGoal(block.replace('2028','2027')),{target:19,deadline:null});
  assert.deepEqual(readGoal('target: 10'),{target:null,deadline:null});
});
test('delivery alone is a lower bound. The 30 days are inclusive and require actual movement',()=>{
  const result=streakWindow(sample(),goal);
  assert.equal(result.start,'2027-01-16');
  assert.equal(result.finish,'2027-02-14');
  assert.equal(result.latestStart,'2027-01-17');
  assert.equal(result.margin,1);
  assert.deepEqual(result.noMissRoom,['trial_trends']);
  assert.deepEqual(result.movementNeeded,['serpapi_linkedin']);
  assert.match(timingNote(result),/Movement still needs evidence/);
  assert.equal(result.achieved,false);
});
test('a further Trends miss on any day up to the last possible start blocks a timely finish',()=>{
  for(let day=1;day<=26;day++){
    const now=addDays(date,day);
    const data=sample();
    data.date=now;
    const series=data.inputs.trial_trends;
    series.missed=series.missed.filter(d=>d>=addDays(now,-29)).concat(now);
    series.delivered=30-series.missed.length;
    const result=streakWindow(data,goal);
    assert.equal(result.finish,'2027-02-16',now);
    assert.equal(result.margin,-1);
    assert.equal(result.noMissRoom.length,0);
    assert.match(timingNote(result),/misses the 2027-02-15 deadline by 1 day/);
  }
});
test('a fresh diagnostic never regrades a recorded miss or awards an unrecorded success',()=>{
  const data={...sample(),inputs:clean(),score:10};
  assert.equal(streakWindow(data,goal).start,date);
  assert.equal(streakWindow(data,goal).achieved,false);
  data.recorded={date,score:9};
  assert.equal(streakWindow(data,goal).start,addDays(date,1));
  data.recorded={date,score:10};
  assert.equal(streakWindow(data,goal),null);
  data.streak_days_at_10=2;
  const running=streakWindow(data,goal);
  assert.equal(running.finish,addDays(date,28));
  assert.equal(running.continuing,true);
  assert.match(timingNote(running),/every remaining day/);
  data.streak_days_at_10=32;
  assert.equal(streakWindow(data,goal).finish,addDays(date,-2));
  assert.equal(streakWindow(data,goal).achieved,true);
});
test('incomplete and conflicting evidence yields no projected dates',()=>{
  for(const patch of [{error:'unknown'}, {missed:['2026-12-23'],delivered:29}, {missed:[date,date],delivered:28},
    {missed:['2026-11-22'],delivered:29}, {missed:[],delivered:27}, {judgeable:undefined}]){
    const data=sample();
    Object.assign(data.inputs.adzuna,patch);
    assert.equal(streakWindow(data,goal),null);
  }
  assert.equal(streakWindow({...sample(),inputs:{}},goal),null);
  assert.match(timingNote(null),/unavailable/);
});
test('compare rolling lower bounds with a direct calendar simulation across month and year edges',()=>{
  for(let seed=1;seed<=110;seed++){
    const day=addDays('2027-12-23',seed);
    const input={date:day,inputs:clean(),score:9.5,streak_days_at_10:0,recorded:{date:day,score:9.5}};
    const missed=Array.from({length:30},(_,i)=>i)
      .filter(i=>(i*31+seed*17)%41<seed%30).map(i=>addDays(day,-i));
    Object.assign(input.inputs.adzuna,{missed,delivered:30-missed.length});
    const result=streakWindow(input,{target:17,deadline:addDays(day,50)});
    let acceptable=addDays(day,1);
    while(missed.filter(d=>d>=addDays(acceptable,-29)).length>3)acceptable=addDays(acceptable,1);
    assert.equal(result.start,acceptable);
    assert.equal(result.finish,addDays(acceptable,16));
  }
});
