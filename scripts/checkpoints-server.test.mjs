import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { join } from 'node:path';
import { once } from 'node:events';
import { rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { serve, resumeFolder } from './fixtures/benchmark/checkpoints/server.mjs';
import { render } from './fixtures/benchmark/checkpoints/build.mjs';
import { catalogue } from './fixtures/benchmark/checkpoints/exercise.mjs';
import { record, exerciseInfo } from './fixtures/benchmark/journal.mjs';
import { project } from './fixtures/benchmark/replay.mjs';

const key = 'uk-cfo';
const path = '/book/' + key;
const digest = (s) => createHash('sha256').update(s).digest('base64');
const contents = (page) => JSON.parse(page.match(/const config = ([^\n]+);/)[1]);
function safeShell(html) {
  assert.doesNotMatch(
    html,
    /<iframe|<form|<input|<script[^>]+src|https?:\/\/|SYN-|FX0[01]|sourceRow|feeBand|actualDays|audit|generated:|review.sqlite/
  );
  const fallback = html.slice(0, html.indexOf('<script>'));
  assert.match(fallback, /aria-label="Fractionl Pulse"/);
  assert.match(fallback, /This example needs JavaScript/);
  assert.match(fallback, /id="demo" disabled/);
  assert.doesNotMatch(fallback, /@(ICON|LOGO|GUIDANCE)@|role="radio"|<table/);
  const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
  assert.ok(html.includes("script-src 'sha256-" + digest(script) + "'"));
  assert.doesNotMatch(html, /unsafe-eval|script-src 'unsafe-inline'/);
}

async function launch(t, resume) {
  const opened = [];
  const server = await serve({ port: 0, resume, onOpen: (name) => opened.push(name) });
  assert.equal(server.address().address, '127.0.0.1');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function stop() {
    if (!server.listening) return;
    const stopped = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await stopped;
  }
  t.after(async () => {
    await stop();
    for (const name of opened)
      if (name !== resume) rmSync(join(tmpdir(), name), { recursive: true, force: true });
  });
  const page = await fetch(origin + '/');
  const html = await page.text();
  const { id } = contents(html);
  assert.ok(id && !html.includes(opened[0]));
  const get = (url = path, extra = {}) => fetch(origin + url, { headers: { 'x-pulse-example': id, ...extra } });
  const change = (action, version, headers = {}) =>
    fetch(origin + '/case/' + action, {
      method: 'POST',
      headers: { origin, 'x-pulse-example': id, 'x-pulse-version': String(version), ...headers },
    });
  const inspect = async (url) => {
    const res = await get(url);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    return res.json();
  };
  return { origin, html, page, id, opened, dir: resumeFolder(opened[0]), get, change, inspect, stop };
}

test('portable output is deterministic, projected and independent of the local service', async () => {
  const { html, csp } = render(await catalogue());
  safeShell(html);
  assert.equal(html, render(await catalogue()).html);
  assert.match(csp, /connect-src 'none'/);
  assert.doesNotMatch(
    html,
    /fetch\(|XMLHttpRequest|localStorage|sessionStorage|BroadcastChannel|EventSource|WebSocket|indexedDB/
  );
  assert.doesNotMatch(html, /direction=|Design review|Ledger|data-direction/);
  const data = contents(html);
  assert.equal(data.id, undefined);
  assert.equal(data.holdKey, undefined);
  assert.equal(data.day, '2026-12-22');
  assert.deepEqual(data.screens.current[key].report, (await project('current'))[key]);
  assert.deepEqual(data.screens.corrected[key].previous, data.screens.current[key].report.own);
  assert.deepEqual(data.screens.withdrawn[key], {
    book: key,
    report: { status: 'withheld', synthetic: true, reason: 'permission' },
  });
});

test('the loopback shell has no counts and each response contains one verified comparison', async (t) => {
  const { page, html, inspect, change, dir } = await launch(t);
  safeShell(html);
  assert.ok(page.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.equal(page.headers.get('access-control-allow-origin'), null);
  assert.equal(page.headers.get('set-cookie'), null);
  const config = contents(html);
  assert.ok(!config.screens);
  assert.doesNotMatch(html, /"denominator":|"counts":|40 of 80|260 of 400|44 of 80/);
  const { version, full, sample, ...frame } = await inspect();
  assert.deepEqual({ version, full, sample }, { version: 3, full: false, sample: 'current' });
  assert.deepEqual(frame.report, (await project('current'))[key]);
  assert.equal(digest(JSON.stringify(frame)), config.expected.current[key]);
  assert.deepEqual(await inspect('/status'), { version: 3 });
  assert.equal((await change('corrected', 3)).status, 200);
  const corrected = await inspect();
  assert.deepEqual(corrected.report.own.counts, [8, 24, 44]);
  assert.equal(corrected.report.peers.counts[2], 260);
  assert.equal(corrected.version, 5);
  assert.deepEqual(corrected.previous, frame.report.own);
  const withheld = await inspect('/book/uk-cto');
  assert.equal(withheld.report.reason, 'privacy');
  assert.doesNotMatch(JSON.stringify(withheld), /previous|counts|denominator|peers|firms|asOf/);
  const bytes = readFileSync(join(dir, 'review.sqlite'), 'latin1');
  assert.doesNotMatch(bytes, /SYN-|FX\d|denominator|peer|feeBand|count|report/);
});

test('reject paths, cross-site requests, bodies and arbitrary slices without changing the exercise', async (t) => {
  const { get, origin, change, id, inspect } = await launch(t);
  for (const route of [
    '/book/all',
    '/book/uk-cfo?day=9',
    '/book/other',
    '/book/__proto__',
    '/book/UK-CFO',
    '/book/uk-cfo/',
    '/case/withdrawn',
    '/report',
    '/favicon.ico',
    '/journal.mjs',
    '/index.html',
    '/?week=2026-10-26',
  ]) {
    const response = await get(route);
    assert.equal(response.status, 404, route);
    assert.equal(await response.text(), '');
  }
  assert.equal((await fetch(origin + path)).status, 410);
  assert.equal((await get('/', { origin: 'null' })).status, 403);
  assert.equal((await get(path, { origin: 'https://site.invalid' })).status, 403);
  assert.equal((await fetch(origin + path, { method: 'OPTIONS' })).status, 404);
  assert.equal((await change('current', 3)).status, 404);
  assert.equal((await change('withdrawn', 3, { origin: 'https://site.invalid' })).status, 403);
  assert.equal((await change('corrected', 3, { 'x-pulse-example': 'another' })).status, 410);
  for (const version of ['', '3.0', '03', '1e1', '3 3', '-1', '0']) {
    assert.equal((await change('missing', version)).status, 400);
  }
  const headers = { 'x-pulse-example': id, 'x-pulse-version': '3' };
  assert.equal((await fetch(origin + '/case/missing', { method: 'POST', headers })).status, 403);
  assert.equal(
    (
      await fetch(origin + '/case/missing', {
        method: 'POST',
        body: 'synthetic',
        headers: { origin, ...headers },
      })
    ).status,
    400
  );
  const status = await new Promise((resolve, reject) => {
    request(origin, { headers: { Host: 'site.invalid' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    })
      .on('error', reject)
      .end();
  });
  assert.equal(status, 403);
  assert.deepEqual(await inspect('/status'), { version: 3 });
});

test('two tabs cannot spend a version twice and a late withdrawal still closes the example', async (t) => {
  const { change, inspect, get, opened, origin, id, html } = await launch(t);
  const attempts = await Promise.all([change('corrected', 3), change('missing', 3), change('stale', 3)]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409, 409]);
  assert.deepEqual(await inspect('/status'), { version: 5 });
  assert.equal((await change('fresh', 3)).status, 409);
  assert.equal((await change('withdrawn', 3)).status, 200);
  assert.equal((await change('withdrawn', 3)).status, 200);
  assert.equal((await change('retry', 6)).status, 409);
  assert.deepEqual(await inspect(), {
    version: 6,
    sample: 'withdrawn',
    book: key,
    report: { status: 'withheld', synthetic: true, reason: 'permission' },
  });
  assert.equal((await change('fresh', 6)).status, 204);
  assert.equal((await get()).status, 410);
  assert.equal((await change('withdrawn', 6)).status, 410);
  assert.equal(opened.length, 2);
  assert.equal(exerciseInfo(resumeFolder(opened[0])).withdrawn, true);
  const next = contents(await (await fetch(origin)).text());
  assert.notEqual(next.id, id);
  assert.match(next.holdKey, /^[a-f0-9]{64}$/);
  assert.notEqual(next.holdKey, contents(html).holdKey);
  assert.equal((await get(path, { 'x-pulse-example': next.holdKey })).status, 410);
  const initial = await (await get(path, { 'x-pulse-example': next.id })).json();
  assert.deepEqual(initial.report.own.counts, [8, 20, 40]);
});

test('reopening needs an intact journal and cannot revive an old tab or re-open withdrawn figures', async (t) => {
  const first = await launch(t);
  assert.equal((await first.change('corrected', 3)).status, 200);
  const name = first.opened[0];
  await first.stop();
  assert.equal(record(first.dir, 'start', 'stale', 3), 'recorded');
  const second = await launch(t, name);
  assert.notEqual(first.id, second.id);
  const { holdKey } = contents(first.html);
  assert.match(holdKey, /^[a-f0-9]{64}$/);
  assert.equal(contents(second.html).holdKey, holdKey);
  assert.equal((await second.get(path, { 'x-pulse-example': holdKey })).status, 410);
  assert.equal((await second.get(path, { 'x-pulse-example': first.id })).status, 410);
  assert.equal((await second.inspect()).report.reason, 'pending');
  assert.equal((await second.change('retry', 6)).status, 200);
  assert.equal((await second.inspect()).report.reason, 'stale');
  assert.equal((await second.change('retry', 7)).status, 200);
  assert.deepEqual((await second.inspect()).report.own.counts, [8, 24, 44]);
  assert.equal((await second.change('withdrawn', 9)).status, 200);
  await second.stop();
  const third = await launch(t, name);
  assert.equal((await third.inspect()).report.reason, 'permission');
  rmSync(join(first.dir, 'review.sqlite'));
  assert.equal((await third.get(path)).status, 503);
  assert.equal((await third.get('/status')).status, 503);
  assert.equal((await third.change('fresh', 10)).status, 503);
  assert.throws(() => resumeFolder(name), /Cannot reopen/);
  assert.equal(third.opened.length, 1);
  for (const invalid of ['..', 'file', '/tmp/' + name, '../' + name, '', '~/' + name])
    assert.throws(() => resumeFolder(invalid));
});
