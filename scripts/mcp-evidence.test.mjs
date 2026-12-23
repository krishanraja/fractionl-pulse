// No auth, code execution, external providers or live tool calls. Exercise
// real public handlers at a fixed clock and corrupt individual responses.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { reading } from './fixtures/reading.mjs';
import { mcpRequest } from './mcp-request.mjs';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';

const index = 'get_fractional_working_index', brief = 'get_fwi_weekly_brief';
const radar = 'get_content_radar', news = 'get_content_brief';
const cases = [
  [index,{}], [index,{months:2}], [brief,{format:'json'}], [brief,{}],
  [radar,{}], [news,{format:'json'}], [news,{}],
];
let scores, editorial, calls, mutate, receipts;
const edge = edgeFixture(({ table, op, filters }) => {
  assert.equal(op, 'read');
  if (table === 'content_briefs') return { data:editorial };
  if (table === 'cached_insights') return { data:null };
  if (['movers','data_source_health'].includes(table)) return { data:[] };
  assert.equal(table, 'fwi_scores');
  let data = scores;
  let count;
  for (const [action, key, value] of filters) {
    if (action === 'eq') data = data.filter(s => s[key] === value);
    if (action === 'gte') data = data.filter(s => s[key] >= value);
    if (action === 'lte') data = data.filter(s => s[key] <= value);
    if (action === 'order' && value.ascending) data = data.slice().reverse();
    if (action === 'limit') data = data.slice(0,key);
    if (action === 'maybeSingle') data = data[0] ?? null;
    if (action === 'range') { count = data.length; data = data.slice(key,value+1); }
  }
  return { data, count };
});
const handlers = new Map();
for (const name of ['fwi-api','export-brief','content-api','mcp']) {
  await edge.load(name);
  handlers.set(name, globalThis.fixtureHandler);
}
const client = (name, args = {}) => new Request(origin+'/functions/v1/mcp', mcpRequest(1,'tools/call',{name, arguments:args}));
const server = handlers.get('mcp');
async function call(name,args) {
  const r = await server(client(name,args));
  assert.equal(r.status,200);
  const {result} = await r.json();
  assert.ok(result?.content?.[0]?.type === 'text');
  return result;
}
async function refused([name,args]) {
  const before = calls.length;
  const answer = await call(name,args);
  assert.equal(answer.isError,true,name);
  assert.doesNotMatch(JSON.stringify(answer),/diagnostic-marker|[<]html|fixture detail|private-test/);
  assert.equal(calls.length,before + 1);
}
function patch(edit) {
  mutate = async response => {
    const body = await response.json();
    edit(body);
    return Response.json(body);
  };
}
test.beforeEach(() => {
  edge.now = Date.parse(today+'T12:00:00Z');
  scores = [reading(),reading(addDays(today,-7)),reading(addDays(today,-30))];
  const week = '2026-12-21';
  editorial = {
    week_start:week, confidence:0.8, generated_at:week+'T08:00:00Z', valid_until:'2026-12-28T08:00:00Z',
    brief_json:{
      week_start:week, rising_topics:[{label:'Sample topic',slug:'sample-topic',radar_score:53,velocity:0.3,
        is_breakout:false,summary:'Sample summary',sources:['newsapi'],why:['A sample item']}],
      priority_angles:[], breakout_questions:[], saturated:[], stats:{confidence:0.8},
    },
    brief_md:'# Fractional Content Radar: week of '+week+'\n\n## Rising topics\n1. Sample topic\n\n## Breakout questions\n\n## Priority angles\n\n## Skip (saturated)\n- (nothing flagged)',
  };
  calls = [];
  receipts = [];
  mutate = r => r;
  edge.fetch = async (input, init) => {
    const req = new Request(input,init);
    const url = new URL(req.url);
    calls.push(req);
    const name = url.pathname.split('/')[3];
    const response = await handlers.get(name)(req);
    receipts.push(await response.clone().text());
    return mutate(response);
  };
});

// Agent clients receive the same Markdown as the direct brief. The
// adapter fetches the structured source once, so compare with the actual
// Markdown handler independently instead of treating raw JSON as prose.
async function expected(name, args) {
  if (name !== brief || args.format === 'json') return receipts.at(-1);
  assert.equal(new URL(calls.at(-1).url).searchParams.get('format'), 'json');
  const direct = await handlers.get('export-brief')(new Request(origin+'/functions/v1/export-brief'));
  assert.equal(direct.status,200);
  return direct.text();
}

test('one anonymous GET per call with exact responses in all seven public formats', async () => {
  for (const [name,args] of cases) {
    const result = await call(name,args);
    assert.ok(!result.isError,name);
    assert.equal(result.content[0].text,await expected(name,args));
  }
  assert.equal(calls.length,cases.length);
  assert.ok(calls.every(req => req.method==='GET' && req.redirect==='error' &&
    !req.headers.has('Authorization') && !req.headers.has('x-api-key') && !req.headers.has('apikey')));
});

for(const [label, fault] of [
  ['empty', () => new Response(null,{status:204})],
  ['HTML', () => new Response('<html>diagnostic-marker</html>',{headers:{'content-type':'text/html'}})],
  ['malformed JSON', () => new Response('{"internal":"diagnostic-marker"',{headers:{'content-type':'application/json'}})],
  ['error object', () => Response.json({error:'diagnostic-marker'})],
  ['upstream error', () => Response.json({error:'diagnostic-marker'},{status:503})],
  ['oversized body', () => Response.json({detail:'private-test'+'x'.repeat(1024*1024)})],
  ['network failure', () => { throw Error('fixture detail'); }],
]) test('no document or diagnostics escape on ' + label, async () => {
  mutate = fault;
  for (const route of cases) await refused(route);
});

test('unsupported levels, comparison dates and citations are refused even on 200',async()=>{
  for (const edit of [
    d => { d.score.overall++; }, d => { d.meta.fullCitation = 'wrong'; },
    d => { d.meta.asOf = '2027-01-01'; }, d => { d.meta.dataCompleteness = 1; },
    d => { d.contributors.pop(); }, d => { d.score.delta30dComparedWith = addDays(today,-29); },
    d => { d.score.label = 'Growing'; }, d => { d.meta.freshness = 'stale'; },
  ]) { patch(edit); await refused(cases[0]); }
});

test('unordered, truncated, inconsistent or out-of-range market histories are withheld',async()=>{
  for (const edit of [
    d => d.history.reverse(), d => d.history.pop(), d => { d.meta.period = '1 months'; },
    d => { d.meta.from = '2025-11-24'; }, d => { d.history[1].band = null; },
    d => { d.history[1].confidence = -1; }, d => { d.history[1].dataQuality.supply = 'simulated_estimate'; },
    d => { d.history[0] = d.history[1]; },
  ]) { patch(edit); await refused(cases[1]); }
});

test('a broken weekly reference, supply or quote is unavailable in either format',async()=>{
  for (const edit of [
    d => { d.week.compared_with = addDays(today,-6); }, d => { d.overall++; },
    d => { d.supply = -1; }, d => { d.band = null; },
    d => { d.citation = 'diagnostic-marker'; }, d => { d.url = 'https://example.invalid'; },
    d => { d.sources_healthy = 20; }, d => { d.insights = [{title:'outdated'}]; },
    d => { d.carried[0].as_of = today; }, d => { d.carried[0].name = 'Diagnostic'; },
    d => { d.tracked_inputs = 20; }, d => { d.votes_cast = -1; },
    d => { d.insights_generated_at = today + 'T15:00:00Z'; },
  ]) {
    patch(edit);
    for (const route of [cases[2],cases[3]]) await refused(route);
  }
  mutate = () => new Response('# Fractional Working Index · Weekly brief\n\ndiagnostic-marker',{
    headers:{'content-type':'text/markdown'},
  });
  await refused(cases[3]);
});

test('the same stale date and caveats survive, missing supply stays null and sparse history stays sparse', async()=>{
  edge.now += 8*86400000;
  scores = [reading(today,{withoutSupply:true})];
  for (const [name,args] of cases) {
    const answer = await call(name,args);
    assert.ok(!answer.isError,name);
    const text = answer.content[0].text;
    assert.equal(text,await expected(name,args));
    if (name === index && args.months) assert.equal(JSON.parse(text).history.length,1);
    else assert.match(text,/stale|historical|overdue/i);
    if (name === index && !args.months) assert.equal(JSON.parse(text).score.components.supply.score,null);
  }
});

test('mismatched radar weeks and false freshness cannot pass as editorial advice',async()=>{
  for(const entry of [cases[4],cases[5]]) {
    for (const edit of [
      d => { (d.meta ?? d).as_of='2030-01-01'; },
      d => { (d.meta ?? d).freshness='stale'; },
      d => { d.rising_topics=[]; },
    ]) { patch(edit); await refused(entry); }
  }
  mutate = async response => new Response('diagnostic-marker',{headers:response.headers});
  await refused(cases[6]);
});
test('a current reading that crosses 09:00 UTC in transit must be fetched again before quoting',async()=>{
  edge.now = Date.parse('2026-12-23T08:59:59.900Z');
  mutate = response => { edge.now += 120; return response; };
  await refused(cases[0]);
});
test('an oversized request is rejected before forwarding',async()=>{
  const req=client(index,{padding:'X'.repeat(128*1024)});
  const r=await server(req);
  assert.equal(r.status,413);
  assert.equal(calls.length,0);
});

test('a reply is bounded even without Content-Length and over-limit streams are cancelled',async()=>{
  let cancelled = false;
  mutate = () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(32*1024)); },
    cancel() { cancelled = true; },
  }),{headers:{'content-type':'application/json'}});
  await refused(cases[0]);
  assert.equal(cancelled,true);
});

test('valid multibyte characters may cross chunks but invalid byte sequences are not repaired silently',async()=>{
  for (const valid of [true,false]) {
    mutate=async response=>{
      const text=await response.text();
      const bytes=new TextEncoder().encode(text);
      const at=bytes.findIndex(b=>b>127);
      assert.ok(at>0);
      if(!valid)bytes[at]=0xff;
      return new Response(new ReadableStream({start(controller){
        controller.enqueue(bytes.slice(0,at+1));
        controller.enqueue(bytes.slice(at+1));
        controller.close();
      }}),{headers:response.headers});
    };
    if (valid) assert.equal((await call(index)).content[0].text,receipts.at(-1));
    else await refused(cases[0]);
  }
});

test('the documented anonymous client example returns the verified current citation', async () => {
  const docs = readFileSync(new URL('../docs/MCP_TOOL.md',import.meta.url),'utf8');
  const [request,body] = docs.split('```http\n')[1].split('\n```')[0].split('\n\n');
  const [line,...fields] = request.split('\n');
  assert.equal(line,'POST /functions/v1/mcp HTTP/1.1');
  const headers = new Headers(fields.map(field => field.split(': ')));
  assert.equal(headers.get('host'),'dtlcprcpvdomrehbejhw.supabase.co');
  assert.ok(!headers.has('authorization') && !headers.has('apikey'));
  const reply = await server(new Request(origin+'/functions/v1/mcp',{method:'POST',headers,body}));
  assert.equal(reply.status,200);
  const rpc = await reply.json();
  assert.equal(rpc.id,JSON.parse(body).id);
  assert.equal(rpc.result.isError,undefined);
  const reading = JSON.parse(rpc.result.content[0].text);
  assert.equal(reading.meta.asOf,today);
  assert.ok(reading.meta.fullCitation.endsWith('?week='+today));
  assert.equal(calls.length,1);
});
