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
//      Configuration here describes the checkout. Verify the deployed revision,
//      its overrides and the latest sender receipt before drawing conclusions.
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
import { buildReceipt, staleAfter } from './receipt-lib.mjs';
import { calendarDay, MEASUREMENT_FLAGS } from '../supabase/functions/_shared/reading.ts';
import { displaysReading } from './reading-evidence.mjs';
import {
  auditChecks, changedEstimates, consistentPublicReading, historyDisclosure, inventoryDrift, inventoryMatches, measuredCoverage,
  movement, observedDays, operationalInputs,
} from './audit-evidence.mjs';
import { publicRows } from './public-rows.mjs';
import { publicationDay } from './publication-day.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const BASELINE_PATH = join(ROOT, 'docs', 'audit-baseline.json');

const JSON_MODE = process.argv.includes('--json');
const UPDATE_BASELINE = process.argv.includes('--update-baseline');
// --receipt <path> (or RECEIPT_PATH): also write the machine-readable receipt (scripts/receipt-lib.mjs).
const RECEIPT_PATH = (() => { const i = process.argv.indexOf('--receipt'); return i > -1 ? process.argv[i + 1] : process.env.RECEIPT_PATH || ''; })();
const now = process.env.AUDIT_TODAY ? new Date(process.env.AUDIT_TODAY + 'T23:59:59Z') : new Date();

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
    headers: { apikey: SB.key, Authorization: `Bearer ${SB.key}` }, redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Read of ${path.split('?')[0]} returned HTTP ${res.status}`);
  return res.json();
}

const restAll = path => publicRows(SB, path);

async function probe(url, init) {
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        ...(new URL(url).origin === new URL(SB.url).origin ? { apikey: SB.key, Authorization: `Bearer ${SB.key}` } : {}),
        ...(init?.headers || {}),
      },
      redirect: 'error',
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

  if (process.env.AUDIT_TODAY && !calendarDay(process.env.AUDIT_TODAY)) throw new Error('Invalid audit day');
  const due = publicationDay(now);
  const weights = parseWeights();
  if (!inventoryMatches(weights)) throw new Error('Source weights disagree with the v2 publication method');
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
  const since60 = shift(due, -60);
  let healthScoped = true, healthRead = true;
  const [health, rawSignals, storedScores] = await Promise.all([
    // Only the FWI source universe. harvest-content-signals writes its own rows
    // into this table for the content radar; reconciling those against the index
    // weight table is what produced the recurring "stale health rows" finding.
    // `pipeline` was added in migration 017 with default 'fwi', so a project
    // that has not applied it yet returns 400 and falls back to the full table.
    restAll("data_source_health?select=source,pipeline,status,last_success,last_checked,error_count&pipeline=eq.fwi&order=source.asc")
      .catch(() => { healthScoped = false; return restAll('data_source_health?select=source,status,last_success,last_checked,error_count&order=source.asc'); })
      .catch(() => { healthRead = false; return []; }),
    restAll(`signals?select=source,date,created_at,signal_type,category,raw_value,normalized_value,${MEASUREMENT_FLAGS}&date=gte.${since60}&order=date.asc,source.asc,category.asc,id.asc`),
    restAll('fwi_scores?select=date,confidence,overall_score,demand_score,supply_score,momentum_score,metadata,weights&order=date.asc'),
  ]);

  if (!storedScores.length) add('red', 'schedule', 'fwi_scores is empty', 'The index has no stored history.');
  const days = observedDays(storedScores, now);
  const TODAY = days.end;
  const scores = storedScores.filter(row => calendarDay(row?.date) && row.date <= TODAY);
  const monitored = health.map(h => h.source).filter(name => /^[a-z][a-z0-9_]{0,79}$/.test(name));
  const readings = operationalInputs(rawSignals, days, now);
  const signals = readings.measured;
  const delivering = [...readings.delivered, ...readings.outside];
  const receiptSources = auditChecks(healthRead && healthScoped ? health : [], signals, TODAY, now);
  const unverified = receiptSources.filter(row => row.state === 'unverified');
  const late = receiptSources.filter(row => ['degraded','stale'].includes(row.state));
  if (!healthRead || !healthScoped || unverified.length) {
    add('amber', 'source', 'Health evidence is incomplete',
      !healthRead ? 'The register was unreadable.' : !healthScoped ? 'The register is not scoped to FWI.'
      : unverified.map(row => row.source + ' (' + row.health_status + ')').join(', '));
  }
  if (late.length) add('amber', 'source', 'Delayed or degraded input checks',
    late.map(row => row.source + ' (' + row.state + ')').join(', '));
  if (readings.rejected) add('amber', 'integrity', 'Stored measurements need review',
    `${readings.rejected} configured rows were excluded or collapsed across the inspection window. Check conflicts, duplicates, flags and dates.`);
  if (days.invalid.length) add('red', 'integrity', 'Invalid or duplicated readings in the archive', days.invalid.join(', '));

  // --- A. Source universe reconciliation ---------------------------------
  const intendedNotDelivering = intended.filter((s) => !delivering.includes(s));
  // Promoted trials are in intended. Non-voting rows can explain
  // storage volume but never inflate the configured source count.
  const deliveringNotIntended = delivering.filter((s) => !intended.includes(s) && !PROBATIONARY.includes(s) && !HELD_OUT.includes(s) && !RETIRED_AT_SEAM.includes(s) && !s.startsWith('trial_') && s !== 'guard_held');
  const onTrial = delivering.filter((s) => PROBATIONARY.includes(s));

  // --- A2. Inputs that cannot move -----------------------------------------
  // Added 2026-10-23: eight weighted inputs read one value for months (four
  // stored the collector's page size, two stored 0, two sat at the normalizer
  // ceiling) and every check above passed, because each delivered every day.
  // A weighted input whose normalized value did not change once in 28 days is
  // not evidence, whatever its health row says (docs/CITABILITY.md point 2).
  const { frozen, capped } = movement(signals, TODAY);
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
      `${intendedNotDelivering.length} intended source(s) delivered nothing in 30 days — ${pct(lost)} of completeness weight`,
      intendedNotDelivering.map((s) => `${s} (weight ${weights[s]}, ${pct(weights[s])})`).join(', '),
      'Verify source delivery and restore collection. Keep the published denominator.',
    );
  }
  if (deliveringNotIntended.length) {
    add(
      'amber',
      'reconciliation',
      `${deliveringNotIntended.length} source(s) writing signals but absent from the weights`,
      `${deliveringNotIntended.join(', ')} — these rows are stored but contribute nothing to the composite.`,
      'Confirm the lane and ownership. A method change requires separate approval.',
    );
  }
  if (orphanHealth.length) {
    add(
      'info',
      'reconciliation',
      `${orphanHealth.length} stale health row(s)`,
      `${orphanHealth.join(', ')} — monitored but neither intended nor delivering.`,
      'Reconcile the monitor and retired inputs before changing any records.',
    );
  }
  const roadmap = read('docs/DATA_SOURCES_ROADMAP.md');
  const drift = inventoryDrift(roadmap);
  if (drift.length) add('amber', 'reconciliation', 'Current source inventory differs from the method',
    drift.join(', '), 'Compare the current pillar assignments and context list in the roadmap with the publication method.');
  const claimed = roadmap.match(/Live Source Inventory\s*\((\d+)\s*sources?\)/i);
  if (claimed && Number(claimed[1]) !== intended.length) {
    add('amber', 'reconciliation', 'Roadmap source count disagrees with the code',
      `DATA_SOURCES_ROADMAP.md §1 claims ${claimed[1]} sources; SOURCE_CONFIDENCE_WEIGHTS has ${intended.length}.`,
      'Correct the heading — it is a sales-facing claim.');
  }

  // --- B. Schedule adherence ---------------------------------------------
  const missingDays = readings.missing;
  if (missingDays.length) {
    add('red', 'schedule', `${missingDays.length} day(s) without a measured daily voter in the last 30`,
      missingDays.join(', '), 'Compare ingest and backstop receipts. Holds, trials and context cannot prove daily collection.');
  }
  if (days.missing.length) {
    add('red', 'schedule', 'Missing verified readings in the last 30 days', days.missing.join(', '),
      'Check the publication receipt before considering a correction.');
  }
  if (readings.window.length && !readings.latest) {
    add('red', 'schedule', 'No valid timestamp for daily voter delivery', 'Verify created_at on recent daily measurements.');
  }
  const scoreDates = new Set(days.rows.keys());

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
  for (const s of intended) {
    const dates = [...new Set(signals.filter((x) => x.source === s).map((x) => x.date))].sort();
    const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d)).sort((a, b) => a - b);
    const cadence = gaps.length ? Math.max(1, gaps[Math.floor(gaps.length / 2)]) : 1;
    const last = dates[dates.length - 1] || null;
    const staleDays = last ? daysBetween(last, TODAY) : null;
    const h = receiptSources.find(x => x.source === s);
    perSource[s] = {
      weight: weights[s] ?? 0,
      cadenceDays: cadence,
      lastSignal: last,
      staleDays,
      status: h.health_status,
      lastSuccess: h?.last_success ?? null,
      credentials: vendors[s] ?? [],
    };
  }

  const failed = Object.entries(perSource).filter(([, v]) => v.status === 'failed');
  for (const [s, v] of failed) {
    const sinceSuccess = v.lastSuccess ? daysBetween(v.lastSuccess.slice(0, 10), TODAY) : null;
    add('amber', 'source', `${s} failed (${pct(v.weight)} of completeness weight)`,
      `Last success ${v.lastSuccess?.slice(0, 10) || 'never'}${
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
      } · ${pct(v.weight)} of completeness weight`,
      'Reconcile the stored observations and check timestamps before accepting the collection receipt.');
  }

  // Healthy-but-silent: the case a status column can never catch, because a
  // source that is skipped updates neither status nor last_success.
  const attestedEmptySources = new Set(attestedEmpty.map(([s]) => s));
  const silent = Object.entries(perSource).filter(
    ([s, v]) =>
      !attestedEmptySources.has(s) &&
      v.status !== 'failed' && v.staleDays !== null && v.staleDays > staleAfter(s),
  );
  for (const [s, v] of silent) {
    add('amber', 'source', `${s} is marked ${v.status} but has not delivered in ${v.staleDays}d`,
      `Allowed ${staleAfter(s)} days · ${pct(v.weight)} of completeness weight`);
  }

  // Rotting in the denominator: down long enough that it is now a permanent tax.
  const rotting = Object.entries(perSource).filter(
    ([s, v]) => intended.includes(s) && v.staleDays !== null && v.staleDays > Math.max(14, staleAfter(s)),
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
      const down = srcs.filter((s) => perSource[s].status === 'failed' || (perSource[s].staleDays ?? Infinity) > staleAfter(s));
      return { credential: cred, sources: srcs, weight: w, share: w / totalWeight, down };
    })
    .sort((a, b) => b.weight - a.weight);

  for (const c of concentration) {
    if (c.down.length >= 2 && c.down.length === c.sources.length) {
      add('amber', 'source', `Check the shared provider. Every source on ${c.credential} is down`,
        `${c.down.join(', ')} — one credential, ${pct(c.weight)} of the index.`,
        `Treat as one incident: check the ${c.credential} account quota/plan/key rather than debugging ${c.down.length} sources.`);
    }
  }
  const topConcentration = concentration[0];
  if (topConcentration && topConcentration.share > 0.2) {
    add('info', 'commercial', `Vendor concentration: ${topConcentration.credential} controls ${pct(topConcentration.weight)} of completeness weight`,
      `${topConcentration.sources.join(', ')}`,
      'One account suspension takes a fifth of the index with it. This is the structural risk behind most completeness drops.');
  }

  // --- E. Composite quality ----------------------------------------------
  const todayScore = days.current;
  const confidence = todayScore?.confidence ?? null;
  const sourcesToday = todayScore ? measuredCoverage(todayScore).length : null;

  if (confidence === null) add('red', 'quality', 'No verified coverage for the day due', TODAY);
  else if (confidence < thresholds.completeness) {
    add('red', 'quality', `Completeness ${confidence} is below the alert threshold ${thresholds.completeness}`,
      `${sourcesToday ?? '?'} sources contributed on ${todayScore.date}.`);
  } else if (confidence < thresholds.target) {
    add('amber', 'quality', `Completeness ${confidence} is below the ${thresholds.target} target`,
      `${sourcesToday ?? '?'} sources contributed on ${todayScore.date}.`);
  }
  const minHealthy = TODAY >= '2026-10-26' ? thresholds.minHealthySourcesV2 : thresholds.minHealthySources;
  if (sourcesToday !== null && sourcesToday < minHealthy) {
    add('red', 'quality', `Only ${sourcesToday} fresh inputs (minimum ${minHealthy})`,
      `Configured: ${intended.length}.`);
  }

  const trend = days.trend;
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
  const absentDays = [], overlapDays = [];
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
    if (absent && (row.supply_score === null || row.momentum_score === null)) {
      if (fabricated) overlapDays.push(row.date);
      else absentDays.push(row.date);
    }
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
  const change = changedEstimates(fabricatedDays, baseline);
  if (!change) {
    add('amber', 'integrity', 'No consistent baseline to compare against',
      'Review docs/audit-baseline.json. An approved set of dates is needed to detect backfills.');
  } else {
    if (change.added.length) add('red', 'integrity', 'Estimated readings appear on new dates', change.added.join(', '),
      'Preserve the receipts. Check the correction history with the owner before any further publication.');
    if (change.removed.length) add('amber', 'integrity', 'Estimated dates disappeared from the baseline comparison',
      change.removed.join(', '), 'Check for intentional corrections, deleted dates or missing evidence.');
  }

  const probeDate = fabricatedDays.at(-1);
  const anyDisclosure = text => /simulated[_ ](?:supply|estimate)/i.test(text);
  const surfaces = [];
  if (probeDate) {
    const hist = await probe(`${SB.url}/functions/v1/fwi-api/history?months=12`);
    let history;
    try { if (hist.ok) history = JSON.parse(hist.text).history; } catch { /* Missing public rows are reported below. */ }
    const disclosure = historyDisclosure(history, days.rows, fabricatedDays, now.toISOString().slice(0, 10));
    const missing = disclosure.missing.length;
    if (missing) add('amber', 'integrity', 'Public history cannot confirm all estimated dates',
      disclosure.missing.join(', '), 'Check the 12-month range, duplicate days and publication health.');
    if (disclosure.mismatched.length) add('red', 'integrity', 'Historical values differ between the archive and public API',
      disclosure.mismatched.join(', '));
    if (disclosure.undisclosed.length) add('red', 'integrity', 'Public history omits the simulated supply disclosure',
      disclosure.undisclosed.join(', '));
    surfaces.push({
      surface: 'fwi-api /history', ...disclosure,
      carries: disclosure.expected > missing,
      discloses: disclosure.undisclosed.length ? false : missing || !disclosure.expected ? null : true,
      sample: `${disclosure.expected - missing}/${disclosure.expected} dates present in the latest year`,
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
      if (!res.ok) add('amber', 'surface', 'Could not confirm ' + name, `HTTP ${res.status}`);
      const carries = res.ok && (res.text.includes(probeDate) || todayEstimated);
      surfaces.push({
        surface: name,
        carries,
        discloses: carries ? anyDisclosure(res.text) : null,
        sample: `HTTP ${res.status}, ${res.text.length} bytes`,
      });
    }

    const leaking = surfaces.slice(1).filter((s) => s.carries && s.discloses === false);
    const unassessable = surfaces.slice(1).filter((s) => !s.carries);
    if (leaking.length) {
      add('red', 'integrity',
        `An estimated date lacks a disclosure on ${leaking.length} public surface(s)`,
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
    add('info', 'alerting', 'Check for a received alert following this incident',
      'Reconcile the incident time, provider acceptance and recipient inbox. Do not retransmit on ambiguous evidence.');
  }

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
  if (!Array.isArray(alertRuns)) {
    add('amber', 'alerting', 'Could not verify the alert receipt',
      'The public status view was unavailable. Check migration 020 and its read policy.');
  } else if (lastAlert) {
    const route = lastAlert.delivered_by;
    if (lastAlert.status !== 'success' || !['primary', 'fallback'].includes(route)) {
      add('amber', 'alerting', 'Latest alert acceptance is unconfirmed',
        'Reconcile the receipt and recipient inbox before any new send.');
    } else {
      add(route === 'primary' ? 'info' : 'amber', 'alerting', `Last alert accepted through the ${route} sender`,
        'Provider acceptance cannot establish mailbox delivery. Confirm the intended recipients received it.');
    }
  } else {
    add('info', 'alerting', 'No earlier alert receipt is available',
      'This leaves both acceptance and delivery unverified.');
  }
  if (!alertReachesAuditor) {
    add('amber', 'alerting', 'No primary alert recipients configured', 'ALERT_EMAILS resolves to an empty list.');
  }

  // --- H. Public surface --------------------------------------------------
  const api = await probe(`${SB.url}/functions/v1/fwi-api/current`);
  let current = null;
  try { current = JSON.parse(api.text); } catch { /* reported below */ }
  const consistent = api.ok && consistentPublicReading(current, todayScore, now);
  if (!consistent) add('red', 'surface', 'Public API does not match the verified reading',
    `Expected the dated reading for ${TODAY}. HTTP ${api.status}. Compare the band, votes and completeness.`);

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
    if (consistent && !displaysReading(t, current)) {
      add('amber', 'surface', 'Pre-rendered title differs from the verified reading',
        `Recheck the score and band for ${TODAY}.`, 'Inspect the last rebuild and its publication receipt.');
    }
  }

  const verdict = findings.some((f) => f.severity === 'red')
    ? 'RED'
    : findings.some((f) => f.severity === 'amber')
      ? 'AMBER'
      : 'GREEN';

  // The receipt: one state per intended input, from the same reads.
  const receipt = buildReceipt({ kind: 'pipeline-audit', date: TODAY, sources: receiptSources, runUrl: process.env.RUN_URL || null,
    extra: { verdict, health_scoped_to_fwi: healthScoped, findings: findings.map((f) => ({ severity: f.severity, area: f.area, title: f.title })) } });

  return {
    verdict,
    findings,
    receipt,
    summary: {
      date: TODAY,
      sourcesConfigured: intended.length,
      sourcesDelivering: readings.delivered.length,
      otherStoredSources: readings.outside,
      eligibleRowsLast30d: readings.window.length,
      lastDailyWrite: readings.latest,
      missingReadings: days.missing,
      freshInputs: sourcesToday,
      sourcesFailed: failed.map(([s]) => s),
      // Attested-but-empty sources belong in the headline "sources down" count
      // too: they are delivering nothing, whatever their status column claims.
      sourcesSilent: [...attestedEmpty.map(([s]) => s), ...silent.map(([s]) => s)],
      signalRowsLast30d: readings.count,
      missingDays,
      completeness: confidence,
      completenessTrend: trend,
      thresholds,
      historyDepthDays: scores.length,
      fabricatedDayCount: fabricatedDays.length,
      fabricatedDays,
      absentDayCount: absentDays.length,
      partlyUnmeasuredDays: absentDays.length + overlapDays.length,
      estimatedAndUnmeasured: overlapDays.length,
      unrecognisedProvenance: unrecognised,
      provenanceVocabulary: provenance,
      provenanceSurfaces: surfaces,
      concentration: concentration.slice(0, 3).map((c) => ({ credential: c.credential, share: c.share, sources: c.sources })),
      alertConfig: { primaryRecipients: alertCfg.primaryTo.length, fallbackRecipients: alertCfg.fallbackTo.length },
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
  out.push(`Source coverage   ${s.sourcesDelivering}/${s.sourcesConfigured} delivered at least once in 30 days · ${s.otherStoredSources.length} other sources stored separately`);
  out.push(`Reading           ${s.freshInputs ?? 'Unknown'}/${s.sourcesConfigured} fresh inputs · completeness ${s.completeness ?? 'unavailable'} (threshold ${s.thresholds.completeness}, target ${s.thresholds.target})`);
  out.push(`Sources down      ${[...s.sourcesFailed, ...s.sourcesSilent].join(', ') || 'none'}`);
  out.push(`Rows written      ${s.eligibleRowsLast30d} measured rows of ${s.signalRowsLast30d} in 30 days · ${s.missingDays.length} days without a daily voter · ${s.missingReadings.length} unverified readings · history ${s.historyDepthDays} days`);
  out.push(`Estimated days    ${s.fabricatedDayCount} of ${s.historyDepthDays} · ${s.partlyUnmeasuredDays} with an unmeasured pillar · ${s.estimatedAndUnmeasured} in both groups`);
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
      const mark = !p.carries || p.discloses === null ? '–' : p.discloses ? '✓' : '✗';
      const note = !p.carries || p.discloses === null ? ' (disclosure unverified)' : p.discloses ? '' : ' (missing disclosure)';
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
    if (!result.receipt || result.verdict === 'RED') throw new Error('A red or incomplete audit cannot update the baseline');
    const baseline = {
      updated: result.summary.date,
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
