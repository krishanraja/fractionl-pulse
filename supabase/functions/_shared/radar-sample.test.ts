import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleRadar } from './radar-sample.ts';

const docs = Array.from({ length: 1201 }, (_, i) => ({
  id: String(i).padStart(5, '0'), source: i < 1200 ? 'a' : 'b',
  rising_label: null, rising_value: null, engagement: i === 1200 ? 200 : 0,
}));

test('the final page can win and the receipt reproduces all chosen IDs', () => {
  const { selection } = sampleRadar(docs, 1201, 1000, 20000);
  assert.equal(selection.complete, true);
  assert.deepEqual(selection.sources_read, { a:1200, b:1 });
  assert.deepEqual(selection.sample.sources, { a:449, b:1 });
  assert.equal(selection.sample.selected_ids[0], '01200');
  assert.deepEqual(selection, sampleRadar([...docs].reverse(), 1201, 1000, 20000).selection);
});

test('count drift, unknown totals and repeated pages with matching count block sampling', () => {
  for (const total of [1200, 1202, null]) assert.equal(sampleRadar(docs, total, 1000, 20000).ranked.length, 0);
  const dup = [docs[0], ...docs.slice(0, -1)];
  assert.equal(sampleRadar(dup, 1201, 1000, 20000).selection.complete, false);
});
