// The trial lane's gate (docs/CITABILITY.md, "Rebuild plan"). Read-only.
//
// For every trial input collected by supabase/functions/collect-trials it
// checks the six-point entry gate and measures what promoting it would do,
// using the actual published votes. The comparison isolates one proposed
// input change. It cannot forecast a live release.
//
//   0 measures the thing for a text match: a dated review in
//                        docs/trial-relevance.json, >= 80% relevant, no
//                        publisher over half unless single-site by design,
//                        no older than 60 days (Ruling, Krish, 2026-10-23)
//   1 dated provenance   >= 28 days stored (live or backfilled from a dated archive)
//   2 it moves           every category moved in the last 28 days, none at a cap
//   3 adds information   |r| < 0.8 against every current v2 input, on 7-day
//                        changes (Ruling, Krish, 2026-10-23: levels conflate
//                        two series that merely trend together); the level r
//                        is still printed as information
//   4 not an anchor      by construction: no held-out series is a trial
//   5 impact measured    v2 over the last 28 days with and without it
//   6 Krish rules        always open here; this script only prepares the case
//
// Run:  node scripts/trial-evaluate.mjs [--json]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';
import { calendarDay, MEASUREMENT_FLAGS, publicationDay } from '../supabase/functions/_shared/reading.ts';
import { TRIAL_SOURCES } from '../supabase/functions/_shared/trials.ts';
import { evaluateTrials, TRIAL_LOOKBACK } from './trial-evidence.mjs';
import { publicRows } from './public-rows.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JSON_MODE = process.argv.includes('--json');

async function readTrialEvidence() {
  const s = readFileSync(join(ROOT, 'src/lib/supabase.ts'), 'utf8');
  const config = {
    url: s.match(/DEFAULT_SUPABASE_URL\s*=\s*'([^']+)'/)?.[1],
    key: s.match(/(eyJ[A-Za-z0-9._-]+)/)?.[1],
  };
  if (!config.url || !config.key) throw new Error('Public read settings are missing');
  const reviews = JSON.parse(readFileSync(join(ROOT, 'docs/trial-relevance.json'), 'utf8')).reviews;
  const now = new Date();
  const since = addDays(publicationDay(now), -TRIAL_LOOKBACK);
  const fields = 'date,overall_score,demand_score,supply_score,momentum_score,confidence,weights,metadata';
  const receipt = 'backfilled:metadata->backfilled,capped:metadata->capped,at_cap:metadata->at_cap,truncated:metadata->truncated';
  const columns = `date,source,signal_type,category,raw_value,normalized_value,${receipt},${MEASUREMENT_FLAGS}`;
  const scores = await publicRows(config, `fwi_scores?select=${fields}&date=gte.${since}&order=date.desc`);
  const latest = scores[0]?.date;
  if (!calendarDay(latest)) throw new Error('No current reading');
  const signals = await publicRows(config,
    `signals?select=${columns}&source=in.(${TRIAL_SOURCES.join(',')})` +
    `&date=gte.${since}&date=lte.${latest}&order=date.asc,source.asc,category.asc,id.asc`);
  return evaluateTrials(scores, signals, reviews, new Date());
}
let findings;
try {
  findings = await readTrialEvidence();
} catch {
  console.error('Trial evaluation incomplete. Check the public read, dated baseline, vote receipts and candidate data.');
  process.exit(3);
}

if (JSON_MODE) { console.log(JSON.stringify(findings, null, 2)); process.exit(0); }
const { results } = findings;
console.log(`Trial gate for ${findings.as_of}\n${findings.note}\n`);
const mark = (v) => (v === true ? 'pass' : v === false ? 'FAIL' : 'open');
for (const r of results) {
  console.log(`${r.source}  (${r.pillar}${r.replaces ? `, would replace ${r.replaces}` : ', would be added'})`);
  console.log(`  ${r.what}`);
  console.log(`  days ${r.days} (${r.live_days} collected live)${r.first ? `, ${r.first} .. ${r.last}` : ''}`);
  console.log(`  gate: ${Object.entries(r.gate).map(([k, v]) => `${k} ${mark(v)}`).join(' · ')}`);
  console.log(`  relevance: ${r.relevance}`);
  if (r.frozen_categories.length || r.at_cap_rows) console.log(`  frozen: ${r.frozen_categories.join(', ') || 'none'}; rows at cap: ${r.at_cap_rows}`);
  console.log(`  complete observations ${r.recent_days}/28 · incomplete days in the inspection window ${r.incomplete_days}`);
  for (const gap of r.unverified_comparisons) console.log(`  unverified changes against ${gap.against} (${gap.reason}, n = ${gap.n})`);
  if (r.max_r_weekly_change) console.log(`  highest |r| on 7-day changes (check 3): ${r.max_r_weekly_change.r} vs ${r.max_r_weekly_change.against} (n = ${r.max_r_weekly_change.n})`);
  if (r.max_r) console.log(`  same on levels (information): ${r.max_r.r} vs ${r.max_r.against} (n = ${r.max_r.n})`);
  if (r.impact) console.log(`  impact across 28 days (${r.impact.carried_days} carried) · mean shift ${r.impact.mean_shift >= 0 ? '+' : ''}${r.impact.mean_shift}, max ${r.impact.max_abs_shift}; sd of daily change ${r.impact.sd_daily_change_before} -> ${r.impact.sd_daily_change_after}`);
  console.log(`  ${r.ready_for_ruling ? 'READY for a ruling' : 'not ready'}\n`);
}
