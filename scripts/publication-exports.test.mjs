import test from 'node:test';
import assert from 'node:assert/strict';
import { displaysReading } from './reading-evidence.mjs';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { reading } from './fixtures/reading.mjs';
import { commentary, register } from './fixtures/interpretation.mjs';
import { TRACKED } from '../supabase/functions/_shared/source-health.ts';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';

let scores, sources, roles, cache, failed;
const edge = edgeFixture(({ table, op, filters }) => {
  assert.equal(op, 'read');
  if (failed === table) return { error: { message: 'internal table diagnostic 412' } };
  if (table === 'fwi_scores') {
    const bound = filters.find(([op]) => op === 'limit')?.[1];
    return { data: scores.slice(0, bound) };
  }
  if (table === 'data_source_health') return { data: sources };
  if (table === 'movers') return { data: roles };
  assert.equal(table, 'cached_insights');
  return { data: cache };
});
await edge.load('export-brief');
const brief = globalThis.fixtureHandler;
await edge.load('fwi-feed');
const feed = globalThis.fixtureHandler;
const mcp = await edge.load('mcp');

async function request(fn, format, method = 'GET') {
  const path = fn === brief ? 'export-brief' : 'fwi-feed';
  const response = await fn(new Request(origin + '/functions/v1/' + path + (format ? '?format=' + format : ''), {method}));
  const text = await response.text();
  return {
    code: response.status, headers: response.headers, text,
    value: response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null,
  };
}
const read = async fn => (await request(fn,'json')).value;
test.beforeEach(() => {
  edge.now = Date.parse(today + 'T09:10:00Z');
  scores = Array.from({length:31}, (_,i) => reading(addDays(today,-i),{shift:i===7 ? -2 : i ? -1 : 0}));
  const time = today + 'T05:15:00Z';
  sources = TRACKED.map(source => ({source, status:source === 'trial_trends' ? 'failed' : 'healthy',
    last_checked:time,last_success:time}));
  roles = structuredClone(register);
  cache = commentary();
  failed = null;
  edge.fetch = (url) => {
    const u = new URL(url);
    assert.equal(u.pathname, '/functions/v1/export-brief');
    return brief(new Request(u));
  };
});

test('the weekly reading, exact comparison, held vote and separate dated register agree', async () => {
  const v = await read(brief);
  assert.equal(v.overall,49);
  assert.deepEqual(v.band,{low:44,high:54});
  assert.equal(v.confidence,0.93);
  assert.equal(v.tracked_inputs,14);
  assert.equal(v.sources_healthy,13);
  assert.equal(v.previous_date,'2026-12-21');
  assert.deepEqual(v.delta,{overall:1,demand:2,supply:0,culture:0});
  assert.equal(v.week.compared_with,'2026-12-15');
  assert.deepEqual(v.week.delta,{overall:2,demand:4,supply:0,culture:0});
  assert.equal(v.movers[0].signal_type,'demand');
  assert.equal(v.movers[0].date,today);
  assert.deepEqual(v.insights,cache.insights_json);
  assert.equal(v.insights_until,cache.valid_until);
  assert.deepEqual(v.carried.map(x=>[x.source,x.as_of]),[['trial_trends','2026-12-20']]);
  assert.equal(v.freshness,'current');
  assert.match(v.citation,/49 .*44 to 54.*Stable.*22 December 2026.*93%/);
  assert.ok(v.citation.endsWith(v.url) && v.url.endsWith('?week=' + today));
  const md = await request(brief);
  assert.equal(md.code,200);
  assert.match(md.headers.get('content-disposition'),/FWI-Brief-2026-12-22\.md/);
  assert.ok(md.text.includes(v.citation));
  for (const t of ['2026-12-15','+2','2026-12-21','+1','Google Trends','2026-12-20','13/14','daily role average','18%','AI','Adzuna']) {
    assert.ok(md.text.includes(t),t);
  }
  assert.doesNotMatch(md.text,/20 (?:tracked )?inputs|Brave|Mediastack|this week.s movers|this week.*18%|anomaly guard/i);
});

test('a missing week is unknown even if nearby dates exist', async () => {
  scores.splice(7,1);
  const v = await read(brief);
  assert.equal(v.week.compared_with,null);
  assert.equal(v.week.delta.overall,null);
  assert.equal(v.delta.overall,1);
  assert.match((await request(brief)).text,/2026-12-15.*unavailable/i);
});
test('no fictitious trend on the first day, no comparison across a changed link', async () => {
  for (const rows of [[reading()], [reading(), reading('2026-12-15',{offset:-6})]]) {
    scores=rows;
    const v = await read(brief);
    assert.equal(v.previous_date,null);
    assert.equal(v.week.compared_with,null);
    for (const d of [v.delta,v.week.delta]) assert.deepEqual(d,{overall:null,demand:null,supply:null,culture:null});
    assert.doesNotMatch((await request(brief)).text,/0\.0|flat|unchanged|→/i);
  }
});
test('latest and previous observation are explicitly dated when the gap is several days', async () => {
  scores.splice(1,4);
  const v = await read(brief);
  assert.equal(v.previous_date,'2026-12-17');
  assert.equal(v.delta.overall,1);
  assert.match((await request(brief)).text,/2026-12-17/);
});
test('exclude unmeasured supply without altering other readings or creating zero supply', async () => {
  scores[0]=reading(today,{withoutSupply:true});
  const v = await read(brief);
  assert.equal(v.supply,null);
  assert.equal(v.delta.supply,null);
  assert.equal(v.week.delta.supply,null);
  assert.match((await request(brief)).text,/Supply.*unavailable/i);
  assert.match((await read(feed)).items[0].desc,/Supply unavailable/i);
  assert.deepEqual(v.insights,[]);
});
test('across the historical seam only the overall level is linked', async () => {
  const prev = {date:'2026-10-25',overall_score:41.5, demand_score:35, momentum_score:54,supply_score:30,confidence:0.59};
  scores=[reading('2026-11-01'),prev];
  const v=await read(brief);
  assert.equal(v.week.compared_with,prev.date);
  assert.deepEqual(v.week.delta,{overall:7.5,demand:null,supply:null,culture:null});
  scores=[prev];
  const legacy=await read(brief);
  assert.equal(legacy.overall,41.5);
  assert.equal(legacy.tracked_inputs,20);
  assert.equal(legacy.band,null);
  assert.equal(legacy.sources_healthy,null);
  assert.equal((await read(feed)).items[0].score,41.5);
  assert.doesNotMatch((await request(brief)).text,/band [0-9]|14 tracked inputs/);
});

for (const [name,mutate] of Object.entries({
  'old cache':()=>{cache.valid_until=today+'T09:00:00Z';},
  'changed roles':()=>{roles[0].change_pct=2;},
  'older register':()=>{roles[0].date='2026-12-21';},
  'correction at the same level':()=>{scores[0].metadata.votes[0].value+=0.1;},
  'revised comparison':()=>{scores[30]=reading('2026-11-22',{shift:1});},
  'unknown comparison':()=>{scores[30].metadata.band=null;},
  'interpretation outage':()=>{failed='cached_insights';},
  'register outage':()=>{failed='movers';},
})) {
  test('withhold unverified commentary • '+name,async()=>{
    mutate();
    const v=await read(brief);
    assert.equal(v.overall,49);
    assert.deepEqual(v.insights,[]);
    assert.equal(v.insights_until,null);
    assert.doesNotMatch((await request(brief)).text,/Check finance searches|will be generated|diagnostic/);
  });
}
test('do not forward internal or untrusted details to print or JSON',async()=>{
  scores[0].metadata.band.extra='private-code';
  scores[0].metadata.votes[9].note='private-code';
  roles[0].note='private-code';
  roles[0].created_by='private-code';
  cache.insights_json[0].title='A [link](https://example.com) <b>Title</b>';
  cache.insights_json[0].body='First\n# New heading\n![item](test)';
  for(const fn of [brief, feed]) for(const format of ['', 'json']){
    const {text}=await request(fn,format);
    assert.doesNotMatch(text,/private-code/);
    if(!format) assert.doesNotMatch(text,/\[link\]\(|<b>|\n# New heading|!\[item\]/);
  }
});
test('only timely receipts count, a failed source query is unknown',async()=>{
  sources[0].last_success='2026-12-21T04:20:00Z';
  sources.push({...sources[1]});
  assert.equal((await read(brief)).sources_healthy,11);
  failed='data_source_health';
  assert.equal((await read(brief)).sources_healthy,null);
  assert.doesNotMatch((await request(brief)).text,/0\/14|13\/14|diagnostic/);
});

for (const [name,mutate] of Object.entries({
  'missing band':()=>{scores[0].metadata.band=null;},
  'inconsistent coverage':()=>{scores[0].confidence=1;},
  'bad level':()=>{scores[0].demand_score=1000;},
  'synthetic':()=>{scores[0].metadata.synthetic=true;},
  'future':()=>{scores[0]=reading('2026-12-23');},
  'duplicate date':()=>{scores.splice(1,0,reading());},
  'score outage':()=>{failed='fwi_scores';},
})) {
  test('no invalid figure or fallback publication • '+name,async()=>{
    mutate();
    for(const fn of [brief, feed]) for(const format of ['', 'json']){
      const res=await request(fn,format);
      assert.equal(res.code,503);
      assert.equal(res.headers.get('cache-control'),'no-store');
      assert.doesNotMatch(res.text,/diagnostic|2026-12-21|44 to 54/);
    }
  });
}
test('empty, wrong methods and unsupported formats do not create a successful artifact',async()=>{
  scores=[];
  for(const fn of [brief, feed]){
    assert.equal((await request(fn)).code,404);
    assert.equal((await request(fn,'json','POST')).code,405);
    assert.equal((await request(fn,'')).headers.get('cache-control'),'no-store');
    assert.equal((await request(fn,'bad-format')).code,400);
    assert.ok((await request(fn,'','OPTIONS')).code<300);
  }
});
test('RSS and JSON show the exact day, honest inputs and coverage, without invented publication times',async()=>{
  scores[0].created_at=today+'T05:14:11.413+00:00';
  const {value,headers}=await request(feed,'json');
  assert.equal(value.freshness,'current');
  assert.equal(value.items.length,26);
  assert.ok(displaysReading(value.items[0].title, {meta:{asOf:today},score:{overall:49,band:{low:44,high:54}}}));
  assert.equal(value.items[0].url,'https://pulse.fractionl.ai/?week='+today);
  assert.equal(value.items[0].confidence,0.93);
  assert.match(value.items[0].desc,/93%.*Google Trends.*2026-12-20/);
  assert.match(headers.get('cache-control'),/max-age=300,/);
  const rss=await request(feed);
  assert.match(rss.text,/49 \(44 to 54\).*Stable.*2026-12-22/);
  assert.match(rss.text,/Tue, 22 Dec 2026 05:14:11 GMT/);
  assert.equal(rss.text.match(/<pubDate>/g)?.length,1);
  assert.doesNotMatch(rss.text,/20 tracked|all move|weekly market|Tue, 22 Dec 2026 12:00/i);
});
test('quarantine a corrupt older item and retain a measured zero',async()=>{
  scores[1].metadata.votes=[];
  scores[2]=reading('2026-12-20',{constant:9.5,carry:null});
  const v=await read(feed);
  assert.equal(v.withheld,1);
  assert.equal(v.items.length,25);
  assert.equal(v.items[1].score,0);
  assert.equal(v.items[1].band.low,0);
  assert.equal(v.items[1].title.includes('0 (0 to 0)'),true);
});
test('before cutoff cache at most until the date becomes overdue, after it label historical',async()=>{
  scores.shift();
  edge.now=Date.parse(today+'T08:59:58Z');
  assert.match((await request(feed)).headers.get('cache-control'),/max-age=2,/);
  edge.now+=2000;
  for(const fn of [brief,feed]){
    assert.equal((await read(fn)).freshness,'stale');
    const r=await request(fn);
    assert.equal(r.headers.get('cache-control'),'no-store');
    assert.match(r.text,/historical|overdue/i);
  }
  const v=await read(brief);
  assert.equal(v.sources_healthy,null);
  assert.deepEqual(v.insights,[]);
});
test('MCP returns the same verified brief and propagates a withheld reading',async()=>{
  const name='get_fwi_weekly_brief';
  const call=async format=>(await mcp('',{id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:{format}}})).body.result;
  for(const f of ['json','markdown']){
    const result=await call(f);
    assert.ok(!result.isError);
    assert.equal(result.content[0].text,(await request(brief,f)).text);
  }
  scores[0].overall_score=500;
  assert.equal((await call('json')).isError,true);
});

test('a commentary receipt expiring during transit cannot be reused by an agent', async () => {
  const rpc = format => mcp('',{id:1,jsonrpc:'2.0',method:'tools/call',
    params:{name:'get_fwi_weekly_brief',arguments:{format}}});
  const direct = await read(brief);
  assert.equal(direct.insights_generated_at,cache.generated_at);
  assert.equal(direct.votes_cast,10);
  const served = edge.fetch;
  for (const format of ['markdown', 'json']) {
    edge.now = Date.parse(cache.valid_until) - 10;
    edge.fetch = async url => {
      const verified = await served(url);
      edge.now += 20;
      return verified;
    };
    assert.equal((await rpc(format)).body.result.isError,true);
    edge.fetch = served;
    const next = (await rpc(format)).body.result;
    assert.ok(!next.isError);
    if (format === 'json') assert.deepEqual(JSON.parse(next.content[0].text).insights, []);
    else assert.doesNotMatch(next.content[0].text,/AI interpretation/);
  }
});
