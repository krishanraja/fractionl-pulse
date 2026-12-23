import {test} from 'node:test';
import assert from 'node:assert/strict';
import { reading } from './fixtures/reading.mjs';
import { dailySourceValue, votesFor } from '../supabase/functions/_shared/fwi-method.ts';
import { dashboardReading } from '../src/lib/dashboard.ts';
import { roleWindows } from '../supabase/functions/_shared/role-windows.ts';
import { publishedReading } from '../supabase/functions/_shared/published.ts';
import { storedResult } from '../supabase/functions/_shared/calculation.ts';
import { deliveryPage } from '../supabase/functions/_shared/delivery.ts';
import { dailyEvidence } from './observations.mjs';
import { selected } from '../supabase/functions/_shared/pulse-export.ts';

const date='2026-12-22',now=new Date(date+'T12:00:00Z');
const base={date,source:'adzuna',signal_type:'demand',category:'cfo',normalized_value:62,raw_value:15};
for(const flags of [
  {synthetic:true},{simulated:'true'},{estimated:1},{metadata:{simulated:true}},
  {metadata:{estimated:'true'}},{metadata:{synthetic:true}},{metadata:{synthetic:'yes'}},
]){
  test('exclude flagged evidence across score, API, role and streak '+JSON.stringify(flags),()=>{
    const row={...base,...flags};
    assert.deepEqual(dailySourceValue([row]),{});
    assert.deepEqual(votesFor(date,[row]),[]);
    assert.equal(roleWindows([row],date).roles[0].observations,0);
    assert.equal(dailyEvidence([row],base.source,date).delivered,0);
    const score={...reading(),...flags,metadata:{...reading().metadata,...flags.metadata}};
    assert.equal(dashboardReading([score],now),null);
    assert.throws(()=>storedResult(score,date,true));
    const vote=reading();
    Object.assign(vote.metadata.votes[0],flags);
    assert.equal(dashboardReading([vote],now),null);
  });
}
test('a provider count estimate is a measured proxy with a method name, not a generated row',()=>{
  const signal={...base,source:'serpapi_linkedin',signal_type:'supply',metadata:{
    measure:'provider_estimated_total',estimated:false,simulated:'false',synthetic:0,
  }};
  assert.equal(dailySourceValue([signal]).serpapi_linkedin,62);
  assert.equal(selected({...signal,entity:'signal',op:'insert'},new Set()),true);
});
test('different categories are independent. Duplicated role rows cannot add weight',()=>{
  const cto={...base,category:'cto',normalized_value:30};
  assert.equal(dailySourceValue([base,cto,{...base}]).adzuna,46);
  assert.equal(dailySourceValue([base,cto,{...base,normalized_value:95}]).adzuna,30);
  assert.equal(dailySourceValue([base,{...base,raw_value:14}]).adzuna,undefined);
  assert.equal(dailySourceValue([base,cto,{...base,synthetic:true,normalized_value:99}]).adzuna,46);
  assert.equal(dailySourceValue([base,{...base,normalized_value:NaN},base]).adzuna,undefined);
});

for(const [fault,apply] of Object.entries({
  'wrong coverage':s=>s.confidence=1,
  'unreconciled pillar':s=>s.supply_score=null,
  'false perfect score':s=>s.overall_score=s.metadata.band.high=100,
  'mislabeled band':s=>s.metadata.band.high=100,
  'wrong weights':s=>s.weights.demand=0.6,
  'missing link':s=>delete s.metadata.method.link_window,
  'orphan vote':s=>s.metadata.votes=s.metadata.votes.slice(-2,-1),
  'concealed carry':s=>s.metadata.data_quality.carried_votes=[],
})){
  test('a successful calculation cannot acknowledge '+fault,()=>{
    const row=reading(date);
    apply(row);
    assert.equal(publishedReading(row,new Date(date)),false);
    assert.throws(()=>storedResult(row,date,true));
    assert.throws(()=>storedResult(row,date,false));
  });
}

test('a deeper job search cannot validate a public vote, count as a delivery or be passed on',()=>{
  const job = { ...base, source:'serpapi_jobs', raw_value:10, normalized_value:45 };
  const over = { ...job, raw_value:11 };
  const aggregate = { ...job, category:'aggregate', raw_value:45 };
  const other = { ...job, category:'cto', raw_value:7, normalized_value:39 };
  assert.equal(dailySourceValue([job]).serpapi_jobs,45);
  assert.equal(dailySourceValue([aggregate]).serpapi_jobs,45);
  assert.equal(dailySourceValue([{...aggregate,raw_value:61}]).serpapi_jobs,undefined);
  assert.equal(dailySourceValue([over,aggregate]).serpapi_jobs,undefined);
  assert.equal(dailySourceValue([over,other,aggregate]).serpapi_jobs,39);
  assert.equal(dailySourceValue([job,over,job]).serpapi_jobs,undefined);
  assert.ok(dailyEvidence([aggregate,over],job.source,date).missed.includes(date));
  const revision = { ...job, revision_id:1, entity:'signal', op:'insert', row_id:'fixture',
    recorded_at:now.toISOString(), observed_on:date };
  const batch = row => deliveryPage([row],0,100,new Set(),now);
  assert.equal(batch(revision).rows.length,1);
  assert.equal(batch({...revision,raw_value:11}),null);
  assert.equal(batch({...revision,op:'delete',raw_value:11}).next,1);
  // These journal bounds apply only to the period covered by the current method.
  assert.equal(batch({...revision,observed_on:'2026-09-01',raw_value:21}).rows.length,1);
});
