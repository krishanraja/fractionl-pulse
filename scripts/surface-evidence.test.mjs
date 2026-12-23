import { test } from 'node:test';
import assert from 'node:assert/strict';
import { archivedPage, citationIssues, homepageReading, validationStatement } from './surface-evidence.mjs';
import { datedPage } from '../api/reading.ts';
import { reading } from './fixtures/reading.mjs';

const day = '2026-12-22';
const now = new Date(day + 'T12:30Z');
const base = 'https://pulse.fractionl.ai';
const link = base + '/?week=' + day;
const canonical = base + '/reading?week=' + day;
const live = reading(day);
const current = {
  meta:{ asOf:day, dataCompleteness:live.confidence,
    citation:'Fractional Working Index (FWI), Pulse by Fractionl: 49 (44 to 54) on 22 December 2026. '+link },
  score:{ overall:live.overall_score, band:live.metadata.band },
};
const html = await (await datedPage(new Request(canonical),{
  VITE_SUPABASE_URL:'https://local.invalid', VITE_SUPABASE_ANON_KEY:'synthetic',
},async()=>Response.json([live]),now)).text();
const doc = body => new Response(body,{headers:{'content-type':'text/html'}});
const redirect = dest => new Response(null,{status:307,headers:{Location:dest}});
const heading = '<title>Fractional Working Index: 49 (44 to 54), Stable, reading of '+day+'</title>';
const headline = '<h1>Fractional Working Index (FWI)</h1>';
const date = '<p>Reading of <time datetime="2026-12-22">2026-12-22</time></p>';
const line = '<strong>49 (44 to 54) / 100 (Stable)</strong>';
const home = heading + '<noscript><main>'+headline+date+'<p>'+line+'</p></main></noscript>';

test('the same visible date, level, band and label are required before hydration', () => {
  assert.equal(homepageReading(home,current),true);
  assert.equal(homepageReading(heading+'<main>'+headline+'<p>'+line+', up 1 point, as of '+day+'.</p></main>',current),true);
  for (const bad of [
    home.replace(headline,'<h1>FWI 7 (4 to 10)</h1>'), home.replace(line,line.replace('Stable','Growing')),
    home.replace(line,line.replace('49','9')),home.replace(line,line.replace('54','59')),
    home.replace(date,date.replace(day,'2026-11-11')), home.replace(date,date.replaceAll(day,'2026-11-11')),
    home.replace(date,''), heading,home+headline,home+heading,'<!--'+home+'-->','<script>'+home+'</script>',
  ]) assert.equal(homepageReading(bad,current),false,bad.slice(0,60));
});

test('a dated page must agree beyond its title', () => {
  assert.equal(archivedPage(html,current,now),true);
  const alterations = [
    ['<strong>49</strong>','<strong>59</strong>'], ['49</strong> Stable','49</strong> Growing'],
    ['Band 44 to 54.','Band 42 to 54.'], ['Data coverage 93%.','Data coverage 100%.'],
    ['datetime="2026-12-22"','datetime="2026-12-21"'], ['>2026-12-22</time>','>2026-12-21</time>'],
    ['49 (band 44 to 54)','49 (band 44 to 55)'], [canonical,base+'/'], [link,base],
    ['<h1>Fractional Working Index</h1>','<h1>FWI 99</h1>'],
  ];
  for (const [from,to] of alterations) {
    assert.ok(html.includes(from),from);
    assert.equal(archivedPage(html.replace(from,to),current,now),false,from);
  }
  assert.equal(archivedPage(home,current,now),false);
});

test('only the public query and its own one-hop canonical destination can be requested', async t => {
  t.mock.timers.enable({apis:['Date'],now:now.getTime()});
  for (const [name, first, next, attempts, accepted] of [
    ['direct',doc(html),null,1,true],
    ['relative',redirect('/reading?week='+day),doc(html),2,true],
    ['absolute',redirect(canonical),doc(html),2,true],
    ['other origin',redirect('https://other.invalid/reading?week='+day),null,1,false],
    ['wrong date',redirect('/reading?week=2026-12-21'),null,1,false],
    ['another hop',redirect(canonical),redirect(canonical),2,false],
    ['homepage',redirect('/'),null,1,false],
    ['fallback',doc(home),null,1,false],
    ['plain text',new Response(html),null,1,false],
    ['unavailable',new Response('',{status:503}),null,1,false],
    ['offline',null,null,1,false],
  ]) {
    const calls=[];
    const issues=await citationIssues(current,current,async(url,opts)=>{
      calls.push([url,opts]);
      if(!first) throw new Error('offline');
      return calls.length===1?first:next;
    });
    assert.equal(issues.length===0,accepted,name);
    assert.deepEqual(calls.map(([url])=>url),[link,canonical].slice(0,attempts),name);
    for (const [,opts] of calls) {
      assert.equal(opts.headers,undefined);
      assert.equal(opts.redirect,'manual');
      assert.equal(opts.cache,'no-store');
      assert.ok(opts.signal);
    }
  }
  const seen=[];
  const changed={ ...current,meta:{...current.meta,citation:current.meta.citation.replace(base,'https://other.invalid')} };
  assert.ok((await citationIssues(changed,changed,async url=>{seen.push(url);return doc(html);})).length);
  assert.deepEqual(seen,[link]);
});

const study = '<h2 id="validation">Validation</h2><p>As of 23 October 2026</p>'+
  '<table><tr><th>Test</th><th>Result</th><th>n</th><th>95% CI</th></tr>'+
  '<tr><td>FWI vs Census high-propensity business applications</td><td>r = -0.04</td><td>18 weeks</td><td>-0.50 to 0.43</td></tr></table>';

test('only a dated comparison with an internally consistent sample and interval counts', () => {
  assert.deepEqual(validationStatement(study,now),{dated:'23 October 2026',r:-0.04,n:18,low:-0.5,high:0.43});
  for(const [from,to] of [
    ['95% CI',''],['95% CI','comment'],['-0.50 to 0.43',''],['0.43','-0.14'],['-0.50','-1.1'],
    ['23 October','31 February'],['2026','2027'],['r = -0.04','r = 0.49'],['r = -0.04',''],
    ['18 weeks','0 weeks'],['Census','internal'],['validation','another'],
    ['18 weeks','</td></tr><tr><td>Other</td><td></td><td>18 weeks'],
  ]) assert.equal(validationStatement(study.replace(from,to),now),null,from+' to '+to);
  assert.equal(validationStatement(study+study,now),null);
  assert.equal(validationStatement(study.replace('95% CI','')+'<h2>Other</h2>95% CI -0.5 to 0.43',now),null);
});

for (const attribute of [
  'hidden', 'HIDDEN="false"', 'hidden="until-found"', 'aria-hidden=true', 'inert',
  'style="color: blue; display: none !important;"', "STYLE='visibility:hidden'",
  'style="opacity: 0.0;"', 'style="content-visibility: hidden"',
]) {
  test(`evidence cannot hide behind ${attribute}`, () => {
    const hide = value => value.replace('<main', `<main ${attribute}`);
    assert.equal(homepageReading(hide(home),current), false);
    assert.equal(archivedPage(hide(html),current,now), false);
    assert.equal(homepageReading(home.replace('<strong>', `<strong ${attribute}>`), current), false);
    assert.equal(archivedPage(html.replace('<strong>', `<strong ${attribute}>`),current,now), false);
    assert.equal(archivedPage(html.replace('<div id="root">', `<div ${attribute} id="root">`),current,now), false);
    assert.equal(validationStatement(`<div ${attribute}><div>Notes</div>${study}</div>`,now), null);
  });
}

test('hidden decoration can coexist with a visible reading inside a single main landmark', () => {
  const decoration = '<div hidden><div>Extra</div><h1>Dummy</h1></div>';
  assert.ok(homepageReading(home.replace('<main>','<main title="is hidden in a quote">'+decoration),current));
  assert.ok(archivedPage(html.replace('<h1>',decoration+'<h1>'),current,now));
  for (const broken of [html+'<main></main>',html.replace('<main','<section'),html.replace('<main','<details><main')]) {
    assert.equal(archivedPage(broken,current,now),false);
  }
  assert.equal(homepageReading(home.replace('<main>', '<div hidden><main>'),current),false);
});

test('the comparison identifies a held-out official series, even when the correlation is inconclusive', () => {
  const comparison = name => study.replace('Census high-propensity business applications', name);
  for (const name of ['Census weekly business applications', 'FRED initial jobless claims', 'FRED ICSA',
    'BLS JOLTS openings in professional and business services', 'SEC 8-K interim appointments']) {
    assert.equal(validationStatement(comparison(name),now)?.r, -0.04, name);
  }
  for (const name of ['Census','BLS','FRED','JOLTS','BFS','SEC Form D filings',
    'BLS incorporated self-employment', 'Census business applications',
    'Census NAICS 54 monthly applications used in the score (in-sample)',
    'initial jobless claims, test pending. FWI vs NewsAPI',
    'initial jobless claims, test pending. NewsAPI',
    'initial jobless claims vs NewsAPI',
    'NewsAPI vs initial jobless claims',
    'initial jobless claims in sample', 'FRED ICSA used in the index']) {
    assert.equal(validationStatement(comparison(name),now), null, name);
  }
});
