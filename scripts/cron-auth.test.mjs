import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cronAllowed } from '../api/_cron-auth.ts';

const at = (h) => new Date(`2026-12-22T${String(h).padStart(2, '0')}:00:18Z`);
const cron = { 'x-vercel-cron': '1' };

test('with a secret set, only the secret opens the route', () => {
  assert.equal(cronAllowed({ authorization: 'Bearer s3' }, 's3', 6, at(6)), true);
  assert.equal(cronAllowed(cron, 's3', 6, at(6)), false, 'the header alone was enough before');
  assert.equal(cronAllowed({ authorization: 'Bearer nope', ...cron }, 's3', 6, at(6)), false);
});

test('with no secret, the header works in the scheduled hour only, and an empty bearer never does', () => {
  assert.equal(cronAllowed(cron, '', 6, at(6)), true);
  assert.equal(cronAllowed(cron, undefined, 6, at(0)), false, 'a call after midnight would make the 06:00 run skip');
  assert.equal(cronAllowed({ authorization: 'Bearer ' }, '', 6, at(6)), false);
  assert.equal(cronAllowed(cron, '', null, at(6)), false, 'a route with no schedule needs the secret');
});

test('the hour in the route is the hour in vercel.json', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const [, hour] = JSON.parse(read('vercel.json')).crons.find((c) => c.path === '/api/cron/daily-ingest').schedule.split(' ');
  assert.match(read('api/cron/daily-ingest.ts'), new RegExp(`cronAllowed\\(req\\.headers, CRON_SECRET, ${hour}\\)`));
  assert.match(read('api/cron/weekly-ingest.ts'), /cronAllowed\(req\.headers, CRON_SECRET, null\)/);
});
