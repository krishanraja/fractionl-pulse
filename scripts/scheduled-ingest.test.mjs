import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { migration, postgres, queryDatabase } from './fixtures/postgres.mjs';
import { credentials, sources } from './fixtures/providers.mjs';
import { scheduler } from './fixtures/scheduler.mjs';
import { findInputAlerts } from './input-watch-lib.mjs';
import { dailyDiscrepancies } from './reading-evidence.mjs';
import { matchesMonthlyRecord } from '../supabase/functions/_shared/monthly-record.ts';
import { persistFree } from '../supabase/functions/_shared/promoted.ts';
import { addDays, METHOD_V2_EFFECTIVE, METHOD_V2_ID } from '../supabase/functions/_shared/fwi-method.ts';
import { COMPLETENESS_WEIGHTS_V2 } from '../supabase/functions/calculate-fwi/v2.ts';

const db = await postgres();
await db.exec(migration('004'));
const query = queryDatabase(db);
const traffic = [];
let dbFault, remoteFault, pause, pageCap;
const edge = edgeFixture(async request => {
  if (pause) await pause(request);
  if (pageCap && ['signals', 'data_source_health'].includes(request.table) && request.op === 'read') {
    const result = await query(request);
    if (!result.error && Array.isArray(result.data)) {
      if (typeof pageCap === 'function') return pageCap(request, result);
      return { ...result, data: result.data.slice(0, pageCap) };
    }
    return result;
  }
  return dbFault?.(request) ? {
    error: { message: 'synthetic database failure' }, data: null,
  } : query(request);
}, { ...credentials, OPENAI_API_KEY:'fixture-only', MEDIASTACK_API_KEY:'fixture value/with punctuation' });
const prepare = await edge.load('prepare-dataforseo-jobs');
const trials = await edge.load('collect-trials');
const calculate = await edge.load('calculate-fwi');
const ingest = await edge.load('ingest-signals');
const interpret = await edge.load('generate-pulse-insights');
const weeklyPreview = await edge.load('backfill-historical');
const backstop = () => ingest('?caller=pg_cron_backstop');
const at = (day, time) => { edge.now = Date.parse(`${day}T${time}:00Z`); };
edge.fetch = sources(edge, calculate, traffic, args => remoteFault?.(args));
// Elide backoff waits only. Collector deadlines, request signals and
// PostgreSQL still run normally. No scheduler is started by these tests.
const nativeTimer = setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => nativeTimer(fn,
  [1000, 1200, 1500, 2000, 2500, 3000, 4000, 5000, 8000, 15000].includes(ms) ? 0 : ms, ...args);
after(async () => { globalThis.setTimeout = nativeTimer; await db.close(); });

const read = async sql => (await db.query(sql)).rows;
const put = async (table, data) => {
  const result = await query({ table, op: 'insert', data, filters: [] });
  assert.ifError(result.error);
};
const scores = () => read(`select date::text, overall_score, confidence, metadata->'votes' as votes
  from fwi_scores where date>'${METHOD_V2_EFFECTIVE}' order by date`);
const receipts = () => read(`select status, records_inserted, metadata, error from pipeline_runs
  where source='ingest-signals' order by started_at, created_at`);
const health = source => read(`select status,error_count from data_source_health where source='${source}'`);
const sourceCount = async source => (await read(`select count(*)::int as n from signals
  where date='${today}' and source='${source}'`))[0].n;
const history = () => read('select count(*)::int as revisions from measurement_revisions');
const err = code => new Response(null, { status: code });
const method = { id: METHOD_V2_ID, effective: METHOD_V2_EFFECTIVE, link_offset: -9.5, link_window: { n: 28, first: '2026-09-28', last: '2026-10-25' } };
const earlier = addDays(today, -1);

beforeEach(async () => {
  traffic.length = 0;
  dbFault = remoteFault = pause = pageCap = edge.supplier = undefined;
  at(earlier, '05:00');
  await db.exec('truncate signals, fwi_scores, movers, pipeline_runs, measurement_revisions, data_source_health, cached_insights');
  await put('fwi_scores', { date: METHOD_V2_EFFECTIVE, overall_score: 50, demand_score: 50,
    supply_score: 50, momentum_score: 50, metadata: { method } });
  await put('signals', Array.from({ length: 28 }, (_, i) => ({
    date: addDays(earlier, -(i + 1)), source: 'trial_trends_raw', category: 'search_interest',
    signal_type: 'candidate', normalized_value: 24, raw_value: 18 + i % 7,
  })));
  at(today, '05:00');
});

async function preflight(day = today) {
  at(day, '05:00');
  const prepared = await prepare();
  assert.equal(prepared.code, 200, JSON.stringify(prepared.body));
  at(day, '05:40');
  const collected = await trials();
  assert.equal(collected.code, 200, JSON.stringify(collected.body));
  at(day, '06:00');
}

test('scheduled failure, bounded recovery and the following clean cycle with no paid replays', async () => {
  await preflight(earlier);
  const unavailable = ({ hostname }) => hostname === 'newsapi.org' && err(503);
  remoteFault = unavailable;
  const first = await ingest();
  assert.equal(first.code, 200, JSON.stringify(first.body));
  assert.equal(first.body.sources_healthy, 13);
  assert.equal(first.body.fwi_result.votes.length, 9);
  assert.equal(traffic.filter(r => r.name === 'newsapi.org').length, 4);
  assert.equal((await health('newsapi'))[0].status, 'failed');
  const published = await scores();
  const attempts = traffic.length;
  assert.equal((await ingest()).body.skipped, true);
  assert.equal((await trials()).body.skipped, true);
  assert.equal((await prepare()).body.idempotent, true);
  assert.equal(traffic.length, attempts);

  remoteFault = undefined;
  at(earlier, '08:00');
  const repaired = await backstop();
  assert.equal(repaired.code, 200, JSON.stringify(repaired.body));
  assert.deepEqual(repaired.body.recovered, ['newsapi']);
  assert.equal(repaired.body.fwi_result.kept, true);
  assert.equal(repaired.body.confidence, 1);
  assert.equal(repaired.body.sources_healthy, Object.keys(COMPLETENESS_WEIGHTS_V2).length);
  assert.deepEqual(traffic.slice(attempts).map(r => r.name), ['newsapi.org']);
  assert.equal((await health('newsapi'))[0].status, 'healthy');
  assert.deepEqual(await scores(), published);

  const trace = await history();
  assert.equal((await backstop()).body.skipped, true);
  assert.equal(traffic.length, attempts + 1);
  assert.deepEqual(await history(), trace);

  await preflight();
  const clean = await ingest();
  assert.equal(clean.code, 200, JSON.stringify(clean.body));
  assert.equal(clean.body.confidence, 1);
  assert.equal(clean.body.fwi_result.votes.length, 10);
  assert.equal(clean.body.fwi_result.confidence, 1);
  assert.equal(clean.body.fwi_result.votes.filter(v => v.carried).length, 0);
  const cleanScores = await scores();
  assert.equal(cleanScores.length, 2);
  const count = traffic.length;
  const finalTrace = await history();
  at(today, '08:00');
  assert.equal((await backstop()).body.fwi_result.kept, true);
  assert.equal((await backstop()).body.skipped, true);
  assert.deepEqual(await scores(), cleanScores);
  assert.deepEqual(await history(), finalTrace);
  assert.equal(traffic.length, count);
  console.log('Cycle receipt', JSON.stringify({ first: first.body.confidence, recovered: repaired.body.recovered,
    kept: repaired.body.fwi_result.overall_score, nextDay: clean.body.fwi_result.overall_score,
    inputs: clean.body.fwi_result.votes.length, coverage: clean.body.confidence, replayCalls: traffic.length - count }));
});

test('two scheduled requests can run only one primary batch and one missing-input repair', async () => {
  await preflight();
  remoteFault = ({ hostname }) => hostname === 'newsapi.org' && err(403);
  const race = await Promise.all([ingest(), ingest()]);
  assert.equal(race.filter(r => r.body.success).length, 1);
  assert.equal(traffic.filter(r => r.path.endsWith('/organic/live/advanced')).length, 4);
  assert.equal(traffic.filter(r => r.name === 'newsapi.org').length, 1);
  remoteFault = undefined;
  at(today, '08:00');
  const repairs = await Promise.all([backstop(), backstop()]);
  assert.equal(repairs.filter(r => r.body.success).length, 1);
  assert.equal(traffic.filter(r => r.name === 'newsapi.org').length, 2);
  assert.equal((await scores()).length, 1);
  assert.equal((await receipts()).filter(r => r.status === 'success').length, 2);
});

test('a failed calculator stores collection once, retries twice, then repairs the score alone', async () => {
  await preflight();
  remoteFault = ({ pathname }) => pathname.endsWith('calculate-fwi') && err(503);
  const failed = await ingest();
  assert.equal(failed.code, 502);
  assert.equal(failed.body.stage, 'calculation');
  assert.ok(failed.body.records_inserted > 0 && failed.body.receipt_saved);
  assert.equal(traffic.filter(r => r.path.endsWith('calculate-fwi')).length, 2);
  assert.equal((await receipts())[0].status, 'error');
  assert.deepEqual(await scores(), []);
  const count = traffic.length;
  assert.equal((await ingest()).code, 409);
  assert.equal(traffic.length, count);
  remoteFault = undefined;
  at(today, '08:00');
  const fixed = await backstop();
  assert.equal(fixed.code, 200);
  assert.deepEqual(fixed.body.repair, []);
  assert.deepEqual(traffic.slice(count).map(x => x.path), ['/functions/v1/calculate-fwi']);
  assert.equal((await scores()).length, 1);
});

test('a missing derived Trends vote can be rebuilt without repeating the metered request', async () => {
  await preflight();
  dbFault = req => req.table === 'signals' && req.op === 'insert' && req.data.some(r => r.source === 'trial_trends');
  assert.equal((await ingest()).code, 200);
  assert.equal(await sourceCount('trial_trends_raw'), 1);
  assert.equal(await sourceCount('trial_trends'), 0);
  const count = traffic.length;
  dbFault = undefined;
  at(today, '08:00');
  const result = await backstop();
  assert.equal(result.code, 200);
  assert.equal(await sourceCount('trial_trends'), 1);
  assert.equal(traffic.length, count);
  assert.equal(result.body.fwi_result.kept, true);
  assert.equal(result.body.confidence, 1);
});

for (const fault of ['read', 'insert', 'update']) {
  test(`the ${fault} phase of the collection ledger fails visibly`, async () => {
    await preflight();
    const count = traffic.length;
    dbFault = r => r.table === 'pipeline_runs' && r.op === fault;
    const result = await ingest();
    assert.ok(result.code >= 500);
    if (fault !== 'update') {
      assert.equal(traffic.length, count);
      assert.equal((await receipts()).length, 0);
    } else {
      assert.equal(result.body.receipt_saved, false);
      assert.equal((await receipts())[0].status, 'running');
      const since = traffic.length;
      dbFault = undefined;
      assert.equal((await ingest()).code, 202);
      at(today, '08:00');
      assert.equal((await backstop()).body.fwi_result.kept, true);
      assert.equal(traffic.length, since);
      assert.equal((await receipts()).find(r => r.metadata.collection_slot === 'primary').status, 'error');
    }
  });
}

for (const table of ['signals', 'data_source_health', 'fwi_scores']) {
  test(`${table} failure cannot turn a partial run into a healthy receipt`, async () => {
    await preflight();
    // A failed pre-collection check has a different response. Here let the
    // claim succeed and fail during the original partial-run scenario.
    let reads = 0;
    dbFault = r => r.table === table && (table === 'data_source_health' ? r.op === 'upsert'
      : r.op === 'read' && (table !== 'signals' || ++reads > 1));
    const result = await ingest();
    assert.equal(result.code, 502);
    assert.equal((await receipts())[0].status, 'error');
    if (table !== 'data_source_health') assert.deepEqual(await scores(), []);
    if (table === 'signals') assert.equal(await sourceCount('newsapi'), 0);
  });
}

test('failed recovery and an unavailable input ledger are visible', async () => {
  await preflight();
  remoteFault = ({ hostname }) => hostname === 'newsapi.org' && err(403);
  assert.equal((await ingest()).code, 200);
  const first = await scores();
  at(today, '08:00');
  const count = traffic.length;
  dbFault = r => r.table === 'signals' && r.op === 'read';
  assert.equal((await backstop()).code, 503);
  assert.equal(traffic.length, count);
  dbFault = undefined;
  const result = await backstop();
  assert.equal(result.code, 502);
  assert.equal(result.body.stage, 'recovery');
  assert.equal((await health('newsapi'))[0].status, 'failed');
  assert.equal((await backstop()).code, 409);
  assert.equal(traffic.length, count + 1);
  assert.deepEqual(await scores(), first);
});

for (const issue of ['claimed error', 'stale', 'preview', 'invalid band', 'non-JSON', 'permanent failure']) {
  test(`an invalid calculator response (${issue}) blocks a success receipt`, async () => {
    await preflight();
    remoteFault = ({ pathname }) => {
      if (!pathname.endsWith('calculate-fwi')) return;
      if (issue === 'permanent failure') return err(401);
      if (issue === 'non-JSON') return new Response('OK');
      return Response.json({
        date: issue === 'stale' ? earlier : today, success: issue !== 'claimed error',
        method: METHOD_V2_ID, dry_run: issue === 'preview', confidence: 1,
        overall_score: 45, band: { low: issue === 'invalid band' ? 47 : 41, high: 49 },
      });
    };
    assert.equal((await ingest()).code, 502);
    const count = traffic.length;
    assert.equal((await ingest()).code, 409);
    assert.equal(traffic.length, count);
    assert.equal(traffic.filter(r => r.path.endsWith('calculate-fwi')).length, 1);
    assert.deepEqual(await scores(), []);
  });
}

test('missing counts, blank FRED and rejected roles cannot produce healthy readings', async () => {
  await preflight();
  remoteFault = ({ hostname }) => {
    if (hostname === 'api.adzuna.com') return err(403);
    if (hostname === 'api.stlouisfed.org') return Response.json({ observations: [{ date: earlier, value: '' }] });
    if (['newsapi.org', 'efts.sec.gov', 'api.census.gov'].includes(hostname)) return Response.json({});
  };
  const result = await ingest();
  assert.equal(result.code, 200);
  for (const src of ['newsapi', 'sec_edgar', 'adzuna', 'census_acs', 'fred']) {
    assert.equal(await sourceCount(src), 0);
    assert.equal((await health(src))[0].status, 'failed');
    assert.equal(result.body.fwi_result.votes.some(v => v.source === src), false);
  }
  assert.equal(traffic.filter(r => r.name === 'api.adzuna.com').length, 6);
  assert.equal(result.body.sources_healthy, 9);
});

test('the Adzuna aggregate covers only measured roles', async () => {
  await preflight();
  let n = 0;
  remoteFault = ({ hostname }) => hostname === 'api.adzuna.com' && Response.json(++n === 1 ? { count: 0 } : {});
  const run = await ingest();
  assert.equal(run.code, 200);
  assert.equal(run.body.sources_healthy, 13);
  assert.equal((await health('adzuna'))[0].status, 'degraded');
  assert.equal(await sourceCount('adzuna'), 2);
  const [aggregate] = await read("select normalized_value,metadata from signals where category='aggregate' and source='adzuna'");
  assert.equal(aggregate.metadata.role_count, 1);
  assert.equal(Number(aggregate.normalized_value), 15);
});

test('a held observation cannot be bought again or counted as delivered', async () => {
  await preflight();
  await put('signals', Array.from({ length: 8 }, (_, i) => ({
    date: addDays(today, -(i + 1)), source: 'newsapi', category: 'media_coverage',
    signal_type: 'momentum', normalized_value: 10 + i % 4, raw_value: 1,
  })));
  const result = await ingest();
  assert.equal(result.code, 200);
  assert.equal(await sourceCount('guard_held'), 1);
  assert.equal(await sourceCount('newsapi'), 0);
  assert.equal(result.body.fwi_result.votes.find(v => v.source === 'newsapi').carried, true);
  assert.equal(result.body.sources_healthy, 13);
  assert.equal(result.body.confidence, 0.94);
  const count = traffic.length;
  at(today, '08:00');
  assert.equal((await backstop()).body.fwi_result.kept, true);
  assert.equal(traffic.length, count);
});

test('service caller and dates are checked before collection', async () => {
  assert.equal((await ingest('', null, {})).code, 403);
  assert.equal((await ingest('?date=2026-12-24')).code, 400);
  assert.equal((await ingest('?date=2026-02-30')).code, 400);
  assert.equal(traffic.length, 0);
  assert.deepEqual(await receipts(), []);
});

for (const refused of [false,true]) {
  test('only guarded stored official observations may enter the score, initial refusal '+refused, async () => {
    await preflight();
    await put('signals', Array.from({length:8}, (_,i)=>({
      date:addDays(today,-(i+1)),source:'census_bfs_pbs',signal_type:'supply',category:'naics54_applications',
      raw_value:1000,normalized_value:10+i%4,
    })));
    let requests=0;
    remoteFault=({hostname})=>hostname==='www.census.gov' && ++requests===1 && refused && err(403);
    const primary = await ingest();
    assert.equal(primary.code,200,JSON.stringify(primary.body));
    assert.equal(requests,1, 'a second fetch in the calculator bypasses anomaly review');
    const published=await scores();
    const vote=published[0].votes.find(v=>v.source==='census_bfs_pbs');
    assert.deepEqual([vote.value,vote.carried,vote.as_of], [10,true,earlier]);
    // Three measured articles at 60 views each. The earlier four-page
    // fixture included the never-observed Fractional_CFO page.
    assert.equal(published[0].votes.find(v => v.source === 'trial_wikipedia').value, 68);
    assert.equal(Number(published[0].overall_score),37);
    assert.equal(Number(published[0].confidence),primary.body.confidence);
    const blsCalls = traffic.filter(r => r.name === 'api.bls.gov').length;
    at(today,'08:00');
    const repair=await backstop();
    assert.equal(traffic.filter(r => r.name === 'api.bls.gov').length, blsCalls);
    // The second attempt sees an anomaly. It cannot report a recovery.
    assert.equal(repair.code,refused?502:200,JSON.stringify(repair.body));
    if(refused) assert.equal(repair.body.stage,'recovery');
    assert.equal(requests,refused?2:1);
    assert.equal((await read(`select * from signals where source='guard_held' and date='${today}' and category like 'census_bfs_pbs%'`)).length,1);
    assert.deepEqual(await scores(),published);
  });
}

test('all three missing supply sources yield an unmeasured pillar, never zero or a write-only failure', async()=>{
  await preflight();
  remoteFault = ({hostname,pathname,body}) => (hostname==='www.census.gov' || hostname==='fred.stlouisfed.org' ||
    (hostname==='api.bls.gov' && body?.seriesid?.includes('LNU02048984')) ||
    pathname.includes('/organic/live/')) && err(403);
  const run = await ingest();
  assert.equal(run.code, 200, JSON.stringify(run.body));
  assert.equal(run.body.fwi_result.supply_score, null);
  assert.equal(run.body.fwi_result.votes.length, 7);
  assert.equal(run.body.fwi_result.votes.some(v=>v.pillar==='supply'), false);
  assert.ok(run.body.confidence < 1);
  const preview = await calculate('?dry_run=1');
  const again = await calculate();
  assert.equal(again.body.kept, true);
  assert.equal(again.body.overall_score, preview.body.overall_score);
  assert.equal(again.body.supply_score, null);
  assert.equal(traffic.filter(x=>x.name==='www.census.gov').length,1);
});

const metered = () => ({
  organic: traffic.filter(r => r.path.endsWith('/organic/live/advanced')).length,
  trends: traffic.filter(r => r.path.endsWith('/google_trends/explore/live')).length,
});
const oneBatch = { organic: 4, trends: 1 };

for (const phase of ['storage', 'validation']) {
  test(`a ${phase} outage after live replies reuses the five observations in the second slot`, async () => {
    await preflight();
    dbFault = r => r.table === 'signals' && (phase === 'storage'
      ? r.op === 'insert' && r.data.length > 1
      : r.op === 'read' && r.filters.some(f => f[0] === 'in' && f[1] === 'signal_type'));
    const first = await ingest();
    assert.equal(first.code, 502);
    assert.equal(first.body.stage, phase);
    assert.deepEqual(await scores(), []);
    assert.deepEqual(metered(), oneBatch);
    const saved = await read("select status, metadata from pipeline_runs where source='live-collection'");
    assert.equal(saved.length, 5);
    assert.ok(saved.every(r => r.status === 'success' && r.metadata.measurement?.success));
    assert.doesNotMatch(JSON.stringify(saved), /fixture-only|authorization|example\.invalid/i);
    dbFault = undefined;
    at(today, '08:00');
    const repair = await backstop();
    assert.equal(repair.code, 200);
    assert.equal((await scores())[0].votes.length, 10);
    assert.deepEqual(Object.values((await receipts()).at(-1).metadata.live), Array(5).fill('reused'));
    assert.equal((await backstop()).body.skipped, true);
    assert.deepEqual(metered(), oneBatch);
  });
}

for (const delayed of ['primary', 'backstop']) {
  test(`${delayed} arriving after another slot completed rechecks work under its own claim`, async () => {
    await preflight();
    at(today, '08:00');
    const entered = Promise.withResolvers(), resume = Promise.withResolvers();
    pause = async r => {
      if (r.table === 'pipeline_runs' && r.op === 'insert' && r.data.metadata?.collection_slot === delayed) {
        entered.resolve();
        await resume.promise;
      }
    };
    const late = delayed === 'backstop' ? backstop() : ingest();
    await entered.promise;
    const first = await (delayed === 'backstop' ? ingest() : backstop());
    const start = await scores(), count = traffic.length;
    resume.resolve();
    assert.equal(first.code, 200);
    const last = await late;
    assert.equal(last.code, 200);
    assert.ok(last.body.skipped || last.body.fwi_result.kept);
    assert.deepEqual(await scores(), start);
    assert.equal(traffic.length, count);
    assert.deepEqual(metered(), oneBatch);
  });
}

test('an ambiguous live response blocks resubmission, preserves the score and exposes no raw error', async () => {
  await preflight();
  remoteFault = ({ pathname }) => {
    if (pathname.includes('/google_trends/explore/live')) throw new Error('reply lost with private-sentinel');
  };
  const first = await ingest();
  assert.equal(first.code, 502);
  assert.equal(first.body.stage, 'live receipt');
  const saved = await scores();
  assert.equal(saved[0].votes.length, 9);
  remoteFault = undefined;
  at(today, '08:00');
  assert.equal((await backstop()).code, 502);
  assert.equal((await backstop()).code, 409);
  assert.deepEqual(metered(), oneBatch);
  assert.deepEqual(await scores(), saved);
  const ledger = await read("select metadata,error from pipeline_runs where source in ('live-collection','ingest-signals')");
  assert.doesNotMatch(JSON.stringify(ledger), /private-sentinel/);
  assert.match(JSON.stringify(ledger), /Reconcile the request/);
});

test('a failed reservation cannot send a request. A later clean claim can collect it once', async () => {
  await preflight();
  dbFault = r => r.op === 'insert' && r.data.source === 'live-collection';
  assert.equal((await ingest()).code, 502);
  assert.deepEqual(metered(), { organic: 0, trends: 0 });
  dbFault = undefined;
  at(today, '08:00');
  assert.equal((await backstop()).code, 200);
  assert.deepEqual(metered(), oneBatch);
});

test('the public pipeline view excludes metered request receipts, even after a forced run', async () => {
  await preflight();
  await db.exec(migration('020'));
  assert.equal((await ingest()).code, 200);
  assert.equal((await ingest('?force=true')).code, 200);
  assert.deepEqual(metered(), oneBatch);
  assert.equal((await read("select * from pipeline_runs where source='live-collection'")).length, 5);
  await db.exec('set role anon');
  try {
    const status = await read('select * from pipeline_run_status');
    assert.equal(status.length, 2);
    assert.ok(status.every(row => row.source === 'ingest-signals' && !('metadata' in row)));
    await assert.rejects(read('select * from pipeline_runs'), /permission denied/);
  } finally { await db.exec('reset role'); }
});

for (const partial of [false, true]) {
  test(`08:00 restores a missing health batch while preserving partial observations (${partial})`, async () => {
    await preflight();
    dbFault = req => req.table === 'data_source_health' && req.op === 'upsert';
    if (partial) {
      let first = true;
      remoteFault = ({ hostname }) => {
        if (hostname === 'api.adzuna.com' && first) { first = false; return err(403); }
      };
    }
    assert.equal((await ingest()).code, 502);
    const saved = await scores(), calls = traffic.length;
    dbFault = remoteFault = undefined;
    at(today, '08:00');
    const result = await backstop();
    assert.equal(result.code, 200, JSON.stringify(result.body));
    assert.equal(result.body.sources_healthy, partial ? 13 : 14);
    assert.equal(result.body.degraded, partial);
    assert.equal((await health('adzuna'))[0].status, partial ? 'degraded' : 'healthy');
    assert.deepEqual((await receipts()).at(-1).metadata.health_errors, []);
    assert.deepEqual(await scores(), saved);
    assert.equal(traffic.length, calls);
    assert.equal((await backstop()).body.skipped, true);
  });
}

test('a repeated derived Trends write failure is visible after the last repair slot', async () => {
  await preflight();
  dbFault = req => req.table === 'signals' && req.op === 'insert' && req.data.some(r => r.source === 'trial_trends');
  const first = await ingest();
  assert.equal(first.body.degraded, true);
  assert.deepEqual(first.body.missing, ['trial_trends']);
  const saved = await scores(), count = traffic.length;
  at(today, '08:00');
  const result = await backstop();
  assert.equal(result.code, 502);
  assert.deepEqual(result.body.unresolved, ['trial_trends']);
  assert.equal((await receipts()).at(-1).status, 'error');
  assert.equal((await backstop()).code, 409);
  assert.equal(traffic.length, count);
  assert.deepEqual(await scores(), saved);
});

for (const [source, host] of [['trial_wikipedia', 'wikimedia.org'], ['trial_hn_wide', 'hn.algolia.com']]) {
  test(`a missed ${source} gets one isolated free repair and no repeated paid or healthy reads`, async () => {
    assert.equal((await prepare()).code, 200);
    at(today, '05:40');
    remoteFault = ({ hostname }) => hostname === host && err(404);
    assert.equal((await trials()).code, 502);
    assert.equal(await sourceCount(source), 0);
    assert.equal((await health(source))[0].status, 'failed');
    remoteFault = undefined;
    at(today, '06:00');
    const run = await ingest();
    assert.equal(run.code, 200);
    assert.equal(run.body.degraded, true);
    assert.deepEqual(run.body.missing, [source]);
    const saved = await scores(), count = traffic.length;
    assert.equal(saved[0].votes.length, 9);
    at(today, '08:00');
    const result = await backstop();
    assert.equal(result.code, 200, JSON.stringify(result.body));
    assert.deepEqual(result.body.recovered, [source]);
    assert.equal(result.body.confidence, 1);
    assert.equal(result.body.sources_healthy, 14);
    assert.equal(result.body.fwi_result.kept, true);
    assert.equal((await backstop()).body.skipped, true);
    assert.equal((await health(source))[0].status, 'healthy');
    assert.equal(await sourceCount(source), 1);
    assert.deepEqual(await scores(), saved);
    const calls = traffic.slice(count);
    assert.equal(calls.length, source === 'trial_wikipedia' ? 3 : 7);
    assert.ok(calls.every(call => call.name === host));
  });
}

test('one repaired input cannot hide a second outstanding input', async () => {
  await preflight();
  remoteFault = ({ hostname }) => ['newsapi.org', 'api.adzuna.com'].includes(hostname) && err(403);
  assert.equal((await ingest()).code, 200);
  const saved = await scores();
  remoteFault = ({ hostname }) => hostname === 'newsapi.org' && err(403);
  at(today, '08:00');
  const repair = await backstop();
  assert.equal(repair.code, 502);
  assert.deepEqual(repair.body.unresolved, ['newsapi']);
  assert.equal((await health('adzuna'))[0].status, 'healthy');
  assert.deepEqual(await scores(), saved);
  assert.deepEqual(metered(), oneBatch);
});

test('a held promoted measurement is never read again to shop for a passing value', async () => {
  await preflight();
  await db.exec(`update signals set source='guard_held',category='trial_wikipedia_interim_fractional_pages',
    metadata='{"source":"trial_wikipedia"}' where date='${today}' and source='trial_wikipedia'`);
  assert.equal((await ingest()).code, 200);
  const calls = traffic.length;
  at(today, '08:00');
  const result = await backstop();
  assert.equal(result.code, 200);
  assert.equal(result.body.degraded, true);
  assert.deepEqual(result.body.missing, ['trial_wikipedia']);
  assert.equal(traffic.length, calls);
});

for (const source of ['trial_trends_raw', 'serpapi_linkedin']) {
  test(`a lost ${source} receipt must reconcile from the exact stored observation`, async () => {
    await preflight();
    dbFault = r => r.op === 'update' && r.table === 'pipeline_runs' && r.data.metadata?.input === source &&
      (source === 'trial_trends_raw' || r.data.metadata.category === 'cfo');
    const first = await ingest();
    assert.equal(first.code, 502);
    assert.equal(first.body.stage, 'live receipt');
    const saved = await scores(), calls = traffic.length;
    dbFault = undefined;
    at(today, '08:00');
    assert.equal((await backstop()).code, 200);
    const live = await read("select status,metadata from pipeline_runs where source='live-collection'");
    assert.ok(live.every(r => r.status === 'success'));
    assert.equal(live.filter(r => r.metadata.reconciled_from === 'guarded_storage').length, 1);
    assert.equal(traffic.length, calls);
    assert.deepEqual(await scores(), saved);
  });
}

test('a prior or aggregate row cannot close an individual live reservation', async () => {
  await preflight();
  dbFault = r => r.op === 'update' && r.table === 'pipeline_runs' && r.data.metadata?.category === 'cfo';
  assert.equal((await ingest()).code, 502);
  const saved = await scores();
  await db.exec(`update signals set date='${earlier}' where date='${today}' and source='serpapi_linkedin' and category='cfo'`);
  dbFault = undefined;
  at(today, '08:00');
  const repair = await backstop();
  assert.equal(repair.code, 502);
  assert.equal(repair.body.stage, 'live receipt');
  assert.equal((await read("select * from pipeline_runs where status='running' and source='live-collection'")).length, 1);
  assert.deepEqual(metered(), oneBatch);
  assert.deepEqual(await scores(), saved);
});

test('a single refused LinkedIn role alerts today even when other roles were measured', async () => {
  await preflight();
  remoteFault = ({ pathname, body }) => pathname.includes('/organic/') && body[0].keyword.includes('CFO') && err(401);
  const run = await ingest();
  assert.equal(run.body.degraded, true);
  const { data } = await query({ table: 'data_source_health', op: 'read', filters: [['eq', 'source', 'serpapi_linkedin']] });
  assert.equal(data[0].status, 'degraded');
  const alerts = findInputAlerts({ today, inputs: { serpapi_linkedin: { missed: [] } }, health: data });
  assert.deepEqual(alerts.map(x => x.rule), ['account']);
});

test('a delayed 05:40 writer cannot overwrite the free measurement used by a full 08:00 run', async () => {
  assert.equal((await prepare()).code, 200);
  at(today, '08:00');
  const entered = Promise.withResolvers(), resume = Promise.withResolvers();
  pause = async r => {
    if (r.table === 'signals' && r.op === 'upsert' && r.data.some(row => row.source === 'trial_hn_wide')) {
      pause = undefined;
      entered.resolve();
      await resume.promise;
    }
  };
  remoteFault = ({ hostname }) => hostname === 'hn.algolia.com' && Response.json({ nbHits: 3 });
  const late = trials();
  await entered.promise;
  remoteFault = undefined;
  const first = await backstop();
  const saved = await scores();
  resume.resolve();
  const last = await late;
  assert.equal(first.code, 200);
  assert.equal(last.code, 200);
  assert.match(last.body.report.trial_hn_wide, /kept/);
  assert.deepEqual(await scores(), saved);
  const contributors = saved[0].votes.map(v => ({ ...v, name: v.source, asOf: v.as_of }));
  assert.equal(contributors.find(v => v.source === 'trial_hn_wide').value, 69);
  const signals = await query({ table: 'signals', op: 'read', filters: [] });
  assert.deepEqual(dailyDiscrepancies({ meta: { asOf: today }, contributors }, signals.data), []);
  assert.deepEqual(metered(), oneBatch);
});

for (const heldFirst of [true, false]) {
  test(`a free input hold competes with a measurement for one slot, held first ${heldFirst}`, async () => {
    const source = 'trial_wikipedia';
    const observed = { source, date: today, raw_value: 10, normalized_value: 40, signal_type: 'candidate',
      category: 'interim_fractional_pages', metadata: {} };
    const held = { ...observed, source: 'guard_held', category: source + '_' + observed.category, metadata: { source } };
    const tryWrite = row => persistFree(globalThis.fixtureClient, today, [source], [row], {});
    const first = await tryWrite(heldFirst ? held : observed);
    const second = await tryWrite(heldFirst ? observed : held);
    assert.equal(first.inserted.length, 1);
    assert.equal(second.inserted.length, 0);
    assert.deepEqual(second.measured, heldFirst ? [] : [source]);
    assert.equal(await sourceCount(source) + await sourceCount('guard_held'), 1);
  });
}

test('an unavailable signal ledger at claim stops before provider work', async () => {
  await preflight();
  const start = traffic.length;
  dbFault = r => r.table==='signals' && r.op==='read';
  const result = await ingest();
  assert.equal(result.code,503);
  assert.equal(result.body.retry_suppressed,true);
  assert.equal(traffic.length,start);
  assert.equal((await receipts())[0].status,'error');
  assert.deepEqual(await scores(),[]);
});

test('an explicitly simulated input cannot trigger paid replay, be promoted or earn a daily publication',async()=>{
  await put('signals',[
    {date:today,source:'adzuna',category:'cfo',signal_type:'demand',raw_value:32,normalized_value:62,metadata:{synthetic:true}},
    {date:today,source:'newsapi',category:'media_coverage',signal_type:'momentum',raw_value:3,normalized_value:50},
  ]);
  at(today,'06:00');
  for(const run of [ingest,backstop]){
    const result=await run();
    assert.equal(result.code,503);
    assert.match(result.body.error,/Unmeasured input/);
  }
  assert.equal(traffic.length,0);
  assert.equal((await calculate('?dry_run=1')).code,422);
  assert.equal((await calculate()).code,422);
  assert.deepEqual(await scores(),[]);
  assert.equal((await read("select metadata->>'synthetic' as flag from signals where source='adzuna'"))[0].flag,'true');
});

for (const fault of ['no write', 'wrong index', 'different input', 'missing day', 'lookup down']) {
  test(`an apparent success requires dated database readback (${fault})`, async () => {
    await preflight();
    remoteFault = ({ pathname, search }) => {
      if (!pathname.endsWith('calculate-fwi')) return;
      if (fault === 'no write') return Response.json({
        date: today, success: true, method: METHOD_V2_ID, dry_run: false, kept: false,
        confidence: 1, overall_score: 45, band: { low: 41, high: 49 },
      });
      return calculate(search).then(({body}) => {
        if (fault === 'wrong index') body.overall_score = body.overall_score === body.band.high ?
          body.band.low : body.band.high;
        if (fault === 'different input') body.votes[0].value += 0.1;
        if (fault === 'missing day') delete body.votes[0].as_of;
        if (fault === 'lookup down') dbFault = r => r.table === 'fwi_scores';
        return Response.json(body);
      });
    };
    const first = await ingest();
    assert.equal(first.code, 502, JSON.stringify(first.body));
    assert.equal(first.body.stage, 'calculation');
    assert.equal((await receipts())[0].status, 'error');
    const count = traffic.length;
    assert.equal((await scores()).length, fault === 'no write' ? 0 : 1);
    dbFault = remoteFault = undefined;
    at(today, '08:00');
    const restored = await backstop();
    assert.equal(restored.code, 200);
    assert.equal((await scores()).length, 1);
    assert.equal(restored.body.fwi_result.kept, fault !== 'no write');
    assert.deepEqual(traffic.slice(count).map(x => x.path),
      fault === 'no write' ? ['/functions/v1/calculate-fwi'] : []);
  });
}

test('a completed slot with corrupted stored evidence cannot be acknowledged or silently rewritten', async () => {
  await preflight();
  assert.equal((await ingest()).code,200);
  const count = traffic.length;
  await db.exec(`update fwi_scores set confidence=0.1 where date='${today}'`);
  assert.equal((await ingest()).code,503);
  assert.equal(traffic.length,count);
  assert.equal(Number((await scores())[0].confidence),0.1);
});

test('a broken fixed link blocks the new candidate before storage', async () => {
  await preflight();
  await db.exec(`update fwi_scores set metadata=metadata #- '{method,link_window,last}' where date='${METHOD_V2_EFFECTIVE}'`);
  const attempt = await ingest();
  assert.equal(attempt.code,502);
  assert.equal(attempt.body.stage,'calculation');
  assert.deepEqual(await scores(),[]);
  const count = traffic.length;
  await db.query('update fwi_scores set metadata=$1::jsonb where date=$2',[JSON.stringify({method}),METHOD_V2_EFFECTIVE]);
  at(today,'08:00');
  assert.equal((await backstop()).code,200);
  assert.deepEqual(traffic.slice(count).map(x=>x.path),['/functions/v1/calculate-fwi']);
  assert.equal((await scores()).length,1);
});

test('live providers cannot label a current result with a past, ambiguous or future day', async () => {
  for (const query of [
    '?date=' + earlier, '?date=' + addDays(today, 1),
    '?date=', '?date=' + today + '&date=' + earlier,
    '?date=' + earlier + '&caller=pg_cron_backstop&force=true',
  ]) {
    for (const call of [prepare, trials, ingest]) assert.equal((await call(query)).code, 400, query);
  }
  assert.equal(traffic.length, 0);
  assert.deepEqual(await read('select source from pipeline_runs'), []);
  assert.deepEqual(await read(`select source from signals where date>='${earlier}'`), []);
  assert.deepEqual(await scores(), []);
  await preflight();
  assert.equal((await ingest('?date=' + today)).code, 200);
});

test('a backfill cannot promote a held measurement, replace a historical vote or repair delivery retrospectively', async () => {
  await preflight(earlier);
  await put('signals', Array.from({length:8}, (_,i) => ({
    date: addDays(earlier, -i - 1), source:'trial_trends', category:'search_interest_z',
    signal_type:'candidate', normalized_value:12 + i % 4, raw_value:18 + i % 7,
  })));
  assert.equal((await ingest()).code, 200);
  const state = () => read(`select source, normalized_value, metadata->>'source' as held from signals
    where date='${earlier}' and source in ('guard_held','trial_trends','trial_hn_wide') order by source`);
  const before=await state();
  assert.ok(before.some(r => r.held === 'trial_trends'));
  assert.ok(!before.some(r => r.source === 'trial_trends'));
  assert.ok(before.some(r => r.source === 'trial_hn_wide'));
  at(today,'07:00');
  const calls=traffic.length;
  const log=await read('select count(*)::int as n from pipeline_runs');
  for (const source of ['trial_trends','trial_hn_wide','trial_wikipedia']) {
    assert.equal((await trials(`?only=${source}&backfill_days=1`)).code,409);
  }
  assert.equal((await trials('?date=2026-10-27&backfill_days=2')).code,409);
  assert.equal((await trials('?date=2026-10-26&backfill_days=1&backfill_days=2')).code,400);
  assert.equal((await trials('?date=2026-10-26&backfill_days=1e0')).code,400);
  assert.equal(traffic.length,calls);
  assert.deepEqual(await state(),before);
  assert.deepEqual(await read('select count(*)::int as n from pipeline_runs'), log);
});

test('a trial archive before promotion fills missing dates once and leaves archived measurements intact', async () => {
  const url = '?only=trial_hn_wide&backfill_days=2&date=2026-10-26';
  const first=await trials(url);
  assert.equal(first.code,200);
  assert.equal(first.body.rows,2);
  const original=await read("select date::text,normalized_value from signals where source='trial_hn_wide' order by date");
  assert.deepEqual(original.map(row=>row.date),['2026-10-24','2026-10-25']);
  remoteFault=({hostname}) => hostname==='hn.algolia.com' && Response.json({nbHits:3});
  const again=await trials(url);
  assert.equal(again.code,200);
  assert.equal(again.body.rows,0);
  assert.deepEqual(await read("select date::text,normalized_value from signals where source='trial_hn_wide' order by date"),original);
  assert.deepEqual(await read('select source from data_source_health'),[]);
});

test('legacy weekly estimates stay in previews and cannot replace daily measurements', async () => {
  assert.equal((await weeklyPreview('?weeks=1', null, {})).code,403);
  for (const args of ['?weeks=1','?weeks=1&dry_run=false','?weeks=1&dry_run=true&dry_run=false']) {
    assert.equal((await weeklyPreview(args)).code,409);
  }
  assert.equal((await weeklyPreview('?weeks=NaN&dry_run=true')).code,400);
  assert.equal(traffic.length,0);
  const original=await read('select source, category, raw_value from signals order by date');
  const run=await weeklyPreview('?weeks=1&dry_run=true&skip_trends=true');
  assert.equal(run.code,200);
  assert.equal(run.body.dry_run,true);
  assert.equal(run.body.weeks_processed,1);
  assert.ok(run.body.results[0].estimates.includes('adzuna'));
  assert.equal(run.body.written,0);
  assert.deepEqual(await read('select source, category, raw_value from signals order by date'),original);
  assert.deepEqual(await read('select source from pipeline_runs'),[]);
  assert.deepEqual(await scores(),[]);
});

const currentSignals = () => read(`select * from signals where date='${today}' order by source, signal_type, category`);

test('the published monthly inputs can be replayed from storage, with a corrupted record blocking repair', async () => {
  await preflight();
  assert.equal((await ingest()).code, 200);
  const stored = await query({table:'signals', op:'read', filters:[['eq','date',today],
    ['in','source',['bls_incorporated','census_bfs_pbs']]]});
  assert.equal(stored.data.length, 2);
  for (const row of stored.data) assert.ok(matchesMonthlyRecord(row, true));
  const n = traffic.length, original = await scores();
  await db.exec(`update signals set metadata=jsonb_set(metadata, '{official_record,z}', '999')
    where date='${today}' and source='bls_incorporated'`);
  at(today,'08:00');
  const blocked = await backstop();
  assert.equal(blocked.code, 503);
  assert.match(blocked.body.error, /verify stored observations/);
  assert.equal((await receipts()).length, 1);
  assert.deepEqual(await scores(), original);
  assert.equal(traffic.length,n);
  assert.ok((await calculate('?dry_run=1')).code >= 400);
});

for (const cap of [12, 20, 32, 40]) {
  test(`a ${cap}-row server cap preserves the complete primary batch and causes no false repairs`, async () => {
    pageCap = cap;
    await preflight();
    const run = await ingest();
    assert.equal(run.code, 200, JSON.stringify(run.body));
    assert.equal(run.body.fwi_result.votes.length, 10);
    assert.equal(run.body.fwi_result.overall_score, 42);
    assert.equal(run.body.confidence, 1);
    assert.equal(run.body.sources_healthy, 14);
    const before = await currentSignals(), score = await scores(), n = traffic.length;
    assert.equal(before.length, 44);
    assert.deepEqual(metered(), oneBatch);
    at(today, '08:00');
    const replay = await backstop();
    assert.equal(replay.code, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.confidence, 1);
    assert.equal(replay.body.fwi_result.kept, true);
    assert.deepEqual(traffic.slice(n), []);
    assert.deepEqual(await currentSignals(), before);
    assert.deepEqual(await scores(), score);
    pageCap = undefined;
    const verified = await calculate('?dry_run=1');
    assert.equal(verified.code, 200);
    assert.deepEqual(verified.body.votes, run.body.fwi_result.votes);
  });
}

for (const fault of ['missing', 'changed', 'overlapping']) {
  test(`a ${fault} page receipt stops before the repair slot or any repeated request`, async () => {
    await preflight();
    assert.equal((await ingest()).code, 200);
    const before = await currentSignals(), n = traffic.length;
    at(today, '08:00');
    let first;
    pageCap = (_, result) => {
      if (!first) {
        first = result.data.slice(0, 20);
        return { ...result, data: first };
      }
      if (fault === 'overlapping') return { ...result, data: first };
      return { ...result, count: fault === 'missing' ? null : result.count + 1 };
    };
    const refused = await backstop();
    assert.equal(refused.code, 503);
    assert.match(refused.body.error, /verify stored observations/);
    assert.equal((await receipts()).length, 1);
    pageCap = 20;
    assert.equal((await backstop()).code, 200);
    assert.deepEqual(traffic.slice(n), []);
    assert.deepEqual(await currentSignals(), before);
  });
}

for (const receipt of [true, false]) {
  test(`a concurrent observation survives a conflict ${receipt ? 'with' : 'without'} a health receipt`, async () => {
    await preflight();
    pause = async request => {
      if (request.table !== 'signals' || request.op !== 'insert') return;
      const news = request.data.find(r => r.source === 'newsapi');
      if (!news) return;
      pause = undefined;
      await put('signals', { ...news, normalized_value: 1 });
      if (receipt) {
        const time = new Date().toISOString();
        await put('data_source_health', { source: 'newsapi', pipeline: 'fwi', status: 'healthy',
          last_checked: time, last_success: time });
      }
    };
    const first = await ingest();
    assert.equal(first.code, 502);
    assert.equal(first.body.stage, 'storage');
    assert.deepEqual(await scores(), []);
    const news = async () => (await currentSignals()).filter(r => r.source === 'newsapi').map(r => Number(r.normalized_value));
    assert.deepEqual(await news(), [1]);
    const attempts = traffic.length;
    at(today, '08:00');
    const replay = await backstop();
    assert.equal(replay.code, receipt ? 200 : 502, JSON.stringify(replay.body));
    if (!receipt) {
      assert.equal(replay.body.stage, 'source health');
      assert.deepEqual((await receipts()).at(-1).metadata.health_errors, ['newsapi']);
    }
    assert.deepEqual(await news(), [1]);
    assert.equal((await scores())[0].votes.find(v => v.source === 'newsapi').value, 1);
    assert.ok(traffic.slice(attempts).every(r => r.name !== 'newsapi.org'));
    assert.deepEqual(metered(), oneBatch);
  });
}

test('a well-formed but different link cannot publish a shifted composite', async () => {
  await preflight();
  await db.exec(`update fwi_scores set metadata=jsonb_set(metadata, '{method,link_offset}', '-1.5') where date='${METHOD_V2_EFFECTIVE}'`);
  const run = await ingest();
  assert.equal(run.code,502);
  assert.equal(run.body.stage,'calculation');
  assert.deepEqual(await scores(),[]);
});

test('without a primary, return the unmet inputs from the last collection slot and preserve the reading', async () => {
  await preflight();
  at(today,'08:00');
  remoteFault=({hostname}) => hostname==='newsapi.org' && err(403);
  const run=await backstop();
  assert.equal(run.code,502);
  assert.equal(run.body.stage,'recovery');
  assert.deepEqual(run.body.unresolved,['newsapi']);
  const [receipt]=await receipts();
  assert.equal(receipt.status,'error');
  assert.equal(receipt.metadata.degraded,true);
  assert.deepEqual(receipt.metadata.missing,['newsapi']);
  assert.equal((await scores()).length,1);
  const count=traffic.length;
  assert.equal((await backstop()).code,409);
  assert.equal(traffic.length,count);
});

for (const failure of ['refused','absent','zero']) {
  test('OpenAlex counts require every phrase through the same window • '+failure,async()=>{
    await preflight();
    let n=0;
    remoteFault=({hostname})=>{
      if(hostname!=='api.openalex.org')return;
      n++;
      if(failure==='zero')return Response.json({meta:{count:0}});
      if(n===1)return failure==='refused'?err(403):Response.json({meta:{}});
    };
    const run=await ingest();
    assert.equal(n,5);
    assert.equal(run.code,200);
    assert.equal(run.body.degraded,failure!=='zero');
    assert.equal(run.body.confidence,failure==='zero'?1:0.97);
    assert.equal(run.body.fwi_result.votes.length,10);
    assert.equal((await health('openalex'))[0].status,failure==='zero'?'healthy':'failed');
    const stored=await read(`select raw_value,metadata from signals where source='openalex' and date='${today}'`);
    if(failure==='zero'){
      assert.equal(stored.length,1);
      assert.equal(Number(stored[0].raw_value),0);
      assert.deepEqual(Object.values(stored[0].metadata.per_phrase),[0,0,0,0,0]);
    } else {
      assert.equal(stored.length,0);
      assert.deepEqual(run.body.missing,['openalex']);
    }
  });
}

test('a health acknowledgement cannot be later than the check confirming it',async()=>{
  await preflight();
  pause=async request=>{
    if(request.table!=='data_source_health'||request.op!=='read')return;
    const old=await health('newsapi');
    if(!old.length)return;
    pause=undefined;
    await db.exec(`update data_source_health set last_checked='${today}T05:55:00Z' where source='newsapi'`);
  };
  const run=await ingest();
  assert.equal(run.code,502);
  assert.equal(run.body.stage,'source health');
  const [receipt]=await receipts();
  assert.equal(receipt.metadata.healthy_sources,13);
  assert.deepEqual(receipt.metadata.health_errors,['newsapi']);
});

for (const loseFirst of [true,false]) {
  test('Vercel to collector, commentary, replay and release health • ' + (loseFirst?'reply lost after commit':'ordinary'), async t => {
    await preflight();
    const { run, calls, check } = await scheduler(t,{edge,ingest,interpret,read,put,loseFirst});
    const first = await run();
    assert.equal(first.code,200,JSON.stringify(first.body));
    assert.equal(first.body.status,'healthy',JSON.stringify(calls));
    assert.equal(first.body.insights_generated,true);
    assert.equal(first.body.ingest.attempts,loseFirst?2:1);
    const counts = traffic.length;
    assert.equal(calls.responses.filter(r=>r.resumed).length,loseFirst?1:0);
    at(today,'06:03');
    const again = await run();
    assert.equal(again.body.verified,true,JSON.stringify(again.body));
    assert.equal(again.body.skipped,true);
    assert.equal(traffic.length,counts);
    at(today,'06:20');
    assert.equal((await interpret()).body.cached,true);
    assert.equal(calls.model,1);
    assert.equal(calls.mail,0);
    at(today,'08:00');
    assert.equal((await backstop()).code,200);
    at(today,'09:15');
    const checked = await check();
    assert.equal(checked.code,200,JSON.stringify(checked.body));
    const parent = await read("select status,metadata from pipeline_runs where source='daily-cron'");
    const active = (await receipts()).filter(r=>r.status==='success');
    assert.equal(parent.length,1);
    assert.equal(parent[0].status,'success');
    assert.equal(parent[0].metadata.resumed,loseFirst);
    assert.equal(parent[0].metadata.cycle_id,active[0].metadata.cycle_id);
    assert.deepEqual(active.map(r=>r.metadata.collection_slot),['primary','backstop']);
    assert.equal((await read("select * from pipeline_runs where source='daily-interpretation'")).length,1);
    assert.equal((await read('select * from cached_insights')).length,1);
    assert.equal((await scores()).length,1);
    console.log('Daily cycle receipt',JSON.stringify({ loseFirst, ...calls, status:checked.body.status }));
  });
}

test('an unmatched cycle or changed receipt cannot resume a paid stage', async () => {
  await preflight();
  const same = { Authorization:'Bearer test-service', 'X-Pulse-Cycle':crypto.randomUUID() };
  const send = headers => ingest('?caller=vercel_daily',null,headers);
  assert.equal((await send(same)).code,200);
  const initial = traffic.length;
  assert.equal((await send({...same,'X-Pulse-Cycle':crypto.randomUUID()})).body.skipped,true);
  assert.equal((await send({...same,'X-Pulse-Cycle':'invalid'})).body.skipped,true);
  await db.exec(`update pipeline_runs set metadata=jsonb_set(metadata, '{fwi_result,overall_score}', '1')
    where source='ingest-signals' and status='success'`);
  const retry = await send(same);
  assert.equal(retry.code,503);
  assert.equal(retry.body.retry_suppressed,true);
  assert.equal(traffic.length,initial);
});

test('a missed interpretation and an unconfirmed alert recover independently, with no resends', async t => {
  await preflight();
  const { run, calls, check } = await scheduler(t,{
    edge,ingest,interpret,read,put,failCommentary:true,failMail:true,
  });
  const initial = await run();
  assert.equal(initial.code,500);
  assert.equal(initial.body.alert.accepted,false);
  assert.equal(calls.model,0);
  const [missed] = await read("select metadata,status from pipeline_runs where source='pipeline-alert'");
  assert.equal(missed.status,'error');
  const duplicate = await run();
  assert.equal(duplicate.code,503);
  const {subject,severity,incident_id} = missed.metadata;
  at(today,'06:20');
  assert.equal((await interpret()).body.persisted,true);
  at(today,'08:00');
  assert.equal((await backstop()).code,200);
  at(today,'09:15');
  const ack = (time, id) => put('pipeline_runs',{
    source:'pipeline-alert',status:'success',
    started_at:today+'T'+time+':00Z', completed_at:today+'T'+time+':01Z',
    metadata:{date:today,subject,severity,incident_id:id,ok:true,from:'test',message_id:'simulated-'+time},
  });
  const pending = await check();
  assert.deepEqual(pending.body.issues,['Alert delivery was unconfirmed']);
  await ack('09:05','different');
  assert.equal((await check()).code,503);
  await ack('09:10',incident_id);
  assert.equal((await check()).code,200);
  assert.equal((await run()).body.verified,true);
  assert.equal(calls.model,1);
  assert.equal(calls.mail,1);
  assert.equal((await scores()).length,1);
});

for (const validMirror of [true, false]) {
  test(`a wrong BLS series can only be rescued by a matching mirror column • ${validMirror}`, async () => {
    await preflight();
    const expected = 'LNU02048984', wrong = 'LNS14000000';
    const history = Array.from({ length: 72 }, (_, i) => ({
      year:String(2021 + Math.floor(i/12)), period:'M'+String(i%12+1).padStart(2,'0'),
      value:String(1000+Math.floor(i/12)**2*2+i%12),
    }));
    remoteFault = ({hostname,body}) => {
      if (hostname === 'api.bls.gov' && body.seriesid.length === 1 && body.seriesid[0] === expected)
        return Response.json({status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:wrong,data:history}]}});
      if (hostname === 'fred.stlouisfed.org')
        return new Response('observation_date,'+(validMirror?expected:wrong)+'\n'+
          history.map(row=>row.year+'-'+row.period.slice(1)+'-01,'+row.value).join('\n'));
    };
    const result=await ingest();
    assert.equal(result.code,200,JSON.stringify(result.body));
    assert.equal(result.body.degraded,!validMirror);
    assert.equal(result.body.confidence,validMirror?1:0.93);
    const rows=(await currentSignals()).filter(r=>r.source==='bls_incorporated');
    assert.equal(rows.length,Number(validMirror));
    assert.equal(traffic.filter(r=>r.name==='fred.stlouisfed.org').length,1);
    const vote=(await scores())[0].votes.find(v=>v.source==='bls_incorporated');
    assert.equal(vote?.value,validMirror?63:undefined);
    if (validMirror) {
      assert.equal(rows[0].metadata.via,'fred.stlouisfed.org');
      assert.equal(Number(rows[0].raw_value),1.73);
    }
  });
}

function jobReply(pathname, count, data) {
  const id = decodeURIComponent(pathname.split('/').at(-1));
  const items = Array.from({ length:count }, (_, i) => ({ title:'Example '+i }));
  return Response.json({ status_code:20000, tasks:[{ id, data, status_code:20000,
    result:[{ items, items_count:count }] }] });
}

test('the two prepared depths stay separate when the supplier returns exactly the limit', async () => {
  await prepare();
  remoteFault = ({ pathname }) => {
    if (!pathname.includes('/jobs/task_get/')) return;
    const trial = decodeURIComponent(pathname).includes('pulse-trial:');
    const depth = trial ? 100 : 10;
    return jobReply(pathname, depth, { depth:String(depth), language_code:'en', location_code:'2840' });
  };
  at(today,'05:40');
  assert.equal((await trials()).code, 200);
  at(today,'06:00');
  assert.equal((await ingest()).code, 200);
  for (const [source,n] of [['serpapi_jobs',10], ['trial_google_jobs',100]]) {
    const data = await read(`select raw_value,metadata from signals where source='${source}' and category<>'aggregate'`);
    assert.equal(data.length, 6);
    assert.ok(data.every(r => Number(r.raw_value) === n && r.metadata.at_cap === true && r.metadata.requested_depth === n));
  }
});

for (const [symptom, count, data] of [
  ['past the public depth',11],
  ['trial echo',3,{ depth:100 }],
  ['different country',3,{ location_code:2826 }],
  ['wrong phrase',3,{ keyword:'fractional CTO' }],
  ['wrong tag',3,{ tag:'pulse-trial:'+today+':cfo' }],
]) {
  test(`one Google Jobs result ${symptom} cannot change the public reading`, async () => {
    await preflight();
    remoteFault = ({ pathname }) => {
      if (pathname.includes('/jobs/task_get/') && decodeURIComponent(pathname).endsWith(':cfo')) return jobReply(pathname, count, data);
    };
    const result = await ingest();
    assert.equal(result.code, 200);
    assert.equal((await health('serpapi_jobs'))[0].status,'degraded');
    assert.equal(await sourceCount('serpapi_jobs'), 6);
    assert.deepEqual(await read("select raw_value from signals where source='serpapi_jobs' and category='cfo'"),[]);
    const [sum] = await read("select raw_value from signals where source='serpapi_jobs' and category='aggregate'");
    assert.equal(Number(sum.raw_value),5);
    const attempts = traffic.length;
    assert.equal((await ingest()).body.skipped, true);
    assert.equal(traffic.length,attempts);
  });
}

for (const [symptom, count, data] of [['over depth',101],['primary echo',5,{depth:10}]]) {
  test(`trial Jobs ${symptom} withholds the trial batch without cancelling public collection`, async () => {
    await prepare();
    at(today,'05:40');
    remoteFault = ({ pathname }) => {
      if (pathname.includes('/jobs/task_get/')) return jobReply(pathname, count, data);
    };
    const result = await trials();
    assert.equal(result.code,502);
    assert.match(result.body.report.trial_google_jobs,/^failed/);
    assert.equal(await sourceCount('trial_google_jobs'),0);
    remoteFault = undefined;
    at(today,'06:00');
    assert.equal((await ingest()).code,200);
    assert.equal(await sourceCount('serpapi_jobs'),7);
    assert.equal((await health('serpapi_jobs'))[0].status,'healthy');
  });
}

test('wrong depth in a saved request is visible on replay and blocks only the affected collection', async () => {
  await preflight();
  await db.exec(`update pipeline_runs set metadata = jsonb_set(metadata,'{request,depth}', '100'::jsonb)
    where source='prepare-dataforseo-jobs'`);
  const attempts=traffic.length;
  assert.equal((await prepare()).code,409);
  assert.equal(traffic.length,attempts);
  const result=await ingest();
  assert.equal(result.code,200);
  assert.equal((await health('serpapi_jobs'))[0].status,'failed');
  assert.equal(await sourceCount('serpapi_jobs'),0);
  assert.equal(traffic.slice(attempts).filter(r=>r.path.includes('/jobs/task_')).length,0);
  assert.equal(await sourceCount('trial_google_jobs'),6);
});

for (const code of [401, 403, 429, 503]) {
  test(`a refused Jobs submission reaches the input watch without raw text or a second bill • ${code}`, async () => {
    const marker = 'NOT_FOR_PUBLIC_DISPLAY';
    remoteFault = ({ pathname }) => pathname.endsWith('/task_post') &&
      Response.json({ tasks: [], status_message: marker }, { status: code });
    assert.equal((await prepare()).code, 502);
    at(today, '05:40');
    await trials();
    at(today, '06:00');
    await ingest();
    for (const time of ['06:00', '08:00']) {
      if (time === '08:00') { at(today, time); await backstop(); }
      const { data } = await query({ table: 'data_source_health', op: 'read', filters: [['eq', 'source', 'serpapi_jobs']] });
      assert.equal(data[0].status, 'failed');
      assert.doesNotMatch(JSON.stringify(data), new RegExp(marker));
      const alerts = findInputAlerts({ today, inputs: { serpapi_jobs: { missed: [today] } }, health: data });
      assert.deepEqual(alerts.map(a => a.rule), code === 401 || code === 403 ? ['account'] : ['unconfirmed'], time);
    }
    assert.equal(traffic.filter(c => c.path.endsWith('/task_post')).length, 1);
  });
}

test('untrusted provider text stays out of collector responses, logs and receipts', async () => {
  const marker = 'NOT_FOR_PUBLIC_DISPLAY';
  const log = [];
  const prior = { error: console.error, warn: console.warn, log: console.log };
  try {
    for (const name of Object.keys(prior)) console[name] = (...items) => log.push(items);
    assert.equal((await prepare()).code, 200);
    at(today, '05:40');
    remoteFault = ({ hostname }) => {
      if (['wikimedia.org', 'hn.algolia.com', 'api.search.brave.com', 'api.adzuna.com'].includes(hostname)) {
        throw new Error(`Connection failure https://example.invalid/${marker}?private=1`);
      }
      if (hostname === 'api.openalex.org') return Response.json({ error: marker }, { status: 400 });
      if (hostname === 'newsapi.org') return new Response(marker);
    };
    const trial = await trials();
    at(today, '06:00');
    const daily = await ingest();
    const snapshots = await read("select source, metadata from data_source_health where status = 'failed'");
    assert.ok(snapshots.some(row => row.source === 'openalex'));
    assert.ok(snapshots.some(row => row.source === 'trial_wikipedia'));
    const ledger = await read('select source, error, metadata from pipeline_runs');
    assert.doesNotMatch(JSON.stringify([trial, daily, log, snapshots, ledger]), new RegExp(marker));
  } finally { Object.assign(console, prior); }
});

test('service-only diagnostics never downgrade Mediastack and never repeat provider errors', async () => {
  const fetch = edge.fetch;
  const requests = [];
  const marker = 'DO_NOT_RETAIN';
  try {
    edge.fetch = async (url, opts) => {
      const { hostname, protocol, searchParams } = new URL(url);
      if (hostname === 'api.mediastack.com') {
        requests.push({ protocol, redirect: opts?.redirect, scoped: searchParams.get('access_key') === 'fixture value/with punctuation' });
        return Response.json({ error: { code: '401', message: 'HTTP 401 ' + marker } });
      }
      if (hostname === 'api.openalex.org') return Response.json({ error: marker });
      if (hostname === 'content.guardianapis.com') return Response.json({ response: { message: marker } });
      if (hostname === 'api.dataforseo.com') return Response.json({ status_code: 40100, status_message: marker });
      if (hostname === 'api.search.brave.com') return Response.json({ results: [] });
      if (hostname === 'hn.algolia.com') return Response.json({ hits: [], nbHits: 0 });
      throw Error('No external transport');
    };
    for (const path of ['relevance', 'repairs', 'openalex', 'dataforseo']) {
      const result = await trials('?diagnose=' + path);
      assert.equal(result.code, 200);
      assert.doesNotMatch(JSON.stringify(result), /DO_NOT_RETAIN|fixture value/);
    }
    assert.deepEqual(requests, Array(4).fill({ protocol: 'https:', redirect: 'error', scoped: true }));
    assert.equal((await read('select * from pipeline_runs')).length, 0);
  } finally { edge.fetch = fetch; }
});
