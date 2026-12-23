// No external HTTP calls. The handler, validation, clocks and byte streams
// run in-process, and the data, rate-limit RPC and provider are fixtures.
import {test,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {edgeFixture, origin, today} from './fixtures/edge.mjs';
import {reading} from './fixtures/reading.mjs';
import {checkedAnswer, questionRole, readAnswerStream} from '../supabase/functions/_shared/verdict.ts';
import {interpretationBasis} from '../supabase/functions/_shared/interpretation.ts';
import {register} from './fixtures/interpretation.mjs';

let current, prior, moves, rate, calls, prompts, fault;
const site='https://pulse.fractionl.ai';
const question='When should I look for my next client?';
const edge=edgeFixture(({table,op,filters})=>{
  if (fault===table) return {data:null,error:{message:'simulated failure'}};
  assert.equal(op,'read');
  if(table==='movers')return {data:moves};
  assert.equal(table,'fwi_scores');
  return {data:filters.some(([op])=>op==='eq')?(prior?[prior]:[]):[current]};
},{SUPABASE_ANON_KEY:'public-fixture',OPENAI_API_KEY:'provider-fixture'});
await edge.load('fwi-verdict');
const handle=globalThis.fixtureHandler;
const post=(payload={situation:question}, from=site, method='POST')=>{
  const headers={'Content-Type':'application/json'};
  if(from) headers.Origin=from;
  return handle(new Request(origin+'/functions/v1/fwi-verdict',{
    method,headers,body:method==='POST'?JSON.stringify(payload):undefined,
  }));
};
const write = value => 'data: '+JSON.stringify(value)+'\r\n\r\n';
const token = (content,finish=null) => write({choices:[{index:0,delta:{content},finish_reason:finish}]});
const stream = bytes => new ReadableStream({
  start(controller){
    for(let i=0;i<bytes.length;i+=5)controller.enqueue(bytes.slice(i,i+5));
    controller.close();
  },
});
const advice='INTERPRETATION: Your pipeline may differ from the US picture.\nACTION: Review recent enquiries and clients’ renewal dates.';
const end='data: [DONE]\r\n\r\n';
beforeEach(()=>{
  edge.now=Date.parse(today+'T11:00:00Z');
  current=reading();prior=reading('2026-11-22',{shift:-1});moves=structuredClone(register);
  rate=[{allowed:true,remaining:11,reset_at:today+'T12:00:00Z'}];
  calls=[];prompts=[];fault=null;
  edge.fetch=async(url,options)=>{
    const {hostname,pathname}=new URL(url);
    if (pathname.endsWith('/consume_ai_rate_limit')) {
      calls.push('limit');
      if(fault==='rate')throw new Error();
      return Response.json(rate);
    }
    if (pathname.endsWith('/fwi-api/current')) {
      return Response.json({meta:{asOf:today},score:{overall:49,label:'Stable'}});
    }
    assert.equal(hostname,'api.openai.com');
    calls.push('provider');
    const request = JSON.parse(options.body);
    assert.equal(request.response_format.type, 'json_schema');
    assert.equal(request.response_format.json_schema.strict, true);
    assert.deepEqual(request.response_format.json_schema.schema.required, ['interpretation', 'action']);
    prompts.push(request.messages);
    if(fault==='upstream down')throw new Error('provider failure');
    if(fault==='rejected')return new Response(null,{status:503});
    if(fault==='revised')current.metadata.votes[0].value+=.1;
    if(fault==='changed distance')moves[0].change_pct+=1;
    const [interpretation,action]=advice.replace('INTERPRETATION: ','').split('\nACTION: ');
    const valid=JSON.stringify({interpretation,action});
    const chunk=token(valid.slice(0,38))+token(valid.slice(38));
    const reply = fields => token(JSON.stringify({interpretation,action,...fields}))+token(null,'stop')+end;
    const pieces={
      'truncated':chunk+end,
      'missing end':chunk+token(null,'stop'),
      'bad end':chunk+token(null,'length')+end,
      'empty':end,
      'partial':token('INTERPRETATION: Yes')+token(null,'stop')+end,
      'bad packet':chunk+'data: invalid\n\n'+token(null,'stop')+end,
      'invented number':reply({interpretation:'The market grew 55%.'}),
      'repeated label':reply({action:'ACTION: Another action'}),
      'instructions':reply({action:'Raise your rates now.'}),
      'unsupported':reply({interpretation:'The index has predictive accuracy.'}),
      'extra property':reply({fact:'Invented fact'}),
      'wrong type':reply({action:null}),
      'injected line':reply({action:'Review fees.\nFACT: A new label.'}),
      'invalid JSON':token(advice)+token(null,'stop')+end,
      'too long':token('X'.repeat(4600))+token(null,'stop')+end,
    };
    const body=pieces[fault]??': tick\r\n\r\n'+chunk+token(null,'stop')+end;
    return new Response(stream(new TextEncoder().encode(body)),{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
  };
});
function decode(body){
  return body.split(/\r?\n/).filter(l=>/^data: "/.test(l)).map(l=>JSON.parse(l.slice(6))).join('');
}

test('request boundaries are enforced before rate accounting and generation',async()=>{
  assert.equal((await post({},'')).status,403);
  assert.equal((await post({},site,'OPTIONS')).status,200);
  assert.equal((await post({},site,'GET')).status,405);
  for(const value of [null,{},[],{situation:' '},{situation:17},{situation:'x'.repeat(281)},
     {situation:question,role:'unsupported'}, {situation:question,role:{}}]) {
    assert.equal((await post(value)).status,400);
  }
  assert.deepEqual(calls,[]);
});
for(const scenario of ['rate','no row','not boolean','wrong count','stale reset','multiple rows']) {
  test('a missing or invalid rate response fails closed for '+scenario,async()=>{
    fault=scenario;
    if(scenario==='no row')rate=[];
    if(scenario==='not boolean')rate[0].allowed='false';
    if(scenario==='wrong count')rate[0].remaining=-1;
    if(scenario==='stale reset')rate[0].reset_at=today+'T10:00:00Z';
    if(scenario==='multiple rows')rate.push(rate[0]);
    assert.equal((await post()).status,503);
    assert.deepEqual(calls,['limit']);
  });
}
test('a confirmed limit exposes a bounded retry time to the browser',async()=>{
  rate[0].allowed=false;rate[0].remaining=0;
  const response=await post();
  assert.equal(response.status,429);
  assert.equal(response.headers.get('Retry-After'),'3600');
  assert.match(response.headers.get('Access-Control-Expose-Headers'),/Retry-After/i);
  assert.deepEqual(calls,['limit']);
});
for (const scenario of ['wrong band','stale','unmeasured','no date','bad comparator','fwi_scores','movers','unknown role','unsupported supply']) {
  test('no inference on '+scenario,async()=>{
    fault=scenario;
    if(scenario==='wrong band')current.metadata.band.low=51;
    if(scenario==='stale')current=reading('2026-12-20');
    if(scenario==='unmeasured')current.metadata.synthetic=true;
    if(scenario==='no date')delete current.date;
    if(scenario==='bad comparator')prior.date='2026-12-05';
    if(scenario==='unknown role')moves[1].skill='unmeasured';
    if(scenario==='unsupported supply')current.supply_score=null;
    assert.equal((await post()).status,503);
    assert.deepEqual(calls,['limit']);
  });
}
test('preserve the full prompt, separate the chosen role and write one dated fact from measured data',async()=>{
  const question='q'.repeat(280);
  const r=await post({situation:question,role:'Fractional CFO'});
  const body=await r.text();
  assert.equal(r.status,200);
  assert.match(r.headers.get('Cache-Control'),/no-store/);
  assert.match(r.headers.get('Content-Type'),/text\/event-stream/);
  assert.equal(r.headers.get('x-ratelimit-limit'),'12');
  assert.deepEqual(calls,['limit','provider']);
  assert.equal(body.split('[DONE]').length,2);
  assert.match(prompts[0][1].content,new RegExp(question));
  const txt=decode(body);
  assert.match(txt,/^FACT: .*2026-12-22.*49 \(44 to 54\).*93%.*Fractional CFO.*18% above/);
  assert.ok(txt.endsWith(advice));
  assert.doesNotMatch(txt,/Interim CEO|untrusted|provider-fixture/);
});
test('an explicit role overrides a saved choice and a missing comparison is never zero',async()=>{
  prior=null;
  const txt=decode(await (await post({situation:'I am a CTO. Should I review my rates?',role:'Fractional CFO'})).text());
  assert.match(txt,/Fractional CTO/);
  assert.doesNotMatch(txt,/Fractional CFO|[+-]?0 point|unchanged|vs market average/);
  assert.doesNotMatch(prompts[0][1].content,/Fractional CFO|Interim CEO/);
});
test('role mentions outrank a saved role, including plurals and full titles',async()=>{
  const saved='Fractional CFO';
  for (const [situation,expected] of [
    ['What about CTOs?', 'Fractional CTO'],
    ['What about C.T.O.s?', 'Fractional CTO'],
    ['What about C. T. O. positions?', 'Fractional CTO'],
    ['What about C T Os?', 'Fractional CTO'],
    ['What about C.I.O.s?', null],
    ['Compare CTOs with C.I.O.s.', null],
    ['CHRO vs C. F. O.', null],
    ['C.H.R.O.s or C.I.S.O.s?', null],
    ['C. M. O. vs chief marketing officer', 'Fractional CMO'],
    ['Compare a C.B.O. with a CEO', null],
    ['A C E O and C. T. O.', null],
    ['Do weekly forecasts appear in the chart?', saved],
    ['C.E.O. options?', 'Interim CEO'],
    ['What about interim CEOs?', 'Interim CEO'],
    ['Compare CTOs and CMOs.', null],
    ['Compare CTO and CMOs.', null],
    ['A CTO’s options?', 'Fractional CTO'],
    ['CFOs and chief technology officers?', null],
    ['CMOs and chief marketing officers?', 'Fractional CMO'],
    ['A chief operating officer', 'Fractional COO'],
    ['chief executive', 'Interim CEO'],
    ['chief revenue officers', 'Fractional CRO'],
    ['How should a chief financial officer read this?', saved],
    ['What about a chief information officer?', null],
    ['Compare CTOs and CIOs.', null],
    ['Do actors work with crop suppliers?', saved],
    ['Can I compare this with my pipeline?', saved],
  ]) assert.equal(questionRole(situation,saved),expected,situation);

  for(const [situation,match] of [['What about CTOs?',/Fractional CTO/],['What about interim CEOs?',/Interim CEO/],
    ['What about C. T. O. positions?',/Fractional CTO/],['What about C.I.O.s?',/FWI was 49/],
    ['Compare CTOs with C.I.O.s.',/FWI was 49/],['Compare CTOs and CMOs.',/FWI was 49/],['Compare CTO and CMOs.',/FWI was 49/]]) {
    const result=decode(await (await post({situation,role:saved})).text());
    assert.match(result,match);
    assert.doesNotMatch(result,/Fractional CFO|18% above/);
    if(situation.startsWith('Compare')) assert.doesNotMatch(result,/Adzuna/);
  }
});

test('no role inferred from a substring or two competing role names',async()=>{
  for(const situation of ['My crop business has a new director.', 'Compare CTO and CFO demand.']) {
    const r=await post({situation});
    const txt=decode(await r.text());
    assert.doesNotMatch(txt,/Fractional (?:CRO|CTO|CFO)/i);
  }
});
for (const scenario of ['rejected','upstream down','truncated','missing end','bad end','empty','partial','bad packet','too long',
  'extra property','wrong type','injected line','invalid JSON','invented number','repeated label','instructions','unsupported','revised','changed distance']) {
  test('no completion or repeated generation after '+scenario,async()=>{
    fault=scenario;
    const r=await post({situation:question,role:'Fractional CFO'});
    const body=await r.text();
    assert.ok(r.status>=400 || !body.includes('[DONE]'));
    assert.doesNotMatch(body,/provider failure|provider-fixture|ACTION:/i);
    assert.deepEqual(calls,['limit','provider']);
  });
}

test('a changed vote between the open dialog and submit returns a conflict before model use',async()=>{
  const basis=interpretationBasis(current,prior);
  current.metadata.votes[0].value+=.1;
  const result=await post({situation:question,basis});
  assert.equal(result.status,409);
  assert.deepEqual(calls,['limit']);
});
test('the browser contract and Edge response agree at zero distance, missing, above, below and unaffiliated',async()=>{
  const basis=interpretationBasis(current,prior);
  for (const [role,percentage] of [['Fractional CFO',0],['Fractional CFO',18],['Interim CEO',-12],['Fractional CTO',null],[null,null]]) {
    if(percentage!==null)moves.find(m=>m.skill===role).change_pct=percentage;
    const result=await post({situation:question,role,basis});
    const message=await readAnswerStream(result.body);
    const parsed=checkedAnswer(message,basis,role);
    assert.ok(parsed);
    assert.match(parsed.action,/clients’/);
    assert.equal(checkedAnswer(message.replace('93%','80%'),basis,role),null);
    assert.equal(checkedAnswer(message.replace('\nINTERPRETATION',' Additional claim.\nINTERPRETATION'),basis,role),null);
    if (role) assert.equal(checkedAnswer(message,basis,null),null);
  }
});
test('no partial, oversized or ambiguous transport can masquerade as a finished reply',async()=>{
  for(const sample of [
    end,write('FACT: short'),write('a')+end+end,write('a')+end+write('more'),
    write('a')+end+'dangling',write(null)+end,write('x'.repeat(4097))+end,
    ':'.repeat(196609)+'\n\n'+write('a')+end,
  ]){
    await assert.rejects(readAnswerStream(new Response(sample).body));
  }
  await assert.rejects(readAnswerStream(new Response(new Uint8Array([0xff])).body));
});
test('a missing prior and unavailable supply are explicit in provider evidence',async()=>{
  current=reading(today,{withoutSupply:true});
  prior=null;
  const r=await post();
  assert.ok((await r.text()).includes('[DONE]'));
  const info=JSON.parse(prompts[0][1].content);
  assert.equal(info.comparisonAvailable,false);
  assert.equal(info.components.availability,null);
  assert.ok(!JSON.stringify(info).includes('Interim CEO'));
});
