import {test, beforeEach, after} from 'node:test';
import assert from 'node:assert/strict';
import {edgeFixture, today} from './fixtures/edge.mjs';
import {postgres, queryDatabase, migration} from './fixtures/postgres.mjs';
import {reading} from './fixtures/reading.mjs';

const db = await postgres();
await db.exec(migration('004'));
const query = queryDatabase(db);
let requested, fault, draft, format, answer;
const fixture = edgeFixture(request => {
  if (fault === 'readback' && request.table === 'cached_insights' &&
      (request.op === 'insert' || requested > 0)) {
    return query(request).then(() => ({ data:null, error:{message:'unacknowledged insert'} }));
  }
  if (fault === 'reserve' && request.table === 'pipeline_runs' && request.op === 'insert') {
    return { error:{message:'unavailable'} };
  }
  return query(request);
}, {OPENAI_API_KEY:'fixture-only'});
const generate = await fixture.load('generate-pulse-insights');
const types = ['summary','opportunity','trend','recommendation'];
const items = types.map(type=>({type,title:'Measured context',body:'A fixture for the current day.',relatedSignals:['adzuna','newsapi']}));
fixture.fetch = async (url, options) => {
  assert.equal(new URL(url).hostname,'api.openai.com');
  requested++;
  const sent=JSON.parse(options.body);
  draft=sent.messages.at(-1).content;
  format=sent.response_format;
  if (fault==='dropped') throw new Error('simulated private provider detail');
  if (fault==='observation lost') await db.exec("delete from signals where source='trial_trends'");
  if (fault==='correction') await db.exec("update movers set change_pct=13 where rank=1");
  await new Promise(resolve=>setTimeout(resolve,15));
  if (answer) return answer();
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({insights:items})}}]});
};
const insert = async (table,data) => assert.ifError((await query({table,op:'insert',filters:[],data})).error);
const rows = async (sql) => (await db.query(sql)).rows;
const batch = () => rows("select status, metadata, records_inserted from pipeline_runs where source='daily-interpretation'");
const notes = () => rows('select context, insights_json from cached_insights');

beforeEach(async()=>{
  requested=0;
  fault=draft=format=answer=undefined;
  fixture.now=Date.parse(today+'T06:00:00Z');
  await db.exec('truncate cached_insights, fwi_scores, signals, movers, pipeline_runs, measurement_revisions');
  const current = reading(today);
  await insert('fwi_scores',current);
  await insert('fwi_scores',reading('2026-11-22',{shift:-2}));
  await insert('movers',{date:today, skill:'Fractional CFO',signal_type:'demand',
    change_pct:12,rank:1,note:'untrusted-role-note'});
  await insert('signals',current.metadata.votes.map(v=>({
    date:v.as_of, source:v.source, category:v.source==='serpapi_jobs'?'cfo':'value', signal_type:v.pillar==='culture'?'momentum':v.pillar,
    raw_value:10, normalized_value:v.value, metadata:{top_articles:[{title:'untrusted-article-title'}]},
  })));
});
after(()=>db.close());

test('concurrent daily and refresh requests share one metered attempt and one interpretation',async()=>{
  const responses = await Promise.all([generate('?date='+today),generate(),generate()]);
  assert.equal(requested,1);
  assert.equal(responses.filter(r=>r.body.persisted).length,1);
  assert.ok(responses.every(r=>[200,409].includes(r.code)));
  assert.equal((await notes()).length,1);
  const runs=await batch();
  assert.equal(runs.length,1);
  assert.equal(runs[0].status,'success');
  assert.equal(runs[0].records_inserted,1);
  assert.doesNotMatch(JSON.stringify(runs),/fixture-only|Measured context/);
  assert.doesNotMatch(draft,/untrusted-role-note|untrusted-article-title/);
  fixture.now+=20*60000;
  const replay=await generate();
  assert.equal(replay.body.cached,true);
  assert.equal(requested,1);
  assert.equal(replay.body.insights.length,4);
});

test('the model can cite only the measured IDs of the day', async () => {
  assert.equal((await generate()).code, 200);
  assert.equal(format.json_schema.strict, true);
  const ids = format.json_schema.schema.properties.insights.items.properties.relatedSignals.items.enum;
  const [score] = await rows(`select metadata from fwi_scores where date='${today}'`);
  assert.deepEqual([...ids].sort(), [...score.metadata.votes.filter(v => !v.carried).map(v => v.source), today].sort());
});

const said = (content, finish_reason = 'stop') => () => Response.json({ choices: [{ finish_reason, message: { content } }] });
for (const [cause, reply] of Object.entries({
  http_429: () => new Response('private provider detail', { status: 429 }),
  cut_short: said('{"insights":[', 'length'),
  no_content: said(null),
  unreadable: said('private provider detail'),
  failed_evidence_check: said(JSON.stringify({ insights: items.map(i => ({ ...i, relatedSignals: ['adzuna (cfo): raw=275'] })) })),
})) {
  test('the receipt names why an answer was not used: ' + cause, async () => {
    answer = reply;
    assert.equal((await generate()).code, 502);
    const [run] = await batch();
    assert.equal(run.status, 'error');
    assert.deepEqual(run.metadata, { target_date: today, cause });
    answer = undefined;
    assert.notEqual((await generate()).body.ok, true);
    assert.equal(requested, 1);
  });
}

for (const reason of ['dropped','reserve','readback','correction','observation lost']) {
  test('no false confirmation or automatic second generation after '+reason,async()=>{
    fault=reason;
    const first=await generate();
    assert.ok(first.code>=400);
    assert.notEqual(first.body.ok,true);
    assert.doesNotMatch(JSON.stringify(first.body),/private provider detail/);
    assert.equal(requested,reason==='reserve'?0:1);
    if(reason==='reserve') {
      assert.equal((await batch()).length,0);
      fault=undefined;
      assert.equal((await generate()).body.persisted,true);
    } else {
      const runs=await batch();
      assert.equal(runs.length,1);
      assert.equal(runs[0].status,'error');
      fault=undefined;
      const retry=await generate();
      if(reason==='readback') assert.equal(retry.body.cached,true);
      else assert.notEqual(retry.body.ok,true);
      assert.equal((await notes()).length,reason==='readback'?1:0);
    }
    assert.equal(requested,1);
  });
}

for (const [reason,sql] of Object.entries({
  'carried observation changed':"update signals set normalized_value=11 where source='trial_trends'",
  'carried observation missing':"delete from signals where source='trial_trends'",
  'changed input':"update signals set normalized_value=11 where source='adzuna'",
  'unmeasured input':`update signals set metadata='{"estimated":true}'::jsonb where source='newsapi'`,
  'missing support':"delete from signals where source='newsapi'",
  'bad role':"update movers set change_pct=null",
  'invalid prior':"update fwi_scores set confidence=0.20 where date='2026-11-22'",
})) {
  test('no provider reservation without verifiable support for '+reason,async()=>{
    await db.exec(sql);
    const response = await generate();
    assert.ok(response.code>=400);
    assert.equal(requested,0);
    assert.equal((await batch()).length,0);
  });
}

test('a repaired day keeps its original interpretation only while the cited evidence survives', async () => {
  assert.equal((await generate()).code, 200);
  await insert('signals', { date:today, source:'trial_trends', category:'value', signal_type:'candidate',
    raw_value:90, normalized_value:5 });
  assert.equal((await generate()).body.cached, true);
  await db.exec("delete from signals where source='trial_trends' and date<'2026-12-22'");
  assert.equal((await generate()).code, 503);
  assert.equal(requested, 1);
  assert.equal((await batch()).length, 1);
});

test('before cutoff a scheduled attempt cannot regenerate yesterday after a missed release',async()=>{
  fixture.now+=86400000;
  assert.equal((await generate()).code,409);
  assert.equal(requested,0);
});

for(const [reason,change] of Object.entries({
  'changed level of a single vote':`update fwi_scores set metadata=jsonb_set(metadata, '{votes,0,value}', '55.1') where date='2026-12-22'`,
  'different role at the same score':"update movers set change_pct=18",
  'revised comparator':"delete from fwi_scores where date='2026-11-22'",
  'unverifiable time':"update cached_insights set valid_until='2026-12-23T06:00Z'",
  'missing coverage':"update cached_insights set context=context-'coverage'",
  'unverified item':"update cached_insights set insights_json='[{}]'",
})) {
  test('do not reuse or regenerate the same day after '+reason,async()=>{
    assert.equal((await generate()).body.persisted,true);
    await db.exec(change);
    const replay=await generate();
    assert.ok(replay.code>=400);
    assert.notEqual(replay.body.ok,true);
    assert.equal(requested,1);
  });
}

test('an expired note remains spent and cannot be regenerated or shown',async()=>{
  assert.equal((await generate()).body.persisted,true);
  fixture.now+=12*60*60*1000;
  const result=await generate();
  assert.equal(result.code,409);
  assert.deepEqual(result.body.insights,[]);
  assert.equal(requested,1);
});

test('a lost or interrupted reservation is retained through rollback and reapplication',async()=>{
  await insert('pipeline_runs',{source:'daily-interpretation',status:'running',
    metadata:{target_date:today},started_at:new Date().toISOString()});
  const before=await batch();
  assert.equal((await generate()).code,409);
  assert.equal(requested,0);
  await db.exec(migration('032','rollbacks'));
  assert.deepEqual(await batch(),before);
  await db.exec(migration('032'));
  assert.equal((await generate()).code,409);
  assert.deepEqual(await batch(),before);
  assert.equal(requested,0);
});

test('a legacy result for the day is insufficient to display but sufficient to prevent a second attempt',async()=>{
  await insert('cached_insights',{context:{date:today,fwi_score:49}, insights_json:items,
    generated_at:new Date().toISOString(),valid_until:new Date(Date.now()+3600000).toISOString()});
  const result=await generate();
  assert.equal(result.code,409);
  assert.deepEqual(result.body.insights,[]);
  assert.equal(requested,0);
  assert.equal((await notes()).length,1);
});
