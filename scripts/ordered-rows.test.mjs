import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderedRows, signalIdentity } from '../supabase/functions/_shared/ordered-rows.ts';
import { dailyRows } from './publication-evidence.mjs';
import { dailyEvidence } from './observations.mjs';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';

const date = '2026-12-22';
const signals = Array.from({ length: 62 }, (_, n) => Array.from({ length: 8 }, (_, j) => ({
  date: addDays(date, n - 61), category: 'role' + j, source: 'adzuna', signal_type: 'demand',
  raw_value: 5 + j, normalized_value: 36 + (n % 5) + j,
}))).flat();

test('server limit of 360 rows still covers all 496 values in both ingestion and citability', async () => {
  const local = [], remote = [];
  const take = offset => signals.slice(offset, offset + 360);
  const data = await orderedRows(async (start, end) => {
    local.push(start);
    assert.equal(end, start + 999);
    return { data: take(start), count: signals.length };
  }, signalIdentity);
  const publication = await dailyRows({url:'https://test.invalid'}, date, date, 62, async (url, opts) => {
    assert.equal(opts.headers.Prefer, 'count=exact');
    const from = Number(url.searchParams.get('offset'));
    remote.push(from);
    const page = take(from);
    return Response.json(page, {
      status: 206, headers: { 'Content-Range': `${from}-${from + page.length - 1}/${signals.length}` },
    });
  });
  assert.deepEqual(local, [0,360]);
  assert.deepEqual(remote, local);
  assert.deepEqual(data, signals);
  assert.deepEqual(publication, signals);
  assert.equal(dailyEvidence(data, 'adzuna', date).delivered, 30);
  assert.equal(dailyEvidence(publication.slice(0,360), 'adzuna', date).delivered, 13);
});

test('empty history is valid only with a confirmed count of zero', async () => {
  assert.deepEqual(await orderedRows(async () => ({ data: [], count: 0 }), signalIdentity), []);
  await assert.rejects(orderedRows(async () => ({ data: [] }), signalIdentity), /range/);
});

for (const [name, response] of Object.entries({
  'count missing': { data: [signals[1]] },
  'count changed': { data: [signals[1]], count: 3 },
  'count too large': { data: [signals[1]], count: 20001 },
  'empty page': { data: [], count: 2 },
  'overlap': { data: [{ ...signals[0], raw_value: 210 }], count: 2 },
  'read failure': { data: [signals[1]], count: 2, error: { message: 'Unavailable' } },
})) {
  test('a partial page cannot pass as a complete database read with ' + name, async () => {
    let requests = 0;
    await assert.rejects(orderedRows(async () => ++requests === 1
      ? { data: [signals[0]], count: 2 } : response, signalIdentity), /range|Overlapping/);
    assert.equal(requests, 2);
  });
}

test('a misbehaving server cannot force an unbounded sequence of reads', async () => {
  let n = 0;
  await assert.rejects(orderedRows(async () => ({ data: [signals[n++]], count: 101 }), signalIdentity), /limit/);
  assert.equal(n, 100);
});
