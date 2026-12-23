import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { cronAllowed } from '../api/_cron-auth.ts';

const cron = { 'x-vercel-cron': '1' };
const authorized = { authorization:'Bearer fixture-secret' };

test('a configured single bearer opens the scheduled and manual alias', () => {
  assert.equal(cronAllowed(authorized, 'fixture-secret'), true);
  assert.equal(cronAllowed({ authorization:'bearer fixture-secret' }, 'fixture-secret'), true);
  for (const header of ['Bearer ', 'Bearer other', 'fixture-secret', 'Bearerfixture-secret',
    'Bearer fixture-secret, other', ['Bearer fixture-secret']]) {
    assert.equal(cronAllowed({ ...cron, authorization:header },'fixture-secret'),false);
  }
  assert.equal(cronAllowed(cron,'fixture-secret'),false);
});

test('a scheduler header never substitutes for a missing secret', () => {
  for (const value of ['', ' ', undefined]) {
    assert.equal(cronAllowed(cron,value),false);
    assert.equal(cronAllowed({...authorized,...cron},value),false);
  }
});

test('absent cron configuration is observable without any service call, including at 06:00 UTC', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-22T06:00:00Z')});
  Object.assign(process.env, {
    SUPABASE_URL:'https://synthetic.invalid', SUPABASE_SERVICE_ROLE_KEY:'fixture-service', CRON_SECRET:' ',
  });
  const fetchStub=t.mock.method(globalThis,'fetch',()=>{throw new Error('Unexpected request');});
  const hook=registerHooks({
    resolve(spec, context, next) { return next(spec.startsWith('.') ? spec.replace(/\.js$/,'.ts') : spec,context); },
  });
  const {default:daily}=await import('../api/cron/daily-ingest.ts');
  const {default:weekly}=await import('../api/cron/weekly-ingest.ts');
  const {default:health}=await import('../api/health.ts');
  hook.deregister();
  const reply={status:code=>({json:body=>({code,body})})};
  for (const handler of [daily,weekly]) assert.equal((await handler({headers:cron},reply)).code,401);
  const result=await health({},reply);
  assert.equal(result.code,503);
  assert.deepEqual(result.body.missing,['CRON_SECRET']);
  assert.doesNotMatch(JSON.stringify(result.body),/fixture-service/);
  assert.equal(fetchStub.mock.callCount(),0);
});
