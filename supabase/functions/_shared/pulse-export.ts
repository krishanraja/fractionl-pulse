// The read-only incremental export of Pulse measurements, and the coverage
// reading a consumer shows. Pulse pipeline repair plan of 2026-12-08, sections
// E and F. Pure functions; the endpoint is supabase/functions/pulse-export.
//
// Contract (schema_version 1):
//   GET  /pulse-export/revisions?after=<revision_id>&limit=<1..1000>&include=context,candidate,trial,synthetic
//        rows of measurement_revisions after the cursor, oldest first, each with
//        its unit, method, geography and provenance. Measured rows only by
//        default: anomaly-guard holds (candidate), context and trial-lane rows
//        are left out unless asked for, and a delete is always included so a
//        consumer never keeps a value Pulse withdrew.
//   POST /pulse-export/ack        { consumer, from, through, tally } after delivery
//   GET  /pulse-export/coverage?consumer=<name>
//        per source: window, last accepted reading, lags, the consumer's last
//        receipt, and one state (see CoverageState).

import { entryFor, membership } from './source-registry.ts';

export const SCHEMA_VERSION = 1;
export const MAX_LIMIT = 1000;
export const MEASURED_TYPES = ['demand', 'supply', 'momentum'] as const;

export interface RevisionRow {
  revision_id: number; entity: 'signal' | 'fwi_score'; row_id: string; op: 'insert' | 'update' | 'delete';
  observed_on: string; source: string; signal_type: string; category: string;
  raw_value: number | string | null; normalized_value: number | string | null;
  metadata: Record<string, unknown> | null; recorded_at: string;
}

export interface ExportRow {
  revision_id: number;
  row_id: string;
  op: RevisionRow['op'];
  entity: RevisionRow['entity'];
  observed_on: string;
  recorded_at: string;
  source: string;
  signal_type: string;
  category: string;
  measured: boolean;
  membership: string;
  value: { raw: number | null; raw_unit: string | null; normalized: number | null; normalized_unit: 'index_0_100' };
  method: string;
  geography: string;
  /** A suggested series identity for a downstream store; the consumer may map it. */
  series_key: string;
  provenance: Record<string, unknown>;
}

const num = (v: unknown): number | null => {
  if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Is this revision a measurement rather than a hold, a context reading or a
 * trial? A composite input is measured whatever its stored signal_type: the
 * promoted trials (trial_hn_wide, trial_wikipedia, trial_trends) are written as
 * 'candidate' by collect-trials and still vote in the index.
 */
function isSynthetic(metadata?: RevisionRow['metadata']): boolean {
  return ['simulated', 'estimated', 'synthetic'].some(key => {
    const value = metadata?.[key];
    return value != null && value !== false && value !== 0 && value !== '0' && value !== 'false';
  });
}

export function isMeasured(r: Pick<RevisionRow, 'entity' | 'source' | 'signal_type'> & {metadata?: RevisionRow['metadata']}): boolean {
  if (isSynthetic(r.metadata)) return false;
  if (r.entity === 'fwi_score') return true;
  if (r.source === 'guard_held') return false;
  if (membership(r.source) === 'composite') return true;
  if (r.source.startsWith('trial_')) return false;
  return (MEASURED_TYPES as readonly string[]).includes(r.signal_type);
}

export function parseInclude(raw: string | null): Set<string> {
  return new Set((raw || '').split(',').map((s) => s.trim()).filter(Boolean));
}

/** Whether a revision goes out, given what the caller asked to include. */
export function selected(r: RevisionRow, include: Set<string>): boolean {
  if (r.op === 'delete') return true;
  if (isSynthetic(r.metadata)) return include.has('synthetic');
  if (isMeasured(r)) return true;
  if (r.source === 'guard_held') return include.has('candidate');
  if (r.source.startsWith('trial_')) return include.has('trial');
  return include.has('context');
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9._:-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'x';

export function seriesKey(r: Pick<RevisionRow, 'entity' | 'source' | 'signal_type'>): string {
  if (r.entity === 'fwi_score') return 'pulse.fwi.overall';
  return `pulse.${slug(r.source)}.${slug(r.signal_type)}`;
}

export function toExportRow(r: RevisionRow): ExportRow {
  const entry = r.entity === 'fwi_score' ? undefined : entryFor('fwi', r.source);
  const md = (r.metadata || {}) as Record<string, unknown>;
  const provenance: Record<string, unknown> = { table: r.entity === 'signal' ? 'signals' : 'fwi_scores' };
  for (const k of ['provider', 'task_id', 'query', 'requested_depth', 'returned_count', 'at_cap', 'truncated', 'measure', 'guard', 'backfilled', 'carried', 'provider_total', 'observed_period', 'released_at', 'source_url', 'estimated', 'simulated', 'synthetic']) {
    if (k in md) provenance[k] = md[k];
  }
  const geography = typeof md.geography === 'string' ? md.geography : 'US';
  return {
    revision_id: Number(r.revision_id), row_id: r.row_id, op: r.op, entity: r.entity,
    observed_on: r.observed_on, recorded_at: r.recorded_at,
    source: r.source, signal_type: r.signal_type, category: r.category,
    measured: isMeasured(r), membership: r.entity === 'fwi_score' ? 'composite' : membership(r.source),
    value: {
      raw: num(r.raw_value), raw_unit: r.entity === 'fwi_score' ? null : (entry?.metric.unit ?? null),
      normalized: num(r.normalized_value), normalized_unit: 'index_0_100',
    },
    method: r.entity === 'fwi_score' ? 'pulse-fwi' : (entry?.metric.method ?? `pulse-${slug(r.source)}`),
    geography,
    series_key: seriesKey(r),
    provenance,
  };
}

export function parseCursor(after: string | null, limit: string | null): { after: number; limit: number } | { error: string } {
  const a = after === null || after === '' ? 0 : Number(after);
  if (!Number.isSafeInteger(a) || a < 0) return { error: 'after must be a non-negative integer revision_id' };
  const l = limit === null || limit === '' ? 500 : Number(limit);
  if (!Number.isInteger(l) || l < 1) return { error: `limit must be an integer from 1 to ${MAX_LIMIT}` };
  return { after: a, limit: Math.min(l, MAX_LIMIT) };
}

// ---- Coverage (section F) ---------------------------------------------------

export type CoverageState =
  | 'delivered'      // the consumer has every revision Pulse holds for it, and none was refused
  | 'no_evidence'    // Pulse holds no reading for this source in the window
  | 'not_collected'  // the collector ran and got nothing; the last reading is older than the last check
  | 'too_stale'      // the newest reading is older than the source's cadence allows
  | 'not_exported'   // Pulse holds revisions past the consumer's checkpoint
  | 'rejected';      // the store refused at least one of this source's revisions in the last receipt

export interface CoverageInput {
  source: string;
  today: string;                    // YYYY-MM-DD
  firstObserved: string | null;     // in the window
  lastObserved: string | null;      // newest reading's observed_on
  lastRevisionId: number | null;    // newest revision for this source
  lastRecordedAt: string | null;
  health: { status: string; last_checked: string | null; last_success: string | null } | null;
  checkpoint: number | null;        // consumer's through_revision_id, null = no consumer named
  pendingRevisions: number | null;  // this source's revisions past the checkpoint
  refusedInLastReceipt: boolean;
}

export interface CoverageRow {
  source: string; membership: string; cadence: string | null; stale_after_days: number | null;
  window: { first: string | null; last: string | null };
  last_accepted_on: string | null; last_recorded_at: string | null;
  lag_days: number | null;              // today - newest observed_on
  export_lag_revisions: number | null;  // revisions not yet past the checkpoint (0 when delivered)
  health: CoverageInput['health'];
  state: CoverageState;
  reason: string;
}

const days = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

export function coverageFor(i: CoverageInput): CoverageRow {
  const entry = i.source === 'fwi' ? { cadence: 'daily', staleAfterDays: 2 } : entryFor('fwi', i.source);
  const staleAfter = entry?.staleAfterDays ?? 2;
  const lag = i.lastObserved ? days(i.today, i.lastObserved) : null;
  const pending = i.checkpoint === null ? null : (i.pendingRevisions ?? 0);
  const base = {
    source: i.source, membership: i.source === 'fwi' ? 'composite' : membership(i.source),
    cadence: entry?.cadence ?? null, stale_after_days: entry?.staleAfterDays ?? null,
    window: { first: i.firstObserved, last: i.lastObserved },
    last_accepted_on: i.lastObserved, last_recorded_at: i.lastRecordedAt,
    lag_days: lag, export_lag_revisions: pending, health: i.health,
  };
  if (!i.lastObserved) return { ...base, state: 'no_evidence', reason: 'no reading in the window' };
  if (lag !== null && lag > staleAfter) {
    return { ...base, state: 'too_stale', reason: `newest reading ${i.lastObserved} is ${lag} days old; ${entry?.cadence ?? 'this'} source allows ${staleAfter}` };
  }
  if (i.health?.status === 'failed' && i.health.last_checked && i.health.last_checked.slice(0, 10) > i.lastObserved) {
    return { ...base, state: 'not_collected', reason: `collector failed at ${i.health.last_checked}; last reading ${i.lastObserved} is carried` };
  }
  if (i.refusedInLastReceipt) return { ...base, state: 'rejected', reason: 'the store refused this source in the last delivery' };
  // A reading written before the revision log existed (migration 026) has no
  // revision, so no consumer can have received it: it is not exported until
  // its next write records one. Calling it delivered would claim a delivery
  // that never happened.
  if (i.checkpoint !== null && i.lastRevisionId === null) {
    return { ...base, state: 'not_exported', reason: `the reading of ${i.lastObserved} predates the revision log; it is exported with its next revision` };
  }
  if (i.checkpoint !== null && i.lastRevisionId !== null && i.lastRevisionId > i.checkpoint) {
    return { ...base, state: 'not_exported', reason: `revision ${i.lastRevisionId} is past the checkpoint ${i.checkpoint}` };
  }
  return { ...base, state: 'delivered', reason: i.checkpoint === null ? 'current in Pulse (no consumer named)' : 'delivered through the checkpoint' };
}
