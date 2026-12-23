import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { edgeFixture, today } from './fixtures/edge.mjs';
import { reading as fullReading } from './fixtures/reading.mjs';
import { deliveryPage } from '../supabase/functions/_shared/delivery.ts';
import { selected, toExportRow } from '../supabase/functions/_shared/pulse-export.ts';
import { postgres, queryDatabase, migration } from './fixtures/postgres.mjs';
import { currentRelease, METHOD_V2_ID, METHOD_V2_EFFECTIVE } from '../supabase/functions/_shared/fwi-method.ts';

const db = await postgres();
after(() => db.close());
const query = queryDatabase(db);
let failure, lastRpc;
const fixture = edgeFixture(request => {
  if (request.op === 'rpc') lastRpc = request;
  if (failure && failure(request)) return { data: null, error: { message: 'injected database error' } };
  return query(request);
});
const calculate = await fixture.load('calculate-fwi');
const write = async (table, data) => {
  const result = await query({ table, op: 'insert', filters: [], data });
  assert.ifError(result.error);
};
const rows = async sql => (await db.query(sql)).rows;
const snapshot = () => rows(`select s.overall_score, s.metadata->'band' as band,
  (select jsonb_agg(m order by rank) from movers m where m.date=s.date) as roles,
  (select count(*)::int from measurement_revisions where entity='fwi_score') as revisions
  from fwi_scores s where date='${today}'`);
const method = { id: METHOD_V2_ID, effective: METHOD_V2_EFFECTIVE, link_offset: -9.5, link_window: { n: 28, first: '2026-09-28', last: '2026-10-25' } };
const reading = (source, n, category = 'value', date = today) => ({
  date, source, signal_type: source === 'adzuna' ? 'demand' : source === 'newsapi' ? 'momentum' : 'supply',
  category, raw_value: n, normalized_value: n,
});
const signals = [
  reading('adzuna', 55, 'cfo'), reading('adzuna', 65, 'ceo'),
  reading('bls_incorporated', 40), reading('census_bfs_pbs', 60), reading('newsapi', 70),
];

test('a month is stale after the third calendar month, across years too', () => {
  assert.equal(currentRelease('2026-10', '2027-01-31'), true);
  for (const period of ['2026-09', '2027-01', '2027-02', '2026-13', 'bad']) {
    assert.equal(currentRelease(period, '2027-01-31'), false);
  }
});

test('an empty, context-only or all-carried day cannot publish', async () => {
  await write('fwi_scores', { date: METHOD_V2_EFFECTIVE, overall_score: 50, demand_score: 50,
    supply_score: 50, momentum_score: 50, metadata: { method } });
  assert.equal((await calculate('?date=2026-02-30')).code, 400);
  assert.equal((await calculate('?date=2026-12-23')).code, 400);
  assert.equal((await calculate()).code, 404);
  await write('signals', { ...reading('openalex', 40), signal_type: 'context' });
  assert.equal((await calculate()).code, 422);
  await write('signals', [reading('adzuna', 45, 'cmo', '2026-12-21'), reading('newsapi', 65, 'value', '2026-12-21')]);
  assert.equal((await calculate()).code, 422);
  assert.deepEqual(await snapshot(), []);
  assert.equal(lastRpc, undefined);
});

test('failed link lookup and a dry run leave publication untouched', async () => {
  await write('signals', signals);
  failure = r => r.table === 'fwi_scores' && r.filters.some(([op]) => op === 'gte');
  assert.equal((await calculate()).code, 500);
  failure = null;
  const preview = await calculate('?dry_run=1');
  assert.equal(preview.code, 200);
  assert.equal(preview.body.dry_run, true);
  // 60 × .5 + 50 × .2 + 70 × .3 - 9.5 = 51.5.
  assert.equal(preview.body.overall_score, 52);
  assert.deepEqual(await snapshot(), []);
});

test('two writers see one first publication and one complete set of roles', async () => {
  const results = await Promise.all([calculate(), calculate()]);
  assert.deepEqual(results.map(r => r.code), [200, 200]);
  assert.deepEqual(results.map(r => r.body.kept).sort(), [false, true]);
  assert.deepEqual(results.map(r => r.body.overall_score), [52, 52]);
  const [first] = await snapshot();
  assert.equal(first.roles.length, 2);
  assert.equal(first.revisions, 2); // seam plus today
  assert.equal(lastRpc.data.p_force, false);
  const competing = structuredClone(lastRpc);
  competing.data.p_score = fullReading(today, { shift: 1 });
  assert.notEqual(competing.data.p_score.overall_score, first.overall_score);
  competing.data.p_movers = [];
  const lost = await query(competing);
  assert.equal(lost.data.kept, true);
  assert.equal(lost.data.record.overall_score, 52);
  assert.deepEqual(await snapshot(), [first]);
});

test('failed replacement rolls back score, movers and the append-only revision', async () => {
  const first = await snapshot();
  const bad = structuredClone(lastRpc);
  bad.data.p_force = true;
  bad.data.p_score = fullReading(today, { shift: 1 });
  assert.notEqual(bad.data.p_score.overall_score, first[0].overall_score);
  bad.data.p_movers[1].rank = 0;
  assert.equal((await query(bad)).error.code, '23514');
  assert.deepEqual(await snapshot(), first);
  bad.data.p_movers = [];
  bad.data.p_score.metadata.votes = [];
  assert.match((await query(bad)).error.message, /unmeasured/);
  assert.deepEqual(await snapshot(), first);
});

test('revised inputs do not rewrite a public score without a deliberate correction', async () => {
  await db.exec(`update signals set normalized_value=85 where date='${today}' and category='cfo'`);
  assert.equal((await calculate()).body.overall_score, 52);
  assert.equal((await calculate('?dry_run=1')).body.overall_score, 59);
  const changed = await calculate('?force=true');
  assert.equal(changed.body.overall_score, 59);
  assert.equal((await calculate()).body.overall_score, 59);
  const [current] = await snapshot();
  assert.equal(current.roles.length, 2);
  assert.equal(current.revisions, 3);
  assert.deepEqual((await rows(`select normalized_value from measurement_revisions
    where entity='fwi_score' order by revision_id`)).map(r => Number(r.normalized_value)), [50, 52, 59]);
});

test('the RPC is isolated and rolling the migration back preserves published data', async () => {
  const grants = await rows(`select grantee from information_schema.routine_privileges
     where routine_name='publish_fwi_v2' and privilege_type='EXECUTE'`);
  assert.ok(grants.some(g => g.grantee === 'service_role'));
  assert.ok(grants.every(g => !['PUBLIC', 'anon', 'authenticated'].includes(g.grantee)));
  const before = await snapshot();
  await db.exec(migration('029', 'rollbacks'));
  assert.deepEqual(await snapshot(), before);
  await db.exec(migration('029'));
  assert.deepEqual(await snapshot(), before);
});

test('a missing supply pillar is null and the two measured weights renormalise in storage and preview', async () => {
  const date = '2026-11-20';
  await write('signals', [reading('adzuna', 55, 'cfo', date), reading('newsapi', 70, 'value', date)]);
  const preview = await calculate('?date='+date+'&dry_run=1');
  assert.equal(preview.code, 200);
  assert.equal(preview.body.supply_score, null);
  const result = await calculate('?date='+date);
  assert.equal(result.code, 200, JSON.stringify(result.body));
  assert.equal(result.body.overall_score, preview.body.overall_score);
  const [{ supply_score, weights, metadata }] = await rows(`select * from fwi_scores where date='${date}'`);
  assert.equal(supply_score, null);
  assert.equal(weights.demand, 0.625);
  assert.equal(weights.supply, 0);
  assert.ok(Math.abs(weights.culture-0.375) < 1e-12);
  assert.equal(metadata.has_supply_data, false);
  assert.equal(metadata.data_quality.supply, 'unmeasured');
  for (const field of ['weight', 'flag', 'vote']) {
    const bad = structuredClone(lastRpc);
    bad.data.p_force = true;
    const proposal = bad.data.p_score;
    if (field === 'weight') proposal.weights.supply = 0.2;
    if (field === 'flag') proposal.metadata.has_supply_data = true;
    if (field === 'vote') proposal.metadata.votes.push({ pillar: 'supply', source: 'serpapi_linkedin', value: 0 });
    assert.match((await query(bad)).error.message, /unmeasured/);
  }
  await db.exec(migration('029','rollbacks'));
  assert.equal((await rows(`select supply_score from fwi_scores where date='${date}'`))[0].supply_score,null);
  await db.exec(migration('029'));
});

for (const [source,date] of [['newsapi','2026-11-02'],['adzuna','2026-11-10']]) {
  test('one measured pillar cannot pass the preview and then fail a database constraint for '+source,async()=>{
    await write('signals',[reading(source,55,source==='adzuna'?'cfo':'value',date)]);
    for(const query of ['&dry_run=1','']) {
      const response=await calculate('?date='+date+query);
      assert.equal(response.code,422);
      assert.match(response.body.error,/demand or culture/);
    }
    assert.deepEqual(await rows(`select * from fwi_scores where date='${date}'`), []);
  });
}

test('a changed carried vote with unchanged score and confidence creates one reproducible correction', async () => {
  const date = '2026-12-20';
  const first = fullReading(date);
  const corrected = fullReading(date, { carry: 'bls_incorporated' });
  assert.equal(first.overall_score, corrected.overall_score);
  assert.equal(first.confidence, corrected.confidence);
  const put = p_score => query({ op:'rpc', table:'publish_fwi_v2', data:{p_score,p_movers:[],p_force:true} });
  const revisions = () => rows(`select to_jsonb(r) as item from measurement_revisions r
    where entity='fwi_score' and observed_on='${date}' order by revision_id`);
  assert.ifError((await put(first)).error);
  assert.ifError((await put(corrected)).error);
  assert.ifError((await put(corrected)).error);
  corrected.metadata.method.computed_at='2026-12-22T10:30:00Z';
  corrected.metadata.votes.reverse();
  corrected.metadata.sources.reverse();
  corrected.metadata.official_supply_error='private fixture';
  corrected.notes='internal';
  const reordered = await put(corrected);
  assert.ifError(reordered.error);
  assert.deepEqual(reordered.data.record.metadata.votes, [...corrected.metadata.votes].reverse());
  const history=await revisions();
  assert.equal(history.length,2);
  const receipts=history.map(({item})=>toExportRow(item));
  assert.deepEqual(receipts.map(r=>r.value.normalized),[49,49]);
  assert.deepEqual(receipts.map(r=>r.provenance.votes.find(v=>v.carried).source),['trial_trends','bls_incorporated']);
  assert.deepEqual(receipts.map(r=>r.provenance.coverage),[0.93,0.93]);
  assert.ok(!JSON.stringify(history).includes('private fixture'));
  assert.ok(!JSON.stringify(receipts).includes('internal'));
  const high=corrected.metadata.band.high;
  await db.query("update fwi_scores set metadata=jsonb_set(metadata, '{band,high}', to_jsonb($1::int)) where date=$2",[high+1,date]);
  const changedBand = await revisions();
  assert.equal(changedBand.length,3);
  assert.equal(toExportRow(changedBand[2].item).provenance.band.high,high+1);
  await db.query("update fwi_scores set metadata=jsonb_set(metadata, '{synthetic}', 'true') where date=$1",[date]);
  const flagged=await revisions();
  assert.equal(flagged.length,4);
  assert.equal(selected(flagged[3].item,new Set()),false);
  assert.equal(selected(flagged[3].item,new Set(['synthetic'])),true);
});

test('restoring and reapplying evidence tracking neither rewrites nor erases history', async()=>{
  const revisions=()=>rows('select revision_id,metadata from measurement_revisions order by revision_id');
  const previous=await revisions();
  await db.exec(migration('031'));
  await db.exec(migration('031','rollbacks'));
  assert.deepEqual(await revisions(),previous);
  await db.exec(migration('031'));
  assert.deepEqual(await revisions(),previous);
  await assert.rejects(db.exec('delete from measurement_revisions'),/append-only/);
  assert.deepEqual(await revisions(),previous);
});

test('a changed signal identity withdraws the old key, even if its measured value did not change',async()=>{
  await write('signals',reading('adzuna',15,'cfo','2026-12-03'));
  const sql="select op,category from measurement_revisions where entity='signal' and observed_on='2026-12-03' order by revision_id";
  await db.query("update signals set category='cto' where date='2026-12-03'");
  await db.query("update signals set category='cto' where date='2026-12-03'");
  assert.deepEqual(await rows(sql),[{op:'insert',category:'cfo'},{op:'delete',category:'cfo'},{op:'insert',category:'cto'}]);
});
test('a supply simulation label alone causes a withdrawal, and an observation date correction retires the old identity',async()=>{
  const date='2026-04-14';
  await write('fwi_scores',{date,overall_score:48,demand_score:44,momentum_score:43,supply_score:66,confidence:0.6,
    metadata:{data_quality:{supply:'measured'}}});
  await db.query("update fwi_scores set metadata=jsonb_set(metadata, '{data_quality,supply}', '\"simulated_estimate\"') where date=$1",[date]);
  await db.query("update fwi_scores set date='2026-04-15' where date=$1",[date]);
  const revisions=await rows("select to_jsonb(r) as item from measurement_revisions r where observed_on between '2026-04-14' and '2026-04-15' order by revision_id");
  assert.deepEqual(revisions.map(x=>[x.item.op,x.item.observed_on]),[
    ['insert',date],['update',date],['delete',date],['insert','2026-04-15']
  ]);
  const {projectRevision}=await import('../supabase/functions/_shared/pulse-export.ts');
  assert.equal(projectRevision(revisions[1].item,new Set()).op,'delete');
  assert.equal(projectRevision(revisions[3].item,new Set()),null);
  assert.equal(projectRevision(revisions[3].item,new Set(['synthetic'])).provenance.simulated,true);
});
test('031 reversal preserves revisions and the restored 026 trigger still appends',async()=>{
  const count=async()=>Number((await rows('select count(*) from measurement_revisions'))[0].count);
  const before=await count();
  await db.exec(migration('031','rollbacks'));
  assert.equal(await count(),before);
  await db.query("update signals set normalized_value=16 where date='2026-12-03'");
  assert.equal(await count(),before+1);
  await db.exec(migration('031'));
  await db.exec(migration('031'));
  assert.equal(await count(),before+1);
});

test('even a forced correction cannot change the fixed link or introduce contradictory votes', async () => {
  const date='2026-12-18';
  const submit = p_score => query({ op:'rpc', table:'publish_fwi_v2', data:{p_score,p_movers:[],p_force:true} });
  const good=fullReading(date);
  assert.ifError((await submit(good)).error);
  const original=await rows(`select overall_score,metadata from fwi_scores where date='${date}'`);
  const count=async()=>Number((await rows('select count(*) from measurement_revisions'))[0].count);
  const before=await count();
  const invalid = {
    'relinked votes': () => fullReading(date,{offset:-1.5}),
    'different base': r => { r.metadata.method.link_window.first='2026-09-27'; },
    'short link': r => { r.metadata.method.link_window.n=27; },
    'contradictory vote': r => { r.metadata.votes[0].value=1; },
    'inconsistent demand': r => { r.demand_score+=5; },
    'inconsistent supply': r => { r.supply_score-=5; },
    'inconsistent culture': r => { r.momentum_score+=5; },
    'inconsistent total within band': r => { r.overall_score+=2; },
    'inconsistent coverage': r => { r.confidence=1; },
    'irreproducible sources': r => { delete r.metadata.sources; },
    'nontext source': r => { r.metadata.sources.push(0); },
    'weight drift': r => { r.weights.demand+=0.02; },
    'missing weight': r => { delete r.weights.culture; },
    'bad interval despite correct total': r => { r.metadata.band={low:0,high:100}; },
    'wrong band type': r => { r.metadata.band.low=String(r.metadata.band.low); },
    'wrong score type': r => { r.overall_score=String(r.overall_score); },
    'wrong supply label': r => { r.metadata.data_quality.supply='unmeasured'; },
    'wrong supply denominator': r => { r.metadata.data_quality.supply_signal_count=9; },
    'text demand denominator': r => { r.metadata.data_quality.demand_signal_count='3'; },
    'null culture denominator': r => { r.metadata.data_quality.culture_signal_count=null; },
    'wrong culture label': r => { r.metadata.data_quality.culture='unmeasured'; },
    'invented link window': r => { r.metadata.method.link_window.simulated=true; },
    'conditional estimate': r => { r.metadata.data_quality.estimated=true; },
    'same count, duplicate source': r => { r.metadata.votes[1]=r.metadata.votes[0]; },
    'invented source': r => { r.metadata.votes[0].source='weight'; },
    'wrong pillar': r => { r.metadata.votes[0].pillar='supply'; },
    'future vote': r => { r.metadata.votes[0].as_of='2026-12-19'; },
    'missing value': r => { delete r.metadata.votes[0].value; },
    'false precision': r => { r.metadata.votes[0].value+=0.01; },
    'numeric string': r => { r.metadata.votes[0].value='55'; },
    'guessed': r => { r.metadata.votes[0].estimated=true; },
    'nested scenario': r => { r.metadata.votes[0].metadata={synthetic:true}; },
    'synthetic day': r => { r.metadata.simulated=true; },
    'wrong carry': r => { r.metadata.votes[0].carried=true; },
    'expired carry': r => { Object.assign(r.metadata.votes[0],{carried:true,as_of:'2026-12-11'}); },
    'missing carry disclosure': r => { r.metadata.data_quality.carried_votes=[]; },
  };
  for (const [label, mutate] of Object.entries(invalid)) {
    const draft=structuredClone(good);
    assert.ok((await submit(mutate(draft) ?? draft)).error, label);
    assert.deepEqual(await rows(`select overall_score,metadata from fwi_scores where date='${date}'`),original);
  }
  assert.equal(await count(),before);
});

test('a corrupt score revision cannot cross a delivery checkpoint as measured data', async () => {
  const seed=await query({op:'rpc',table:'publish_fwi_v2',data:{p_score:fullReading('2026-12-17'),p_movers:[],p_force:true}});
  assert.ifError(seed.error);
  const entry=(await rows(`select to_jsonb(r) as item from measurement_revisions r
    where entity='fwi_score' and observed_on='2026-12-17' order by revision_id limit 1`))[0].item;
  const send = value => deliveryPage([value], 0, 100, new Set(), new Date('2099-01-01'));
  assert.equal(send(entry).rows[0].provenance.votes.length,10);
  const old=structuredClone(entry);
  delete old.metadata.votes;
  delete old.metadata.weights;
  delete old.metadata.sources;
  assert.equal(send(old).rows[0].measured,true);
  for (const patch of [
    m => m.votes.push({...m.votes[0]}),
    m => { m.votes=null; },
    m => { m.method.link_offset=-4.5; },
    m => { m.confidence=1; },
    m => { m.votes[0].estimated=true; },
    m => { m.votes[1].value=789; },
  ]) {
    const bad=structuredClone(entry);
    patch(bad.metadata);
    assert.equal(send(bad),null);
    bad.op='delete';
    assert.equal(send(bad).rows[0].value.normalized,null);
  }
});

test('the transaction and export agree on seeded band boundaries across missing, carried and fresh supply', async () => {
  const submit = (p_score, p_force) => query({ op:'rpc', table:'publish_fwi_v2', data:{p_score,p_movers:[],p_force} });
  for (let i=0; i<9; i++) {
    const day = '2026-11-' + (21+i);
    const record = fullReading(day, { carry: [null,'bls_incorporated','trial_trends'][i%3],
      shift:i-4, withoutSupply:i%3===2 });
    record.metadata.has_supply_data = record.supply_score !== null;
    const bad = structuredClone(record);
    bad.metadata.band.low -= 2;
    assert.match((await submit(bad,false)).error?.message??'', /Inconsistent v2 band/);
    assert.equal((await rows(`select * from fwi_scores where date='${day}'`)).length, 0);
    assert.ifError((await submit(record,false)).error);
    bad.metadata.band.low += 1;
    assert.ifError((await submit(bad,true)).error);
    const items = await rows(`select to_jsonb(r) as item from measurement_revisions r
      where entity='fwi_score' and observed_on='${day}' order by revision_id`);
    assert.equal(items.length,2);
    const page = deliveryPage(items.map(r=>r.item), 0, 100, new Set(), new Date('2099-01-01'));
    assert.equal(page.rows.length,2);
    assert.equal(page.rows[1].provenance.band.low,bad.metadata.band.low);
  }
});
