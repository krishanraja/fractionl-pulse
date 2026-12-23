import assert from 'node:assert/strict';
import { SITE } from '../supabase/functions/_shared/publication.ts';

// These are the five public index reads described here. There is deliberately no
// discovery entry for operator actions, credentials or partner records.
const endpoint = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1';
const routes = {
  current: '/fwi-api/current',
  history: '/fwi-api/history',
  role_indices: '/fwi-roles',
  brief: '/export-brief',
  feed: '/fwi-feed',
};
export const descriptionUrl = SITE + '/openapi.json';

export function assertDiscovery({ manifest, truth, map, spec }) {
  assert.deepEqual(manifest.auth, { type: 'none' });
  assert.equal(manifest.api.type, 'openapi');
  assert.equal(manifest.api.url, descriptionUrl, 'The agent manifest must link to the OpenAPI document');
  assert.equal(manifest.api.is_user_authenticated, false);
  assert.equal(truth.api.openapi, descriptionUrl);
  assert.ok(map.includes(descriptionUrl), 'llms.txt is missing the OpenAPI URL');
  assert.equal(spec.openapi, '3.1.0');
  assert.deepEqual(spec.servers, [{ url: endpoint }]);
  assert.equal(truth.api.base_url, endpoint);
  assert.deepEqual(spec.security, []);
  assert.deepEqual(Object.keys(spec.components), ['schemas']);
  assert.equal(spec.webhooks, undefined);
  assert.deepEqual(Object.keys(spec.paths).sort(), Object.values(routes).sort());
  const operations = new Set();
  for (const [field, path] of Object.entries(routes)) {
    assert.equal(truth.api[field].split('?')[0], endpoint + path);
    assert.ok(map.includes('GET ' + path), 'llms.txt is missing ' + path);
    const route = spec.paths[path];
    assert.deepEqual(Object.keys(route), ['get'], 'Only GET is public in ' + path);
    const op = route.get;
    assert.match(op.operationId, /^[a-z][a-zA-Z0-9]+$/);
    assert.ok(!operations.has(op.operationId), 'Repeated operation name');
    operations.add(op.operationId);
    for (const key of ['requestBody', 'callbacks', 'servers', 'security']) assert.equal(op[key], undefined);
    for (const param of op.parameters ?? []) {
      assert.equal(param.in, 'query');
      assert.equal(param.required, false);
      assert.equal(param.name, field === 'history' ? 'months' : 'format');
    }
    assert.equal(op.parameters?.length ?? 0, ['history', 'feed', 'brief'].includes(field) ? 1 : 0);
    const name = op.responses[200].content['application/json'].schema.$ref;
    assert.match(name, /^#\/components\/schemas\/\w+$/);
    assert.ok(Object.hasOwn(spec.components.schemas, name.split('/').at(-1)));
  }
  // Never follow external schema links during an offline check.
  assert.doesNotMatch(JSON.stringify(spec), /"\$ref":"(?!#\/components\/schemas\/\w+")/);
}
