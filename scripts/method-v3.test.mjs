// Method v3 switched on, against the real calculator, publisher and readers.
import './fixtures/method-v3.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { edgeFixture } from './fixtures/edge.mjs';
import { postgres, queryDatabase, migration } from './fixtures/postgres.mjs';

// Static imports load before the switch, so everything that reads the method is
// imported here.
const { reading: v2Reading } = await import('./fixtures/reading.mjs');
const m = await import('../supabase/functions/_shared/fwi-method.ts');
const { comparableAt, publishedReading } = await import('../supabase/functions/_shared/published.ts');
const { publication } = await import('../supabase/functions/_shared/publication.ts');
const { dashboardReading } = await import('../src/lib/dashboard.ts');
const { changelogPage } = await import('./surface-evidence.mjs');
const { dailyEvidence, historyGaps } = await import('./observations.mjs');
const link = m.V3_LINK;
const seam = m.METHOD_V3_EFFECTIVE;
const row = (source, category, date, raw_value, normalized_value = 100) => ({
  date, source, category, raw_value, normalized_value,
  signal_type: source === 'adzuna' ? 'demand' : source === 'newsapi' ? 'momentum' : 'supply',
});
const vote = (date, rows, source, method = m.METHOD_V3_ID) => m.votesFor(date, rows, method).find(v => v.source === source);

test('each date has one method and the earlier dates keep v2', () => {
  assert.equal(m.methodId('2026-10-25'), 'fwi-v1');
  assert.equal(m.methodFor('2027-01-10').id, m.METHOD_V2_ID);
  assert.equal(m.methodFor(seam).id, m.METHOD_V3_ID);
  assert.equal(new Date(seam).getUTCDay(), 1);
  assert.deepEqual([link.link_window.first, link.link_window.last], [m.addDays(seam, -28), m.addDays(seam, -1)]);
});

test('LinkedIn counts are scored to one million, and only under v3', () => {
  assert.deepEqual([0, 9, 9999, 200000, 999999, 5e6].map(m.profileScore), [0, 17, 67, 88, 100, 100]);
  const rows = [row('serpapi_linkedin', 'cfo', seam, 200000), row('serpapi_linkedin', 'aggregate', seam, 999999)];
  assert.equal(vote(seam, rows, 'serpapi_linkedin').value, 88);
  assert.equal(vote(seam, rows, 'serpapi_linkedin', m.METHOD_V2_ID).value, 100);
  assert.equal(vote(seam, [row('serpapi_linkedin', 'cfo', seam, 0)], 'serpapi_linkedin'), undefined);
});

test('a role that does not answer keeps its last answer for seven days, then drops', () => {
  const rows = [row('adzuna', 'cfo', '2027-01-12', 200, 100), row('adzuna', 'ceo', '2027-01-12', 9, 40),
    ...Array.from({ length: 8 }, (_, i) => row('adzuna', 'ceo', m.addDays('2027-01-13', i), 9, 40))];
  assert.equal(vote('2027-01-13', rows, 'adzuna').value, 70);
  assert.equal(vote('2027-01-18', rows, 'adzuna').value, 70);
  assert.equal(vote('2027-01-19', rows, 'adzuna').value, 40);
  assert.equal(vote('2027-01-13', rows, 'adzuna', m.METHOD_V2_ID).value, 40);
  const quiet = vote('2027-01-22', rows, 'adzuna');
  assert.deepEqual([quiet.asOf, quiet.carried], ['2027-01-20', true]);
  assert.equal(vote('2027-01-27', rows, 'adzuna'), undefined);
});

test('the LinkedIn median counts answered days, and each can hold a role from before the window', () => {
  const day = '2027-01-20', first = m.addDays(day, -13);
  const rows = [row('serpapi_linkedin', 'cfo', m.addDays(first, -6), 999999),
    row('serpapi_linkedin', 'coo', first, 9999)];
  // 100 held and 67 fresh on the oldest day of the window.
  const v = vote(day, rows, 'serpapi_linkedin');
  assert.deepEqual([v.value, v.asOf, v.carried], [83.5, first, true]);
  assert.equal(m.addDays(day, 1 - m.EVIDENCE_DAYS), rows[0].date);
  assert.equal(vote(m.addDays(day, 1), rows, 'serpapi_linkedin'), undefined);
});

const db = await postgres();
after(() => db.close());
// The publisher refuses future dates. Only its clock is moved for this test.
await db.exec(migration('034').replaceAll('now() at time zone', "timestamptz '2027-01-20' at time zone"));
const query = queryDatabase(db);
let sent;
const fixture = edgeFixture(request => {
  if (request.op === 'rpc') sent = structuredClone(request);
  return query(request);
});
fixture.now = Date.parse(`${m.addDays(seam, 1)}T06:30:00Z`);
const calculate = await fixture.load('calculate-fwi');
const write = async data => assert.ifError((await query({ table: 'signals', op: 'insert', filters: [], data })).error);
const saved = async date => (await query({ table: 'fwi_scores', op: 'read', filters: [['eq', 'date', date], ['maybeSingle']] })).data;
const publish = p_score => query({ op: 'rpc', table: 'publish_fwi_v2', data: { p_score, p_movers: [], p_force: true } });
const now = () => new Date(fixture.now);

test('the seam day publishes under v3 with its fixed link and names the held roles', async () => {
  const before = m.addDays(seam, -1);
  assert.ifError((await publish(v2Reading(before))).error);
  await write([
    row('adzuna', 'cfo', before, 200, 100), row('adzuna', 'ceo', seam, 9, 40),
    row('serpapi_linkedin', 'cfo', seam, 200000), row('newsapi', 'value', seam, 20, 60),
  ]);
  const result = await calculate('?date=' + seam);
  assert.equal(result.code, 200, JSON.stringify(result.body));
  assert.equal(result.body.method, m.METHOD_V3_ID);
  // Demand (100 held + 40) / 2 = 70, supply 88, culture 60: 35 + 17.6 + 18 = 70.6.
  assert.equal(result.body.overall_score, Math.round(70.6 + link.link_offset));
  const stored = await saved(seam);
  assert.deepEqual(stored.metadata.data_quality.held_roles, [{ source: 'adzuna', role: 'cfo', as_of: before }]);
  assert.deepEqual(stored.metadata.method.link_window, link.link_window);
  assert.ok(publishedReading(stored, now()));
  assert.equal((await calculate('?date=' + seam)).body.kept, true);
});

test('the publisher refuses another link, a return to v2 and an early v3', async () => {
  const score = sent.data.p_score;
  const changed = structuredClone(score);
  changed.date = m.addDays(seam, 1);
  for (const v of changed.metadata.votes) v.as_of = m.addDays(v.as_of, 1);
  changed.metadata.method.link_offset = link.link_offset + 1;
  assert.match((await publish(changed)).error.message, /Invalid method link/);
  const back = v2Reading(m.addDays(seam, 1));
  assert.match((await publish(back)).error.message, /Invalid method link/);
  const early = structuredClone(score);
  early.date = m.addDays(seam, -1);
  assert.ok((await publish(early)).error);
  assert.equal(await saved(changed.date), null);
});

test('readers link the headline across the seam but not the parts, and v2 is not accepted after it', async () => {
  const current = await saved(seam);
  const month = v2Reading(m.addDays(seam, -30));
  assert.ok(comparableAt(current, month, month.date, now()));
  assert.equal(publishedReading(v2Reading(seam), now()), false);
  const page = dashboardReading([current, month], now());
  assert.equal(page.today.delta30d, current.overall_score - month.overall_score);
  assert.equal(page.today.demand.delta30d, null);
  assert.equal(page.receipt.link, link.link_offset);
  assert.match(JSON.stringify(publication(current, now())), /fwi-v3-2027-01-11/);
  const history = Array.from({ length: 30 }, (_, i) => {
    const date = m.addDays(seam, i - 29);
    return { date, method: m.methodId(date), overall: 49, band: { low: 44, high: 54 } };
  });
  assert.deepEqual(historyGaps(history, seam, m.METHOD_V2_EFFECTIVE), []);
  assert.deepEqual(historyGaps(history.with(29, { ...history[29], method: m.METHOD_V2_ID }), seam, m.METHOD_V2_EFFECTIVE), [seam]);
});

test('a growing LinkedIn count reads as movement from the seam, and as frozen before it', () => {
  const rows = Array.from({ length: 30 }, (_, i) => row('serpapi_linkedin', 'cfo', m.addDays(seam, i - 29), 100000 * (1 + i / 10)));
  assert.equal(dailyEvidence(rows, 'serpapi_linkedin', seam).moved, true);
  assert.equal(dailyEvidence(rows, 'serpapi_linkedin', m.addDays(seam, -1)).moved, false);
});

test('the changelog check needs the v3 entry with its measured amount', () => {
  const page = (heading, amount) => `<html><body><main><article><h1>Fractional Working Index changelog</h1><h2>${heading}</h2>
    <p>Fixed on 10 January 2027: ${amount} points, measured over the 28 published days from 2026-12-14 to 2027-01-10.</p>
    <h2>26 October 2026: method v2 (the seam)</h2><p>Fixed at the first v2 run: -9.5 points, measured over the 28 published days from 2026-09-28 to 2026-10-25.</p></article></main></body></html>`;
  assert.equal(changelogPage(page('11 January 2027: method v3', link.link_offset), link), true);
  assert.equal(changelogPage(page('11 January 2027: method v3', -9.5), link), false);
  assert.equal(changelogPage(page('Another entry', link.link_offset), link), false);
  assert.equal(changelogPage(page('Another entry', 1), m.V2_LINK), true);
});
