import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

// Without a catch-all rewrite, a route that no build step writes would be a 404
// when opened directly. With one, every unknown address answers 200.
test('every app route is written as a page, and nothing rewrites unknown addresses', () => {
  const routes = [...read('src/App.tsx').matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== '*' && p !== '/');
  assert.ok(routes.length >= 10, `read ${routes.length} routes from src/App.tsx`);
  const written = new Set([
    ...[...read('scripts/prerender.mjs').matchAll(/path: '(\/[^']+)'/g)].map((m) => m[1]),
    ...[...read('scripts/prerender-roles.mjs').matchAll(/slug: '([^']+)'/g)].map((m) => `/${m[1]}`),
  ]);
  assert.deepEqual(routes.filter((r) => !written.has(r)), []);
  const sources = JSON.parse(read('vercel.json')).rewrites.map((r) => r.source);
  assert.deepEqual(sources.filter((s) => /^\/(\(\.\*\)|:path\*)$/.test(s)), []);
});
