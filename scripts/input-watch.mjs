// Which index inputs need someone today. Read-only; public key only.
//
//   node scripts/input-watch.mjs <citability.json>   JSON: { date, alerts, body, bar }
//
// <citability.json> is `node scripts/citability.mjs --json`, so the watch uses
// the score's own definition of a delivered day. The provider's last error
// comes from the public `data_source_health` table. The rules are in
// scripts/input-watch-lib.mjs; .github/workflows/publication-check.yml opens,
// comments on and closes the issue from this output.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alertBody, barBody, findAtBar, findInputAlerts } from './input-watch-lib.mjs';
import { buildReceipt, sourceState } from './receipt-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const citeFile = process.argv[2];
if (!citeFile) throw new Error('usage: node scripts/input-watch.mjs <citability.json>');
const cite = JSON.parse(readFileSync(citeFile, 'utf8'));
if (!cite?.date || !cite?.inputs) throw new Error(`${citeFile} is not citability --json output`);

const s = readFileSync(join(ROOT, 'src/lib/supabase.ts'), 'utf8');
const SB = { url: s.match(/DEFAULT_SUPABASE_URL\s*=\s*'([^']+)'/)[1], key: s.match(/(eyJ[A-Za-z0-9._-]+)/)[1] };
const sources = Object.keys(cite.inputs);
const res = await fetch(`${SB.url}/rest/v1/data_source_health?select=source,status,last_success,last_checked,metadata&pipeline=eq.fwi&source=in.(${sources.join(',')})`, {
  headers: { apikey: SB.key, Authorization: `Bearer ${SB.key}`, 'User-Agent': 'pulse-input-watch/1.0' },
  signal: AbortSignal.timeout(30000),
});
const health = await res.json();
// A health read that fails must not look like "nothing wrong": the missed rule
// still runs from the citability record, and the failure is named.
const healthError = Array.isArray(health) ? null : `data_source_health read failed: HTTP ${res.status}`;

const alerts = findInputAlerts({ today: cite.date, inputs: cite.inputs, health: healthError ? [] : health });
const body = alerts.length ? alertBody({ today: cite.date, alerts, runUrl: process.env.RUN_URL }) : null;
const atBar = findAtBar({ inputs: cite.inputs });
const bar = { inputs: atBar, body: atBar.length ? barBody({ today: cite.date, atBar, health: healthError ? [] : health, runUrl: process.env.RUN_URL }) : null };
// The receipt (scripts/receipt-lib.mjs): one state per index input. The newest
// delivered day comes from the citability record's own definition.
const healthBy = Object.fromEntries((healthError ? [] : health).map((h) => [h.source, h]));
// citability lists the missed days in its 30-day window; the newest day not
// missed is the newest delivered one (null if all 30 were missed).
const shiftDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const lastDelivered = (input) => {
  if (!input || input.error) return null;
  const missed = new Set(input.missed || []);
  for (let i = 0; i < 30; i++) { const d = shiftDay(cite.date, -i); if (!missed.has(d)) return d; }
  return null;
};
const receipt = buildReceipt({
  kind: 'input-watch', date: cite.date, runUrl: process.env.RUN_URL || null,
  sources: sources.map((source) => {
    const h = healthError ? undefined : (healthBy[source] ?? null);
    const last = lastDelivered(cite.inputs[source]);
    const alert = alerts.find((a) => a.source === source);
    return { source, last_reading: last, health_status: h?.status ?? null, alert: alert?.rule ?? null,
      ...sourceState({ today: cite.date, source, health: h, lastReading: last }) };
  }),
  extra: { health_error: healthError },
});
if (process.env.RECEIPT_PATH) writeFileSync(process.env.RECEIPT_PATH, `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify({ date: cite.date, alerts, health_error: healthError, body, bar, receipt }, null, 2));
