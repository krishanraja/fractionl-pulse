import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hashFile, validateDecision, validateProfile, validateReceipt } from './experience.mjs';

function exercise(t, source='<main>Reading</main>') {
  const root=mkdtempSync(join(tmpdir(), 'pulse-review-'));
  t.after(()=>rmSync(root,{force:true,recursive:true}));
  const save=(file,data)=>{
    writeFileSync(join(root,file),typeof data==='string'?data:JSON.stringify(data));
    return {file,digest:hashFile(join(root,file))};
  };
  const candidate=save('example.html',source).digest;
  const profile=validateProfile();
  const nonce='test-session';
  const shot=save('sample','simulated observation');
  const views=profile.widths.flatMap(width=>['a','b','c'].map(direction=>({width,direction,checked:true,...shot})));
  const checks=Object.fromEntries(profile.readiness.map(key=>[key,[{ok:true,proof:'test record'}]]));
  const report={nonce,candidate,checks,views};
  const receipt={nonce,candidate,scrollContexts:1,time:5000,runtime:save('inspection.json',report)};
  const inspect=()=>validateReceipt({candidate,html:source,receipt,root,nonce,now:5500});
  const reviewer=(role, hash=candidate)=>save(role+'.json',{candidate:hash,role,reviewer:'test '+role,blocking:[],
    observations:Object.fromEntries(profile.blind[role].map(key=>[key,'test condition']))});
  const decision={candidate,next:'Consider the design',stage:'design review',conflicts:[],omissions:[],
    continuity:[{source:'test',scope:'test',outcome:'test',status:'verified',evidence:shot.file}],
    reviews:{decision:reviewer('decision'),interaction:reviewer('interaction')}};
  const feedback={items:[]};
  const present=()=>validateDecision(candidate,decision,feedback,root);
  return {profile,receipt,report,inspect,decision,feedback,present,reviewer,save};
}

test('experience profile resolves real QA commands, devices and independent coverage', t=>{
  const {profile,inspect,present}=exercise(t);
  assert.ok(inspect() && present());
  for (const change of [
    p=>{p.commands.readiness='npm run missing';}, p=>{p.commands.presentation='npm test';},
    p=>{p.blind.decision=[];},p=>{p.releaseDevices=[];},p=>{p.feedback='../feedback.json';},
  ]) {
    const p=structuredClone(profile);
    change(p);
    assert.throws(()=>validateProfile(p));
  }
});

test('a stale, forged or unrelated review cannot become presentation evidence', t=>{
  const {inspect,receipt,save}=exercise(t);
  for(const [key,val] of [['time',-3600000],['candidate','other build'],['nonce','previous process'],['scrollContexts',2]]) {
    const kept=receipt[key];
    receipt[key]=val;
    assert.throws(inspect);
    receipt[key]=kept;
  }
  save('inspection.json',{green:true});
  assert.throws(inspect,/Changed evidence/);
  assert.throws(exercise(t,'<iframe></iframe>').inspect,/single document/);
});

test('an absent or failed motion or reverse journey blocks review', t=>{
  const {report,receipt,inspect,save}=exercise(t);
  for(const key of ['forward','reverse','motion','suppression','keyboard']) {
    for(const value of [[],[{ok:false,proof:'failed'}],[{ok:true}]]) {
      const clone=structuredClone(report);
      clone.checks[key]=value;
      receipt.runtime=save('changed.json',clone);
      assert.throws(inspect,/Missing or failed/);
    }
  }
  report.views.pop();
  receipt.runtime=save('changed.json',report);
  assert.throws(inspect,/Missing viewport/);
});

test('unresolved feedback, omissions and evidence from another candidate block handoff', t=>{
  const {profile,present,feedback,reviewer,decision}=exercise(t);
  const note=Object.fromEntries(profile.feedbackFields.map(k=>[k,'test']));
  feedback.items=[note];
  for(const status of ['open','implemented','implemented-awaiting-review','verified']) {
    note.status=status;
    assert.throws(present,/feedback/);
  }
  note.classification='mechanical';
  assert.equal(present(),true);
  decision.omissions.push('missing checkpoint');
  assert.throws(present);
  decision.omissions=[];
  decision.reviews.decision=reviewer('decision','a different file');
  assert.throws(present,/Wrong review target/);
});
