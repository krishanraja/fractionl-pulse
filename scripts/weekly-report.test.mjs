import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TRACKED } from '../supabase/functions/_shared/source-health.ts';
import { TRIAL_SOURCES } from '../supabase/functions/_shared/trials.ts';
import { buildReceipt } from './receipt-lib.mjs';
import { weeklyReport } from './weekly-report.mjs';
import { weeklyNotice } from './weekly-notice.mjs';

const bot = {login:'github-actions[bot]'};
const context = { repo:{owner:'fixture',repo:'pulse'},runId:12,serverUrl:'https://example.invalid' };
const start=new Date('2026-12-21T09:10:00Z');
const date=now=>now.toISOString().slice(0,10);
const later=n=>new Date(start.getTime()+n*86400000);
const trouble={severity:'amber',area:'source',title:'1 delayed check',detail:'Review input receipts.'};

function inputs(code=0,now=start) {
  const findings=code===0?[]:[{...trouble,severity:code===2?'red':'amber'}];
  const verdict=['GREEN','AMBER','RED'][code];
  const receipt=buildReceipt({kind:'pipeline-audit',date:date(now),
    sources:TRACKED.map(source=>({source,state:'healthy'})),
    extra:{verdict,health_scoped_to_fwi:true,findings:structuredClone(findings)}});
  const summary = {
    date:date(now),sourcesConfigured:14,sourcesDelivering:14,missingReadings:[],missingDays:[],
    completeness:1,freshInputs:14,thresholds:{target:.85,minHealthySourcesV2:10},
    estimatedAndUnmeasured:5,partlyUnmeasuredDays:81,fabricatedDayCount:38,
  };
  const results = TRIAL_SOURCES.map(source=>({
    source,days:28,impact:{days:28,mean_shift:1},relevance:'Needs a review.',ready_for_ruling:false,
    gate:{'0 review':false,'1 dated':true,'2 moving':true,'3 adds':null,'4 anchor':true,'5 impact':true,'6 owner':null},
  }));
  return {
    audit:{code,body:{verdict,findings,receipt,summary}},
    trials:{code:0,body:{as_of:date(now),results}},
  };
}

function assemble(code,now=start) {
  const {audit,trials}=inputs(code,now);
  return weeklyReport(audit,trials,now);
}

function tracker() {
  const issues=[],comments=[],calls=[];
  const admin={ unreadable:false, missedClose:false, uncertainCreate:false, noLabel:false };
  let serial=0;
  function make(input={}) {
    const item={number:++serial,state:'open',labels:[{name:'pipeline-audit'}],user:bot,...input};
    issues.push(item);return item;
  }
  const find=n=>issues.find(i=>i.number===n);
  const api={
    listForRepo(){},listComments(){},
    async create({title,body}){
      calls.push('create');
      const item=make({title,body});
      if(admin.uncertainCreate)throw new Error('Timeout after creation');
      return {data:structuredClone(item)};
    },
    async get({issue_number:n}){
      calls.push('get');
      const data=structuredClone(find(n));
      if(admin.unreadable)data.body='Earlier content';
      if(admin.noLabel)data.labels=[];
      return {data};
    },
    async update({issue_number:n,state,title,body}){
      const item=find(n);
      if(state){
        calls.push('close');
        if(!admin.missedClose)item.state=state;
      }else{
        calls.push('update');
        Object.assign(item,{title,body});
      }
      return {data:structuredClone(item)};
    },
    async createComment({issue_number:n,body}){
      calls.push('comment');
      comments.push({n,body,user:bot});
    },
  };
  const github={
    rest:{issues:api},
    async paginate(fn,options){
      if(fn===api.listComments)return comments.filter(c=>c.n===options.issue_number);
      assert.equal(fn,api.listForRepo);
      assert.equal(options.labels,'pipeline-audit');
      return structuredClone(issues.filter(i=>i.state==='open'));
    },
  };
  const post=(result,now=start)=>weeklyNotice(github,context,result,now);
  return {post,admin,make,issues,comments,calls};
}

for(const [why,mutate] of [
  ['trial process failed',({trials})=>trials.code=3],
  ['audit process failed',({audit})=>audit.code=3],
  ['wrong audit day',({audit})=>audit.body.receipt.date='2026-12-20'],
  ['trial date mismatch',({trials})=>trials.body.as_of='2026-12-20'],
  ['invalid trial list',({trials})=>trials.body.results[0]=trials.body.results[1]],
  ['ruling incorrectly automated',({trials})=>trials.body.results[0].gate['6 owner']=true],
  ['inconsistent pass',({trials})=>trials.body.results[1].ready_for_ruling=true],
  ['inconsistent impact',({trials})=>trials.body.results[1].impact=null],
  ['bad audit count',({audit})=>audit.body.receipt.counts.healthy=15],
  ['missing input',({audit})=>audit.body.receipt.sources.pop()],
  ['repeated source',({audit})=>audit.body.receipt.sources[0]=audit.body.receipt.sources[1]],
  ['wrong exit code',({audit})=>audit.code=2],
  ['unconfirmed coverage',({audit})=>audit.body.summary.completeness=null],
  ['wrong denominator',({audit})=>audit.body.summary.sourcesDelivering=21],
  ['missing day',({audit})=>audit.body.summary.missingDays.push(date(start))],
  ['unknown verdict',({audit})=>audit.body.verdict='UNKNOWN'],
  ['undeclared finding',({audit})=>audit.body.findings.push(trouble)],
  ['no status',({audit})=>audit.body=null],
]) {
  test(why+' cannot close a prior incident or create repeated weekly issues',async()=>{
    const values=inputs();
    mutate(values);
    const result=weeklyReport(values.audit,values.trials,start);
    assert.equal(result.status,'INCOMPLETE');
    const t=tracker();
    await t.post(assemble(1));
    for(let i=0;i<2;i++)assert.equal((await t.post(result)).closed,0);
    assert.deepEqual(t.issues.map(i=>i.state),['open','open']);
    assert.equal(t.comments.length,0);
    const resolved=await t.post(assemble(0));
    assert.equal(resolved.closed,2);
    assert.equal((await t.post(assemble(0))).closed,0);
  });
}

test('the same week replays once, a later week carries the count, and independent issues stay open',async()=>{
  const t=tracker();
  const user=t.make({user:{login:'person'},body:'Owner note'});
  const other=t.make({title:'Another workflow',body:'Do not change'});
  const pr=t.make({pull_request:{},title:'🟡 AMBER — weekly pipeline audit 2026-12-14',body:'scripts/pipeline-audit.mjs'});
  const old=t.make({title:'🟡 AMBER — weekly pipeline audit 2026-12-14',body:'scripts/pipeline-audit.mjs\n🟡 [source] 3 delayed check'});
  const first=await t.post(assemble(1));
  assert.equal(first.closed,1);
  assert.equal(old.state,'closed');
  assert.deepEqual(t.calls,['create','get','comment','close']);
  assert.match(t.issues.at(-1).body,/2 weeks running/);
  const repeated=await t.post(assemble(1));
  assert.equal(repeated.number,first.number);
  assert.equal(t.calls.filter(c=>c==='update').length,0);
  await t.post(assemble(2,later(1)),later(1));
  assert.match(t.issues.at(-1).body,/2 weeks running/);
  assert.match(t.issues.at(-1).title,/RED/);
  await t.post(assemble(1,later(7)),later(7));
  assert.match(t.issues.at(-1).body,/3 weeks running/);
  assert.equal((await t.post(assemble(0,later(8)),later(8))).closed,1);
  assert.deepEqual(t.issues.filter(i=>i.state==='open'),[user,other,pr]);
});

for(const flag of ['unreadable','noLabel','uncertainCreate','missedClose']) {
  test('an uncertain '+flag+' retains the prior issue and a repeat reconciles one replacement',async()=>{
    const t=tracker();
    await t.post(assemble(2));
    t.admin[flag]=true;
    const next=assemble(1,later(7));
    await assert.rejects(t.post(next,later(7)));
    assert.equal(t.issues[0].state,'open');
    t.admin[flag]=false;
    await t.post(next,later(7));
    assert.equal(t.issues[0].state,'closed');
    assert.equal(t.issues.length,2);
    assert.equal(t.comments.length,1);
  });
}

test('stale or missing payloads cannot replace newer evidence',async()=>{
  const t=tracker();
  await t.post(assemble(1,later(7)),later(7));
  await assert.rejects(t.post(assemble(0)),/newer/);
  await assert.rejects(t.post(assemble(0),later(8)),/receipt/);
  await assert.rejects(t.post(null),/receipt/);
  assert.equal(t.issues[0].state,'open');
});

test('the existing schedule serialises delivery and surfaces lost evidence or a red audit',()=>{
  const flow=readFileSync('.github/workflows/weekly-pipeline-audit.yml','utf8');
  assert.match(flow,/cron: '0 7 \* \* 1'/);
  assert.match(flow,/concurrency:\s+group: weekly-pipeline-audit\s+cancel-in-progress: false/);
  assert.match(flow,/if-no-files-found: error/);
  assert.match(flow,/steps\.audit\.outcome/);
  assert.match(flow,/steps\.receipts\.outcome/);
  assert.match(flow,/if: always\(\) && !cancelled\(\)/);
  assert.match(flow,/await weeklyNotice\(github, context, result\)/);
  assert.match(flow,/\['INCOMPLETE', 'RED'\].*[\s\S]*core\.setFailed/);
  assert.doesNotMatch(flow,/set \+e|GITHUB_OUTPUT|continue-on-error: true/);
});
