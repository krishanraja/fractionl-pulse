import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithRetry } from './fetch-retry.ts';

const run = async (answers: Array<number | Error>) => {
  let calls = 0; const waits: number[] = [];
  const fetchImpl = (async () => { const a = answers[calls++]; if (a instanceof Error) throw a; return new Response('{}', { status: a }); }) as typeof fetch;
  const r = await fetchWithRetry('https://example.org', {}, 3, { fetchImpl, wait: async (ms) => { waits.push(ms); } })
    .then((x) => x.status, (e: Error) => e.message);
  return { r, calls, waits };
};

test('a busy source is asked again, with a longer wait each time', async () => {
  assert.deepEqual(await run([503, 429, 200]), { r: 200, calls: 3, waits: [2500, 5000] });
  assert.deepEqual(await run([new Error('reset'), 200]), { r: 200, calls: 2, waits: [2500] });
});

test('a real answer is never asked for twice', async () => {
  for (const s of [200, 404, 403]) assert.deepEqual(await run([s]), { r: s, calls: 1, waits: [] });
});

test('a source that stays down is reported, not hidden', async () => {
  assert.deepEqual(await run([500, 500, 500]), { r: 500, calls: 3, waits: [2500, 5000] });
  assert.deepEqual(await run([new Error('a'), new Error('b'), new Error('c')]), { r: 'c', calls: 3, waits: [2500, 5000] });
});
