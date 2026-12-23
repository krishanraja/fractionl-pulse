// Machine-readable receipts for the pipeline audit and the input watch.
// Pulse pipeline repair plan of 2026-12-08, section A.
//
// A receipt says, per source, one of six states, from evidence a stranger can
// check (the public data_source_health table and the newest stored reading):
//   healthy     delivered on time and its health row agrees
//   degraded    delivered, but late by a day, or health says degraded/unknown
//   failed      the collector's last check failed
//   stale       no reading within the cadence the source allows
//   skipped     not expected (retired, held out, switched off)
//   unverified  the evidence could not be read, so nothing is claimed
// Pure: no network, no clock. Dependency-free like the audit itself.

export const RECEIPT_SCHEMA_VERSION = 1;
export const RECEIPT_STATES = ['healthy', 'degraded', 'failed', 'stale', 'skipped', 'unverified'];

// Monthly official series carry their latest period between releases; the
// rest are daily. Mirrors staleAfterDays in supabase/functions/_shared/source-registry.ts.
export const STALE_AFTER_DAYS = { census_bfs_pbs: 45, bls_incorporated: 45 };
export const staleAfter = (source) => STALE_AFTER_DAYS[source] ?? 2;

const days = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

/**
 * @param {object} a
 * @param {string} a.today YYYY-MM-DD
 * @param {string} a.source
 * @param {{status?: string, last_checked?: string|null, last_success?: string|null, metadata?: object}|null|undefined} a.health
 *   undefined = the health table could not be read; null = no row for this source
 * @param {string|null} a.lastReading newest stored reading's date
 * @param {boolean} [a.skipped]
 */
export function sourceState({ today, source, health, lastReading, skipped = false }) {
  if (skipped) return { state: 'skipped', reason: 'not expected in the index' };
  if (health === undefined) return { state: 'unverified', reason: 'data_source_health could not be read' };
  if (!lastReading && !health) return { state: 'unverified', reason: 'no health row and no stored reading' };
  const lag = lastReading ? days(today, lastReading) : null;
  if (lag !== null && (!Number.isFinite(lag) || lag < 0)) return { state: 'unverified', reason: 'invalid or future reading date' };
  const limit = staleAfter(source);
  if (lag === null || lag > limit) {
    return { state: 'stale', reason: lastReading ? `newest reading ${lastReading} is ${lag} days old (allowed ${limit})` : 'no stored reading' };
  }
  const status = health?.status ?? 'unknown';
  if (status === 'failed') {
    const err = health?.metadata?.last_error;
    return { state: 'failed', reason: err ? String(err).slice(0, 200) : 'last check failed' };
  }
  if (status === 'degraded' || status === 'unknown') return { state: 'degraded', reason: `health status ${status}` };
  if (limit <= 2 && lag >= 1) return { state: 'degraded', reason: `newest reading ${lastReading} is ${lag} days old` };
  return { state: 'healthy', reason: lastReading === today ? 'delivered today' : `delivered ${lastReading}` };
}

export function buildReceipt({ kind, date, sources, runUrl = null, extra = {} }) {
  const counts = Object.fromEntries(RECEIPT_STATES.map((s) => [s, 0]));
  for (const s of sources) counts[s.state] += 1;
  return {
    schema_version: RECEIPT_SCHEMA_VERSION, kind, date, generated_at: new Date().toISOString(),
    run_url: runUrl, counts, sources, ...extra,
  };
}
