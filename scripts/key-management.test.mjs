// Entirely synthetic owner, usage and revocation checks. No network or live sessions.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { edgeFixture, origin } from './fixtures/edge.mjs';
import { migration, queryDatabase } from './fixtures/postgres.mjs';
import { reading } from './fixtures/reading.mjs';

const db = new PGlite();
after(() => db.close());
await db.exec('create schema auth; create table auth.users (id uuid primary key);');
const initial = migration('001');
await db.exec(initial.slice(initial.indexOf('CREATE TABLE api_keys'), initial.indexOf('-- Row Level Security')));
await db.exec(migration('015'));
await db.exec(migration('030'));
const owners=(await db.query('insert into auth.users select gen_random_uuid() from generate_series(1,2) returning id')).rows;
const query = queryDatabase(db);
let failure, writes=0, reads=0;
const fixture = edgeFixture(async request => {
  if (request.table === 'fwi_scores') return { data:request.filters.some(([op])=>op==='eq') ? null : reading() };
  if (request.table === 'movers') return {data:[]};
  assert.equal(request.table, 'api_keys');
  if(request.op==='read')reads++;else writes++;
  if (failure) {
    const value = await failure(request);
    if (value) return value;
  }
  const result=await query(request);
  if (result.error) return result;
  const select = request.filters.find(([op])=>op==='select');
  if (select?.[2]?.head) return { data:null,count:result.data.length };
  if (!select || !result.data) return result;
  const cols = select[1].split(/,\s*/);
  const project = row => Object.fromEntries(cols.map(k=>[k,row[k]]));
  return { data:Array.isArray(result.data)?result.data.map(project):project(result.data) };
});
globalThis.fixtureClient.auth={ getUser:async token=>({data:{user:owners[Number(token)]??null}}) };
await fixture.load('manage-api-key');
const manage = globalThis.fixtureHandler;
await fixture.load('fwi-api');
const current = globalThis.fixtureHandler;

function api(method='GET', owner=0, id='') {
  const headers = owner === null ? {} : { Authorization: 'Bearer '+owner };
  const body=method==='POST'?JSON.stringify({label:'Fixture'}):null;
  return manage(new Request(origin+'/manage-api-key'+(id?'?id='+id:''),{method,headers,body}));
}
function use(key) {
  return current(new Request(origin+'/fwi-api/current',{headers:key?{'x-api-key':key}:{}}));
}
const writeCount = async id => (await db.query('select requests_used from api_keys where id=$1',[id])).rows[0].requests_used;
let first;
test.beforeEach(()=>{failure=undefined;writes=0;reads=0;});

test('anonymous index reads never require account state or touch the usage table',async()=>{
  const result=await use();
  assert.equal(result.status,200);
  assert.match(result.headers.get('cache-control'),/public/);
  assert.equal(reads+writes,0);
  assert.equal((await api('GET',null)).status,401);
  assert.equal((await api('POST',9)).status,401);
  assert.equal(writes,0);
});

test('a database problem is never an empty list or permission to mint',async()=>{
  failure=()=>({data:null,error:{message:'internal'}});
  for(const method of ['GET','POST']) {
    const response=await api(method);
    assert.equal(response.status,503);
    assert.ok(!(await response.text()).includes('internal'));
  }
  assert.equal(writes,0);
});

test('mint and list separate the one-time value from private, owner-only usage receipts',async()=>{
  const response=await api('POST');
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  first=await response.json();
  assert.ok(first.id && first.key);
  const owner=await api();
  assert.match(owner.headers.get('cache-control'),/no-store/);
  const {keys}=await owner.json();
  assert.equal(keys.length,1);
  assert.equal(keys[0].id,first.id);
  assert.equal(keys[0].requests_limit,1000);
  assert.ok(!('key_hash' in keys[0] || 'key' in keys[0]));
  assert.ok(!JSON.stringify(keys).includes(first.key));
  assert.equal((await (await api('GET',1)).json()).keys.length,0);
  assert.equal((await api('DELETE',1,first.id)).status,404);
  assert.equal((await api('DELETE',0)).status,400);
});

test('two simultaneous requests consume two slots and keyed responses cannot be shared',async()=>{
  const requests=await Promise.all([use(first.key),use(first.key)]);
  for(const response of requests){
    assert.equal(response.status,200);
    assert.match(response.headers.get('cache-control'),/private, no-store/);
    assert.match(response.headers.get('vary'),/x-api-key/i);
  }
  assert.deepEqual(requests.map(r=>Number(r.headers.get('x-ratelimit-remaining'))).sort(),[998,999]);
  assert.equal(await writeCount(first.id),2);
});
test('the last slot cannot be claimed twice and the next UTC date resets usage',async()=>{
  await db.query('update api_keys set requests_used=999 where id=$1',[first.id]);
  const requests=await Promise.all([use(first.key),use(first.key)]);
  assert.deepEqual(requests.map(r=>r.status).sort(),[200,429]);
  assert.equal(await writeCount(first.id),1000);
  await db.query("update api_keys set last_used_at='2026-12-21T23:59:59Z' where id=$1",[first.id]);
  assert.equal((await use(first.key)).status,200);
  assert.equal(await writeCount(first.id),1);
});
test('metering failure is visible, does not imply a bad key and never replays a lost write receipt',async()=>{
  failure=()=>({error:{code:'offline'}});
  assert.equal((await use(first.key)).status,503);
  failure=({op})=>op==='update'?{error:{code:'unknown'}}:null;
  assert.equal((await use(first.key)).status,503);
  assert.equal(writes,1);
});
test('an explicit conflict has a finite retry budget',async()=>{
  failure=({op})=>op==='update'?{data:null}:null;
  assert.equal((await use(first.key)).status,503);
  assert.equal(writes,3);
});
test('a fifth active key is the last per owner, even if the Edge count goes stale',async()=>{
  for(let n=0;n<4;n++)assert.equal((await api('POST')).status,200);
  assert.equal((await api('POST')).status,400);
  assert.equal((await api('POST',1)).status,200);
  failure=({op})=>op==='read'?{count:4}:null;
  const denied=await api('POST');
  assert.equal(denied.status,400);
  assert.equal((await denied.json()).error,'key_limit_reached');
});
test('revocation requires an active owned match and an acknowledgement, freeing a single slot',async()=>{
  failure=({op})=>op==='update'?{error:{message:'unavailable'}}:null;
  assert.equal((await api('DELETE',0,first.id)).status,503);
  failure=undefined;
  const response=await api('DELETE',0,first.id);
  assert.deepEqual(await response.json(),{id:first.id,revoked:true});
  assert.equal((await api('DELETE',0,first.id)).status,404);
  assert.equal((await use(first.key)).status,401);
  const listing = await manage(new Request(origin+'/manage-api-key?active=true',{headers:{Authorization:'Bearer 0'}}));
  const {keys} = await listing.json();
  assert.equal(keys.length,4);
  assert.ok(keys.every(k=>k.is_active && k.id!==first.id));
  assert.equal((await (await api()).json()).keys.length,5);
  assert.equal((await api('POST')).status,200);
  assert.equal((await api('POST')).status,400);
});
test('applying and undoing the limit preserves existing rows',async()=>{
  const before=await db.query('select count(*) from api_keys');
  await db.exec(migration('030'));
  await db.exec(migration('030','rollbacks'));
  assert.deepEqual((await db.query('select count(*) from api_keys')).rows,before.rows);
});
