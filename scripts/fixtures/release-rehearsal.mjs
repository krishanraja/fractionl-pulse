// Rehearse the same assertions as the operator's release command. All
// endpoints terminate in this process, including MCP's internal requests.
// The site comes from dist. No server, real keys, SMS, mail or live model.
import { test } from 'node:test';
import { datedPage } from '../../api/reading.ts';
import { releaseChecks } from '../release-smoke.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { edgeFixture, origin, today } from './edge.mjs';
import { migration, postgres, queryDatabase } from './postgres.mjs';
import { reading } from './reading.mjs';
import { discovery, responseCheck } from './openapi.mjs';
import { commentary, register } from './interpretation.mjs';
import { addDays } from '../../supabase/functions/_shared/fwi-method.ts';
import { TRACKED } from '../../supabase/functions/_shared/source-health.ts';
import { ROLE_SOURCES, ROLES } from '../../supabase/functions/_shared/role-windows.ts';

const site = 'https://pulse.fractionl.ai';
const dist = resolve('dist');
const functions = [
  'fwi-api', 'fwi-feed', 'fwi-roles', 'export-brief', 'mcp', 'fwi-verdict', 'generate-pulse-insights',
];

async function seed(query) {
  const put = async (table, data) => {
    const result = await query({ table, op:'insert', data, filters:[] });
    assert.ifError(result.error);
  };
  const day = n => addDays(today, -n);
  await put('fwi_scores', Array.from({ length:31 }, (_, n) => reading(day(n), { shift:n === 30 ? -1 : 0 })));
  await put('movers', register.map((row, i) => ({ ...row, rank:i+1 })));
  await put('cached_insights', commentary());
  await put('data_source_health', TRACKED.map(source => ({
    pipeline:'fwi', source, status:source === 'trial_trends' ? 'degraded' : 'healthy',
    last_checked:today+'T06:00:00Z', last_success:day(source === 'trial_trends' ? 2 : 0)+'T06:00:00Z',
  })));
  await put('signals', Array.from({ length:14 }, (_, n) => Object.keys(ROLES).flatMap((category,i) =>
    ROLE_SOURCES.map(source => {
      const count = source === 'serpapi_jobs' ? 10-i : (n < 7 ? 100 : 82) - i*8;
      return {
        date:day(n), source, category, signal_type:'demand', raw_value:count,
        normalized_value:Math.round(Math.log10(count+1) / Math.log10(200) * 100),
      };
    }))).flat());
}

function built(path) {
  const file = join(dist, path, /\.\w+$/.test(path) ? '' : 'index.html');
  if (!file.startsWith(dist+sep) || !existsSync(file)) return new Response(null, { status:404 });
  const type = path.endsWith('.json') ? 'application/json' : path.endsWith('.txt') ? 'text/plain' : 'text/html';
  return new Response(readFileSync(file), { headers: { 'Content-Type': type + '; charset=utf-8' } });
}

function model() {
  const delta = { content:JSON.stringify({interpretation:'Your enquiries may differ from national signals.',action:'Check your recent proposals.'}) };
  const packet = JSON.stringify({ choices:[{ index:0, delta, finish_reason:'stop' }] });
  return new Response('data: '+packet+'\n\ndata: [DONE]\n\n', { headers:{ 'Content-Type':'text/event-stream' } });
}

test('offline release rehearsal with the built pages, Edge handlers and synthetic PostgreSQL evidence', async t => {
  assert.ok(existsSync(join(dist,'index.html')), 'Run the production build first');
  const db = await postgres();
  t.after(() => db.close());
  await db.exec(migration('004'));
  const query = queryDatabase(db);
  await seed(query);
  const edge = edgeFixture(request => {
    assert.equal(request.op,'read');
    return query(request);
  }, { SUPABASE_ANON_KEY:'anonymous-fixture', OPENAI_API_KEY:'provider-fixture' });
  edge.now = Date.parse(today+'T12:00:00Z');
  const handlers = new Map();
  for (const name of functions) {
    await edge.load(name);
    handlers.set(name, globalThis.fixtureHandler);
  }
  const calls = { model:0, allowance:0, site:0 };
  const seen = new Set();
  const validate = responseCheck();
  const described = new Set();
  edge.fetch = async (input, init) => {
    const url = new URL(input);
    const path = url.pathname;
    if (url.origin === site) {
      calls.site++;
      if (path === '/' && url.searchParams.has('week')) {
        return new Response(null,{ status:307, headers:{ Location:'/reading'+url.search } });
      }
      if (path === '/reading') {
        return datedPage(new Request(url,init), {
          VITE_SUPABASE_URL:origin, VITE_SUPABASE_ANON_KEY:'public-fixture',
        }, async rest => {
          const day = rest.searchParams.get('date').slice(3);
          const {rows} = await db.query('select to_jsonb(s) as record from fwi_scores s where date=$1',[day]);
          return Response.json(rows.map(r => r.record));
        });
      }
      return built(path);
    }
    if (url.origin === origin && path === '/rest/v1/rpc/consume_ai_rate_limit') {
      calls.allowance++;
      return Response.json([{allowed:true,remaining:11,reset_at:today+'T13:00:00Z'}]);
    }
    if (url.hostname === 'api.openai.com' && path === '/v1/chat/completions') {
      calls.model++;
      return model();
    }
    if ((url.origin === origin || url.hostname.endsWith('.supabase.co')) && path.startsWith('/functions/v1/')) {
      const name = path.split('/')[3];
      assert.ok(handlers.has(name), 'No such local handler');
      seen.add(name);
      const request = new Request(url, init);
      const reply = await handlers.get(name)(request);
      const route = path.slice('/functions/v1'.length);
      if (request.method === 'GET' && Object.hasOwn(discovery.spec.paths, route)) {
        await validate(route, reply.clone());
        described.add(route);
      }
      return reply;
    }
    throw new Error('Unexpected request in the local rehearsal');
  };
  const results = await releaseChecks({ fetch:edge.fetch, functions:origin+'/functions/v1', site });
  assert.deepEqual(results.filter(r => !r.ok), []);
  console.log(`${results.length}/${results.length} checks passed locally with simulated services.`);
  assert.deepEqual(seen, new Set(functions));
  assert.deepEqual(described, new Set(Object.keys(discovery.spec.paths)));
  assert.equal(calls.model, 1);
  assert.equal(calls.allowance, 1);
  assert.ok(calls.site >= 10);

  const unmetered = await releaseChecks({
    fetch: edge.fetch, functions: origin+'/functions/v1', site, skipMetered: true, log: { log() {}, error() {} },
  });
  assert.deepEqual(unmetered.filter(r => !r.ok), []);
  assert.deepEqual(unmetered.map(r => r.name),
    results.map(r => r.name).filter(name => name !== 'Ask Pulse streams an evidence-bounded answer'));
  assert.equal(calls.model, 1, 'Skipping the paid question must avoid provider calls');
  assert.equal(calls.allowance, 1, 'Skipping the paid question must preserve the allowance');

  // Keep the rehearsal sensitive to the original failures. A successful
  // HTTP response alone does not verify the document or a completed stream.
  const failures = async (mutate, skipSite = false) => {
    const bad = await releaseChecks({
      functions:origin+'/functions/v1', site, skipSite, log:{ log() {}, error() {} },
      fetch:async (input,init) => mutate(new URL(input).pathname, await edge.fetch(input,init)),
    });
    return bad.filter(r => !r.ok).map(r => r.name);
  };
  assert.deepEqual(await failures(async (path,reply) => {
    if (path === '/reading' || path === '/openapi.json') return built('/');
    if (path === '/fractional-ceo') return built('/fractional-cfo');
    if (path.endsWith('/fwi-roles')) return Response.json({ ...await reply.json(), note:'No source detail' });
    if (path.endsWith('/fwi-verdict') && reply.headers.get('content-type')?.startsWith('text/event-stream')) {
      const body = (await reply.text()).replace('data: [DONE]', '');
      return new Response(body, { headers:reply.headers });
    }
    return reply;
  }), [
    'six-role demand contract', 'Ask Pulse streams an evidence-bounded answer',
    'dated link reopens the current reading', 'anonymous OpenAPI discovery', 'site metadata and static role truth',
  ]);
  assert.equal(calls.model, 2, 'Only one provider request per run, even after an incomplete answer');
  assert.deepEqual(await failures(async (path,reply) => {
    if (path.endsWith('/current')) return new Response(null,{status:503});
    if (path.endsWith('/fwi-roles')) {
      const report = await reply.json();
      report.roles[0] = report.roles[1];
      return Response.json(report);
    }
    return reply;
  }, true), ['public current index contract','six-role demand contract','Ask Pulse streams an evidence-bounded answer']);
  assert.deepEqual(await failures(async (path,reply) => {
    if (path.endsWith('/current')) {
      const report = await reply.json();
      report.contributors = [];
      return Response.json(report, { headers:reply.headers });
    }
    return reply;
  }, true), ['public current index contract','Ask Pulse streams an evidence-bounded answer']);
  assert.equal(calls.model, 2, 'No provider request after a failed reading');
  assert.equal(calls.allowance, 2);

  assert.deepEqual(await failures(async (path,reply) => {
    if (path.endsWith('/export-brief')) return Response.json({ ...await reply.json(), sources_healthy:null });
    if (path.endsWith('/fwi-feed')) {
      const feed = await reply.json();
      feed.items[0].confidence = 0.5;
      return Response.json(feed);
    }
    if (path.endsWith('/mcp') && reply.status === 200) {
      const rpc = await reply.clone().json();
      if (rpc.id === 3 && rpc.result?.content) {
        rpc.result.content[0].text = '<h1>Fractional Working Index</h1>';
        return Response.json(rpc);
      }
    }
    return reply;
  }, true), ['brief count and methodology contract', 'public FWI feed', 'MCP current tool call']);
  assert.equal(calls.model, 3, 'The provider is a local fixture. Never retry the question.');
  assert.equal(calls.allowance, 3);
});
