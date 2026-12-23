import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceChecks, TRACKED, VOTERS} from '../supabase/functions/_shared/source-health.ts';
import {instant} from '../supabase/functions/_shared/reading.ts';
const day='2026-12-22';
const now=new Date(day+'T11:31:00Z');
const onTime=day+'T06:03:02.563+00:00';
const prior='2026-12-21T06:03:02Z';
const record={source:'adzuna',status:'healthy',last_checked:onTime,last_success:onTime};
test('one health receipt for each voter and context input even on a partial read',()=>{
  assert.equal(TRACKED.length,14);
  assert.equal(VOTERS.length,10);
  const result=sourceChecks([record,{...record,source:'hn'},{...record,source:'trial_trends',status:'degraded'}],day,now);
  assert.equal(result.length,14);
  assert.equal(result.filter(r=>r.pillar==='context').length,4);
  assert.equal(result.filter(r=>r.status==='healthy').length,1);
  assert.equal(result.filter(r=>r.status==='degraded').length,1);
  assert.equal(result.filter(r=>r.status==='missing').length,12);
  assert.equal(result.some(r=>r.source==='hn'),false);
  assert.equal(sourceChecks([record,record],day,now)[0].status,'conflict');
});
for (const [name,patch,expected] of [
 ['ok',{},'healthy'],
 ['offset', {last_checked:'2026-12-22T08:03:02.563+02:00'},'healthy'],
 ['missing', {last_checked:null},'unknown'],
 ['absent success', {last_success:null},'unknown'],
 ['impossible order', {last_checked:'2026-12-22T06:02:00Z'},'unknown'],
 ['failed and old', {status:'failed',last_success:prior},'failed'],
 ['future', {last_checked:'2026-12-22T12:00:00Z'},'unknown'],
 ['late success', {last_success:prior},'late'],
 ['degraded', {status:'degraded'},'degraded'],
 ['unknown state', {status:'unrecognised'},'unknown'],
]) test('health state • '+name,()=>{
  assert.equal(sourceChecks([{...record,...patch}],day,now)[0].status,expected);
});
test('an older score cannot lower the freshness requirement after 09:00 UTC',()=>{
  const old={...record,last_checked:prior,last_success:prior};
  const early=new Date(day+'T08:59:59Z');
  assert.equal(sourceChecks([old],null,early)[0].status,'healthy');
  assert.equal(sourceChecks([old],day,early)[0].status,'late');
  assert.equal(sourceChecks([old],'2026-12-19',now)[0].status,'late');
});
test('timezone-free or normalised malformed timestamps are never collection evidence',()=>{
  for(const invalid of ['2026-11-31T00:00:00Z','2026-12-20T24:00:00Z','2026-12-20T06:00:00',
    '2026-12-20','invalid',0,undefined,'2026-12-22T07:00:00-00:90']){
    assert.equal(instant(invalid),null);
  }
  assert.equal(instant(onTime),Date.parse(day+'T06:03:02.563Z'));
});
