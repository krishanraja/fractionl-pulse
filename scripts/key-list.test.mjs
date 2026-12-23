import {test} from 'node:test';
import assert from 'node:assert/strict';
import { activeKeys } from '../src/lib/keyList.ts';

const now = new Date('2026-12-22T00:00:00Z');
const entry = {
  id:'local-id-1', label:'Fixture', tier:'free', requests_used:300,
  requests_limit:1000, last_used_at:'2026-12-21T18:59:59-05:00', is_active:true,
};
const name=patch=>activeKeys({keys:[{...entry,...patch}]},now)[0].usage;
test('a failed, duplicate or partial list never means zero active keys',()=>{
  for(const invalid of [null,{}, {keys:false},{keys:[null]},{keys:[{}]},{keys:[entry,entry]},
    {keys:[{...entry,is_active:'true'}]}])assert.equal(activeKeys(invalid,now),null);
  assert.deepEqual(activeKeys({keys:[{...entry,is_active:false}]},now),[]);
  assert.deepEqual(activeKeys({keys:[]},now),[]);
});
test('usage rolls over at UTC midnight before the first request and keeps real zeroes',()=>{
  assert.equal(name({}),'0 of 1,000 requests today (UTC)');
  assert.equal(name({last_used_at:'2026-12-21T19:00:00-05:00'}),'300 of 1,000 requests today (UTC)');
  assert.equal(name({last_used_at:null,requests_used:0}),'0 of 1,000 requests today (UTC)');
  assert.match(name({tier:'enterprise'}),/^0 requests/);
});
test('unknown usage remains unknown and the projected list contains no sensitive fields',()=>{
  for(const patch of [{last_used_at:null},{last_used_at:'unreadable'},{requests_used:-1},{requests_used:'24'},
    {last_used_at:'2026-12-22T00:00:01Z'}])assert.equal(name(patch),'Usage unavailable');
  const view=activeKeys({keys:[{...entry,key:'hidden',private_note:'hidden'}]},now);
  assert.equal(JSON.stringify(view).includes('hidden'),false);
});
