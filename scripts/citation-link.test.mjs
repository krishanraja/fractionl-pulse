import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { reading } from './fixtures/reading.mjs';

// Exercise the current response with a fake Deno entry point and no network.
const source = readFileSync('supabase/functions/fwi-api/index.ts', 'utf8')
  .replace(/^import .*$/gm, '');
const load = new Function('serve', 'createClient', 'Deno',
  stripTypeScriptTypes(source) + '\nreturn handleCurrentFWI;');

test('the suggested citation follows the observation even when the latest reading is delayed', async () => {
  const row = reading('2026-12-22');
  const db = {
    from(table) {
      return {
        select() { return this; }, order() { return this; }, eq() { return this; },
        lte() { this.previous = true; return this; },
        limit() { return table === 'movers' ? { data: [] } : this; },
        maybeSingle() { return { data: this.previous ? null : row }; },
      };
    },
  };
  const current = load(() => {}, () => db, { env: { get: () => '' } });
  const { meta } = await (await current()).json();
  assert.equal(meta.asOf, row.date);
  assert.ok(meta.citation.endsWith('on 22 December 2026. https://pulse.fractionl.ai/?week=' + meta.asOf));
});
