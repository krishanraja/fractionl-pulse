import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRadar,validReceipt,readCursor,writeCursor} from './radar-generation.ts';
import {readGeneration} from './radar-health.ts';

const topic={label:'One',slug:'one',summary:'Sample',doc_indices:[0,4],angles:[{angle:'one',format:'blog',rationale:'sample'}]};
const good={topics:[topic],questions:[{question:'How?',topic_slug:'one',is_new:true}],saturated:[]};
test('invalid model membership or questions cannot replace a complete generation',()=>{
  assert.equal(validateRadar(good,5),true);
  for(const broken of [null,{}, {...good,questions:null},{...good,topics:[topic,topic]},
    {...good,questions:[{question:'Missing',topic_slug:'missing',is_new:true}]},
    ...[[4,5],[1,1],[2,2.1],[-1],['1'],[]].map(doc_indices=>({...good,topics:[{...topic,doc_indices}]}))]){
    assert.equal(validateRadar(broken,5),false);
  }
  assert.equal(readGeneration(200,{ok:true,empty:true}).outcome,'empty');
  assert.equal(readGeneration(200,{ok:false,empty:true}).outcome,'failed');
});
test('only a matching publication receipt confirms a write',()=>{
  const r={generation_id:'g',week_start:'2026-12-14',topics:1,questions:0,status:'published'};
  const check=(v:unknown)=>validReceipt(v,'g',r.week_start,1,0);
  assert.equal(check(r),true);
  for(const bad of [null,{}, {...r,ok:false},{...r,generation_id:'x'},{...r,status:'staged'},{...r,questions:1}])assert.equal(check(bad),false);
});
test('topic pages bind scope and revision, reject legacy offsets and malformed dates',()=>{
  const c={offset:2,since:'2026-12-14',revision:'a'.repeat(32),weeks:4};
  assert.deepEqual(readCursor(writeCursor(c),4),c);
  assert.equal(readCursor(writeCursor(c),5),'invalid');
  for(const bad of ['','!','.','e30',writeCursor({...c,since:'2026-02-30'}),writeCursor({...c,offset:-1}),writeCursor({...c,revision:''})])
    assert.equal(readCursor(bad,4),'invalid');
});
