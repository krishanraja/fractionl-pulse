// Compile only the checked-in local document. Never compile a schema fetched
// over the network. Ajv and the format checks are development dependencies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const local = path => readFileSync(new URL('../../public/' + path, import.meta.url), 'utf8');
export const discovery = {
  manifest: JSON.parse(local('.well-known/ai-plugin.json')),
  truth: JSON.parse(local('product-truth.json')),
  map: local('llms.txt'),
  spec: JSON.parse(local('openapi.json')),
};

export function responseCheck() {
  const { components, paths } = discovery.spec;
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  const root = 'urn:fractionl:pulse';
  ajv.addKeyword('components');
  ajv.addSchema({ components }, root);
  for (const name of Object.keys(components.schemas)) {
    assert.ok(ajv.getSchema(root + '#/components/schemas/' + name));
  }

  return async (route, reply) => {
    const op = paths[route]?.get;
    const type = reply.headers.get('content-type')?.split(';')[0];
    const schema = op?.responses[reply.status]?.content[type]?.schema;
    assert.ok(schema, 'Undocumented ' + [route, reply.status, type].join(' '));
    const validate = schema.$ref ? ajv.getSchema(root + schema.$ref) : ajv.compile(schema);
    const body = type === 'application/json' ? await reply.json() : await reply.text();
    assert.ok(validate(body), route + ' ' + ajv.errorsText(validate.errors));
    return body;
  };
}
