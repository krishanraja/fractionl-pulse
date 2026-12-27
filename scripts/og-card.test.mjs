// The share card is a picture, so nothing else notices when its words drift from the site's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const card = read('scripts/render-og-card.mjs');
const words = (open, close) => card.split(open)[1].split(close)[0];

test('the share card describes the index in the front page\'s own words', () => {
  const line = words('<p class="sub">The Fractional Working Index: a ', '</p>');
  assert.ok(read('src/components/PulseInstrument.tsx').includes(`<p>A ${line}</p>`), line);
});

test('the share card says what the sign-in page says about reading for free', () => {
  const line = words('<b>pulse.fractionl.ai</b><span>', '</span>');
  assert.ok(read('src/pages/Login.tsx').includes(`The index is ${line[0].toLowerCase()}${line.slice(1)}.`), line);
});
