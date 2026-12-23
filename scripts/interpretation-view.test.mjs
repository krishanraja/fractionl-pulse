import {test} from 'node:test';
import assert from 'node:assert/strict';
import { reading } from './fixtures/reading.mjs';
import { commentary, register } from './fixtures/interpretation.mjs';
import { dashboardReading } from '../src/lib/dashboard.ts';
import { datedMovers } from '../supabase/functions/_shared/movers.ts';
import { currentInterpretation, withRoles } from '../supabase/functions/_shared/interpretation.ts';

const now=new Date('2026-12-22T12:00:00Z');
const day=reading(), prior=reading('2026-11-22',{shift:-1});
const page=dashboardReading([day,prior],now);
const moves=datedMovers(register,page.asOf);
const basis=withRoles(page.basis,moves);
test('render the four attributable interpretations in order using actual input coverage',()=>{
  const item=commentary();
  item.insights_json.reverse();
  const display=currentInterpretation(item,basis,now);
  assert.deepEqual(display.insights.map(i=>i.type),['summary','opportunity','trend','recommendation']);
  assert.ok(display.insights.every(i=>i.confidence===0.93));
  assert.ok(currentInterpretation(item,withRoles(page.basis,[...moves].reverse()),now));
});
test('an interpretation expires even on the same date and only after its full interval',()=>{
  const item=commentary();
  assert.ok(currentInterpretation(item,basis,new Date('2026-12-22T18:19:59.999Z')));
  assert.equal(currentInterpretation(item,basis,new Date(item.valid_until)),null);
  assert.equal(currentInterpretation(item,basis,new Date('2026-12-22T06:19:59.999Z')),null);
  item.generated_at='2026-12-22T23:59:59Z';
  item.valid_until='2026-12-23T11:59:59Z';
  assert.ok(currentInterpretation(item,basis,new Date('2026-12-23T08:59:59Z')));
  assert.equal(currentInterpretation(item,basis,new Date('2026-12-23T09:00:00Z')),null);
});
test('absent, held or impossible role context cannot produce advice',()=>{
  assert.equal(withRoles(page.basis,null),null);
  assert.equal(withRoles(page.basis,[{...moves[0],change_pct:500.1}]),null);
  assert.equal(withRoles(page.basis,[{...moves[0],skill:'Unavailable'}]),null);
  const held=structuredClone(basis);
  held.votes.find(v=>v[0]==='adzuna')[4]=true;
  assert.equal(withRoles(held,moves),null);
  assert.equal(currentInterpretation(commentary(),null,now),null);
  assert.equal(currentInterpretation(commentary(),withRoles(page.basis,[]),now),null);
  assert.equal(currentInterpretation(commentary(),withRoles(dashboardReading([day],now).basis,moves),now),null);
});
for (const [reason,change] of Object.entries({
  'missing expiration':x=>delete x.valid_until,
  'invalid date':x=>x.valid_until='2026-12-32T15:00:00Z',
  'date without offset':x=>x.generated_at='2026-12-22T06:20:00',
  'missing timestamp':x=>delete x.generated_at,
  'extended expiry':x=>x.valid_until='2026-12-22T18:20:00.001Z',
  'missing coverage':x=>delete x.context.coverage,
  'missing context':x=>delete x.context,
  'revised band':x=>x.context.band.high++,
  'revised vote':x=>x.context.votes[0][3]+=.1,
  'revised vote date':x=>x.context.votes[0][2]='2026-12-21',
  'revised role distance':x=>x.context.roles[0][1]++,
  'revised prior reading':x=>x.context.comparison[1]++,
  'reordered weights':x=>x.context.weights.reverse(),
  'inconsistent coverage':x=>x.insights_json[0].confidence=.80,
  'default coverage':x=>delete x.insights_json[0].confidence,
  'empty title':x=>x.insights_json[0].title=' ',
  'missing source':x=>x.insights_json[0].relatedSignals=[],
  'held input':x=>x.insights_json[0].relatedSignals=['trial_trends'],
  'future date as evidence':x=>x.insights_json[0].relatedSignals=['2027-01-01'],
  'duplicate type':x=>x.insights_json[0].type='recommendation',
  'long output':x=>x.insights_json[0].body='X'.repeat(701),
  'partial list':x=>x.insights_json.pop(),
})) {
  test('withhold the complete explanation after '+reason,()=>{
    const item=commentary();
    change(item);
    assert.equal(currentInterpretation(item,basis,now),null);
  });
}
