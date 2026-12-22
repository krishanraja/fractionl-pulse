import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { functionsToDeploy, reach, repository } from './changed-functions.mjs';

const { functions, read } = repository(join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'functions'));
const plan = (...changed) => functionsToDeploy(changed, functions, read);

test('a shared file reached through another shared file deploys its function (outlier.ts, promoted.ts, collect-trials)', () => {
  assert.equal(read('collect-trials/index.ts').includes('outlier.ts'), false, 'the direct search the old planner used finds nothing');
  assert.ok(plan('_shared/outlier.ts').includes('collect-trials'));
  assert.ok(plan('_shared/outlier.ts').includes('ingest-signals'));
});

test('a change deploys only what it reaches', () => {
  assert.deepEqual(plan('stripe-webhook/index.ts'), ['stripe-webhook']);
  assert.deepEqual(plan('_shared/outlier.test.ts'), [], 'a test file ships nowhere');
  assert.deepEqual(plan('_shared/removed-long-ago.ts'), []);
  assert.equal(plan('_shared/outlier.ts').includes('stripe-webhook'), false);
});

test('circular and multi-line imports are followed, remote ones are not', () => {
  const files = {
    'a/index.ts': "import {\n  x,\n} from '../_shared/b.ts';\nimport y from 'https://esm.sh/y';",
    '_shared/b.ts': "export * from './c.ts';",
    '_shared/c.ts': "import type { B } from './b.ts';\nconst d = await import('./d.ts');",
    '_shared/d.ts': '',
  };
  assert.deepEqual([...reach('a/index.ts', (f) => files[f] ?? null)].sort(), ['_shared/b.ts', '_shared/c.ts', '_shared/d.ts', 'a/index.ts']);
});
