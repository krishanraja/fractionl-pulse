// Synthetic evidence only. Both CLIs run from a disposable directory. The
// real ledger is never opened, even if the writer changes its I/O methods.
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import {
  V2_SOURCES,
  addDays,
  compositeFromVotes,
  coverageFor,
  votesFor,
  band,
  officialScore,
  yoy,
} from '../../supabase/functions/_shared/fwi-method.ts';
import { monthlyRecord } from '../../supabase/functions/_shared/monthly-record.ts';
import { RELEASE_DAY, parseBlsApi, parseCensusBfs } from '../../supabase/functions/_shared/official-supply.ts';
import { label } from '../../supabase/functions/_shared/calculation.ts';
import { datedDocument } from './dated-document.mjs';
import { sources } from './providers.mjs';
const emit = (details) => process.stdout.write(JSON.stringify(details) + '\n');
const target = '2026-12-22',
  prior = addDays(target, -1);
const clock = { now: Date.parse(target + 'T09:20:00Z') };
const NativeDate = Date;
globalThis.Date = class extends NativeDate {
  constructor(...args) {
    super(...(args.length ? args : [clock.now]));
  }
  static now() {
    return clock.now;
  }
};
const dir = fs.mkdtempSync(join(tmpdir(), 'pulse-publication-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const fromRepo = path => new URL('../../' + path, import.meta.url);
for (const folder of ['scripts', 'docs', 'src/lib', 'supabase/functions/_shared', 'supabase/functions/ingest-signals']) {
  fs.mkdirSync(join(dir, folder), { recursive: true });
}
const copy = path => fs.copyFileSync(fromRepo(path), join(dir, path));
for (const file of fs.readdirSync(fromRepo('supabase/functions/_shared/'))) {
  if (file.endsWith('.ts') && !file.endsWith('.test.ts')) copy('supabase/functions/_shared/' + file);
}
for (const script of ['citability', 'citability-log', 'observations', 'official-evidence', 'public-rows',
  'publication-day', 'publication-check', 'publication-evidence', 'reading-evidence', 'streak-window',
  'surface-evidence', 'mcp-request']) copy('scripts/' + script + '.mjs');
copy('supabase/functions/ingest-signals/index.ts');
copy('docs/NORTH_STAR.md');
fs.writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
fs.writeFileSync(join(dir, 'src/lib/supabase.ts'), "const DEFAULT_SUPABASE_URL='https://synthetic.invalid'; // eyJfixture");
const cli = script => pathToFileURL(join(dir, 'scripts', script + '.mjs')).href;
const scorer = cli('citability');
const publication = cli('publication-check');
const ledger = join(dir, 'docs/citability-log.jsonl');
const log = () => fs.readFileSync(ledger, 'utf8');
const base = JSON.stringify({
  date: '2026-12-20', as_of: '2026-12-20', reading: '49 (44 to 54)', score: 9.5,
  points: { 1:1, 2:0.5, 3:1, 4:1, 5:1, 6:1, 7:1, 8:1, 9:1, 10:1 }, gaps: ['2: sample gap'],
}) + '\n';
process.argv = [process.execPath, 'fixture', '--record', '--json'];
const feed = sources(clock, null, [], () => {});
const census = await (await feed('https://www.census.gov/')).text();
const censusRows = parseCensusBfs(census);
const bls = await (
  await feed('https://api.bls.gov/', { body: JSON.stringify({ seriesid: ['LNU02048984'] }) })
).json();
const blsRows = yoy(parseBlsApi(bls));
const method = {
  id: 'fwi-v2-2026-10-26',
  effective: '2026-10-26',
  link_offset: -9.5,
  link_window: { n: 28, first: '2026-09-28', last: '2026-10-25' },
};
const official = ['census_bfs_pbs', 'bls_incorporated'];
const dates = Array.from({ length: 62 }, (_, i) => addDays(target, i - 61));
let result;
console.log = (msg) => {
  result = JSON.parse(msg);
};
process.exit = (code) => {
  throw Object.assign(new Error('exit'), { code });
};
globalThis.setTimeout = (fn) => queueMicrotask(fn);
for (const scenario of [
  'clean',
  'late-bad-due',
  'late-clean-due',
  'late-newer-gap',
  'late-duplicate',
  'late-corrupt',
  'late-no-votes',
  'pillars',
  'wrong-weight',
  'same-day-raw',
  'official-same-vote-wrong-period',
  'official-stored-conflict',
  'official-record-conflict',
  'official-revised',
  'official-saved',
  'official-saved-damaged',
  'official-missing',
  'official-duplicate',
  'older-wrong-method',
  'citation-unavailable',
  'citation-fallback',
  'legacy-citation',
  'late-citation-missing',
  'headline-conflict',
  'validation-incomplete',
  'method-hidden',
  'method-weight',
  'method-limit',
  'corrections-target',
  'corrections-api',
  'owner-footer-only',
  'seam-contradiction',
  'seam-hidden',
  'seam-date',
  'late-gap',
  'census-outage',
  'census-transient',
  'late-new-data',
  'legacy-monthly',
  'legacy-monthly-wrong-period',
  'legacy-monthly-wrong-raw',
  'legacy-monthly-no-period',
  'carry-clean',
  'carry-repaired',
  'carry-conflict',
  'carry-missing',
  'late-carry-missing',
]) {
  const attempts = { census: 0, bls: 0 };
  fs.writeFileSync(ledger, base);
  const early = scenario.startsWith('late');
  clock.now = Date.parse(target + (early ? 'T08:30:00Z' : 'T09:20:00Z'));
  const rows = dates.flatMap((date, i) =>
    Object.keys(V2_SOURCES).map((source, j) => {
      const series = source === official[0] ? censusRows : blsRows;
      if (official.includes(source)) {
        const { value, period, score } = officialScore(series,date,RELEASE_DAY[source]);
        const raw = source === 'bls_incorporated' ? Math.round(value * 100) / 100 : value;
        return { source, date, category:'value', raw_value:raw, period, normalized_value:score };
      }
      const value = [47, 62, 56, 40, 54, 76, 64, 57, 44, 55][j] + (i % 2) + (date === target && j < 3 ? 15 : 0);
      return { source, date, category: source === 'serpapi_jobs' ? 'aggregate' : 'value', raw_value: 20, normalized_value: value };
    }),
  );
  if (['late-bad-due', 'late-clean-due'].includes(scenario)) {
    const drop = scenario === 'late-bad-due' ? prior : target;
    for (let i = rows.length - 1; i >= 0; i--)
      if (rows[i].source === 'census_bfs_pbs' && rows[i].date === drop) rows.splice(i, 1);
  }
  if (scenario.startsWith('legacy-monthly'))
    rows.splice(rows.findIndex(r => r.date === target && r.source === 'census_bfs_pbs'), 1);
  if (scenario.startsWith('carry-'))
    rows.splice(rows.findIndex(r => r.date === target && r.source === 'newsapi'), 1);
  if (scenario === 'late-new-data' || scenario === 'late-carry-missing')
    rows.splice(
      rows.findIndex((r) => r.date === prior && r.source === 'newsapi'),
      1,
    );
  const measured = rows.find(r=>r.source==='census_bfs_pbs' && r.date===target);
  const earlier = rows.find(r => r.date === prior && r.source === 'census_bfs_pbs');
  if (scenario==='legacy-monthly-wrong-period') earlier.period='2026-01';
  if (scenario==='legacy-monthly-no-period') delete earlier.period;
  if (scenario==='legacy-monthly-wrong-raw') earlier.raw_value+=2;
  if (scenario==='official-record-conflict') measured.normalized_value=5;
  const publish = (date) => {
    const voters = votesFor(date, rows);
    const { raw, pillars, weights } = compositeFromVotes(voters);
    return {
      date,
      overall: Math.round(raw - 9.5),
      band: band(voters, -9.5, date),
      method: method.id,
      demand: Math.round(pillars.demand),
      supply: Math.round(pillars.supply),
      culture: Math.round(pillars.culture),
      confidence: coverageFor([
        ...voters.filter(v => !v.carried).map(v => v.source), 'bls', 'fred', 'census_acs', 'openalex',
      ]),
      dataQuality: { carried_votes: voters.filter((v) => v.carried).map((v) => v.source) },
      weights,
      contributors: voters.map((v) => ({ ...v, name: v.source })),
    };
  };
  const releases = dates.slice(-32).map(publish),
    today = releases.at(-1),
    yesterday = releases.at(-2);
  const snapshots = structuredClone(releases.slice(-2));
  if (scenario === 'late-new-data')
    rows.push({ source: 'newsapi', date: prior, category: 'aggregate', raw_value: 5, normalized_value: 5 });
  if (scenario === 'carry-repaired')
    rows.push({ source: 'newsapi', date: target, category: 'value', raw_value: 5, normalized_value: 5 });
  if (scenario === 'carry-conflict')
    rows.find(r => r.date === prior && r.source === 'newsapi').normalized_value = 1;
  if (scenario === 'carry-missing' || scenario === 'late-carry-missing') {
    const asOf = scenario === 'carry-missing' ? prior : addDays(prior, -1);
    rows.splice(rows.findIndex(r => r.date === asOf && r.source === 'newsapi'), 1);
  }
  if (scenario === 'pillars') today.demand = 99;
  if (scenario === 'wrong-weight') today.weights.demand = 0.3;
  if (scenario === 'same-day-raw')
    rows.find((r) => r.date === target && r.source === 'adzuna').normalized_value = 5;
  if (scenario==='official-same-vote-wrong-period') measured.period='2026-10';
  if (scenario==='official-stored-conflict') measured.normalized_value=5;
  if (scenario==='official-revised') measured.raw_value+=1;
  if (scenario.startsWith('official-saved')) {
    measured.official_record = monthlyRecord('census_bfs_pbs', censusRows, target).record;
    if (scenario.endsWith('damaged')) measured.official_record.levels.at(-1)[1] += 100;
  }
  if (scenario==='official-missing') rows.splice(rows.indexOf(measured),1);
  if (scenario==='official-duplicate') rows.push({...measured});
  const { overall, band: b, contributors } = today;
  const display = overall + ' (' + b.low + ' to ' + b.high + ')';
  const components = Object.fromEntries(
    ['demand', 'supply', 'culture'].map((p) => [p, { score: today[p], weight: today.weights[p] }]),
  );
  const current = {
    meta: {
      asOf: target,
      method,
      owner: { name: scenario === 'corrections-api' ? 'Unknown' : 'Krish Raja', corrections: 'hello@krishraja.com' },
      dataCompleteness: today.confidence,
      validation: { status: 'not validated' },
      citation:
        'Fractional Working Index (FWI), Pulse by Fractionl: ' +
        display +
        ' on 22 December 2026. https://pulse.fractionl.ai' + (scenario === 'legacy-citation' ? '' : '/?week=' + target),
    },
    score: { overall, band: b, label: label(overall), display, components },
    contributors,
  };
  const history = releases
    .filter((r) => scenario !== 'late-gap' || r.date !== prior)
    .map(({ contributors, weights, ...r }) => r);
  if (scenario==='older-wrong-method') history.at(-4).method='fwi-v1';
  if (scenario === 'late-duplicate') history.push({ ...history.at(-2) });
  if (scenario === 'late-newer-gap') history.pop();
  const archive = {
    date: prior,
    method,
    weights: yesterday.weights,
    votes: yesterday.contributors.map((v) => ({
      source: v.source,
      pillar: v.pillar,
      value: v.value,
      as_of: v.asOf,
      carried: v.carried,
    })),
  };
  if (scenario === 'late-corrupt') archive.votes[0].value = 0;
  globalThis.fetch = async (url, opts) => {
    const { pathname,searchParams } = new URL(url);
    if (searchParams.has('week') && scenario!=='citation-fallback') {
      const day = searchParams.get('week');
      if (scenario==='citation-unavailable' || (scenario==='late-citation-missing' && day===prior))
        return new Response('',{status:503});
      if (pathname==='/') return new Response(null,{status:307,headers:{Location:'/reading?week='+day}});
      return datedDocument(url,snapshots.find(row=>row.date===day),method);
    }
    if (pathname.endsWith('/current')) return Response.json(current);
    if (pathname.endsWith('/history')) return Response.json({ history });
    if (pathname.endsWith('/signals')) {
      const params = new URL(url).searchParams;
      const matching = rows.filter(r => params.get('source').includes(r.source) &&
        params.getAll('date').every(rule=>rule.startsWith('gte.') ? r.date>=rule.slice(4) : r.date<=rule.slice(4)));
      return Response.json(matching,{headers:{'content-range':`0-${matching.length-1}/${matching.length}`}});
    }
    if (pathname.endsWith('/fwi_scores')) {
      assert.equal(new URL(url).searchParams.get('date'), 'eq.' + prior);
      return Response.json(scenario === 'late-no-votes' ? [] : [archive]);
    }
    if (pathname.endsWith('/fwi-feed'))
      return Response.json({ items: [{ title: 'FWI ' + display, date: target }] });
    if (pathname.endsWith('/mcp')) {
      const headers = new Headers(opts.headers);
      const msg = JSON.parse(opts.body);
      assert.equal(headers.has('authorization') || headers.has('apikey'), false);
      assert.equal(headers.get('mcp-protocol-version'), '2026-07-28');
      assert.equal(headers.get('mcp-method'), 'tools/list');
      assert.equal(msg.params._meta['io.modelcontextprotocol/protocolVersion'], headers.get('mcp-protocol-version'));
      assert.deepEqual(msg.params._meta['io.modelcontextprotocol/clientCapabilities'], {});
      return Response.json({
        jsonrpc: '2.0',
        id: 1,
        result: { tools: [{ name: 'get_fractional_working_index' }] },
      });
    }
    if (pathname.endsWith('/data_source_health'))
      return Response.json(
        Object.keys(V2_SOURCES).map((source) => ({
          source,
          status: 'healthy',
          last_checked: target,
          last_success: target,
        })),
      );
    if (pathname.endsWith('/bfs_monthly.csv')) {
      attempts.census++;
      if (scenario === 'census-outage' || (scenario === 'census-transient' && attempts.census === 1))
        return new Response('', { status: 403 });
      return new Response(census);
    }
    if (pathname.endsWith('/timeseries/data/')) {
      attempts.bls++;
      return Response.json(bls);
    }
    if (pathname === '/methodology') {
      const title = 'How the Fractional Working Index is made';
      const target = scenario === 'corrections-target' ? 'other@example.invalid' : 'hello@krishraja.com';
      const owner = `<p>Owner: Krish Raja. Corrections: <a href="mailto:${target}">hello@krishraja.com</a></p>`;
      return new Response(`<title>${title}</title><main><article><h1>${title}</h1>
        ${scenario === 'owner-footer-only' ? '' : owner}
        <h2>The method from 26 October 2026 (v2)</h2>
        <p ${scenario === 'method-hidden' ? 'hidden' : ''}>One vote per source. Its rows are averaged.</p>
        <table><tr><td>Demand</td><td>50%</td><td>Adzuna, Google Jobs and SEC</td></tr>
        <tr><td>Supply</td><td>20%</td><td>Census, BLS and LinkedIn</td></tr>
        <tr><td>Culture</td><td>${scenario === 'method-weight' ? 40 : 30}%</td>
        <td>NewsAPI, Hacker News, Wikipedia and Google Trends</td></tr></table>
        <h2 id="validation">Validation</h2><p>As of 22 December 2026, vs Census high-propensity business applications r = 0.2 over 25 weeks${scenario==='validation-incomplete' ? '' : ', 95% CI -0.2 to 0.6'}</p>
        <h2>Limits</h2><p>US only. ${scenario==='method-limit' ? '' : 'No input counts actual fractional engagements.'}</p>
        </article></main><footer>${owner}</footer>`);
    }
    if (pathname === '/changelog') {
      return new Response(`<article><h1>Fractional Working Index changelog</h1>
        <h2>${scenario === 'seam-date' ? '27' : '26'} October 2026: method v2</h2>
        ${scenario === 'seam-contradiction' ? '<p>Fixed at the first v2 run: +4 points</p>' : ''}
        <p ${scenario === 'seam-hidden' ? 'inert' : ''}>Fixed at the first v2 run: -9.5 points, measured over the 28 published days from 2026-09-28 to 2026-10-25</p>
      </article>`);
    }
    if (pathname === '/')
      return new Response(
        '<title>Fractional Working Index: ' +
          display +
          ', ' +
          label(overall) +
          ', reading of ' +
          target +
          '</title><main><h1>' + (scenario==='headline-conflict' ? 'FWI 1 (0 to 2)' : 'Fractional Working Index (FWI)') +
          '</h1><p>Reading of '+target+'</p><p><strong>'+display+' / 100 ('+label(overall)+')</strong></p></main>',
        {headers:{'Content-Type':'text/html; charset=UTF-8'}},
      );
    if (pathname === '/llms.txt') return new Response('pulse.fractionl.ai');
    throw new Error('Unsupported fixture ' + pathname);
  };
  result = undefined;
  await import(scorer + '?review=' + scenario);
  const rec = result;
  assert.equal(log().split('\n').filter(Boolean).length, 2);
  assert.equal(log().startsWith(base), true);
  const calls = { ...attempts };
  const stored = log();
  await import(scorer + '?repeat=' + scenario);
  assert.equal(stored, log());
  result = undefined;
  try {
    await import(publication + '?review=' + scenario);
  } catch (e) {
    if (e.message !== 'exit') throw e;
  }
  const details = {
    scenario,
    calls,
    latest: rec.latest_as_of,
    due: rec.date,
    dueScore: scenario === 'late-gap' ? null : early ? yesterday.overall : overall,
    observed: rec.recorded.as_of,
    reading: rec.recorded.reading,
    points: rec.score,
    failures: rec.gaps,
    officialCarriedOnDue: early ? yesterday.dataQuality.carried_votes : today.dataQuality.carried_votes,
    officialMarkedCurrent: rec.inputs.census_bfs_pbs.voted_today,
    publication: result?.ok,
    checks: result?.results.filter((r) => !r.ok).map((r) => r.name),
  };
  if (scenario === 'pillars')
    Object.assign(details, {
      displayDemand: today.demand,
      supportedDemand: compositeFromVotes(contributors).pillars.demand,
    });
  if (scenario === 'same-day-raw')
    Object.assign(details, {
      recordedAdzuna: contributors[0].value,
      signalAdzuna: rows.find((r) => r.date === target && r.source === 'adzuna').normalized_value,
    });
  emit(details);
  if (scenario === 'clean') {
    // A delayed recorder can cross midnight. Crossing 09:00 UTC instead
    // would splice two different publication days into the first score.
    const get = globalThis.fetch;
    for (const [name, start, end] of [
      ['midnight', '2026-12-22T23:59:59.999Z', '2026-12-23T00:00:00Z'],
      ['cutoff', '2026-12-23T08:59:59.999Z', '2026-12-23T09:00:00Z'],
    ]) {
      clock.now = Date.parse(start);
      fs.writeFileSync(ledger, base);
      globalThis.fetch = (...args) => {
        clock.now = Date.parse(end);
        return get(...args);
      };
      const run = import(scorer + '?boundary=' + name);
      if (name === 'cutoff') {
        await assert.rejects(run, /Publication day changed/);
        process.argv = [process.execPath, 'fixture', '--json'];
        for (const command of [scorer, publication]) {
          clock.now = Date.parse(start);
          await assert.rejects(import(command + '?boundary-read=' + name), /Publication day changed/);
        }
        process.argv = [process.execPath, 'fixture', '--record', '--json'];
      } else await run;
      const additions = log().slice(base.length).trim().split('\n').filter(Boolean).map(r => JSON.parse(r).date);
      emit({ scenario: name, additions, pending: fs.existsSync(ledger + '.pending') });
    }
  }
}

const saved = log();
let rejected = 0;
for (const arg of ['--date=', '--date=2026-02-30', '--date=2026-12-21']) {
  process.argv = [process.execPath, 'fixture', '--record', arg];
  await assert.rejects(import(scorer + '?invalid=' + arg), /Expected a calendar date|--record scores today only/);
  rejected++;
}
assert.equal(log(), saved);
emit({ scenario: 'invalid-overrides', rejected });
