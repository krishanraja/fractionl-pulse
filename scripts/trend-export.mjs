// Post Pulse's numeric signals to Control Center's trend store.
//
//   node scripts/trend-export.mjs              live when PULSE_TREND_TOKEN is set, else a dry run
//   node scripts/trend-export.mjs --dry-run    never sends
//
// Reads Pulse's own public tables with the public key in src/lib/supabase.ts
// (the same read the input watch makes), builds the measurements in
// scripts/trend-export-lib.mjs, checks them the way Control Center will, and
// posts them in batches to POST {PULSE_TREND_URL}, by default
// https://controlcenter.krishraja.com/api/trends/pulse, on the bearer in
// PULSE_TREND_TOKEN. The token is never printed or written.
//
// A write is believed only from the reply body's counts. The run exits 1 when
// any batch is not accepted, when a row fails the local check, or when a
// required read fails. Without the token it prints what it would send (counts
// and fixed labels only: this repository's logs are public) and exits 0.
//
// RECEIPT_PATH, when set, gets the run's receipt as JSON (no token, no text).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CALLER, CHUNK, COLLECTOR, SCHEMA_VERSION, buildMeasurements, chunk, dryRunLines, receiptFrom, summarise, validateAll,
} from './trend-export-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const s = readFileSync(join(ROOT, 'src/lib/supabase.ts'), 'utf8');
const SB = { url: s.match(/DEFAULT_SUPABASE_URL\s*=\s*'([^']+)'/)[1], key: s.match(/(eyJ[A-Za-z0-9._-]+)/)[1] };
const TOKEN = (process.env.PULSE_TREND_TOKEN || '').trim();
const URL_BASE = (process.env.PULSE_TREND_URL || '').trim() || `https://controlcenter.krishraja.com/api/trends/${CALLER}`;
// The bearer only ever travels over https (plain http to this machine is for tests).
if (!/^https:\/\//.test(URL_BASE) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(URL_BASE)) {
  console.log('::error::PULSE_TREND_URL must be https');
  process.exit(1);
}
const dryRun = process.argv.includes('--dry-run') || !TOKEN;

/** A public read. Returns { ok, rows } or { ok: false, missing, reason }. */
async function read(path) {
  try {
    const res = await fetch(`${SB.url}/rest/v1/${path}`, {
      headers: { apikey: SB.key, Authorization: `Bearer ${SB.key}`, 'User-Agent': 'pulse-trend-export/1.0' },
      signal: AbortSignal.timeout(30000),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && Array.isArray(body)) return { ok: true, rows: body };
    const code = body && typeof body === 'object' ? body.code : null;
    // A table or view that is not applied yet (PostgREST PGRST205, Postgres 42P01).
    const missing = code === 'PGRST205' || code === '42P01';
    return { ok: false, missing, reason: `HTTP ${res.status}${code ? ` ${code}` : ''}` };
  } catch (e) {
    return { ok: false, missing: false, reason: String(e?.name || 'error') };
  }
}

const now = new Date();
const today = now.toISOString().slice(0, 10);
const retrievedAt = now.toISOString();

const reads = {
  fwi: await read('fwi_scores?select=date,overall_score,demand_score,supply_score,momentum_score,confidence,metadata&order=date.desc&limit=1'),
  health: await read('data_source_health?select=source,pipeline,status,last_success,last_checked'),
  brief: await read('content_briefs?select=week_start,topic_count,question_count,doc_count,confidence,generated_at,valid_until&order=week_start.desc&limit=1'),
  harvest: await read('content_radar_harvest_status?select=week_start,started_at,status,total_docs,deduped,by_source,generation_outcome&status=eq.success&order=started_at.desc&limit=1'),
};
const brief = reads.brief.ok ? reads.brief.rows[0] ?? null : null;
reads.topics = brief
  ? await read(`content_topics?select=week_start,taxonomy,doc_count,is_breakout,is_seed&is_seed=eq.false&week_start=eq.${brief.week_start}`)
  : { ok: false, missing: false, reason: 'no brief read' };

const readState = Object.fromEntries(Object.entries(reads).map(([k, r]) => [k, r.ok ? `ok (${r.rows.length} rows)` : r.missing ? `not available (${r.reason})` : `failed (${r.reason})`]));
// The harvest view arrives with migration 027; until it is applied its series
// are left out and said to be, which is not a failure. Any other failed read is.
const failedReads = Object.entries(reads).filter(([k, r]) => !r.ok && !(k === 'harvest' && r.missing) && !(k === 'topics' && !brief));

const rows = buildMeasurements({
  today, retrievedAt,
  fwi: reads.fwi.ok ? reads.fwi.rows[0] ?? null : null,
  health: reads.health.ok ? reads.health.rows : null,
  brief,
  topics: reads.topics.ok ? reads.topics.rows : null,
  harvest: reads.harvest.ok ? reads.harvest.rows[0] ?? null : null,
});
const { valid, refused: localRefused, duplicates } = validateAll(rows, now);
const seriesCount = new Set(valid.map((m) => m.series_key)).size;

console.log(`trend export ${today}: ${rows.length} built, ${valid.length} pass the local check across ${seriesCount} series, ${localRefused.length} refused locally, ${duplicates} duplicate in batch`);
console.log(`reads: ${Object.entries(readState).map(([k, v]) => `${k} ${v}`).join('; ')}`);
for (const r of localRefused) console.log(`::warning::refused locally: row ${r.index} ${r.series_key ?? '(no series key)'}: ${r.reason}`);
for (const [k, r] of failedReads) console.log(`::warning::read failed: ${k} ${r.reason}`);

const writeReceipt = (receipt) => {
  if (process.env.RECEIPT_PATH) writeFileSync(process.env.RECEIPT_PATH, `${JSON.stringify(receipt, null, 2)}\n`);
};

if (dryRun) {
  console.log(TOKEN ? 'dry run (--dry-run): nothing sent' : 'dry run: PULSE_TREND_TOKEN is not set, so nothing is sent');
  console.log(`would POST ${valid.length} measurements in ${chunk(valid, CHUNK).length} batch(es) as collector ${COLLECTOR}:`);
  for (const line of dryRunLines(valid)) console.log(`  ${line}`);
  writeReceipt({
    schema_version: SCHEMA_VERSION, kind: 'trend-export', mode: 'dry_run', date: today, generated_at: retrievedAt,
    reads: readState, built: rows.length, would_send: valid.length, series: seriesCount,
    refused_before_sending: localRefused, receipts: [],
  });
  process.exit(0);
}

const receipts = [];
let offset = 0;
for (const batch of chunk(valid, CHUNK)) {
  let answer;
  try {
    const res = await fetch(URL_BASE, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'pulse-trend-export/1.0' },
      body: JSON.stringify({ measurements: batch }),
      signal: AbortSignal.timeout(60000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    answer = { status: res.status, json };
  } catch (e) {
    answer = { error: String(e?.name === 'TimeoutError' ? 'timeout' : e?.message || e).slice(0, 160) };
  }
  const receipt = receiptFrom(offset, batch.length, answer);
  receipts.push(receipt);
  console.log(`batch at ${offset}: ${receipt.state}: ${receipt.detail}`);
  for (const r of receipt.refusals) {
    const m = r.index === null ? null : valid[r.index];
    console.log(`  refused: ${m ? m.series_key : `row ${r.index}`}: ${r.reason}`);
  }
  offset += batch.length;
}

const summary = summarise({ receipts, localRefused, built: rows.length });
console.log(`summary: ${JSON.stringify(summary)}`);
writeReceipt({
  schema_version: SCHEMA_VERSION, kind: 'trend-export', mode: 'live', date: today, generated_at: retrievedAt,
  reads: readState, series: seriesCount, refused_before_sending: localRefused, summary, receipts,
});
if (!summary.ok || failedReads.length) {
  console.log(`::error::trend export not accepted in full: ${JSON.stringify(summary.states)}${failedReads.length ? `; failed reads: ${failedReads.map(([k]) => k).join(', ')}` : ''}`);
  process.exit(1);
}
