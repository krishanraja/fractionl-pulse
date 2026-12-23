import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { migration, postgres, queryDatabase } from './fixtures/postgres.mjs';

const db = await postgres();
after(() => db.close());
await db.exec(
  "alter table measurement_revisions alter column recorded_at set default '2026-12-22T06:05:00Z'::timestamptz",
);
const query = queryDatabase(db);
const rows = async (sql, values = []) => (await db.query(sql, values)).rows;
const tally = (inserted, duplicate = 0, refused = 0, received = inserted + duplicate + refused) => ({
  received,
  inserted,
  duplicate,
  refused,
  refusals: [],
});
const consumer = 'ai-observatory';
const receipt = (from, through, stats, refused_sources = []) => ({
  consumer,
  from,
  through,
  tally: stats,
  refused_sources,
});
let calls = 0, fail;
const edge = edgeFixture((req) => {
  calls++;
  if (fail) {
    const result = fail(req);
    if (result) return result;
  }
  return query(req);
}, { PULSE_EXPORT_TOKEN: 'fixture-token' });
await edge.load('pulse-export');
edge.now = Date.parse(today + 'T12:00:00Z');
async function issue(route, body, token = 'Bearer fixture-token') {
  const response = await globalThis.fixtureHandler(
    new Request(origin + '/functions/v1/pulse-export/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: token },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { code: response.status, ...await response.json() };
}
const ack = (body) => issue('ack', body);
const coverage = () => issue('coverage?consumer=' + consumer);
const report = async (source) => (await coverage()).sources.find((r) => r.source === source);
const snapshot = async () =>
  rows(`select consumer,through_revision_id,acked_at,last_receipt,
  (select count(*) from export_receipts where consumer=c.consumer) as receipts from export_checkpoints c order by consumer`);
const signal = (source, category, day = today) => ({
  source,
  category,
  date: day,
  signal_type: source === 'newsapi' ? 'momentum' : 'demand',
  normalized_value: 43,
  raw_value: 6,
});
const insert = async (row) => {
  assert.ifError((await query({ table: 'signals', op: 'insert', filters: [], data: row })).error);
  return Number((await rows('select max(revision_id) as id from measurement_revisions'))[0].id);
};

test('require the configured bearer before storage access', async () => {
  for (const token of ['', 'wrong', 'fixture-token', 'Basic fixture-token']) {
    const n = calls;
    assert.equal((await issue('revisions', undefined, token)).code, 401);
    assert.equal(calls, n);
  }
});
test('an unnamed report cannot claim delivery and unmeasured rows never establish coverage', async () => {
  await insert(signal('adzuna', 'cfo'));
  await insert({ ...signal('serpapi_jobs', 'cfo'), metadata: { synthetic: true } });
  const data = await issue('coverage');
  assert.equal(data.code, 200);
  assert.equal(data.checkpoint, null);
  assert.equal(data.states.delivered, undefined);
  assert.equal(data.sources.length, 11);
  assert.equal(data.sources.find((s) => s.source === 'serpapi_jobs').state, 'no_evidence');
  assert.equal((await report('adzuna')).state, 'not_exported');
});
test('filtered pages make cursor progress without returning a synthetic observation', async () => {
  const first = await issue('revisions?after=0&limit=1');
  assert.equal(first.next_after, 1);
  assert.equal(first.rows.length, 1);
  assert.equal(first.rows[0].value.raw_unit, 'job_postings');
  const next = await issue('revisions?after=1&limit=1');
  assert.equal(next.next_after, 2);
  assert.equal(next.returned, 0);
  assert.equal(next.has_more, true);
  const detail = await issue('revisions?after=1&include=synthetic');
  assert.equal(detail.rows[0].measured, false);
  assert.equal(detail.rows[0].provenance.synthetic, true);
});
for (
  const [name, body] of Object.entries({
    'missing tally': { consumer, from: 0, through: 2 },
    'null body': null,
    'unsafe target': receipt(0, 9007199254740992, tally(2)),
    'boolean': receipt(false, 2, tally(2)),
    'strings': receipt('0', '2', tally(2)),
    'negative count': receipt(0, 2, tally(-2)),
    'float count': receipt(0, 2, tally(1.4)),
    'string count': receipt(0, 2, { ...tally(2), inserted: '2' }),
    'unbalanced': receipt(0, 2, tally(3, 0, 0, 2)),
    'refused with no sources': receipt(0, 2, tally(1, 0, 1)),
    'name without refusals': receipt(0, 2, tally(2), ['adzuna']),
    'raw diagnostic': receipt(0, 2, { ...tally(2), refusals: [{ message: 'private note' }] }),
    'wrong source type': receipt(0, 2, tally(1, 0, 1), [13]),
    'duplicate refused source': receipt(0, 2, tally(0, 0, 2), ['adzuna', 'adzuna']),
    'same offset with data': receipt(2, 2, tally(2)),
  })
) {
  test('invalid receipt before storage • ' + name, async () => {
    const n = calls;
    assert.equal((await ack(body)).code, 400);
    assert.equal(calls, n);
  });
}

test('a closed range has to account for all its measurements, after filtering, with no gaps', async () => {
  const before = await snapshot();
  for (
    const body of [
      receipt(0, 9, tally(2)),
      receipt(0, 2, tally(0)),
      receipt(0, 2, tally(1)),
      receipt(0, 2, tally(3)),
      receipt(1, 2, tally(0)),
      receipt(0, 2, tally(1, 0, 1), ['newsapi']),
      receipt(0, 2, tally(1, 0, 1, 1), ['adzuna']),
      receipt(7, 7, tally(0)),
    ]
  ) {
    const r = await ack(body);
    assert.equal(r.code, 409, JSON.stringify({ body, r }));
    assert.deepEqual(await snapshot(), before);
  }
});
test('one accepted and one refused scale is a partial delivery, preserving a named hold', async () => {
  const data = await ack(receipt(0, 2, tally(1, 0, 1), ['adzuna']));
  assert.equal(data.code, 200);
  assert.equal(data.checkpoint.through_revision_id, 2);
  const report = await coverage();
  assert.equal(report.checkpoint, 2);
  const adzuna = report.sources.find((r) => r.source === 'adzuna');
  assert.equal(adzuna.state, 'rejected');
  assert.equal(adzuna.last_accepted_on, null);
  assert.equal(adzuna.export_lag_revisions, 0);
});
test('exact replay and a clean no-op do not erase or re-time a partial receipt', async () => {
  const before = await snapshot();
  for (const r of [receipt(0, 2, tally(1, 0, 1), ['adzuna']), receipt(2, 2, tally(0))]) {
    const v = await ack(r);
    assert.equal(v.code, 200);
    assert.equal(v.checkpoint.through_revision_id, 2);
    assert.deepEqual(await snapshot(), before);
  }
  assert.equal((await ack(receipt(0, 2, tally(2)))).code, 409);
  assert.equal((await ack(receipt(0, 0, tally(0)))).code, 409);
  assert.deepEqual(await snapshot(), before);
});
test('a later source and a different consumer cannot clear a refusal', async () => {
  assert.equal(await insert(signal('newsapi', 'all')), 3);
  assert.equal((await report('newsapi')).state, 'not_exported');
  assert.equal((await ack(receipt(2, 3, tally(2)))).code, 200);
  assert.equal((await report('newsapi')).state, 'delivered');
  assert.equal((await report('adzuna')).state, 'rejected');
  assert.equal((await ack({ ...receipt(0, 3, tally(4)), consumer: 'second-store' })).code, 200);
  assert.equal((await report('adzuna')).state, 'rejected');
  const other = await issue('coverage?consumer=second-store');
  assert.equal(other.sources.find((r) => r.source === 'adzuna').state, 'delivered');
});
test('a later accepted sibling on the same day is insufficient, a verified replacement clears the hold', async () => {
  const fourth = await insert(signal('adzuna', 'cto'));
  assert.equal((await ack(receipt(3, fourth, tally(0, 2)))).code, 200);
  assert.equal((await report('adzuna')).state, 'rejected');
  await db.query("update signals set normalized_value=58 where source='adzuna' and category='cfo'");
  assert.notEqual((await report('adzuna')).state, 'delivered');
  assert.equal((await ack(receipt(fourth, fourth + 1, tally(2)))).code, 200);
  const v = await report('adzuna');
  assert.equal(v.state, 'delivered');
  assert.equal(v.last_accepted_on, today);
  const before = await snapshot();
  assert.equal((await ack(receipt(2, 3, tally(2)))).code, 409);
  assert.deepEqual(await snapshot(), before);
});
test('withdrawal after a correction has no posted scales and remains visible to the operator', async () => {
  await db.query("update signals set metadata='{\"synthetic\":true}' where source='adzuna' and category='cto'");
  const page = await issue('revisions?after=5');
  assert.equal(page.rows[0].op, 'delete');
  assert.equal(page.rows[0].value.raw, null);
  assert.equal((await ack(receipt(5, 6, tally(0)))).code, 200);
  const row = await report('adzuna');
  assert.equal(row.withdrawals, 1);
  assert.notEqual(row.state, 'delivered');
});
test('preflight expiry is one refused revision, even when both scales existed', async () => {
  await db.query(
    `insert into measurement_revisions(entity,row_id,op,observed_on,source,signal_type,category,
    raw_value,normalized_value,metadata,recorded_at) values ('signal',gen_random_uuid(),'insert',$1,
    'newsapi','momentum','expired',4,8,'{}','2026-12-19T04:00:00Z')`,
    [today],
  );
  assert.equal((await ack(receipt(6, 7, tally(0, 0, 1, 0), ['newsapi']))).code, 200);
  assert.equal((await report('newsapi')).state, 'rejected');
});
test('outage or incomplete storage acknowledgement never claims success', async () => {
  const before = await snapshot();
  for (
    const res of [{ error: { message: 'private backend note' } }, { data: null }, {
      data: { consumer, through_revision_id: 5 },
    }, { data: { consumer: 'other', through_revision_id: 7 } }]
  ) {
    fail = ({ table }) => table === 'ack_export' ? res : null;
    const result = await ack(receipt(7, 7, tally(0)));
    assert.equal(result.code, 503);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    fail = null;
  }
  assert.deepEqual(await snapshot(), before);
});
test('a corrupt page never loses the unseen tail or invents a successful empty response', async () => {
  const good = (await rows('select to_jsonb(r) as item from measurement_revisions r where revision_id=1'))[0].item;
  for (
    const res of [
      { data: null },
      { error: { message: 'private backend note' } },
      { data: [good, good] },
      { data: [{ ...good, revision_id: 1.7 }] },
      { data: [{ ...good, recorded_at: '2026-02-30' }] },
      { data: [{ ...good, revision_id: 9007199254740992 }] },
      { data: [{ ...good, normalized_value: null }] },
    ]
  ) {
    fail = ({ table }) => table === 'measurement_revisions' ? res : null;
    const result = await issue('revisions?after=0');
    fail = null;
    assert.equal(result.code, 503);
    assert.equal(result.next_after, undefined);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
  for (
    const path of [
      'revisions?after=1e2',
      'revisions?after=0&after=1',
      'revisions?include=misspelt',
      'coverage?window_days=3.5',
      'coverage?consumer=',
    ]
  ) {
    assert.equal((await issue(path)).code, 400, path);
  }
});
test('033 is service-only, reverses without losing receipts and re-applies cleanly', async () => {
  const id = 'public.ack_export(text,bigint,bigint,integer,integer,integer,integer,text[],jsonb)';
  const roles = await rows(
    "select rolname,has_function_privilege(rolname,$1,'EXECUTE') as allowed from pg_roles where rolname in ('anon','authenticated','service_role') order by rolname",
    [id],
  );
  assert.deepEqual(roles.map((r) => r.allowed), [false, false, true]);
  const before = await snapshot();
  await db.exec(migration('033', 'rollbacks'));
  assert.deepEqual(await snapshot(), before);
  await db.exec(migration('033'));
  await db.exec(migration('033'));
  assert.deepEqual(await snapshot(), before);
});

test('a page boundary and a skipped identity after a transaction rollback do not lose data', async () => {
  const start = (await coverage()).checkpoint;
  await db.exec(`begin;insert into signals(date,source,signal_type,category,raw_value,normalized_value)
      values ('2026-12-22','adzuna','demand','abort',10,12);rollback;`);
  await db.exec(`insert into signals(date,source,signal_type,category,raw_value,normalized_value)
    select '2026-12-22','adzuna','demand','fixture-'||i,10,12 from generate_series(1,1003) i;`);
  const first = await issue('revisions?after=' + start + '&limit=1000');
  assert.equal(first.rows.length, 1000);
  assert.equal(first.rows[0].revision_id, start + 2);
  assert.ok(first.has_more);
  const next = await issue('revisions?after=' + first.next_after + '&limit=1000');
  assert.equal(next.rows.length, 3);
  assert.equal(next.has_more, false);
  assert.equal(next.next_after, start + 1004);
  assert.equal((await ack(receipt(start, next.next_after, tally(2005)))).code, 409);
  const final = await ack(receipt(start, next.next_after, tally(2006)));
  assert.equal(final.code, 200);
  assert.equal(final.checkpoint.through_revision_id, next.next_after);
  assert.equal((await coverage()).checkpoint, next.next_after);
});
test('no coverage snapshot on missing, duplicate, future or inconsistent evidence', async () => {
  const base = (await query({
    table: 'export_delivery_evidence',
    op: 'rpc',
    data: {
      p_consumer: consumer,
      p_sources: (await coverage()).sources.map((s) => s.source),
      p_since: '2026-11-01',
      p_until: today,
    },
  })).data;
  for (
    const mutate of [
      (d) => {
        d.checkpoint = -1;
      },
      (d) => {
        d.sources.pop();
      },
      (d) => {
        d.sources[0].withdrawals = -1;
      },
      (d) => {
        d.sources[0] = d.sources[1];
      },
      (d) => {
        d.sources[0].last_day = '2026-12-23';
      },
      (d) => {
        d.sources[0].covered = 'true';
      },
      (d) => {
        d.sources[0].pending = null;
      },
      (d) => {
        d.sources[0].revision_id = 1;
        d.sources[0].recorded_at = '2026-12-25T12:00:00Z';
      },
      (d) => {
        d.receipt.through -= 1;
      },
      (d) => {
        d.sources[0].last_day = '2026-11-01';
      },
      (d) => {
        d.sources[0].first_day = '2020-01-01';
      },
    ]
  ) {
    const data = structuredClone(base);
    mutate(data);
    fail = ({ table }) => table === 'export_delivery_evidence' ? { data } : null;
    const result = await coverage();
    fail = null;
    assert.equal(result.code, 503, String(mutate));
  }
});
