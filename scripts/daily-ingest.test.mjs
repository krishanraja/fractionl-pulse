import assert from 'node:assert/strict';
import { reading as fullReading } from './fixtures/reading.mjs';
import { registerHooks } from 'node:module';
import test from 'node:test';

// The Vercel entry point needs .js imports after compilation. Resolve only
// these dependencies to their original TypeScript in this test process.
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && specifier.endsWith('.js')) {
      return next(specifier.replace('.js', '.ts'), context);
    }
    return next(specifier, context);
  },
});
Object.assign(process.env, {
  CRON_SECRET: 'fixture',
  SUPABASE_URL: 'https://synthetic.invalid',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture',
  MIN_HEALTHY_SOURCES_V2: '10',
  COMPLETENESS_ALERT_THRESHOLD: '0.75',
});
const { default: run } = await import('../api/cron/daily-ingest.ts');
resolver.deregister();

for (const scenario of ['missing', 'stale', 'invalid', 'outage', 'recovered', 'replay', 'clean']) {
  test('daily ingest: ' + scenario, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T06:00:00Z') });
    const date = '2026-12-22';
    const calls = [], logs = [], alerts = [], delays = [];
    t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
      delays.push(ms);
      queueMicrotask(fn);
    });
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      assert.equal(new URL(url).origin, 'https://synthetic.invalid');
      const action = new URL(url).pathname.split('/').at(-1);
      calls.push(action);
      if (action === 'ingest-signals') {
        if (scenario === 'outage' || (scenario === 'recovered' && calls.length === 1)) {
          return new Response('unavailable', { status: 503 });
        }
        if (scenario === 'replay') return Response.json({ date, skipped: true, reason: 'already_collected_today' });
        return Response.json({
          date: scenario === 'stale' ? '2026-12-21' : date,
          success: true, sources_healthy: 12, signals_collected: 12, confidence: 1,
          fwi_result: scenario === 'missing' ? { error: 'failed' } : {
            date, dry_run: false, success: true, method: 'fwi-v2-2026-10-26', overall_score: scenario === 'invalid' ? 120 : 51,
            confidence: 1, band: { low: 45, high: 56 },
          },
        });
      }
      if (action === 'pipeline_runs' && !opts.body) {
        const times = { status: 'success', started_at: date+'T05:50:00Z', completed_at: date+'T05:51:00Z' };
        return Response.json([
          { ...times, source: 'ingest-signals', metadata: { target_date: date } },
          { ...times, source: 'daily-cron', metadata: { date, insights_generated:true } },
        ], { headers: { 'content-range': '0-1/2' } });
      }
      if (action === 'pipeline_runs') logs.push(JSON.parse(opts.body));
      if (action === 'send-pipeline-alert') alerts.push(JSON.parse(opts.body));
      if (action === 'send-pipeline-alert') return Response.json({ ok: true, from: 'primary', id: 'acknowledged' });
      if (action === 'generate-pulse-insights') return Response.json({
        ok:true, date, persisted:true, fwi_score:51, band:{low:45, high:56},coverage:1,
        generated_at:date+'T06:00:00Z', valid_until:date+'T18:00:00Z',
        insights:['summary','opportunity','trend','recommendation'].map(type=>({
          type, title:'Measured context', body:'A fixture',confidence:1,relatedSignals:[date],
        })),
      });
      return Response.json({});
    });
    const reply = await run({ headers: { authorization: 'Bearer fixture' } }, {
      status(code) { return { json(body) { return { code, body }; } }; },
    });
    const fail = ['missing', 'stale', 'invalid', 'outage'].includes(scenario);
    assert.equal(reply.code, fail ? 500 : 200);
    assert.deepEqual(delays, scenario === 'outage' ? [5000, 10000] : scenario === 'recovered' ? [5000] : []);
    assert.equal(calls.filter(x => x === 'ingest-signals').length, delays.length + 1);
    assert.equal(calls.includes('generate-pulse-insights'), !fail && scenario !== 'replay');
    if (scenario === 'replay') assert.deepEqual(calls, ['ingest-signals', 'pipeline_runs']);
    else {
      assert.equal(logs[0].status, fail ? 'error' : 'success');
      assert.equal(reply.body.ingest.fwi_score, fail ? undefined : 51);
    }
    assert.deepEqual(alerts.map(a => a.severity), fail ? ['critical'] : []);
  });
}

test('two slow failures leave bounded time for the final attempt and terminal receipts', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-22T06:00:00Z')});
  const elapsed=[], limits=[], logs=[];
  t.mock.method(AbortSignal,'timeout', ms => {
    limits.push(ms);
    return new AbortController().signal;
  });
  t.mock.method(globalThis,'setTimeout',(fn,ms) => {
    elapsed.push(ms);
    t.mock.timers.tick(ms);
    queueMicrotask(fn);
  });
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const name=new URL(url).pathname.split('/').at(-1);
    if(name==='ingest-signals'){
      t.mock.timers.tick(limits.at(-1));
      throw new Error('Simulated deadline');
    }
    if(name==='pipeline_runs') logs.push(JSON.parse(opts.body));
    if(name==='send-pipeline-alert') return Response.json({ok:true,from:'fixture',id:'receipt'});
    return new Response(null,{status:201});
  });
  const result=await run({headers:{authorization:'Bearer fixture'}},{
    status:code=>({json:body=>({code,body})}),
  });
  assert.equal(result.code,500);
  assert.deepEqual(limits.slice(0,3),[85000,85000,25000]);
  assert.deepEqual(elapsed,[5000,10000]);
  assert.equal(logs[0].completed_at,'2026-12-22T06:03:30.000Z');
  assert.equal(logs[1].metadata.ok,true);
});

for (const [name, answer, severity, subject, shown] of [
  ['published', () => Response.json([fullReading('2026-12-22')]), 'warning', 'Reading published for 2026-12-22, but some data collection failed', /^\d+ \(\d+ to \d+\)$/],
  ['absent', () => Response.json([]), 'critical', 'No reading published yet for 2026-12-22: data collection failed', /08:00 UTC/],
  ['unreadable', () => new Response('no', { status: 503 }), 'critical', 'Data collection failed for 2026-12-22, and we could not check whether a reading was published', /Could not check/],
  ['invalid', () => Response.json([{ ...fullReading('2026-12-22'), overall_score: 3 }]), 'critical', 'Data collection failed for 2026-12-22, and we could not check whether a reading was published', /Could not check/],
]) {
  test('a failed collection says what happened to the reading: ' + name, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T06:01:00Z') });
    const alerts = [], logs = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      const action = new URL(url).pathname.split('/').at(-1);
      if (action === 'ingest-signals') return Response.json({ error: 'late', retry_suppressed: true }, { status: 502 });
      if (action === 'fwi_scores') return answer();
      if (action === 'pipeline_runs') logs.push(JSON.parse(opts.body));
      if (action === 'send-pipeline-alert') {
        alerts.push(JSON.parse(opts.body));
        return Response.json({ ok: true, from: 'primary', id: 'acknowledged' });
      }
      return new Response(null, { status: 201 });
    });
    const reply = await run({ headers: { authorization: 'Bearer fixture' } }, {
      status: code => ({ json: body => ({ code, body }) }),
    });
    // The run itself still counts as failed, whatever the email says.
    assert.equal(reply.code, 500);
    assert.equal(logs[0].status, 'error');
    assert.deepEqual(alerts.map(a => [a.severity, a.subject]), [[severity, subject]]);
    assert.deepEqual([logs[0].metadata.alert_expected.subject, logs[1].metadata.subject], [subject, subject]);
    assert.match(alerts[0].details['Published reading'], shown);
  });
}
