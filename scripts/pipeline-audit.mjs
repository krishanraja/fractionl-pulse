// Deterministic, read-only weekly audit of the Pulse data pipeline.
//
// WHY THIS EXISTS
// ---------------
// The weekly audit used to be prose in docs/WEEKLY_PIPELINE_AUDIT.md that an
// agent re-derived from scratch each Monday. That failed in three ways we can
// demonstrate rather than assert:
//
//   1. Vocabulary drift. The runbook said "count the estimated days". The flag
//      actually written by scripts/simulate-supply-backfill.ts is
//      metadata.data_quality.supply = 'simulated_estimate'. Anything grepping
//      for "estimated" returns 0 and reports a clean bill of health while 38
//      days of simulated supply sit in the published history. This script never
//      looks for a remembered word: it enumerates whatever provenance values
//      exist and diffs them against a committed baseline.
//
//   2. Remembered facts going stale. The runbook hardcoded the alert sender as
//      alerts@fractionl.ai. Since 22af761 the deliverable path is
//      onboarding@resend.dev to the Resend account owner, so that Gmail search
//      can never find an alert and the audit would misreport the alert path.
//      Every threshold, key, address and source weight below is parsed out of
//      the code that actually runs, so the audit cannot disagree with reality.
//
//   3. Cost. Reconciling three source sets by hand is a dozen paginated
//      queries before any thinking happens. That work is mechanical, so it
//      belongs in code, leaving the twenty-minute human budget for judgement.
//
// The standing rule from the runbook — read the body, not the status code — is
// the organising principle here. Every check reads content: a 200 that carries
// no rows is a failure, and a source marked healthy that has not delivered in
// two cadences is a failure.
//
// This script writes nothing, anywhere. It only needs public-read (anon) access,
// so it is safe to run unattended in CI with no secrets.
//
// Run:  node scripts/pipeline-audit.mjs            (human report)
//       node scripts/pipeline-audit.mjs --json     (machine report)
//       node scripts/pipeline-audit.mjs --update-baseline
//
// Exit: 0 = GREEN, 1 = AMBER, 2 = RED, 3 = the audit itself could not run.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildReceipt, sourceState } from './receipt-lib.mjs';
import { publicationDay } from './publication-day.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const BASELINE_PATH = join(ROOT, 'docs', 'audit-baseline.json');

const JSON_MODE = process.argv.includes('--json');
const UPDATE_BASELINE = process.argv.includes('--update-baseline');
// --receipt <path> (or RECEIPT_PATH): also write the machine-readable receipt (scripts/receipt-lib.mjs).
const RECEIPT_PATH = (() => { const i = process.argv.indexOf('--receipt'); return i > -1 ? process.argv[i + 1] : process.env.RECEIPT_PATH || ''; })();
const TODAY = process.env.AUDIT_TODAY || new Date().toISOString().slice(0, 10);

// Provenance vocabulary, in three buckets. The distinction matters more than it
// looks: a day whose supply was never measured and is stored as null is honest,
// whereas a day carrying an invented number presented as a reading is not. Only
// FABRICATED counts toward the integrity number the runbook escalates on.
//
// Anything matching none of these is reported as UNRECOGNISED rather than
// silently ignored — that is how a vocabulary invented next quarter gets caught
// without this file being updated first.
const FABRICATED = /simulat|estimat|imput|synthetic|modell?ed/i;
const ABSENT = /unmeasur|placeholder|nulled|missing|excluded/i;
const MEASURED = /^measured$|=measured$/i;

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const day = (d) => new Date(d + 'T00:00:00Z');
const daysBetween = (a, b) => Math.round((day(b) - day(a)) / 86400000);
const shift = (d, n) => new Date(day(d).getTime() + n * 86400000).toISOString().slice(0, 10);

// ------------------------------------------------------------------
// 1. Configuration discovery — parsed from the code that actually runs
// ------------------------------------------------------------------

function parseWeights() {
  const src = read('supabase/functions/ingest-signals/index.ts');
  const block = src.match(/SOURCE_CONFIDENCE_WEIGHTS[^=]*=\s*\{([\s\S]*?)\n\};/);
  if (!block) throw new Error('SOURCE_CONFIDENCE_WEIGHTS not found in ingest-signals/index.ts');
  const weights = {};
  for (const [, k, v] of block[1].matchAll(/^\s*([a-z0-9_]+)\s*:\s*([0-9.]+)/gim)) {
    weights[k] = Number(v);
  }
  if (!Object.keys(weights).length) throw new Error('SOURCE_CONFIDENCE_WEIGHTS parsed empty');
  return weights;
}

// Sources under evaluation: collected, unweighted, and deliberately not part of
// the published input count. Parsed from the code that runs rather than listed
// here, for the same reason the weights are. Without this the audit reports
// every candidate source as unreconciled drift for as long as it is on trial,
// and a weekly finding nobody can act on is how real findings stop being read.
function parseProbationary() {
  const src = read('supabase/functions/ingest-signals/index.ts');
  const m = src.match(/PROBATIONARY_SOURCES[^=]*=\s*\[([\s\S]*?)\]/);
  if (!m) return [];
  return [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]);
}

// Held-out anchors (collected permanently, never in the composite) and the
// inputs retired at the 2026-10-26 seam (still delivering in the 30-day window
// until it rolls past the seam). Neither is drift.
function parseListIn(file, name) {
  const m = read(file).match(new RegExp(`${name}[^=]*=\\s*\\[([\\s\\S]*?)\\]`));
  return m ? [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]) : [];
}

function parseThresholds() {
  const src = read('api/cron/daily-ingest.ts');
  const num = (name, fallback) => {
    const m = src.match(new RegExp(`${name}\\s*=\\s*Number\\([^']*'([0-9.]+)'`));
    return m ? Number(m[1]) : fallback;
  };
  return {
    completeness: num('COMPLETENESS_ALERT_THRESHOLD', 0.75),
    minHealthySources: num('MIN_HEALTHY_SOURCES', 14),
    minHealthySourcesV2: num('MIN_HEALTHY_SOURCES_V2', 10),
    // The aspirational target lives in the roadmap's §6 table, not in code.
    target: (() => {
      const m = read('docs/DATA_SOURCES_ROADMAP.md').match(/Data completeness\s*\|\s*>?\s*([0-9.]+)/i);
      return m ? Number(m[1]) : 0.85;
    })(),
  };
}

function parseSupabase() {
  const src = read('src/lib/supabase.ts');
  const url = src.match(/DEFAULT_SUPABASE_URL\s*=\s*'([^']+)'/);
  const key = src.match(/(eyJ[A-Za-z0-9._-]+)/);
  if (!url || !key) throw new Error('Could not read Supabase URL/anon key from src/lib/supabase.ts');
  // URL and key are taken as a PAIR. Overriding one without the other points a
  // foreign project at this repo's key, every request 401s, and the audit exits
  // 3 — reporting "the pipeline could not be confirmed healthy" when the only
  // broken thing is an unrelated SUPABASE_URL in the shell. The committed pair
  // is public-read and always works, so it is the safe default.
  const envUrl = process.env.SUPABASE_URL;
  const envKey = process.env.SUPABASE_ANON_KEY;
  if (envUrl && envKey) return { url: envUrl, key: envKey };
  if (envUrl || envKey) {
    console.error(
      `[audit] Ignoring a half-set Supabase override (${envUrl ? 'SUPABASE_URL' : 'SUPABASE_ANON_KEY'} ` +
      'set without its pair) and using the committed public-read pair instead.',
    );
  }
  return { url: url[1], key: key[1] };
}

// The alert path's real sender and recipients, so the audit reports what to
// search for instead of what someone remembered a year ago.
function parseAlertConfig() {
  const src = read('supabase/functions/send-pipeline-alert/index.ts');
  // Declarations look like either
  //   const X = Deno.env.get('X') || 'a@b,c@d'
  //   const X = (Deno.env.get('X') || 'a@b,c@d').split(',')...
  // so the optional paren matters — without it the multi-line recipient lists
  // parse as empty and the audit wrongly reports that nobody is on the alert.
  const str = (name) => {
    const m = src.match(new RegExp(`${name}\\s*=\\s*\\(?\\s*(?:Deno\\.env\\.get\\('[^']+'\\)\\s*\\|\\|\\s*)?'([^']+)'`));
    return m ? m[1] : null;
  };
  const addr = (s) => (s ? (s.match(/<([^>]+)>/)?.[1] ?? s) : null);
  return {
    primaryFrom: addr(str('ALERT_FROM')),
    fallbackFrom: addr(str('FALLBACK_FROM')),
    primaryTo: (str('ALERT_EMAILS') || '').split(',').map((s) => s.trim()).filter(Boolean),
    fallbackTo: (str('FALLBACK_TO') || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

// Which credential gates which source, derived by reading each collector rather
// than from a maintained list — so a source added next week is grouped
// correctly without touching this file. This is what turns "five sources are
// down" into "one vendor account is down and it costs 24% of the index".
function parseVendorMap(weights) {
  const src = read('supabase/functions/ingest-signals/index.ts');
  const CRED = /\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:API_KEY|APP_KEY|APP_ID|CLIENT_ID|CLIENT_SECRET|KEY|TOKEN))\b/g;
  const blocks = src.split(/\n(?=(?:async\s+)?function\s)/);
  const map = {};
  for (const block of blocks) {
    const sources = [...block.matchAll(/source:\s*'([a-z0-9_]+)'/g)].map((m) => m[1]);
    if (!sources.length) continue;
    const creds = [...new Set([...block.matchAll(CRED)].map((m) => m[1]))]
      .filter((c) => !c.startsWith('SUPABASE_'));
    for (const s of sources) {
      if (!(s in weights)) continue;
      map[s] = [...new Set([...(map[s] || []), ...creds])];
    }
  }
  // Sources with no discoverable credential are keyless/public APIs.
  for (const s of Object.keys(weights)) if (!map[s]) map[s] = [];
  return map;
}

// ------------------------------------------------------------------
// 2. Live reads (public-read tables + public API)
// ------------------------------------------------------------------

let SB;
let PROBATIONARY = [];
async function rest(path) {
  const res = await fetch(`${SB.url}/rest/v1/${path}`, {
    headers: { apikey: SB.key, Authorization: `Bearer ${SB.key}` },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`GET ${path} -> ${res.status} ${await res.text()}`);
  return res.json();
}

async function restAll(path) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const sep = path.includes('?') ? '&' : '?';
    const batch = await rest(`${path}${sep}limit=1000&offset=${offset}`);
    out.push(...batch);
    if (batch.length < 1000) return out;
  }
}

async function probe(url, init) {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { apikey: SB.key, Authorization: `Bearer ${SB.key}`, ...(init?.headers || {}) },
      signal: AbortSignal.timeout(30000),
    });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } catch (e) {
    return { ok: false, status: 0, text: String(e.message || e) };
  }
}

// ------------------------------------------------------------------
// 3. The audit
// ------------------------------------------------------------------

async function audit() {
  const findings = [];
  // sev: 'red' forces RED, 'amber' forces at least AMBER, 'info' is reported only.
  const add = (sev, area, title, detail, fix) =>
    findings.push({ severity: sev, area, title, detail, ...(fix ? { fix } : {}) });

  const weights = parseWeights();
  const thresholds = parseThresholds();
  const alertCfg = parseAlertConfig();
  const vendors = parseVendorMap(weights);
  SB = parseSupabase();
  PROBATIONARY = parseProbationary();
  const HELD_OUT = parseListIn('supabase/functions/ingest-signals/index.ts', 'HELD_OUT_SOURCES');
  // Replaced inputs (hn, wikipedia_pageviews -> their trial_* repairs) leave at
  // the same seam and are treated the same way.
  const RETIRED_AT_SEAM = [...parseListIn('supabase/functions/_shared/fwi-method.ts', 'RETIRED_AT_V2'),
    ...parseListIn('supabase/functions/_shared/fwi-method.ts', 'REPLACED_AT_V2')];

  const intended = Object.keys(weights);
  const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0);
  const pct = (w) => `${Math.round((w / totalWeight) * 1000) / 10}%`;

  // --- Ground truth reads -------------------------------------------------
  const since30 = shift(TODAY, -30);
  const since60 = shift(TODAY, -60);
  let healthScoped = true, healthRead = true;
  const [health, signals, scores] = await Promise.all([
    // Only the FWI source universe. harvest-content-signals writes its own rows
    // into this table for the content radar; reconciling those against the index
    // weight table is what produced the recurring "stale health rows" finding.
    // `pipeline` was added in migration 017 with default 'fwi', so a project
    // that has not applied it yet returns 400 and falls back to the full table.
    restAll("data_source_health?select=source,pipeline,status,last_success,last_checked,error_count,metadata&pipeline=eq.fwi&order=source.asc")
      .catch(() => { healthScoped = false; return restAll('data_source_health?select=source,status,last_success,last_checked,error_count,metadata&order=source.asc'); })
      .catch(() => { healthRead = false; return []; }),
    restAll(`signals?select=source,date,created_at,signal_type,category,normalized_value&date=gte.${since60}&order=date.asc`),
    restAll('fwi_scores?select=date,confidence,overall_score,supply_score,metadata&order=date.asc'),
  ]);

  if (!scores.length) {
    add('red', 'schedule', 'fwi_scores is empty', 'The index has no stored history at all.');
    return { verdict: 'RED', findings, summary: {} };
  }

  const monitored = health.map((h) => h.source);
  const recent = signals.filter((s) => s.date >= since30);
  const delivering = [...new Set(recent.map((s) => s.source))];
  const latestCreatedAt = recent.reduce((m, s) => (s.created_at > m ? s.created_at : m), '');

  // --- A. Source universe reconciliation ---------------------------------
  const intendedNotDelivering = intended.filter((s) => !delivering.includes(s));
  // trial_* sources are the trial lane (collect-trials): stored as 'candidate',
  // never scored, reported by `npm run trial`, not drift.
  const deliveringNotIntended = delivering.filter((s) => !intended.includes(s) && !PROBATIONARY.includes(s) && !HELD_OUT.includes(s) && !RETIRED_AT_SEAM.includes(s) && !s.startsWith('trial_') && s !== 'guard_held');
  const onTrial = delivering.filter((s) => PROBATIONARY.includes(s));

  // --- A2. Inputs that cannot move -----------------------------------------
  // Added 2026-10-23: eight weighted inputs read one value for months (four
  // stored the collector's page size, two stored 0, two sat at the normalizer
  // ceiling) and every check above passed, because each delivered every day.
  // A weighted input whose normalized value did not change once in 28 days is
  // not evidence, whatever its health row says (docs/CITABILITY.md point 2).
  const since28 = shift(TODAY, -28);
  const valuesBy = {};
  for (const r of signals) {
    if (r.date < since28 || r.signal_type === 'context' || !intended.includes(r.source)) continue;
    ((valuesBy[r.source] ||= {})[r.category] ||= new Set()).add(String(r.normalized_value));
  }
  // At least 14 stored days before an input can be called frozen: found
  // 2026-10-26, census_bfs_pbs flagged on its first 3 days, a monthly release
  // that holds its value between releases by design.
  const daysBy = {};
  for (const r of signals) if (r.date >= since28 && intended.includes(r.source)) (daysBy[r.source] ||= new Set()).add(r.date);
  const frozen = Object.entries(valuesBy)
    .filter(([src]) => (daysBy[src]?.size || 0) >= 14)
    .filter(([, cats]) => Object.values(cats).every((v) => v.size === 1))
    .map(([src, cats]) => `${src} (${Object.entries(cats).map(([c, v]) => `${c}=${[...v][0]}`).join(', ')})`);
  // Per category too: a source can move overall while most of its rows sit at
  // a cap. Found 2026-10-23: serpapi_jobs read exactly 10 (the requested
  // depth) for CFO, CMO, COO and CTO on all 31 days while CEO and CRO moved.
  const capped = Object.entries(valuesBy)
    .filter(([, cats]) => !Object.values(cats).every((v) => v.size === 1))
    .map(([src, cats]) => [src, Object.entries(cats).filter(([c, v]) => c !== 'aggregate' && v.size === 1)])
    .filter(([, frozenCats]) => frozenCats.length)
    .map(([src, frozenCats]) => `${src}: ${frozenCats.map(([c, v]) => `${c}=${[...v][0]}`).join(', ')}`);
  if (capped.length) {
    add('amber', 'integrity', `${capped.length} weighted input(s) have categories that did not move in 28 days`,
      `${capped.join('; ')}. The source moves, but these rows are fixed, usually at a provider page size or a normalizer bound.`,
      'Read the raw value against the request: a value equal to the requested page size or depth is a cap, not a count.');
  }
  if (frozen.length) {
    add('amber', 'integrity', `${frozen.length} weighted input(s) did not move in 28 days`,
      `${frozen.join('; ')}. A reading that cannot move sets the composite's level without carrying information.`,
      'Check the raw value against the collector: a page size, a 0 or a normalizer floor or ceiling is a constant, not a market reading. Fix it, or propose its retirement with its measured impact (npm run seam:impact).');
  }
  const orphanHealth = monitored.filter((s) => !intended.includes(s) && !delivering.includes(s));

  if (onTrial.length) {
    add('info', 'reconciliation', `${onTrial.length} source(s) under evaluation`,
      `${onTrial.join(', ')} — collected and stored, no weight, excluded from the composite and from the published input count.`,
      'Promote with a measured result or drop it (docs/DATA_QUALITY_STRATEGY.md §5). A source on trial indefinitely is a source nobody decided about.');
  }

  if (intendedNotDelivering.length) {
    const lost = intendedNotDelivering.reduce((sum, s) => sum + weights[s], 0);
    add(
      'amber',
      'reconciliation',
      `${intendedNotDelivering.length} intended source(s) delivered nothing in 30 days — ${pct(lost)} of the index`,
      intendedNotDelivering.map((s) => `${s} (weight ${weights[s]}, ${pct(weights[s])})`).join(', '),
      'Either restore the source or remove it from SOURCE_CONFIDENCE_WEIGHTS. Left in place it sits in the denominator and permanently drags completeness.',
    );
  }
  if (deliveringNotIntended.length) {
    add(
      'amber',
      'reconciliation',
      `${deliveringNotIntended.length} source(s) writing signals but absent from the weights`,
      `${deliveringNotIntended.join(', ')} — these rows are stored but contribute nothing to the composite.`,
      'Add a weight in ingest-signals/index.ts or stop writing the signal.',
    );
  }
  if (orphanHealth.length) {
    add(
      'info',
      'reconciliation',
      `${orphanHealth.length} stale health row(s)`,
      `${orphanHealth.join(', ')} — monitored but neither intended nor delivering.`,
      'Delete the rows so failed-source counts mean something.',
    );
  }

  // Doc drift. The roadmap's §2 table mirrors SOURCE_CONFIDENCE_WEIGHTS but
  // names sources in prose ("SerpAPI Jobs", "Hacker News"), so matching on the
  // snake_case key produces nothing but false positives. Compare the shape of
  // the table instead — row count and the multiset of weights — which catches a
  // source added, dropped or re-weighted in code without the doc following.
  const roadmap = read('docs/DATA_SOURCES_ROADMAP.md');
  const tableWeights = [...roadmap.matchAll(/^\|\s*([A-Za-z][^|]*?)\s*\|\s*(0\.[0-9]+)\s*\|/gm)]
    .map((m) => ({ name: m[1].trim(), weight: Number(m[2]) }));
  if (tableWeights.length) {
    const codeSorted = Object.values(weights).sort((a, b) => a - b).join(',');
    const docSorted = tableWeights.map((t) => t.weight).sort((a, b) => a - b).join(',');
    if (tableWeights.length !== intended.length || codeSorted !== docSorted) {
      const codeSum = totalWeight.toFixed(2);
      const docSum = tableWeights.reduce((a, b) => a + b.weight, 0).toFixed(2);
      add('amber', 'reconciliation', 'DATA_SOURCES_ROADMAP.md §2 no longer mirrors SOURCE_CONFIDENCE_WEIGHTS',
        `code: ${intended.length} sources summing to ${codeSum} · doc table: ${tableWeights.length} rows summing to ${docSum}.`,
        'Update the §2 table — it is the sales-facing statement of what the index measures.');
    }
  }
  const claimed = roadmap.match(/Live Source Inventory\s*\((\d+)\s*sources?\)/i);
  if (claimed && Number(claimed[1]) !== intended.length) {
    add('amber', 'reconciliation', 'Roadmap source count disagrees with the code',
      `DATA_SOURCES_ROADMAP.md §1 claims ${claimed[1]} sources; SOURCE_CONFIDENCE_WEIGHTS has ${intended.length}.`,
      'Correct the heading — it is a sales-facing claim.');
  }

  // --- B. Schedule adherence ---------------------------------------------
  const signalDates = new Set(recent.map((s) => s.date));
  const missingDays = [];
  // Today is not missing before its reading is due (scripts/publication-day.mjs):
  // the 2026-12-15 audit ran at 03:10 UTC, before the 06:00 ingest, and went
  // RED for "2026-12-15 has no signals". Judge the 30 days that are due.
  const firstDue = !process.env.AUDIT_TODAY && publicationDay() < TODAY ? 1 : 0;
  for (let i = firstDue; i < 30 + firstDue; i++) {
    const d = shift(TODAY, -i);
    if (!signalDates.has(d)) missingDays.push(d);
  }
  if (missingDays.length) {
    add('red', 'schedule', `${missingDays.length} day(s) with no signals in the last 30`,
      missingDays.join(', '),
      'The scheduler failed quietly. Check the pg_cron job (supabase/migrations/008_daily_refresh_cron.sql) and the Vercel cron.');
  }

  const ageHours = latestCreatedAt
    ? Math.round((Date.now() - new Date(latestCreatedAt).getTime()) / 3600000)
    : Infinity;
  if (ageHours > 24) {
    add('red', 'schedule', `Newest signal is ${ageHours}h old`, `latest created_at = ${latestCreatedAt || 'none'}`,
      'The daily ingest has stopped writing.');
  }

  const scoreDates = new Set(scores.map((s) => s.date));
  if (!scoreDates.has(TODAY) && !scoreDates.has(shift(TODAY, -1))) {
    add('red', 'schedule', 'No fwi_scores row for today or yesterday',
      `latest = ${scores[scores.length - 1].date}`, 'calculate-fwi did not run or failed.');
  }

  // Gaps in published history.
  const sortedScoreDates = [...scoreDates].sort();
  const bigGaps = [];
  for (let i = 1; i < sortedScoreDates.length; i++) {
    const g = daysBetween(sortedScoreDates[i - 1], sortedScoreDates[i]);
    if (g > 7) bigGaps.push(`${sortedScoreDates[i - 1]} → ${sortedScoreDates[i]} (${g}d)`);
  }
  if (bigGaps.length) {
    add('amber', 'schedule', `${bigGaps.length} gap(s) longer than 7 days in fwi_scores`, bigGaps.join('; '));
  }

  // --- C. Per-source health and inferred cadence -------------------------
  // Cadence is inferred from each source's own history: a weekly source is not
  // late on day two, and a daily source is late on day three.
  const perSource = {};
  for (const s of [...new Set([...intended, ...delivering])]) {
    const dates = [...new Set(signals.filter((x) => x.source === s).map((x) => x.date))].sort();
    const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d)).sort((a, b) => a - b);
    const cadence = gaps.length ? Math.max(1, gaps[Math.floor(gaps.length / 2)]) : 1;
    const last = dates[dates.length - 1] || null;
    const staleDays = last ? daysBetween(last, TODAY) : null;
    const h = health.find((x) => x.source === s);
    perSource[s] = {
      weight: weights[s] ?? 0,
      cadenceDays: cadence,
      lastSignal: last,
      staleDays,
      status: h?.status ?? 'unmonitored',
      lastError: h?.metadata?.last_error ?? null,
      lastSuccess: h?.last_success ?? null,
      credentials: vendors[s] ?? [],
    };
  }

  const failed = Object.entries(perSource).filter(([, v]) => v.status === 'failed');
  for (const [s, v] of failed) {
    const sinceSuccess = v.lastSuccess ? daysBetween(v.lastSuccess.slice(0, 10), TODAY) : null;
    add('amber', 'source', `${s} failed (${pct(v.weight)} of the index)`,
      `last_error: ${v.lastError || 'unknown'} · last success ${v.lastSuccess?.slice(0, 10) || 'never'}${
        sinceSuccess !== null ? ` (${sinceSuccess}d ago)` : ''
      }`);
  }

  // Attested-but-empty: the health row was written TODAY claiming success while
  // the source wrote no row today. This is not a stale status column — it is a
  // status column actively asserting something false, published next to the
  // number on the health surface. It is the sharpest form of the standing rule
  // and it is reported separately from ordinary staleness, which understates it.
  const attestedEmpty = Object.entries(perSource).filter(
    ([, v]) =>
      v.status !== 'failed' &&
      v.lastSuccess?.slice(0, 10) === TODAY &&
      v.lastSignal !== TODAY,
  );
  for (const [s, v] of attestedEmpty) {
    add('amber', 'source', `${s} attested success today but wrote nothing`,
      `data_source_health.last_success = ${TODAY}; newest signal row ${v.lastSignal || 'never'}${
        v.staleDays !== null ? ` (${v.staleDays}d ago)` : ''
      } · ${pct(v.weight)} of the index`,
      'Health is attributed from the collector success flag before the empty/outlier drops. Attribute it from persisted rows (supabase/functions/ingest-signals/index.ts).');
  }

  // Healthy-but-silent: the case a status column can never catch, because a
  // source that is skipped updates neither status nor last_success.
  const attestedEmptySources = new Set(attestedEmpty.map(([s]) => s));
  const silent = Object.entries(perSource).filter(
    ([s, v]) =>
      !attestedEmptySources.has(s) &&
      v.status !== 'failed' && v.staleDays !== null && v.staleDays > 2 * v.cadenceDays,
  );
  for (const [s, v] of silent) {
    add('amber', 'source', `${s} is marked ${v.status} but has not delivered in ${v.staleDays}d`,
      `inferred cadence ${v.cadenceDays}d, so this is ${(v.staleDays / v.cadenceDays).toFixed(1)}× overdue · ${pct(v.weight)} of the index`);
  }

  // Rotting in the denominator: down long enough that it is now a permanent tax.
  const rotting = Object.entries(perSource).filter(
    ([s, v]) => intended.includes(s) && v.staleDays !== null && v.staleDays > 14,
  );
  const neverDelivered = intended.filter((s) => perSource[s].lastSignal === null);
  if (rotting.length || neverDelivered.length) {
    const cost = [...rotting.map(([s]) => s), ...neverDelivered].reduce((sum, s) => sum + weights[s], 0);
    add('amber', 'quality', `${rotting.length + neverDelivered.length} source(s) are a permanent completeness tax of ${pct(cost)}`,
      [...rotting.map(([s, v]) => `${s} (${v.staleDays}d silent)`), ...neverDelivered.map((s) => `${s} (never delivered)`)].join(', '),
      'Fix or retire. Every day these stay weighted, published completeness understates the index that is actually being measured.');
  }

  // --- D. Provider concentration -----------------------------------------
  const byCredential = {};
  for (const [s, v] of Object.entries(perSource)) {
    for (const c of v.credentials) (byCredential[c] ||= []).push(s);
  }
  const concentration = Object.entries(byCredential)
    .map(([cred, srcs]) => {
      const w = srcs.reduce((sum, s) => sum + (weights[s] ?? 0), 0);
      const down = srcs.filter((s) => perSource[s].status === 'failed' || (perSource[s].staleDays ?? 0) > 2 * perSource[s].cadenceDays);
      return { credential: cred, sources: srcs, weight: w, share: w / totalWeight, down };
    })
    .sort((a, b) => b.weight - a.weight);

  for (const c of concentration) {
    if (c.down.length >= 2 && c.down.length === c.sources.length) {
      add('amber', 'source', `Single root cause: every source on ${c.credential} is down`,
        `${c.down.join(', ')} — one credential, ${pct(c.weight)} of the index.`,
        `Treat as one incident: check the ${c.credential} account quota/plan/key rather than debugging ${c.down.length} sources.`);
    }
  }
  const topConcentration = concentration[0];
  if (topConcentration && topConcentration.share > 0.2) {
    add('info', 'commercial', `Vendor concentration: ${topConcentration.credential} controls ${pct(topConcentration.weight)} of the index`,
      `${topConcentration.sources.join(', ')}`,
      'One account suspension takes a fifth of the index with it. This is the structural risk behind most completeness drops.');
  }

  // --- E. Composite quality ----------------------------------------------
  const todayScore = scores.find((s) => s.date === TODAY) || scores[scores.length - 1];
  const confidence = todayScore.confidence;
  const sourcesToday = todayScore.metadata?.sources?.length ?? null;

  if (confidence < thresholds.completeness) {
    add('red', 'quality', `Completeness ${confidence} is below the alert threshold ${thresholds.completeness}`,
      `${sourcesToday ?? '?'} sources contributed on ${todayScore.date}.`);
  } else if (confidence < thresholds.target) {
    add('amber', 'quality', `Completeness ${confidence} is below the ${thresholds.target} target`,
      `${sourcesToday ?? '?'} sources contributed on ${todayScore.date}.`);
  }
  const minHealthy = todayScore.date >= '2026-10-26' ? thresholds.minHealthySourcesV2 : thresholds.minHealthySources;
  if (sourcesToday !== null && sourcesToday < minHealthy) {
    add('red', 'quality', `Only ${sourcesToday} healthy sources (minimum ${minHealthy})`,
      `Configured: ${intended.length}.`);
  }

  const last7 = scores.slice(-7).map((s) => s.confidence);
  const prev7 = scores.slice(-14, -7).map((s) => s.confidence);
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const trend = { last7: mean(last7), prior7: mean(prev7) };
  if (trend.last7 !== null && trend.prior7 !== null && trend.prior7 - trend.last7 > 0.1) {
    add('amber', 'quality', `Completeness fell ${((trend.prior7 - trend.last7) * 100).toFixed(0)} points week over week`,
      `${trend.prior7.toFixed(2)} → ${trend.last7.toFixed(2)}. A sharp drop is usually one vendor account taking several sources with it.`);
  }

  // --- F. Provenance integrity: is the index still honest? ---------------
  // The check the whole routine exists for. Enumerate whatever provenance
  // vocabulary is actually present, rather than looking for a word we expect.
  // Which stored column each pillar is published from, so an "unmeasured"
  // claim can be checked against what is actually stored for that day.
  const PILLAR_COLUMN = { supply: 'supply_score', culture: 'momentum_score', demand: 'demand_score' };

  const provenance = {};
  const fabricatedDays = [];
  const absentDays = [];
  const unrecognised = {};
  const absentButStored = [];

  for (const row of scores) {
    const dq = row.metadata?.data_quality;
    if (!dq) { provenance['<no data_quality>'] = (provenance['<no data_quality>'] || 0) + 1; continue; }
    const tokens = Object.entries(dq).filter(([, v]) => typeof v === 'string');
    if (!tokens.length) provenance['<no string fields>'] = (provenance['<no string fields>'] || 0) + 1;

    let fabricated = false;
    let absent = false;
    for (const [k, v] of tokens) {
      const label = `${k}=${v}`;
      provenance[label] = (provenance[label] || 0) + 1;
      if (FABRICATED.test(v)) fabricated = true;
      else if (ABSENT.test(v)) absent = true;
      else if (!MEASURED.test(v)) unrecognised[label] = (unrecognised[label] || 0) + 1;

      // A pillar declared unmeasured must not also carry a published number.
      const col = PILLAR_COLUMN[k];
      if (col && ABSENT.test(v) && typeof row[col] === 'number') {
        absentButStored.push(`${row.date} ${k}=${v} but ${col}=${row[col]}`);
      }
    }
    if (fabricated) fabricatedDays.push(row.date);
    else if (absent) absentDays.push(row.date);
  }

  if (Object.keys(unrecognised).length) {
    add('amber', 'integrity', `${Object.keys(unrecognised).length} unrecognised provenance value(s)`,
      Object.entries(unrecognised).map(([k, v]) => `${k} (${v} days)`).join(', '),
      'The audit cannot tell whether these days are measured. Classify them in scripts/pipeline-audit.mjs, or correct the data.');
  }
  if (absentButStored.length) {
    add('red', 'integrity', `${absentButStored.length} day(s) declare a pillar unmeasured while publishing a number for it`,
      absentButStored.slice(0, 8).join('; ') + (absentButStored.length > 8 ? ` … +${absentButStored.length - 8} more` : ''),
      'Either the flag or the value is wrong. Until it is resolved the index is publishing a figure it says it did not measure.');
  }

  const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : null;
  const baselineCount = baseline?.provenance?.fabricatedDayCount ?? null;
  if (baselineCount === null) {
    add('info', 'integrity', 'No committed baseline to compare against',
      `${fabricatedDays.length} estimated day(s) found.`,
      'Run `npm run audit:baseline` once, review the file, and commit it. Without it a backfill cannot be detected.');
  } else if (fabricatedDays.length > baselineCount) {
    add('red', 'integrity', `Estimated-day count rose from ${baselineCount} to ${fabricatedDays.length}`,
      `New estimated days: ${fabricatedDays.filter((d) => !(baseline.provenance.days || []).includes(d)).join(', ')}`,
      'Someone ran a backfill or an estimation script against published history. This is an incident: establish who, why, and whether it was published.');
  } else if (fabricatedDays.length < baselineCount) {
    add('info', 'integrity', `Estimated-day count fell from ${baselineCount} to ${fabricatedDays.length}`,
      'Days were recomputed from measured data or removed. Confirm this was intended, then refresh the baseline.');
  }

  // Now the surfacing check: pull a known non-measured day through every public
  // surface. Each one must say it is estimated. A number that is modelled and
  // presented as measured is the failure this product cannot survive.
  // A surface is only judged on days it actually carries. The feed and the MCP
  // tool publish the current reading, so they can only be judged when today is
  // itself estimated — reporting them as passing on a day they never showed
  // would be exactly the false assurance this audit exists to prevent.
  const probeDate = fabricatedDays[fabricatedDays.length - 1] || null;
  const anyDisclosure = (text) => FABRICATED.test(text) || /data_?quality|provenance/i.test(text);
  const surfaces = [];
  if (probeDate) {
    const monthsBack = Math.ceil(daysBetween(probeDate, TODAY) / 30) + 1;

    const hist = await probe(`${SB.url}/functions/v1/fwi-api/history?months=${monthsBack}`);
    let histPoint = null;
    try {
      histPoint = (JSON.parse(hist.text).history || []).find((p) => p.date === probeDate) ?? null;
    } catch { /* reported via carries:false */ }
    surfaces.push({
      surface: 'fwi-api /history',
      carries: !!histPoint,
      discloses: histPoint ? anyDisclosure(JSON.stringify(histPoint)) : null,
      sample: histPoint ? JSON.stringify(histPoint) : hist.text.slice(0, 120),
    });

    const todayEstimated = fabricatedDays.includes(TODAY);
    for (const [name, res] of [
      ['fwi-api /current', await probe(`${SB.url}/functions/v1/fwi-api/current`)],
      ['fwi-feed (RSS)', await probe(`${SB.url}/functions/v1/fwi-feed`)],
      ['mcp get_fractional_working_index', await probe(`${SB.url}/functions/v1/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'get_fractional_working_index', arguments: {} },
        }),
      })],
    ]) {
      const carries = res.text.includes(probeDate) || todayEstimated;
      surfaces.push({
        surface: name,
        carries,
        discloses: carries ? anyDisclosure(res.text) : null,
        sample: `HTTP ${res.status}, ${res.text.length} bytes`,
      });
    }

    const leaking = surfaces.filter((s) => s.carries && s.discloses === false);
    const unassessable = surfaces.filter((s) => !s.carries);
    if (leaking.length) {
      add('red', 'integrity',
        `${fabricatedDays.length} estimated day(s) are published as measured on ${leaking.length} public surface(s)`,
        `Probe day ${probeDate} carries no provenance marker on: ${leaking.map((s) => s.surface).join(', ')}. ` +
        `Estimated days are ${((fabricatedDays.length / scores.length) * 100).toFixed(0)}% of the published history ` +
        `(${fabricatedDays[0]} → ${fabricatedDays[fabricatedDays.length - 1]}).`,
        'Carry the data_quality flag into the API payload, the feed and the MCP tool, or withhold those days. Until then every consumer treats a simulated supply score as a market reading.');
    }
    if (unassessable.length) {
      add('info', 'integrity', `${unassessable.length} surface(s) could not be assessed for provenance`,
        `${unassessable.map((s) => s.surface).join(', ')} — these publish only the current reading, and today is not an estimated day. ` +
        'Their behaviour on an estimated day is unverified, not verified-good.');
    }
  }

  // --- G. Alert path ------------------------------------------------------
  const hadIncident = findings.some((f) => f.severity === 'red' && ['quality', 'schedule'].includes(f.area));
  const alertReachesAuditor = alertCfg.primaryTo.length > 0;
  if (hadIncident) {
    add('info', 'alerting', 'This week had an incident — verify an alert email actually exists',
      `Search both senders: from:${alertCfg.primaryFrom} OR from:${alertCfg.fallbackFrom}. ` +
      `Primary delivers to ${alertCfg.primaryTo.join(', ') || 'nobody'}; the fallback delivers only to ${alertCfg.fallbackTo.join(', ') || 'nobody'}.`,
      'An incident with no alert email means the alert path is broken, regardless of what the pipeline reports.');
  }
  // Which address actually delivered, read from the recorded alert runs rather
  // than assumed from a comment in the source. Before this, the audit asserted
  // every week that the primary domain was unverified because a note in
  // send-pipeline-alert said so; that note was six weeks out of date.
  // pipeline_runs is closed to the public key; the audit reads the narrow
  // pipeline_run_status view (migration 020). If that view is missing or
  // unreadable the answer is "unreadable", never "no alerts recorded".
  let alertRuns = null;
  try {
    alertRuns = await rest(
      'pipeline_run_status?source=eq.pipeline-alert&select=started_at,status,delivered_by&order=started_at.desc&limit=5',
    );
  } catch { alertRuns = null; }
  const lastAlert = alertRuns?.[0];
  if (alertRuns === null) {
    add('info', 'alerting', 'The alert path could not be read',
      'pipeline_run_status is not readable (migration 020 not applied, or the request failed). This is not evidence that no alert fired.',
      'Apply migration 020, then this check reports the real sender.');
  } else if (lastAlert) {
    const d = lastAlert.delivered_by;
    if (d === 'fallback') {
      add('amber', 'alerting', 'The last alert was delivered by the fallback sender',
        `${lastAlert.started_at.slice(0, 10)}: sent from the fallback address, which reaches only ${alertCfg.fallbackTo.join(', ') || 'nobody'} — ` +
        `not the primary list (${alertCfg.primaryTo.join(', ') || 'none'}).`,
        'The primary sending domain was refused by Resend. Check it at resend.com/domains.');
    } else if (d === 'primary') {
      add('info', 'alerting', 'Alerts are delivering from the primary sender',
        `last alert ${lastAlert.started_at.slice(0, 10)} to ${alertCfg.primaryTo.join(', ') || 'nobody'}.`);
    }
  } else if (alertCfg.fallbackTo.length && !alertCfg.fallbackTo.some((a) => alertCfg.primaryTo.includes(a))) {
    add('info', 'alerting', 'The alert path has never been observed delivering',
      `The run table was readable and holds no pipeline-alert run, so which of ${alertCfg.primaryFrom} / ${alertCfg.fallbackFrom} delivers is unproven. ` +
      `The fallback reaches ${alertCfg.fallbackTo.join(', ') || 'nobody'}, who is not on the primary list.`,
      'Unproven is not broken and not working. The next alert records which sender delivered.');
  }
  if (!alertReachesAuditor) {
    add('amber', 'alerting', 'No primary alert recipients configured', 'ALERT_EMAILS resolves to an empty list.');
  }

  // --- H. Public surface --------------------------------------------------
  const api = await probe(`${SB.url}/functions/v1/fwi-api/current`);
  let apiMeta = null;
  try { apiMeta = JSON.parse(api.text).meta; } catch { /* reported below */ }
  if (!api.ok || !apiMeta) {
    add('red', 'surface', `Public API is down (HTTP ${api.status})`, api.text.slice(0, 200));
  } else {
    if (apiMeta.asOf !== TODAY && apiMeta.asOf !== shift(TODAY, -1)) {
      add('red', 'surface', `Public API is serving stale data (asOf ${apiMeta.asOf})`, `today is ${TODAY}`);
    }
    if (typeof apiMeta.dataCompleteness === 'number' && Math.abs(apiMeta.dataCompleteness - confidence) > 0.01) {
      add('amber', 'surface', 'Public API completeness disagrees with the database',
        `API says ${apiMeta.dataCompleteness}, DB says ${confidence}.`);
    }
  }

  // Sitemap: every URL resolves and carries its own title.
  const sitemapPath = join(ROOT, 'public', 'sitemap.xml');
  const urls = existsSync(sitemapPath)
    ? [...readFileSync(sitemapPath, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    : [];
  const titles = new Map();
  const badUrls = [];
  for (const u of urls) {
    const r = await probe(u);
    if (!r.ok) { badUrls.push(`${u} (HTTP ${r.status})`); continue; }
    const t = r.text.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
    titles.set(u, t);
  }
  if (badUrls.length) add('amber', 'surface', `${badUrls.length} sitemap URL(s) do not resolve`, badUrls.join(', '));
  const dupTitles = [...titles.entries()].reduce((acc, [u, t]) => { (acc[t] ||= []).push(u); return acc; }, {});
  const shared = Object.entries(dupTitles).filter(([, us]) => us.length > 1);
  if (shared.length) {
    add('amber', 'surface', 'Pages are sharing a title tag',
      shared.map(([t, us]) => `"${t.slice(0, 60)}" on ${us.length} pages`).join('; '),
      'Each page inheriting another page\'s title costs it its own search snippet.');
  }

  // The pre-rendered number must match live data, not a stale build.
  const home = [...titles.keys()].find((u) => new URL(u).pathname === '/');
  if (home) {
    const t = titles.get(home) || '';
    const baked = t.match(/([0-9]+\.[0-9])/)?.[1];
    if (baked && Math.abs(Number(baked) - todayScore.overall_score) > 0.05) {
      add('amber', 'surface', `Pre-rendered page shows ${baked} but the database says ${todayScore.overall_score}`,
        'The static build is stale.',
        'Check the pulse-daily-redeploy pg_cron job (supabase/migrations/009_redeploy_cron.sql).');
    }
  }

  // --- Verdict ------------------------------------------------------------
  const verdict = findings.some((f) => f.severity === 'red')
    ? 'RED'
    : findings.some((f) => f.severity === 'amber')
      ? 'AMBER'
      : 'GREEN';

  // The receipt: one state per intended input, from the same reads.
  const lastReadingBy = {};
  for (const r of signals) if (!lastReadingBy[r.source] || r.date > lastReadingBy[r.source]) lastReadingBy[r.source] = r.date;
  const healthBy = Object.fromEntries(health.map((h) => [h.source, h]));
  const receiptSources = intended.map((source) => {
    const h = !healthRead ? undefined : (healthBy[source] ?? null);
    return { source, weight: weights[source], last_reading: lastReadingBy[source] ?? null,
      last_success: h?.last_success ?? null, health_status: h?.status ?? null,
      ...sourceState({ today: TODAY, source, health: h, lastReading: lastReadingBy[source] ?? null }) };
  });
  const receipt = buildReceipt({ kind: 'pipeline-audit', date: TODAY, sources: receiptSources, runUrl: process.env.RUN_URL || null,
    extra: { verdict, health_scoped_to_fwi: healthScoped, findings: findings.map((f) => ({ severity: f.severity, area: f.area, title: f.title })) } });

  return {
    verdict,
    findings,
    receipt,
    summary: {
      date: TODAY,
      sourcesConfigured: intended.length,
      sourcesDelivering: delivering.length,
      sourcesFailed: failed.map(([s]) => s),
      // Attested-but-empty sources belong in the headline "sources down" count
      // too: they are delivering nothing, whatever their status column claims.
      sourcesSilent: [...attestedEmpty.map(([s]) => s), ...silent.map(([s]) => s)],
      signalRowsLast30d: recent.length,
      missingDays,
      completeness: confidence,
      completenessTrend: trend,
      thresholds,
      historyDepthDays: scores.length,
      fabricatedDayCount: fabricatedDays.length,
      fabricatedDays,
      absentDayCount: absentDays.length,
      unrecognisedProvenance: unrecognised,
      provenanceVocabulary: provenance,
      provenanceSurfaces: surfaces,
      concentration: concentration.slice(0, 3).map((c) => ({ credential: c.credential, share: c.share, sources: c.sources })),
      alertConfig: alertCfg,
      perSource,
    },
  };
}

// ------------------------------------------------------------------
// 4. Report
// ------------------------------------------------------------------

const EMOJI = { GREEN: '🟢', AMBER: '🟡', RED: '🔴' };

function report(result) {
  const { verdict, findings, summary: s } = result;
  const out = [];
  out.push(`${EMOJI[verdict]} ${verdict} — Pulse pipeline audit ${s.date}`);
  out.push('');
  // The five lines the runbook asks for.
  out.push(`Source coverage   ${s.sourcesDelivering}/${s.sourcesConfigured} delivering · completeness ${s.completeness} (threshold ${s.thresholds.completeness}, target ${s.thresholds.target})`);
  out.push(`Sources down      ${[...s.sourcesFailed, ...s.sourcesSilent].join(', ') || 'none'}`);
  out.push(`Rows written      ${s.signalRowsLast30d} signals/30d · ${s.missingDays.length} missing day(s) · history ${s.historyDepthDays} days`);
  out.push(`Estimated days    ${s.fabricatedDayCount} of ${s.historyDepthDays} carry an invented value · ${s.absentDayCount} are honestly unmeasured`);
  out.push(`Needs a decision  ${findings.filter((f) => f.severity !== 'info').length} item(s)`);
  out.push('');

  const order = { red: 0, amber: 1, info: 2 };
  const sorted = [...findings].sort((a, b) => order[a.severity] - order[b.severity]);
  if (!sorted.length) {
    out.push('No findings.');
  } else {
    out.push('FINDINGS');
    for (const f of sorted) {
      out.push(`  ${f.severity === 'red' ? '🔴' : f.severity === 'amber' ? '🟡' : '·'} [${f.area}] ${f.title}`);
      if (f.detail) out.push(`     ${f.detail}`);
      if (f.fix) out.push(`     fix: ${f.fix}`);
    }
  }

  if (s.provenanceSurfaces?.length) {
    out.push('');
    out.push('PROVENANCE THROUGH PUBLIC SURFACES');
    for (const p of s.provenanceSurfaces) {
      const mark = !p.carries ? '–' : p.discloses ? '✓' : '✗';
      const note = !p.carries ? ' (does not carry the probe day — unverified)' : p.discloses ? '' : '  ← publishes it as measured';
      out.push(`  ${mark} ${p.surface}${note}`);
    }
  }

  out.push('');
  out.push('PROVENANCE VOCABULARY IN fwi_scores');
  for (const [k, v] of Object.entries(s.provenanceVocabulary || {}).sort((a, b) => b[1] - a[1])) {
    out.push(`  ${String(v).padStart(4)}  ${k}`);
  }
  return out.join('\n');
}

// ------------------------------------------------------------------

try {
  const result = await audit();

  if (UPDATE_BASELINE) {
    const baseline = {
      updated: TODAY,
      note: 'Committed baseline for the weekly audit. fabricatedDayCount must never increase without a deliberate, recorded decision — an increase means an estimation or backfill script was run against published history, which the runbook treats as a same-day escalation.',
      provenance: {
        fabricatedDayCount: result.summary.fabricatedDayCount,
        days: result.summary.fabricatedDays,
        absentDayCount: result.summary.absentDayCount,
        vocabulary: result.summary.provenanceVocabulary,
      },
      sources: {
        configured: result.summary.sourcesConfigured,
        delivering: result.summary.sourcesDelivering,
      },
      completeness: result.summary.completeness,
      historyDepthDays: result.summary.historyDepthDays,
    };
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`);
    console.log(`Baseline written to docs/audit-baseline.json (${baseline.provenance.fabricatedDayCount} estimated days).`);
    process.exit(0);
  }

  if (RECEIPT_PATH && result.receipt) writeFileSync(RECEIPT_PATH, `${JSON.stringify(result.receipt, null, 2)}\n`);
  console.log(JSON_MODE ? JSON.stringify(result, null, 2) : report(result));
  process.exit(result.verdict === 'RED' ? 2 : result.verdict === 'AMBER' ? 1 : 0);
} catch (err) {
  console.error(`Audit could not run: ${err.message}`);
  console.error('This is itself a finding — the audit cannot confirm the pipeline is healthy.');
  process.exit(3);
}
