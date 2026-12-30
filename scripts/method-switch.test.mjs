// The switch and everything public must change in one release. With V3_LINK
// unset this proves v3 is off. Once set, it fails until every contract follows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDays, METHOD_V2_ID, METHOD_V3_EFFECTIVE, METHOD_V3_ID, methodFor, METHODS, V3_LINK, votesFor } from '../supabase/functions/_shared/fwi-method.ts';
import { EXPECTED_METHOD } from '../api/_release.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('v3 is either fully off, or on with its measured link and every public contract', () => {
  const contracts = ['public/openapi.json', 'public/product-truth.json', 'public/llms.txt', 'content/pages/methodology.md', 'content/pages/changelog.md'];
  if (!V3_LINK) {
    assert.equal(methodFor('2027-06-01').id, METHOD_V2_ID);
    assert.equal(EXPECTED_METHOD, METHOD_V2_ID);
    for (const path of contracts) assert.ok(!read(path).includes(METHOD_V3_ID), path);
    const rows = [{ date: '2027-01-12', source: 'serpapi_linkedin', category: 'cfo', signal_type: 'supply', raw_value: 200000, normalized_value: 100 }];
    assert.equal(votesFor('2027-01-12', rows)[0].value, 100);
    return;
  }
  assert.deepEqual([V3_LINK.id, V3_LINK.effective, V3_LINK.link_window], [METHOD_V3_ID, METHOD_V3_EFFECTIVE,
    { n: 28, first: addDays(METHOD_V3_EFFECTIVE, -28), last: addDays(METHOD_V3_EFFECTIVE, -1) }]);
  assert.equal(V3_LINK.link_offset, Math.round(V3_LINK.link_offset * 10) / 10);
  assert.equal(METHODS.at(-1).id, EXPECTED_METHOD);
  assert.equal(JSON.parse(read('public/product-truth.json')).methodology.current_method, METHOD_V3_ID);
  for (const path of contracts) assert.ok(read(path).includes(String(V3_LINK.link_offset)) || path.endsWith('truth.json'), path);
  assert.ok(read('public/openapi.json').includes(METHOD_V3_ID));
  assert.match(read('content/pages/changelog.md'), new RegExp(`## 11 January 2027: method v3[\\s\\S]*Fixed on 10 January 2027: ${V3_LINK.link_offset} points`));
});
