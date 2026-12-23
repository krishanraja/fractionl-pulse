// Only the closed, simulated exercise runs here. This does not mount the
// public app, read its environment, accept a request body or serve a directory.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exerciseInfo } from '../journal.mjs';
import { actions, begin, books, catalogue, change, readScreen } from './exercise.mjs';
import { render } from './build.mjs';

const host = '127.0.0.1';
const allowed = new Set(['/', '/status', ...books.map((k) => '/book/' + k)]);
const changes = new Set([...actions, 'fresh'].map((k) => '/case/' + k));
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

export function resumeFolder(name) {
  if (!/^pulse-rehearsal-[a-z0-9]{6}$/i.test(name)) throw new Error('Expected a local exercise name');
  const dir = join(tmpdir(), name);
  // Never start over if the named exercise has disappeared or changed.
  try {
    exerciseInfo(dir);
  } catch {
    throw new Error('Cannot reopen the named exercise');
  }
  return dir;
}

export async function serve({ port = 3630, resume, onOpen = () => {} } = {}) {
  const study = await catalogue();
  let current;
  function open(dir) {
    const id = randomUUID();
    // Only a tab's pending withdrawal needs to survive a service restart.
    // Keep the file name out of the page. Never accept this label on a request.
    const holdKey = createHash('sha256')
      .update('pulse-checkpoints/' + basename(dir))
      .digest('hex');
    current = { id, dir, page: render({ id, holdKey, screens: study.screens }) };
    onOpen(basename(dir));
  }
  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 5000 }, async (req, res) => {
    const { method, url, headers: h } = req;
    const send = (code, data) => {
      res.writeHead(code, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(data ? JSON.stringify(data) : undefined);
    };
    try {
      const address = host + ':' + server.address().port;
      const sameOrigin = h.origin === 'http://' + address;
      if (
        h.host !== address ||
        (h.origin !== undefined && !sameOrigin) ||
        (h['sec-fetch-site'] && !['none', 'same-origin'].includes(h['sec-fetch-site']))
      )
        return send(403);
      if (h['transfer-encoding'] || (h['content-length'] && h['content-length'] !== '0')) return send(400);
      if (method === 'GET' && url === '/') {
        const { html, csp } = current.page;
        res.writeHead(200, {
          ...headers,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': csp + "; frame-ancestors 'none'",
        });
        return res.end(html);
      }
      if (!(method === 'GET' && allowed.has(url)) && !(method === 'POST' && changes.has(url))) return send(404);
      // One exercise per process. This nonce detects a tab left open across
      // restarts. It is neither an account credential nor an access policy.
      const { dir, id } = current;
      if (h['x-pulse-example'] !== id) return send(410);
      if (url === '/status') return send(200, { version: exerciseInfo(dir).version });
      if (method === 'GET') {
        const view = await readScreen(dir, url.slice(6), study);
        if (current.id !== id) return send(410);
        if (!view || exerciseInfo(dir).version !== view.version) return send(409);
        return send(200, view);
      }

      if (!sameOrigin) return send(403);
      if (!/^[1-9]\d{0,2}$/.test(h['x-pulse-version'])) return send(400);
      const version = Number(h['x-pulse-version']);
      const name = url.slice(6);
      if (name === 'fresh') {
        if (exerciseInfo(dir).version !== version) return send(409);
        if (change(dir, 'withdrawn', version) !== 'ok') return send(503);
        open(begin());
        return send(204);
      }
      const result = change(dir, name, version);
      if (result !== 'ok') return send(result === 'conflict' ? 409 : 503);
      return send(200, { version: exerciseInfo(dir).version });
    } catch {
      return send(503);
    }
  });

  // Bind the loopback socket before allocating a new journal. No request can
  // be handled until the synchronous open has completed.
  const existing = resume && resumeFolder(resume);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  try {
    open(existing || begin());
    return server;
  } catch (e) {
    server.close();
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length && (args[0] !== '--resume' || args.length !== 2 || !args[1])) {
    throw new Error('Use no arguments or --resume followed by a local exercise name');
  }
  try {
    await serve({
      resume: args[1],
      onOpen: (name) => {
        console.log('Pulse Checkpoints · simulated data only · http://127.0.0.1:3630/');
        console.log(
          'To resume this example after stopping it, run npm run benchmark:local -- --resume ' + name
        );
      },
    });
  } catch (e) {
    console.error(
      e.code === 'EADDRINUSE'
        ? 'Port 3630 is already in use. The running service was left alone.'
        : 'Cannot start this example. Check the exercise name, journal and Node version. No earlier result was loaded.'
    );
    process.exitCode = 1;
  }
}
