// Preload for the weekly command's isolated process tests. Only generated rows.
import { readFileSync } from 'node:fs';
import { reading } from './reading.mjs';
import { addDays } from '../../supabase/functions/_shared/fwi-method.ts';
import { TRACKED, VOTERS } from '../../supabase/functions/_shared/source-health.ts';

const day = '2026-12-22', scenario = process.env.AUDIT_CASE;
const config = 'https://fixture.invalid';
const stamp = date => date + 'T06:03:00Z';
const dates = Array.from({ length: 31 }, (_, n) => addDays(day, n - 30));
const scores = dates.map(date => reading(date, { carry: null }));
// Preserve the committed dates using synthetic values and explicit flags.
const estimated = JSON.parse(readFileSync('docs/audit-baseline.json','utf8')).provenance.days;
const older = [];
for (let d = estimated[0]; d < dates[0]; d = addDays(d, 1)) {
  older.push(d >= '2026-10-26' ? reading(d) : {
    date: d, overall_score: 47.6, demand_score: 50, supply_score: 40, momentum_score: 48, confidence: .8,
    metadata: { data_quality: { supply: estimated.includes(d) ? 'simulated_estimate' : 'measured' } },
  });
}
scores.unshift(...older);
const history = scores.map(row => ({
  date: row.date, overall: row.overall_score, demand: row.demand_score, supply: row.supply_score,
  culture: row.momentum_score, dataQuality:row.metadata.data_quality,
}));
if (scenario === 'hidden') history[0].dataQuality = {supply:'measured'};
if (scenario === 'missing-history') history.splice(0,1);
const record = scores.at(-1);
const current = {
  score: {
    overall: record.overall_score, band: record.metadata.band,
    components: Object.fromEntries(Object.entries(record.weights).map(([k, weight]) => [k, {
      score: record[(k === 'culture' ? 'momentum' : k) + '_score'], weight,
    }])),
  },
  contributors: record.metadata.votes.map(({as_of, ...v}) => ({...v, asOf: as_of, name: v.source})),
  meta: { asOf: day, method: record.metadata.method, dataCompleteness: record.confidence, coverageInputs: record.metadata.sources },
};
const health = TRACKED.map(source => ({
  source, status: 'healthy', last_checked: stamp(day), last_success: stamp(day), pipeline: 'fwi',
}));
const signals = dates.flatMap((date, i) => [...TRACKED, 'guard_held', 'trial_demo'].map(source => ({
  date, source, created_at: stamp(date), category: 'aggregate', raw_value: source === 'serpapi_jobs' ? 30 + i % 30 : 100 + i, normalized_value: 32 + i,
  signal_type: VOTERS.includes(source) ? 'demand' : 'context',
})));
const alerts = [{ status: 'success', delivered_by: 'primary', started_at: stamp(day) }];
if (scenario === 'alert') alerts[0].status = 'error';
if (scenario === 'unknown') health.pop();
if (scenario === 'empty') scores.length = 0;
if (scenario === 'late') scores.pop();
if (scenario === 'inconsistent') current.score.overall = 42;
if (scenario === 'gap') scores.splice(-4, 1);
if (scenario === 'only-trial') {
  for (const row of signals.filter(r => r.date === day && TRACKED.includes(r.source))) row.simulated = true;
}
if (scenario === 'pages') {
  // More than one PostgREST page. Remaining rows must still be read.
  for (let n = 0; n < 1100; n++) signals.unshift({ ...signals[1], source: 'trial_demo', date: day });
}

globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.origin !== config) {
    if (init?.headers?.apikey || init?.headers?.Authorization) throw new Error('Unexpected service headers');
    const headline = scenario === 'wrong-home' ? '45' : record.overall_score;
    const title = url.pathname === '/' ? `Fractional Working Index: ${headline} (44 to 54), Stable` : url.pathname;
    return new Response(`<title>${title}</title>`);
  }
  if (url.pathname.endsWith('/history')) return Response.json({history});
  if (url.pathname.endsWith('/fwi-feed') || url.pathname.endsWith('/mcp')) return new Response('current only');
  if (url.pathname.endsWith('/current')) return Response.json(current);
  const table = url.pathname.split('/').at(-1);
  if (table === 'signals' && scenario === 'crash') return new Response('untrusted diagnostic', {status: 500});
  const data = { signals, data_source_health: health, fwi_scores: scores, pipeline_run_status: alerts }[table];
  if (!data || !init?.headers?.apikey) throw new Error('Unexpected fixture read');
  const offset = Number(url.searchParams.get('offset')), limit = Number(url.searchParams.get('limit') || 1000);
  const items = data.slice(offset, offset + limit);
  const range = items.length ? `${offset}-${offset + items.length - 1}/${data.length}` : '*/0';
  return Response.json(items, { headers: { 'Content-Range':range } });
};
