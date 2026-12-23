import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citingDay, displaysReading, indexTool, linkedMethod, linkPublished, publicationText, sameReading, supportedReading } from './reading-evidence.mjs';
import { V2_SOURCES } from '../supabase/functions/_shared/fwi-method.ts';

const asOf = '2026-12-22', method = {
  id: 'fwi-v2-2026-10-26', effective: '2026-10-26', link_offset: -9.5,
  link_window: { n: 28, first: '2026-09-28', last: '2026-10-25' },
};
const band = { low: 44, high: 48 };
const current = {
  meta: { asOf, method, dataCompleteness: 1, citation: 'Fractional Working Index (FWI), Pulse by Fractionl: 46 (44 to 48) on 22 December 2026. https://pulse.fractionl.ai' },
  score: { overall: 46, band, label: 'Stable', components: {
    demand: { score: 55, weight: 0.5 }, supply: { score: 57, weight: 0.2 }, culture: { score: 55, weight: 0.3 },
  } },
  contributors: Object.entries(V2_SOURCES).map(([source, pillar], i) => ({
    source, name: source, pillar, value: [47, 62, 56, 40, 54, 76, 64, 57, 44, 55][i], asOf, carried: false,
  })),
};
const history = { dataQuality: { carried_votes: [] }, date: asOf, demand: 55, supply: 57, culture: 55, overall: 46, confidence: 1, band, method: method.id };

test('an exact whole reading, its date, and its band must agree', () => {
  assert.equal(publicationText(current), '46 (44 to 48)');
  assert.equal(citingDay(current), true);
  const title = 'Fractional Working Index: 46 (44 to 48), Stable, reading of 2026-12-22';
  assert.equal(displaysReading(title, current), true);
  for (const [from, to] of [['46', '146'], ['46', '-46'], ['48', '49'], ['Stable', 'Growing'], ['12-22', '12-21']]) {
    assert.equal(displaysReading(title.replace(from, to), current), false);
  }
  for (const bad of ['9 December', '22 November', '22 December 2025']) {
    assert.equal(citingDay({ ...current, meta: { asOf, citation: current.meta.citation.replace('22 December', bad) } }), false);
  }
});

test('conflicting or duplicate public history cannot corroborate the latest release', () => {
  assert.equal(sameReading([history], current), true);
  for (const patch of [{ overall: 78, band: { low: 72, high: 80 } }, { band: null }, { date: '2026-12-21' },
    { method: 'fwi-v1' }, { confidence: 0.5 }, { dataQuality: {} },
    { dataQuality: { carried_votes: ['newsapi'] } }, { dataQuality: { carried_votes: [], supply: 'unmeasured' } },
    { dataQuality: { carried_votes: [], supply_signal_count: 2 } }]) {
    assert.equal(sameReading([{ ...history, ...patch }], current), false);
  }
  assert.equal(sameReading([history, history], current), false);
});

test('the construction check replays the dated votes and requires the published fixed link', () => {
  const text = 'Fixed at the first v2 run: -9.5 points</strong>, measured over the 28 published days from 2026-09-28 to 2026-10-25';
  assert.equal(linkPublished(text, method), true);
  assert.equal(linkPublished(text + '9', method), false);
  assert.equal(supportedReading(current), true);
  for (const patch of [{ id: 'fwi-v2-pretend' }, { link_window: null }, { link_offset: '0' },
    { effective: '2026-12-22' }, { link_window: { ...method.link_window, n: 1 } }]) {
    assert.equal(linkedMethod({ ...method, ...patch }), false);
  }
  assert.equal(linkPublished(text, { ...method, link_offset: -1 }), false);
  const wrong = structuredClone(current);
  wrong.meta.method.link_offset = 66;
  assert.equal(supportedReading(wrong), false);
  const votes = current.contributors.map(c => ({ ...c, value: 88 }));
  assert.equal(supportedReading({ ...current, contributors: votes }), false);
});

test('MCP requires a matching structured tools/list result in JSON or SSE', () => {
  const tool = 'get_fractional_working_index';
  const rpc = { id: 1, jsonrpc: '2.0', result: { tools: [{ name: tool }] } };
  assert.equal(indexTool(JSON.stringify(rpc)), true);
  assert.equal(indexTool('event: message\r\ndata: ' + JSON.stringify(rpc) + '\r\n\r\n'), true);
  for (const bad of [tool, { error: { message: tool } }, { ...rpc, id: 2 }, { ...rpc, error: { message: tool } }]) {
    assert.equal(indexTool(JSON.stringify(bad)), false);
  }
});

test('a citation link may name the exact reading and no other date', () => {
  const link = suffix => ({ ...current, meta: { ...current.meta, citation: current.meta.citation + suffix } });
  assert.equal(citingDay(link('/?week=' + asOf)), true);
  for (const bad of ['/?week=2026-12-21', '/?week=' + asOf + '&week=' + asOf, '/?week=invalid', '/?other=' + asOf]) {
    assert.equal(citingDay(link(bad)), false);
  }
});
