import { test } from 'node:test';
import { reading } from './fixtures/reading.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { EXPECTED_METHOD, SCORED_INPUTS, WEIGHTED_INPUTS } from '../api/_release.ts';
import { METHOD_V2_ID, V2_SOURCES } from '../supabase/functions/_shared/fwi-method.ts';
import { COMPLETENESS_WEIGHTS_V2 } from '../supabase/functions/calculate-fwi/v2.ts';

Object.assign(process.env, {
  CRON_SECRET: 'fixture', SUPABASE_URL: 'https://monitor.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
  COMPLETENESS_ALERT_THRESHOLD: '0.75', MIN_HEALTHY_SOURCES_V2: '10',
});
const resolver = registerHooks({
  resolve(name, ctx, next) {
    return next(name.startsWith('.') ? name.replace(/\.js$/, '.ts') : name, ctx);
  },
});
const { default: cron } = await import('../api/cron/daily-ingest.ts');
const { default: weekly } = await import('../api/cron/weekly-ingest.ts');
const { default: health } = await import('../api/health.ts');
resolver.deregister();
const date = '2026-12-22', prior = '2026-12-21';
const request = { headers: { authorization: 'Bearer fixture' } };
const reply = { status: code => ({ json: body => ({ code, body }) }) };
const band = { low: 40, high: 55 };
const observation = { date, success: true, dry_run: false, overall_score: 49, method: EXPECTED_METHOD, band, confidence: 0.96 };
const insight = {
  ok:true, date, cached:true, fwi_score:49, band, coverage:0.96,
  generated_at:date+'T06:00:00Z',valid_until:date+'T18:00:00Z',
  insights:['summary','opportunity','trend','recommendation'].map(type=>({
    type, title:'Measured context', body:'A fixture', confidence:0.96, relatedSignals:[date],
  })),
};
const accepted = { ok: true, from: 'primary', id: 'fake-id' };
function mockCron(t, { patch, calculator, alert, code, info, suppress, logFailed, invalid } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(date + 'T06:00:00Z') });
  const logs = [], calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).origin, 'https://monitor.invalid');
    assert.ok(options.signal);
    const name = new URL(url).pathname.split('/').at(-1);
    calls.push(name);
    if (name === 'ingest-signals') {
      if (invalid) return new Response('not JSON');
      if (code) return Response.json({ retry_suppressed: suppress }, { status: code });
      return Response.json({ date, success: true, signals_collected: 15, sources_healthy: 14, confidence: 0.96,
        fwi_result: { ...observation, ...calculator }, ...patch });
    }
    if (name === 'generate-pulse-insights') return Response.json(info ?? insight);
    if (name === 'pipeline_runs') {
      const log = JSON.parse(options.body);
      logs.push(log);
      return new Response(null, { status: logFailed === log.source ? 503 : 201 });
    }
    if (name === 'data_source_health') return Response.json([{ source: 'newsapi' }]);
    if (name === 'send-pipeline-alert') {
      if (alert === 'offline') throw new Error('Simulated mail timeout');
      return Response.json(alert ?? accepted);
    }
    throw new Error('Unexpected network request');
  });
  return { logs, calls };
}

test('the Vercel monitoring contract matches the Edge calculation', () => {
  assert.equal(EXPECTED_METHOD, METHOD_V2_ID);
  assert.deepEqual(new Set(SCORED_INPUTS), new Set(Object.keys(V2_SOURCES)));
  assert.deepEqual(new Set(WEIGHTED_INPUTS), new Set(Object.keys(COMPLETENESS_WEIGHTS_V2)));
});

for (const [name, bad] of Object.entries({
  'yesterday nested': { calculator: { date: prior } }, 'explicit failure': { calculator: { success: false } },
  'dry run': { calculator: { dry_run: true } }, 'missing band': { calculator: { band: null } },
  'invalid degradation flag': { patch: { degraded: 'false' } },
  'stale method': { calculator: { method: 'old' } }, 'excess coverage': { patch: { confidence: 1.06 } },
  'malformed count': { patch: { sources_healthy: '3' } }, 'negative signals': { patch: { signals_collected: -1 } },
  'skip with error': { patch: { skipped: true, reason: 'already_collected_today' }, calculator: { error: 'broken' } },
  'truthy skipped': { patch: { skipped: 'yes' } }, 'bad skip reason': { patch: { skipped: true, reason: 'error' } },
  'non-JSON': { invalid: true }, 'permanent rejection': { code: 401 }, 'claimed failure': { code: 502, suppress: true },
})) {
  test(`no downstream spend or automatic repeat after ${name}`, async t => {
    const { logs, calls } = mockCron(t, bad);
    const result = await cron(request, reply);
    assert.equal(result.code, 500);
    assert.equal(calls.filter(c => c === 'ingest-signals').length, 1);
    assert.equal(calls.includes('generate-pulse-insights'), false);
    assert.equal(logs[0].status, 'error');
    assert.equal(logs[1].status, 'success');
    assert.equal(result.body.alert.severity, 'critical');
  });
}

for (const [name, alert] of Object.entries({
  '200 negative': { ...accepted, ok: false }, 'no message ID': { ok: true, from: 'primary' },
  'no sender': { ok: true, id: 'id' }, 'no transport': 'offline',
})) {
  test(`${name} leaves an observable failed alert receipt`, async t => {
    const { logs, calls } = mockCron(t, { alert, patch: { confidence: 0.4, sources_healthy: 5 } });
    const result = await cron(request, reply);
    assert.equal(result.code, 500);
    assert.equal(result.body.ingest.ok, true);
    assert.equal(result.body.alert.accepted, false);
    assert.equal(calls.filter(n => n === 'send-pipeline-alert').length, 1);
    assert.deepEqual(logs.map(l => [l.source, l.status]), [['daily-cron', 'success'], ['pipeline-alert', 'error']]);
  });
}

for (const logFailed of ['daily-cron', 'pipeline-alert']) {
  test(`unconfirmed ${logFailed} logging never returns healthy`, async t => {
    mockCron(t, { logFailed, patch: { confidence: 0.65 } });
    const { code, body } = await cron(request, reply);
    assert.equal(code, 500);
    assert.equal(body.alert.accepted, true);
    assert.equal(body.recorded && body.alert.recorded, false);
  });
}

for (const info of [{ ...insight, date: prior }, { ...insight, ok: false },
  { ...insight, cached: false, persisted: false }, { ...insight, insights: [] },
  { ...insight, coverage: 0.99 }, { ...insight, fwi_score: 50 }, { ...insight, band:{low:45,high:55} },
  { ...insight, valid_until: date+'T18:01:00Z' }, { ...insight, generated_at: date+'T06:01:00Z' },
  { ...insight, insights:[{}] }, { ...insight, insights:insight.insights.map(i=>({...i,relatedSignals:['unknown']})) },
]) {
  test('invalid commentary is degraded without discarding a valid index', async t => {
    const { calls, logs } = mockCron(t, { info });
    const { code, body } = await cron(request, reply);
    assert.equal(code, 200);
    assert.equal(body.status, 'degraded');
    assert.equal(body.insights.ok, false);
    assert.equal(body.ingest.fwi_score, 49);
    assert.equal(body.alert.severity, 'warning');
    assert.equal(logs[0].status, 'error');
    assert.equal(calls.filter(n => n === 'generate-pulse-insights').length, 1);
  });
}

test('no new commentary on an already published reading', async t => {
  const { calls } = mockCron(t, { calculator: { kept: true } });
  const { body } = await cron(request, reply);
  assert.equal(body.insights.skipped, true);
  assert.equal(calls.includes('generate-pulse-insights'), false);
});

function healthy(day) {
  return {
    fwi_scores: [reading(day, { carry: null })],
    pipeline_runs: [
      { source: 'ingest-signals', metadata: { target_date: day }, started_at: day + 'T06:00:00Z', completed_at: day + 'T06:01:00Z', status: 'success' },
      { source: 'daily-cron', metadata: { date: day, insights_generated: true, insights_attempts: 1 }, started_at: day + 'T06:00:00Z', completed_at: day + 'T06:01:30Z', status: 'success' },
    ],
    data_source_health: WEIGHTED_INPUTS.map(source => ({ source, status: 'healthy',
      last_checked: day + 'T06:00:35Z', last_success: day + 'T06:00:35Z' })),
  };
}
function monitor(t, rows, hour = '09:00:00') {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(date + 'T' + hour + 'Z') });
  t.mock.method(globalThis, 'fetch', async url => {
    const value = rows[new URL(url).pathname.split('/').at(-1)];
    if (value instanceof Response) return value;
    if (value === rows.pipeline_runs) return receiptPage(value);
    return Response.json(value);
  });
  return health({}, reply);
}
for (const [day, hour, code] of [[prior, '08:59:59', 200], [prior, '09:00:00', 503], [date, '09:00:00', 200]]) {
  test(`reading from ${day} at ${hour} UTC returns ${code}`, async t => {
    assert.equal((await monitor(t, healthy(day), hour)).code, code);
  });
}
for (const scenario of ['unreachable', 'future', 'malformed', 'null', 'no votes', 'duplicate vote', 'missing health',
  'missing source', 'duplicate source', 'failed source', 'stale receipt', 'future receipt', 'unconfirmed alert', 'failed before mail']) {
  test(`health degrades with ${scenario}`, async t => {
    const data = healthy(date);
    const [score] = data.fwi_scores;
    if (scenario === 'unreachable') data.fwi_scores = Response.json(data.fwi_scores, { status: 503 });
    if (scenario === 'future') score.date = '2026-12-23';
    if (scenario === 'malformed') score.date = '2026-02-29';
    if (scenario === 'null') score.overall_score = null;
    if (scenario === 'no votes') score.metadata.votes = [];
    if (scenario === 'duplicate vote') score.metadata.votes.push(score.metadata.votes[0]);
    if (scenario === 'missing health') data.data_source_health = [];
    if (scenario === 'missing source') data.data_source_health.pop();
    if (scenario === 'duplicate source') data.data_source_health.push(data.data_source_health[0]);
    if (scenario === 'failed source') data.data_source_health[0].status = 'degraded';
    if (scenario === 'stale receipt') data.data_source_health[0].last_checked = prior + 'T09:00:00Z';
    if (scenario === 'future receipt') data.pipeline_runs[0].started_at = date + 'T09:01:00Z';
    if (scenario === 'unconfirmed alert') data.pipeline_runs.unshift({ ...data.pipeline_runs[0], source: 'pipeline-alert', status: 'error' });
    if (scenario === 'failed before mail') {
      data.pipeline_runs[0].status = 'error';
      data.pipeline_runs.unshift({ ...data.pipeline_runs[0], source: 'pipeline-alert', status: 'success' });
    }
    const result = await monitor(t, data);
    assert.equal(result.code, 503);
    assert.ok(result.body.issues.length > 0);
  });
}

const receiptPage = (rows, total = rows.length) => Response.json(rows, { headers: {
  'Content-Range': rows.length ? `0-${rows.length - 1}/${total}` : '*/0',
} });
const incident = { severity: 'critical', subject: 'Missing daily receipt', incident_id: 'original' };
const confirmation = { ...incident, ok: true, from: 'primary', message_id: 'simulation' };
const stamp = time => date + 'T' + time + 'Z';
const job = (source, status, start, finish, extra = {}) => ({
  source, status, started_at: stamp(start), completed_at: finish ? stamp(finish) : null,
  metadata: { ...(source === 'daily-cron' || source === 'pipeline-alert' ? { date } : { target_date: date }), ...extra },
});
for (const [scenario, code] of [
  ['clean parent',200],['earlier parent failed',503],['failed interpretation',503],['wrong target',503],
  ['missing target',503],['completion before start',503],['stale lease beside success',503],
  ['mail accepted after parent failure',503],['collection recovered',200],['overlapping collection',503],
  ['interpretation not recovered',503],['interpretation recovered',200],['unconfirmed mail',503],
  ['later mail acknowledgement',200],['standalone generation failed',503],
  ['unfinished generation',503],['generation lost after completion',503],
  ['standalone interpretation recovered',200],['wrong recovery date',503],
]) {
  test('scheduled receipt ordering confirms ' + scenario, async t => {
    const data = healthy(date);
    const child = job('ingest-signals','success','06:00:01','06:00:33');
    const parent = job('daily-cron','success','06:00:00','06:00:55',{insights_generated:true,insights_attempts:1});
    const runs = [child,parent];
    if (scenario==='wrong target') child.metadata.target_date=prior;
    if (scenario==='missing target') child.metadata={};
    if (scenario==='completion before start') child.completed_at=stamp('06:00:00');
    if (scenario==='stale lease beside success') runs.push(job('ingest-signals','running','06:01:00',null));
    if (['earlier parent failed','mail accepted after parent failure','collection recovered','overlapping collection'].includes(scenario)) {
      parent.status='error'; parent.metadata.insights_attempts=0; parent.metadata.insights_generated=false;
      if (scenario==='collection recovered') runs.unshift(job('daily-interpretation','success','08:02:00','08:02:10'));
    }
    if (scenario.includes('interpretation')) {
      parent.status='error'; parent.metadata.insights_generated=false;
    }
    if (scenario==='mail accepted after parent failure') runs.unshift(job('pipeline-alert','success','06:01:00','06:01:02'));
    if (scenario==='overlapping collection') runs.unshift(job('ingest-signals','success','06:00:42','06:01:45'));
    if (scenario.includes('recovered')) runs.unshift(job('ingest-signals','success','08:00:00','08:01:00'));
    if (scenario==='interpretation recovered') runs.unshift(job('daily-cron','success','08:00:00','08:02:00',{insights_generated:true}));
    if (scenario==='standalone interpretation recovered') runs.unshift(job('daily-interpretation','success','06:20:00','06:20:45'));
    if (scenario==='standalone generation failed') runs.unshift(job('daily-interpretation','error','06:20:00','06:20:45'));
    if (scenario==='unfinished generation') runs.unshift(job('daily-interpretation','running','06:20:00',null));
    if (scenario==='generation lost after completion' || scenario==='wrong recovery date') {
      runs.unshift(job('daily-interpretation','error','06:00:15','06:01:25'));
      runs.unshift(job('ingest-signals','success','08:00:00','08:01:00'));
      if (scenario==='wrong recovery date') runs.unshift(job('daily-interpretation','success','06:20:00','06:20:45',{target_date:prior}));
    }
    if (['unconfirmed mail','later mail acknowledgement'].includes(scenario)) {
      runs.push(job('pipeline-alert','error','06:05:00','06:05:22',incident));
      if (scenario.startsWith('later')) runs.push(job('pipeline-alert','success','06:06:00','06:06:10',confirmation));
    }
    data.pipeline_runs=runs;
    const result=await monitor(t,data);
    assert.equal(result.code,code,JSON.stringify(result.body.issues));
  });
}

for (const partial of [true, false]) {
  test(`cron separates partial collection from an email threshold (${partial})`, async t => {
    const { calls, logs } = mockCron(t, {
      patch: { sources_healthy: partial ? 13 : 14, confidence: partial ? 0.94 : 1, degraded: partial },
      calculator: { confidence: partial ? 0.94 : 1 },
      info: { ...insight, coverage:partial ? 0.94 : 1,
        insights:insight.insights.map(i=>({...i, confidence:partial ? 0.94 : 1})) },
    });
    const { code, body } = await cron(request, reply);
    assert.equal(code, 200);
    assert.equal(body.status, partial ? 'degraded' : 'healthy');
    assert.equal(logs[0].metadata.degraded, partial);
    assert.equal(logs[0].metadata.low_coverage, false);
    assert.equal(calls.includes('send-pipeline-alert'), false);
  });
}

for (const condition of ['missing', 'corrupt', 'observed']) {
  test(`early publication keeps the due day accountable • ${condition}`, async t => {
    const data = healthy(date);
    data.pipeline_runs.push(...healthy(prior).pipeline_runs);
    if (condition !== 'missing') data.fwi_scores.push(reading(prior));
    if (condition === 'corrupt') data.fwi_scores[1].metadata.band.low = 99;
    const response = await monitor(t, data, '08:14:00');
    assert.equal(response.code, condition === 'observed' ? 200 : 503);
    assert.equal(response.body.due, prior);
  });
}

for (const [name, modify] of Object.entries({
  'one plausible fresh vote only': r => { r.fwi_scores[0].metadata.votes.splice(1); },
  'wrong pillar': r => { r.fwi_scores[0].demand_score = 92; },
  'invented coverage': r => { r.fwi_scores[0].metadata.sources = []; },
  'partial timestamp': r => { r.data_source_health[2].last_checked = date + 'T06:00:35'; },
  'success after receipt': r => { r.data_source_health[2].last_success = date + 'T06:03:00Z'; },
  'conflicting due dates': r => { r.fwi_scores.push(reading(date)); },
})) {
  test(`monitor requires the same evidence as the reader • ${name}`, async t => {
    const data = healthy(date);
    modify(data);
    assert.equal((await monitor(t, data)).code, 503);
  });
}

for (const [name, change, code] of [
  ['legacy parent written at the end', d => { d.pipeline_runs[1].started_at=stamp('06:01:30'); }, 200],
  ['legacy backstop masquerading as primary', d => { d.pipeline_runs[0].metadata.caller='pg_cron_backstop'; }, 503],
  ['legacy duplicate primaries', d => { d.pipeline_runs.push({...d.pipeline_runs[0]}); }, 503],
  ['one-sided ID plus an unlabelled backstop', d => {
    d.pipeline_runs[0].metadata.cycle_id='same';
    d.pipeline_runs.push(job('ingest-signals','success','06:00:00','06:01:10',{collection_slot:'backstop'}));
  }, 503],
  ['manual force with a copied ID', d => {
    d.pipeline_runs.forEach(r=>{ r.metadata.cycle_id='same'; });
    d.pipeline_runs[0].metadata.forced=true;
  }, 503],
  ['child only has an ID', d => { d.pipeline_runs[0].metadata.cycle_id='same'; }, 503],
  ['parent only has an ID', d => { d.pipeline_runs[1].metadata.cycle_id='same'; }, 503],
  ['matching cycle', d => { d.pipeline_runs.forEach(r=>{ r.metadata.cycle_id='same'; }); }, 200],
  ['different cycle', d => { d.pipeline_runs.forEach((r,n)=>{ r.metadata.cycle_id='different-'+n; }); }, 503],
  ['no parent', d => { d.pipeline_runs.pop(); }, 503],
  ['no parent after independent commentary', d => { d.pipeline_runs[1] = job('daily-interpretation','success','06:21:00','06:21:22'); }, 503],
  ['backstop only', d => { d.pipeline_runs = [job('ingest-signals','success','08:00:00','08:02:00')]; }, 503],
  ['parent for a different day', d => { d.pipeline_runs[1].metadata.date = prior; }, 503],
  ['kept without interpretation', d => { d.pipeline_runs[1].metadata = { date, kept:true }; }, 503],
  ['kept with independent interpretation', d => {
    d.pipeline_runs[1].metadata = { date, kept:true };
    d.pipeline_runs.push(job('daily-interpretation','success','06:20:00','06:21:00'));
  }, 200],
  ['partial private page', d => { d.pipeline_runs = receiptPage(d.pipeline_runs, 33); }, 503],
  ['unverifiable private page', d => { d.pipeline_runs = Response.json(d.pipeline_runs); }, 503],
  ['missing expected alert', d => { d.pipeline_runs[1].metadata.alert_expected = incident; }, 503],
  ['expected alert confirmed', d => {
    d.pipeline_runs[1].metadata.alert_expected = incident;
    d.pipeline_runs.push(job('pipeline-alert','success','06:03:00','06:03:12',confirmation));
  }, 200],
]) {
  test('release cutoff requires stage evidence • ' + name, async t => {
    const data = healthy(date);
    change(data);
    const response = await monitor(t, data);
    assert.equal(response.code, code, JSON.stringify(response.body));
  });
}
for (const [name, start, finish, code] of [
  ['bounded clock skew', '05:59:55', '06:01:35', 200],
  ['collector predates the parent', '05:59:54', '06:01:30', 503],
  ['collector outlives the parent', '06:00:00', '06:01:36', 503],
]) {
  test('matching ID still needs a plausible sequence • ' + name, async t => {
    const data = healthy(date);
    data.pipeline_runs.forEach(r => { r.metadata.cycle_id = 'joined'; });
    Object.assign(data.pipeline_runs[0], { started_at: stamp(start), completed_at: stamp(finish) });
    assert.equal((await monitor(t, data)).code, code);
  });
}

for (const [condition, code] of [
  ['missing parent', 503], ['missing commentary', 503], ['unconfirmed alert', 503],
  ['different alert', 503], ['matching later alert', 200], ['early reading still waiting for its parent', 200],
]) {
  test('08:30 keeps both publication windows accountable • ' + condition, async t => {
    const data = healthy(date);
    const due = healthy(prior);
    if (condition === 'missing parent') due.pipeline_runs.pop();
    if (condition === 'missing commentary') due.pipeline_runs[1].metadata.insights_generated = false;
    if (condition === 'early reading still waiting for its parent') data.pipeline_runs.pop();
    const onPrior = v => JSON.parse(JSON.stringify(v).replaceAll(date, prior));
    if (condition.includes('alert')) {
      due.pipeline_runs[1].metadata.alert_expected = onPrior(incident);
      due.pipeline_runs.push(onPrior(job('pipeline-alert','error','06:03:00','06:03:30',incident)));
      if (condition !== 'unconfirmed alert') {
        const next = { ...confirmation };
        if (condition === 'different alert') next.incident_id = 'unrelated';
        due.pipeline_runs.push(onPrior(job('pipeline-alert','success','08:08:00','08:08:30',next)));
      }
    }
    data.pipeline_runs.push(...due.pipeline_runs);
    data.fwi_scores.push(...due.fwi_scores);
    const response = await monitor(t, data, '08:30:00');
    assert.equal(response.code, code, JSON.stringify(response.body.issues));
    if (code === 503) assert.ok(response.body.issues.some(issue => issue.startsWith(prior)));
  });
}

for (const [name, delta, code] of [
  ['same receipt', {}, 200], ['other subject', {subject:'Other incident'}, 503],
  ['other severity', {severity:'warning'}, 503], ['other day', {date:prior}, 503],
  ['different incident', {incident_id:'another'}, 503], ['no ID', {message_id:' '}, 503],
  ['no sender', {from:''}, 503], ['negative receipt', {ok:false}, 503],
]) {
  test('an alert resolves only after specific acceptance • ' + name, async t => {
    const data = healthy(date);
    data.pipeline_runs.push(job('pipeline-alert','error','06:01:45','06:02:21',incident));
    data.pipeline_runs.push(job('pipeline-alert','success','06:03:00','06:03:12',{...confirmation,...delta}));
    const response = await monitor(t, data);
    assert.equal(response.code, code, JSON.stringify(response.body));
  });
}

for (const [name, code] of [['lost then skipped',503],['in flight',202],['history unavailable',503],
  ['missing commentary',503],['clean replay',200],['manual replay',200],['pending alert',503]]) {
  test('a duplicate parent checks the cycle before reporting success • ' + name, async t => {
    t.mock.timers.enable({ apis:['Date'], now:Date.parse(stamp('06:10:00')) });
    const calls=[], records=[], cycles=[];
    t.mock.method(globalThis,'setTimeout', fn => queueMicrotask(fn));
    t.mock.method(globalThis,'fetch', async (url, opts) => {
      const dest = new URL(url).pathname.split('/').at(-1);
      calls.push(dest);
      if (dest === 'ingest-signals') {
        cycles.push(opts.headers['X-Pulse-Cycle']);
        if (calls.length === 1 && name === 'lost then skipped') throw new Error('Lost fixture response');
        const active = name === 'in flight';
        return Response.json({ date, skipped:true, ok:true,
          reason: active ? 'collection_in_flight' : 'already_collected_today' }, { status:active?202:200 });
      }
      if (dest !== 'pipeline_runs') throw new Error('Unexpected call ' + dest);
      if (opts.body) {
        records.push(JSON.parse(opts.body));
        return new Response(null, {status:201});
      }
      const rows = healthy(date).pipeline_runs;
      if (name === 'history unavailable') return new Response(null,{status:503});
      if (name === 'lost then skipped') rows.pop();
      if (name === 'missing commentary') rows[1].metadata.insights_generated=false;
      if (name === 'pending alert') rows.push(job('pipeline-alert','error','06:05:00','06:05:22',incident));
      return receiptPage(rows);
    });
    const result = await (name === 'manual replay' ? weekly : cron)(request, reply);
    assert.equal(result.code,code,JSON.stringify(result.body));
    assert.equal(result.body.ok,code<300);
    assert.equal(result.body.verified === true,code===200);
    assert.equal(cycles.length, name==='lost then skipped'?2:1);
    assert.ok(cycles[0] && cycles.every(cycle => cycle === cycles[0]));
    assert.deepEqual(records.map(r=>[r.source,r.status]),code===503?[['daily-cron','skipped']]:[]);
    assert.ok(calls.every(dest => ['ingest-signals','pipeline_runs'].includes(dest)));
  });
}

test('manual alias still requires a configured bearer', async t => {
  const fetchStub = t.mock.method(globalThis,'fetch', () => { throw new Error('unexpected request'); });
  assert.equal((await weekly({ headers:{ 'x-vercel-cron':'1' } },reply)).code,401);
  assert.equal(fetchStub.mock.callCount(),0);
});

test('a failed notification can be located by its parent receipt', async t => {
  const { logs } = mockCron(t,{ alert:'offline',patch:{confidence:0.6} });
  await cron(request,reply);
  const { incident_id, severity, subject } = logs[1].metadata;
  assert.ok(incident_id);
  assert.equal(incident_id,logs[0].metadata.cycle_id);
  assert.deepEqual(logs[0].metadata.alert_expected,{incident_id,severity,subject});
});
