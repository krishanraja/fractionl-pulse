import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { citationText } from '../supabase/functions/_shared/publication.ts';
import { renderMarkdown } from './answers-lib.mjs';
import { citation } from '../src/lib/citation.ts';
import { dashboardReading } from '../src/lib/dashboard.ts';
import { reading } from './fixtures/reading.mjs';

const now = new Date('2026-12-22T09:00:00Z');
const date = '2026-12-22';
const data = () => dashboardReading([reading(date)], now);

test('the copied citation identifies the index, measured band, label, UTC day, coverage and source', () => {
  assert.equal(citation(data(), now),
    'Fractional Working Index (FWI), Pulse by Fractionl. 49 (band 44 to 54), Stable, as of 22 December 2026. Data coverage 93%. https://pulse.fractionl.ai/?week=2026-12-22');
});

test('a citation copied after the UTC deadline identifies an older reading as historical', () => {
  const d = dashboardReading([reading('2026-12-21')], now);
  assert.ok(!citation(d, new Date('2026-12-22T08:59:59Z')).startsWith('Historical'));
  assert.match(citation(d, now), /^Historical reading\. .*21 December 2026\..*\?week=2026-12-21$/);
});

test('a legacy citation never invents a modern band', () => {
  const d = data();
  d.asOf = d.monthly.dates[0] = '2026-10-25';
  d.today.range = null;
  d.today.overall = d.monthly.overall[0] = 47.6;
  assert.match(citation(d, now), /^Historical reading\. .*47\.6, Stable, as of 25 October 2026\./);
});

for (const [condition, mutate] of Object.entries({
  'future day': d => { d.asOf = d.monthly.dates[0] = '2026-12-23'; },
  'impossible day': d => { d.asOf = d.monthly.dates[0] = '2026-11-31'; },
  'conflicting day': d => { d.monthly.dates[0] = '2026-12-21'; },
  'missing day': d => { d.monthly.dates = []; },
  'conflicting score': d => { d.monthly.overall[0] = 39; },
  'missing band': d => { d.today.range = null; },
  'reversed band': d => { d.today.range = {low:53, high:45}; },
  'missing coverage': d => { d.monthly.confidence = []; },
  'out-of-range confidence': d => { d.monthly.confidence = [1.1]; },
})) test(`no copy shortcut with ${condition}`, () => {
  const d = data();
  mutate(d);
  assert.equal(citation(d, now), null);
});

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('the journalist and machine templates produce the same dated line as the copy button', () => {
  const truth = JSON.parse(read('public/product-truth.json')).citation;
  const guide = read('content/answers/how-to-cite-the-fractional-working-index.md');
  assert.equal(guide.includes('\n' + truth.template + '\n'), true);
  assert.ok(read('public/llms.txt').includes('https://pulse.fractionl.ai/?week=YYYY-MM-DD'));
  for (const required of ['score.overall', 'score.band', 'score.label', 'meta.asOf', 'meta.dataCompleteness']) {
    assert.ok(truth.required_with_any_number.some(field => field.split(' ')[0] === required), required);
    assert.ok(read('public/llms.txt').split('\n').find(line => line.startsWith('- Current reading:'))?.includes(required));
  }
  const inputs = {
    'score.overall':49, 'score.band.low':44, 'score.band.high':54, 'score.label':'Stable',
    'date in words':'22 December 2026', 'coverage percent':93, 'meta.asOf':date,
  };
  const expand = pattern => pattern.replace(/\[([^\]]+)\]/g, (_, key) => inputs[key]);
  const copied = citation(data(), now);
  assert.equal(expand(truth.template), copied);
  assert.equal(expand(truth.dated_url_template), copied.split(' ').at(-1));
});

test('the worked method example identifies the actual first published v2 reading', () => {
  const first = JSON.parse(read('docs/citability-log.jsonl').split('\n')[0]);
  assert.equal(first.as_of, '2026-10-26');
  assert.equal(first.reading, '46 (42 to 51)');
  const printed = citationText(first.as_of, 46, { low:42, high:51 }, 0.97, now);
  const article = renderMarkdown(read('content/pages/methodology.md'));
  const line = article.match(/<p>Historical reading\.[\s\S]*?<\/p>/)?.[0];
  assert.ok(line?.includes('href="https://pulse.fractionl.ai/?week=2026-10-26"'));
  assert.equal(line.replace(/<[^>]*>/g, ''), printed);
  assert.ok(article.includes('href="#validation"') && article.includes('id="validation"'));
});
