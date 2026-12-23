// Render one self-contained document. The service gets only a catalogue of
// expected checksums. The portable version embeds the permitted projections.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { selections, reviewDay } from '../fixtures.mjs';
import { catalogue } from './exercise.mjs';

const file = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const image = (name) =>
  'data:image/png;base64,' +
  readFileSync(new URL('../../../../src/assets/fractionl-' + name + '.png', import.meta.url)).toString(
    'base64'
  );
const hash = (text) => createHash('sha256').update(text).digest('base64');

function checksums(screens) {
  return Object.fromEntries(
    Object.entries(screens).map(([sample, choices]) => [
      sample,
      Object.fromEntries(Object.entries(choices).map(([key, screen]) => [key, hash(JSON.stringify(screen))])),
    ])
  );
}

export function render({ id, holdKey, screens }) {
  if (id && !/^[a-f0-9]{64}$/.test(holdKey)) throw new Error('Missing exercise label');
  const options = id ? { id, holdKey, expected: checksums(screens) } : { screens };
  const data = JSON.stringify({ selections, day: reviewDay, ...options }).replaceAll('<', '\\u003c');
  if (/SYN-|sourceRow|feeBand|mandate|audit|qualifyingEngagements|partner|FX\d{2}"/.test(data)) {
    throw new Error('Unexpected detail in projection');
  }
  const script = [
    '(() => {',
    "'use strict';",
    'const config = ' + data + ';',
    file('view.js'),
    file(id ? 'local.js' : 'offline.js'),
    file('controls.js'),
    '})();',
  ].join('\n');
  const csp = [
    "default-src 'none'",
    'img-src data:',
    "style-src 'unsafe-inline'",
    "script-src 'sha256-" + hash(script) + "'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    id ? "connect-src 'self'" : "connect-src 'none'",
  ].join('; ');
  const html = file('shell.html')
    .replace('@POLICY@', csp)
    .replace('@ICON@', image('icon'))
    .replace('@LOGO@', image('logo'))
    .replace(
      '@GUIDANCE@',
      id
        ? 'Enable it for this local example and reload the page.'
        : 'If you’re in a file preview, download the HTML file and open it in a browser with JavaScript enabled.'
    )
    .replace('@MODE@', id ? 'Local example' : 'Offline example')
    .replace(
      '@DAY@',
      new Date(reviewDay).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    )
    .replace('/* STYLE */', () => file('checkpoints.css'))
    .replace('/* RENDER */', () => script);
  return { html, csp };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) throw new Error('Use the built-in example only');
  process.stdout.write(render(await catalogue()).html);
}
