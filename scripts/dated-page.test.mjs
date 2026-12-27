import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { datedPage } from '../api/reading.ts';
import { reading } from './fixtures/reading.mjs';

const base = 'https://pulse.fractionl.ai';
const settings = { VITE_SUPABASE_URL:'https://public.invalid', VITE_SUPABASE_ANON_KEY:'synthetic-public' };
const date = '2026-12-22';
const now = new Date(date + 'T12:00:00Z');
const request = (day=date, method='GET') => new Request(base + '/reading?week=' + day, {method});
const deliver = rows => async () => Response.json(rows);
const render = (rows, day=date) => datedPage(request(day), settings, deliver(rows), now);

test('only requests for a date take the temporary redirect before filesystem resolution', () => {
  const config=JSON.parse(readFileSync('vercel.json','utf8'));
  assert.deepEqual(config.redirects,[{
    source:'/',has:[{type:'query',key:'week'}],destination:'/reading',permanent:false,
  }]);
  assert.equal(config.rewrites.find(r=>r.source==='/reading').destination,'/api/reading');
  const header=config.headers.find(r=>r.source==='/dated-entry.js');
  assert.match(header.headers[0].value,/must-revalidate/);
});

test('one dated anonymous read, deferred app enhancement, no raw fields', async () => {
  const row=reading(date);
  row.metadata.diagnostics='A private diagnostic';
  const calls=[];
  const result=await datedPage(request(),settings,async (url,options)=>{
    calls.push({url,options});
    return Response.json([row]);
  },now);
  assert.equal(calls.length,1);
  const {url,options}=calls[0];
  assert.equal(url.origin,settings.VITE_SUPABASE_URL);
  assert.equal(url.pathname,'/rest/v1/fwi_scores');
  assert.equal(url.searchParams.get('date'),'eq.'+date);
  assert.equal(url.searchParams.get('limit'),'2');
  assert.deepEqual(options.headers,{apikey:settings.VITE_SUPABASE_ANON_KEY});
  assert.equal(options.cache,'no-store');
  assert.equal(options.redirect,'error');
  assert.ok(options.signal);
  assert.equal(result.status,200);
  const body=await result.text();
  assert.match(body,/<title>Fractional Working Index on 2026-12-22 · 49 \(44 to 54\), Stable/);
  assert.match(body,/Google Trends via DataForSEO used the observation from 2026-12-20/);
  assert.match(body,/Data coverage 93%\. https:\/\/pulse\.fractionl\.ai\/\?week=2026-12-22/);
  assert.match(body,/src="\/dated-entry\.js"/);
  assert.match(body,/<p class="citation">[^<]*as of <span class="day">22 December 2026\.<\/span> Data coverage/);
  assert.doesNotMatch(body,/A private diagnostic|synthetic-public|trial_trends|public\.invalid/);
  assert.match(result.headers.get('content-type'),/^text\/html/);
  assert.equal(result.headers.get('cache-control'),'no-store');
});
test('missing, invalid, repeated and future pins never reach the data store',async()=>{
  let reads=0;
  for(const search of ['','?week','?week='+date+'&week='+date,'?week=2026-12-23','?week=2026-02-29','?week=wrong-date']){
    const res=await datedPage(new Request(base+'/reading'+search),settings,async()=>{reads++},now);
    assert.equal(res.status,400);
    assert.doesNotMatch(await res.text(),/dated-entry|wrong-date|Data coverage/);
  }
  assert.equal(reads,0);
});
for(const [name,rows,status=503] of [
  ['missing',[],404],['not an array',{}],['duplicate',[reading(),reading()]],
  ['adjacent only',[reading('2026-12-21')]],['no vote receipt',[{...reading(),metadata:{}}]],
  ['wrong overall',[{...reading(),overall_score:500}]],['wrong coverage',[{...reading(),confidence:1}]],
  ['flagged',[{...reading(),simulated:true}]],
]){
  test('dated preview withholds a number when the observation is '+name,async()=>{
    const result=await render(rows);
    const body=await result.text();
    assert.equal(result.status,status);
    assert.match(body,/No other day has been substituted/);
    assert.doesNotMatch(body,/Data coverage|2026-12-21|classified|2026-12-20/);
  });
}
test('a genuine zero and a correction are distinct readings, even within one UTC day', async()=>{
  const original=await render([reading(date,{constant:9.5})]);
  const revised=await render([reading(date,{shift:2})]);
  assert.match(await original.text(),/on 2026-12-22 · 0 \(0 to 0\), Contracting/);
  assert.match(await revised.text(),/on 2026-12-22 · 51 /);
  assert.equal(revised.headers.get('cache-control'),'no-store');
});
test('disclose restated simulated supply three times and never invent a band',async()=>{
  const old={
    date:'2026-03-10',overall_score:47.6,demand_score:55,supply_score:34,confidence:0.69,
    momentum_score:null,metadata:{data_quality:{supply:'simulated_estimate',culture:'unmeasured'}},
  };
  const res=await render([old],old.date);
  assert.equal(res.status,200);
  const page=await res.text();
  assert.equal(page.toLowerCase().split('simulated supply').length,4);
  assert.match(page,/Historical reading.*47\.6.*10 March 2026.*week=2026-03-10/);
  assert.doesNotMatch(page,/Band \d|band \d/);
});
for(const issue of ['timeout','parse','unavailable','misconfigured','wrong protocol']){
  test('archive '+issue+' is unavailable and never uses the service role',async()=>{
    const config={...settings,SUPABASE_SERVICE_ROLE_KEY:'not-an-option'};
    if(issue==='misconfigured') delete config.VITE_SUPABASE_ANON_KEY;
    if(issue==='wrong protocol') config.VITE_SUPABASE_URL='http://fake.invalid';
    let count=0;
    const res=await datedPage(request(),config,async()=>{
      count++;
      if(issue==='timeout') throw new Error('Upstream failure');
      return new Response('Internal message',{status:issue==='parse'?200:503});
    },now);
    assert.equal(res.status,503);
    assert.equal(count,['misconfigured','wrong protocol'].includes(issue)?0:1);
    assert.doesNotMatch(await res.text(),/Internal message|Upstream failure|not-an-option/);
  });
}
test('only GET and HEAD are accepted, and a HEAD response has no body', async()=>{
  const post=await datedPage(request(date,'POST'),settings,deliver([reading()]),now);
  assert.equal(post.status,405);
  const head=await datedPage(request(date,'HEAD'),settings,deliver([reading()]),now);
  assert.equal(head.status,200);
  assert.equal(await head.text(),'');
});

test('a hosted date can use the publishable key without an anonymous JWT', async () => {
  const config = { VITE_SUPABASE_URL: settings.VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY: 'synthetic-public' };
  const result = await datedPage(request(), config, async (_, options) => {
    assert.deepEqual(options.headers, { apikey: config.VITE_SUPABASE_PUBLISHABLE_KEY });
    return Response.json([reading(date)]);
  }, now);
  assert.equal(result.status, 200);
});
