// Guard the checked-in UTC schedules. This is a contract check, not
// evidence that a host applied a migration or started a process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BACKSTOP_CALLER } from '../supabase/functions/_shared/backstop.ts';
import { PUBLICATION_CUTOFF_UTC_HOUR } from '../supabase/functions/_shared/reading.ts';
import { migration } from './fixtures/postgres.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('one primary and a later repair with the exact caller checked by the handler', () => {
  const vercel = JSON.parse(read('vercel.json'));
  assert.deepEqual(vercel.crons, [{ path: '/api/cron/daily-ingest', schedule: '0 6 * * *' }]);
  const jobs = new Map();
  for (const version of ['008', '009', '20260811162916', '018', '022', '023']) {
    const sql = migration(version).replace(/^\s*--.*$/gm, '');
    for (const [, name, time, body] of sql.matchAll(/cron\.schedule\(\s*'([^']+)',\s*'([^']+)',\s*\$\$([\s\S]*?)\$\$/gi)) {
      jobs.set(name, { time, body });
    }
  }
  for (const [name, time, endpoint] of [
    ['prepare-dataforseo-jobs', '0 5', 'prepare-dataforseo-jobs'],
    ['daily-trials', '40 5', 'collect-trials'],
    ['daily-insights', '20 6', 'generate-pulse-insights'],
    ['daily-redeploy', '40 6', 'vercel_deploy_hook'],
    ['daily-ingest', '0 8', 'ingest-signals?caller=' + BACKSTOP_CALLER],
    ['backstop-redeploy', '40 8', 'vercel_deploy_hook'],
  ]) {
    const job = jobs.get('pulse-' + name);
    assert.equal(job?.time, time + ' * * *', name);
    assert.ok(job.body.includes(endpoint), name);
    assert.doesNotMatch(job.body, /force=true|retry_rejected_auth=true/);
  }
  assert.match(migration('018'), /cron\.unschedule\('weekly-fwi-ingest'\)/);
});

test('both recording windows follow the publication cutoff, with no force or manual backdating', () => {
  const schedules = name => {
    const flow = read(`.github/workflows/${name}.yml`);
    const [job] = flow.split('\n  investigate:\n');
    assert.match(job, /group: citability-record/);
    assert.match(job, /node scripts\/citability\.mjs --record --json/);
    assert.doesNotMatch(job, /--date=|retry_rejected_auth|force=true/);
    return [...flow.matchAll(/- cron: '([^']+)'/g)].map(m => m[1]);
  };
  assert.deepEqual(schedules('publication-check'), [`15 ${PUBLICATION_CUTOFF_UTC_HOUR} * * *`]);
  assert.deepEqual(schedules('citability-record'), ['47 12 * * *', '47 17 * * *', '47 22 * * *']);
});
