import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import og, { preview } from '../api/og.ts';
import { prerender } from './prerender.mjs';
import { displaysReading, linkPublished } from './reading-evidence.mjs';
import { edgeFixture, origin, today } from './fixtures/edge.mjs';
import { reading } from './fixtures/reading.mjs';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';
import { currentSnapshot } from '../supabase/functions/_shared/public-reading.ts';
import { roleSnapshot } from '../supabase/functions/_shared/public-roles.ts';

// Exercise the real API handlers with synthetic inputs, then the real post-build
// step in a fresh directory. Missing readings are different from real zeroes.
let latest, prior, signals, current, roles, requests;
// Published articles use the real build date even when the reading is frozen.
const editorialDay = new Date().toISOString().slice(0, 10);
const fixture = edgeFixture(({ table, filters }) => {
  if (table === 'signals') return { data: signals, count: signals.length };
  if (table === 'movers') return { data: [] };
  assert.equal(table, 'fwi_scores');
  return { data: filters.some(([method]) => method === 'eq') ? prior : latest };
});
await fixture.load('fwi-api');
const api = globalThis.fixtureHandler;
await fixture.load('fwi-roles');
const byRole = globalThis.fixtureHandler;
const at = (hour) => Date.parse(`2026-12-22T${hour}Z`);
const obs = (day, category, normalized_value, source = 'adzuna') => ({
  date: addDays(today, -day),
  category,
  source,
  raw_value: Math.min(10, normalized_value),
  normalized_value,
});
async function responses() {
  current = await (await api(new Request(origin + '/functions/v1/fwi-api/current'))).json();
  roles = await (await byRole(new Request(origin + '/functions/v1/fwi-roles'))).json();
}
test.beforeEach(async () => {
  fixture.now = at('12:00');
  latest = reading();
  prior = reading('2026-11-22', { shift: -1 });
  signals = [
    obs(0, 'cfo', 70),
    obs(2, 'cfo', 78),
    obs(7, 'cfo', 65),
    obs(13, 'cfo', 65),
    obs(0, 'cto', 0),
    obs(1, 'cto', 0),
    obs(1, 'cmo', 74),
    obs(4, 'cmo', 74),
    obs(10, 'cmo', 80),
    obs(0, 'coo', 39),
    obs(1, 'coo', 40),
    obs(8, 'coo', 70, 'serpapi_jobs'),
    obs(9, 'coo', 64, 'serpapi_jobs'),
  ];
  await responses();
  requests = [];
  fixture.fetch = async (path) => {
    requests.push(path);
    if (path.endsWith('/fwi-roles')) return Response.json(roles);
    assert.match(path, /\/fwi-api\/current$/);
    return Response.json(current);
  };
});

async function pages(t) {
  const dist = mkdtempSync(join(tmpdir(), 'pulse-pages-'));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  copyFileSync(new URL('../index.html', import.meta.url), join(dist, 'index.html'));
  copyFileSync(new URL('../public/llms.txt', import.meta.url), join(dist, 'llms.txt'));
  await prerender({ dist, editorialDay });
  return (part = '') => readFileSync(join(dist, part.endsWith('.html') ? part : join(part, 'index.html')), 'utf8');
}
const json = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
const title = (html) => html.match(/<title>([^<]+)<\/title>/)[1];
const card = (q) => new Request('https://pulse.fractionl.ai/api/og' + q);
const imageUrl = (html) => new Request(html.match(/property="og:image" content="([^"]+)"/)[1].replaceAll('&amp;', '&'));

test('HTML, JSON-LD, noscript, social image and fixed link agree on the same date and band', async (t) => {
  const get = await pages(t), home = get();
  assert.equal(requests.length, 2);
  assert.ok(displaysReading(title(home), current));
  assert.match(title(home), /reading of 2026-12-22/);
  assert.match(home, /Up 1 point from 2026-11-22/);
  assert.match(home, /93% weighted input coverage/);
  assert.match(home, /Google Trends via DataForSEO \(2026-12-20\)/);
  assert.equal(json(home).dateModified, today);
  assert.deepEqual(json(home).variableMeasured.map((v) => v.value), [49, 44, 54, 61, 67, 50, 0.93]);
  assert.equal(current.meta.coverageInputs.includes('trial_trends'), false);
  assert.equal(current.meta.coverageInputs.length, 13);
  assert.ok(linkPublished(get('changelog'), current.meta.method));
  assert.equal((await preview(imageUrl(home))).value, '49');
  for (const route of ['terms', 'pricing', 'privacy', 'login', '404.html']) {
    assert.doesNotMatch(get(route), /49 \(44 to 54\)|weighted input coverage|api\/og\?/);
    assert.equal(get(route).match(/<main\b/g)?.length, 1);
  }
});

test('static role pages distinguish tied, missing, zero, thin and changed source windows', async (t) => {
  const get = await pages(t);
  const cfo = get('fractional-cfo');
  assert.match(cfo, /Joint rank 1 of 4 measured roles/);
  assert.match(cfo, /2 of 7 days · 1 source · 2 observations/);
  assert.match(cfo, /\+9.0 points/);
  assert.match(cfo, /2026-12-09 to 2026-12-15/);
  assert.match(cfo, /49 \(44 to 54\) \(Stable\)/);
  assert.match(cfo, /2026-12-22/);
  assert.equal(json(cfo).temporalCoverage, '2026-12-16/2026-12-22');
  assert.equal((await preview(imageUrl(cfo))).value, '74');
  const zero = get('fractional-cto');
  assert.equal(json(zero).variableMeasured.value, 0);
  assert.match(zero, /0 matches/);
  assert.match(zero, /No reading in the previous week/);
  const empty = get('fractional-ceo');
  assert.equal(json(empty).variableMeasured.value, undefined);
  assert.match(empty, /Reading unavailable/);
  assert.match(empty, /What should an interim CEO charge/);
  assert.match(cfo, /What should a fractional CFO charge/);
  assert.equal((await preview(imageUrl(empty))).value, '');
  assert.match(get('fractional-cmo'), /just one day/);
  assert.doesNotMatch(get('fractional-cmo'), /-6.0 points/);
  assert.match(get('fractional-coo'), /sources changed/);
  assert.doesNotMatch(get('fractional-coo'), /-27.5 points/);
});
test('a genuine zero, no movement and excluded supply survive HTML and metadata', async (t) => {
  latest = reading(today, { constant: 9.5, withoutSupply: true });
  prior = reading('2026-11-22', { constant: 9.5, withoutSupply: true });
  await responses();
  const get = await pages(t);
  assert.match(title(get()), /0 \(0 to 0\), Contracting/);
  assert.match(get(), /Unchanged from 2026-11-22/);
  assert.doesNotMatch(get(), /up 0|down 0|supply 20%/i);
  assert.match(get(), /demand 62.5%, supply unmeasured, culture 37.5%/);
  assert.equal(json(get()).variableMeasured[4].value, undefined);
  assert.match(get('fractional-cto'), /Unmeasured and excluded/);
  assert.equal((await preview(imageUrl(get()))).value, '0');
});

test('two unavailable endpoints preserve all routes and the dated method record without live quotes', async (t) => {
  fixture.fetch = async (url) => {
    if (url.endsWith('roles')) return new Response('unavailable', { status: 503 });
    throw Error('offline');
  };
  const get = await pages(t);
  assert.ok(linkPublished(get('changelog'), current.meta.method));
  assert.doesNotMatch(get(), /20 tracked|moves|49 \(44|dateModified|ten moving/);
  assert.match(get(), /could not verify a current reading/);
  assert.equal(json(get()).variableMeasured[0].value, undefined);
  for (const r of roles.roles) {
    assert.match(get(r.slug), /Reading unavailable/);
    assert.equal(json(get(r.slug)).variableMeasured.value, undefined);
  }
  assert.equal((await preview(imageUrl(get()))).value, '');
});

test('a late build crosses the UTC deadline while waiting for its second response', async (t) => {
  fixture.now = Date.parse('2026-12-23T08:59:59Z');
  const transport = fixture.fetch;
  fixture.fetch = async (path) => {
    if (path.endsWith('roles')) fixture.now += 1000;
    return transport(path);
  };
  const get = await pages(t);
  assert.equal(json(get()).variableMeasured[0].value, undefined);
  assert.match(get('fractional-cfo'), /Reading unavailable/);
});

for (
  const [name, mutate] of Object.entries({
    'missing band': (d) => {
      delete d.score.band;
    },
    'mislabelled level': (d) => {
      d.score.label = 'Cooling';
    },
    'wrong pillar': (d) => {
      d.score.components.culture.score = 1;
    },
    'text level': (d) => {
      d.score.overall = '49';
    },
    'false precision': (d) => {
      d.score.display = '49.0';
    },
    'stale label': (d) => {
      d.meta.freshness = 'stale';
    },
    'partial metadata': (d) => {
      delete d.meta.method;
    },
    'wrong version': (d) => {
      d.meta.version = '1.0';
    },
    'changed link': (d) => {
      d.meta.method.link_offset += 0.1;
    },
    'contradictory link dates': (d) => {
      d.meta.method.link_window.first = '2026-09-27';
    },
    'duplicate vote': (d) => {
      d.contributors[1] = d.contributors[0];
    },
    'future reading': (d) => {
      d.meta.asOf = '2026-12-23';
    },
    'simulated contributor': (d) => {
      d.contributors[1].synthetic = true;
    },
    'simulated band': (d) => {
      d.score.band.metadata = { estimated: true };
    },
    'carried as fresh': (d) => {
      d.meta.coverageInputs.push('trial_trends');
    },
    'inconsistent context': (d) => {
      d.meta.coverageInputs.pop();
    },
    'untracked coverage': (d) => {
      d.meta.coverageInputs.push('old');
    },
    'impossible legacy coverage': (d) => {
      delete d.meta.coverageInputs;
      d.meta.dataCompleteness = 1;
    },
  })
) {
  test('do not publish a market quote with ' + name, async () => {
    mutate(current);
    assert.equal(currentSnapshot(current), null);
    assert.equal((await preview(card(''))).value, '');
    assert.equal((await preview(card('?role=cfo'))).value, '74');
  });
}

for (
  const [name, mutate] of Object.entries({
    'repeated role': (d, r) => {
      d.roles[1] = r;
    },
    'unverified label': (_, r) => {
      r.label = 'Interim CTO';
    },
    'invalid window': (d) => {
      d.window.from = d.asOf;
    },
    'overlapping windows': (d) => {
      d.priorWindow.to = d.asOf;
    },
    'stale response': (d) => {
      d.freshness = 'stale';
    },
    'invalid rank': (_, r) => {
      r.rank = 5;
    },
    'unsupported average': (d) => {
      d.roleAverage += 0.1;
    },
    'false change': (_, r) => {
      r.change7d = 10;
    },
    'one missing role': (d) => {
      d.roles.pop();
    },
    'unknown source': (_, r) => {
      r.sources[0] = 'other';
    },
    'missing count': (_, r) => {
      r.postings = [];
    },
    'count outside window': (_, r) => {
      r.postings[0].date = '2026-12-12';
    },
    'synthetic count': (_, r) => {
      r.postings[0].metadata = { simulated: true };
    },
    'invalid comparison': (_, r) => {
      delete r.priorSources;
    },
    'impossible sample': (_, r) => {
      r.observedDays = 3;
    },
    'unearned direction': (_, r) => {
      r.sourceMixChanged = true;
    },
    'negative count': (_, r) => {
      r.postings[0].count = -1;
    },
    'misclassified demand': (_, r) => {
      r.band = 'Surging';
    },
    'different rounding': (_, r) => {
      r.demandDisplay = 73;
    },
  })
) {
  test('withhold role quotes for ' + name, async () => {
    mutate(roles, roles.roles[0]);
    assert.equal(roleSnapshot(roles), null);
    assert.equal((await preview(card('?role=cfo'))).value, '');
    assert.equal(requests.length, 1);
    assert.match(requests[0], /\/fwi-roles$/);
  });
}

test('old public fields retain measured levels while omitting unsupported comparisons', async (t) => {
  delete current.meta.coverageInputs;
  delete current.meta.freshness;
  delete current.score.delta30dComparedWith;
  delete roles.freshness;
  delete roles.overall.range;
  for (const r of roles.roles) {
    for (
      const field of [
        'observedDays',
        'priorSources',
        'priorObservations',
        'priorObservedDays',
        'sourceMixChanged',
      ]
    ) delete r[field];
  }
  const get = await pages(t);
  assert.equal(currentSnapshot(current).coverage, 0.93);
  assert.doesNotMatch(get(), /Up 1 point/);
  const cfo = get('fractional-cfo');
  assert.match(cfo, /earlier source mix is unavailable/);
  assert.doesNotMatch(cfo, /\+9.0 points|undefined|NaN/);
  assert.equal(json(cfo).variableMeasured.value, 74);
  assert.match(cfo, /49 \(44 to 54\)/);
});
test('the wider market requires a separate, matching current reading', async (t) => {
  roles.overall.score = 98;
  const get = await pages(t);
  assert.match(title(get()), /49 \(44 to 54\)/);
  assert.match(title(get('fractional-cfo')), /74 of 100/);
  assert.doesNotMatch(get('fractional-cfo'), /Wider market|49 \(44|98 of 100/);
});
test('an incorrect comparison date or impossible change is never given a direction', () => {
  current.score.delta30dComparedWith = '2026-11-21';
  assert.equal(currentSnapshot(current).delta, null);
  current.score.delta30dComparedWith = '2026-11-22';
  for (const n of [-52, 50, 0.6, '2', NaN]) {
    current.score.delta30d = n;
    assert.equal(currentSnapshot(current).delta, null);
  }
});
test('a stale or invalid image URL cannot fall through to a fresher composite', async () => {
  for (const query of ['?role=foo', '?role=', '?role=__proto__', '?role=cfo&role=cto', '?static=1']) {
    assert.equal((await preview(card(query))).value, '');
  }
  assert.equal(requests.length, 0);
  for (const query of ['?role=ceo', '?role=cto&level=74', '?asOf=2026-12-21', '?level=98', '?high=55', '?low=41']) {
    assert.equal((await preview(card(query))).value, '');
  }
  assert.equal(requests.length, 6);
  fixture.fetch = async () => {
    throw Error('missing');
  };
  assert.equal((await preview(card('?role=cfo'))).value, '');
  assert.equal((await preview(card('?role=cfo'))).heading, 'Fractional CFO demand');
});
test('render actual PNGs with one bounded cache directive, including the UTC boundary', async () => {
  fixture.now = Date.parse('2026-12-23T08:59:58Z');
  for (
    const [path, cache] of [
      ['', 'public, max-age=2, must-revalidate'],
      ['?role=cfo', 'public, max-age=2, must-revalidate'],
      ['?role=ceo', 'no-store'],
    ]
  ) {
    const response = await og(card(path));
    assert.equal(response.headers.get('cache-control'), cache);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.equal(bytes.readUInt32BE(16), 1200);
    assert.equal(bytes.readUInt32BE(20), 630);
  }
  fixture.now += 2000;
  assert.equal((await preview(card(''))).value, '');
  assert.equal((await preview(card('?role=cfo'))).value, '');
});

test('a static visit includes the public offer, privacy terms and contact route without any account control', async t => {
  const get = await pages(t);
  const body = route => get(route).split('<noscript>').at(-1).split('</noscript>')[0];
  const pricing = body('pricing');
  assert.match(pricing, /id="partner"/);
  assert.match(pricing, /£1,500/);
  const partner = pricing.match(/<article id="partner"[^>]*>([\s\S]+?)<\/article>/)?.[1];
  assert.match(partner, /Proposed 90-day pilot/);
  assert.match(partner, /If coverage or privacy checks fail, review data gaps only\. No peer figures\./);
  assert.ok(partner.indexOf('Proposed 90-day pilot') < partner.indexOf('Apply as a partner by email'));
  assert.match(pricing, /Do not send records, personal details or fees/);
  assert.match(pricing, /paid annual membership is unavailable/);
  assert.match(pricing, /500 verified engagements/);
  assert.match(pricing, /href="mailto:hello@krishraja\.com\?subject=Pulse%20Benchmark%20Partner/);
  assert.doesNotMatch(pricing, /<button|<input|<form|<script|api-manager|undefined/);
  assert.match(body('terms'), /Benchmark partners/);
  assert.match(body('terms'), /Liability/);
  assert.match(body('privacy'), /How long we keep it/);
  assert.match(body('privacy'), /Who processes it/);
  assert.match(body('privacy'), /href="mailto:hello@krishraja\.com"/);
  assert.match(body('login'), /href="\/">read the public index/);
});
