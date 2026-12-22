import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isServiceCaller, refuseUnlessService, tokenRole } from './service-auth.ts';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (claims: unknown) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.not-a-real-signature`;
const service = token({ iss: 'supabase', role: 'service_role' });
const anon = token({ iss: 'supabase', role: 'anon' });
const user = token({ sub: 'a-user', role: 'authenticated', name: 'Zoë ??>>' });

test('the service role passes, whichever valid service-role token it holds', () => {
  assert.equal(isServiceCaller(`Bearer ${service}`, 'a-different-key'), true, 'the 2026-08 failure: a second valid token was refused');
  assert.equal(isServiceCaller('Bearer sb_secret_example', 'sb_secret_example'), true, 'the exact key passes without a role to read');
});

test('the public key, a signed-in user and no token are refused', () => {
  for (const auth of [`Bearer ${anon}`, `Bearer ${user}`, null, '', 'Bearer ', 'Bearer not.a.token', `Bearer ${token('service_role')}`]) {
    assert.equal(isServiceCaller(auth, 'the-key'), false, String(auth));
  }
  assert.equal(isServiceCaller('Bearer ', ''), false, 'an unset key must not match an empty token');
  assert.equal(tokenRole(user), 'authenticated', 'base64url characters decode');
});

test('a refusal is a 403 that keeps the caller\'s CORS headers', async () => {
  const req = (auth: string) => new Request('https://example.test/', { method: 'POST', headers: { Authorization: auth } });
  const r = refuseUnlessService(req(`Bearer ${anon}`), 'the-key', { 'Access-Control-Allow-Origin': '*' });
  assert.equal(r?.status, 403);
  assert.equal(r?.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(await r?.json(), { error: 'service_role_required' });
  assert.equal(refuseUnlessService(req(`Bearer ${service}`), 'the-key'), null);
});

test('every function behind verify_jwt = true refuses other roles before it does anything, and only those rely on the claim', () => {
  const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
  const config = readFileSync(join(root, '..', 'config.toml'), 'utf8');
  const verified = new Set([...config.matchAll(/\[functions\.([a-z0-9-]+)\]\s*\nverify_jwt = true/g)].map((m) => m[1]));
  assert.ok(verified.size >= 10, `read ${verified.size} from config.toml`);
  for (const fn of readdirSync(root).filter((d) => d !== '_shared' && existsSync(join(root, d, 'index.ts')))) {
    const src = readFileSync(join(root, fn, 'index.ts'), 'utf8');
    if (!verified.has(fn)) { assert.equal(src.includes('refuseUnlessService('), false, `${fn} trusts a role claim nobody has verified`); continue; }
    const handler = src.slice(src.indexOf('serve(async'));
    const guard = handler.indexOf('refuseUnlessService(');
    assert.ok(guard > 0, `${fn} lets the public key run it`);
    for (const work of ['supabase.', 'fetch(', 'req.json(', 'searchParams']) {
      const at = handler.indexOf(work);
      assert.ok(at < 0 || guard < at, `${fn} reaches ${work} before it checks who is asking`);
    }
  }
});
