// pulse-export: the authenticated, read-only incremental export of Pulse
// measurements, plus the delivery receipt and the coverage reading.
// Pulse pipeline repair plan of 2026-12-08, sections E and F.
// Contract and rules: ../_shared/pulse-export.ts.
//
// Auth: Authorization: Bearer <PULSE_EXPORT_TOKEN>, a function secret. With no
// secret set the endpoint answers 503 and reads nothing. The gateway JWT check
// is off for this function (supabase/config.toml); this check replaces it.
//
// It never writes a measurement. The one write is POST /ack, which records what
// the consumer's store said about a delivered batch and moves that consumer's
// checkpoint forward (ack_export, migration 026).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { V2_SOURCES } from '../_shared/fwi-method.ts';
import {
  MAX_LIMIT, SCHEMA_VERSION, coverageFor, parseCursor, parseInclude, selected, toExportRow,
  type CoverageRow, type RevisionRow,
} from '../_shared/pulse-export.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');
const TOKEN = Deno.env.get('PULSE_EXPORT_TOKEN') || '';
const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const CONSUMER = /^[a-z0-9][a-z0-9_.:-]{1,79}$/;

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

function authorised(req: Request): boolean {
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!TOKEN || got.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ TOKEN.charCodeAt(i);
  return diff === 0;
}

async function revisions(url: URL) {
  const cur = parseCursor(url.searchParams.get('after'), url.searchParams.get('limit'));
  if ('error' in cur) return reply(400, { error: cur.error });
  const include = parseInclude(url.searchParams.get('include'));
  const { data, error } = await supabase.from('measurement_revisions')
    .select('revision_id, entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata, recorded_at')
    .gt('revision_id', cur.after).order('revision_id', { ascending: true }).limit(cur.limit);
  if (error) return reply(500, { error: `measurement_revisions read failed: ${error.message}` });
  const scanned = (data || []) as RevisionRow[];
  const rows = scanned.filter((r) => selected(r, include)).map(toExportRow);
  // The cursor moves past every revision read, delivered or filtered out, so a
  // page of held rows never stalls the consumer.
  const nextAfter = scanned.length ? Number(scanned[scanned.length - 1].revision_id) : cur.after;
  return reply(200, {
    schema_version: SCHEMA_VERSION, after: cur.after, next_after: nextAfter,
    has_more: scanned.length === cur.limit, scanned: scanned.length, returned: rows.length,
    include: [...include], max_limit: MAX_LIMIT, rows,
  });
}

async function ack(req: Request) {
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(400, { error: 'body must be JSON' }); }
  const consumer = String(b.consumer || '');
  const from = Number(b.from), through = Number(b.through);
  const tally = (b.tally || {}) as Record<string, unknown>;
  if (!CONSUMER.test(consumer)) return reply(400, { error: 'consumer must be a slug' });
  if (!Number.isInteger(from) || !Number.isInteger(through) || from < 0 || through < from) {
    return reply(400, { error: 'from and through must be revision ids with from <= through' });
  }
  const refusedSources = Array.isArray(b.refused_sources) ? (b.refused_sources as unknown[]).map(String).slice(0, 200) : [];
  const refusals = Array.isArray(tally.refusals) ? (tally.refusals as unknown[]).slice(0, 200) : [];
  const n = (k: string) => (Number.isInteger(Number(tally[k])) ? Number(tally[k]) : 0);
  const { data, error } = await supabase.rpc('ack_export', {
    p_consumer: consumer, p_from: from, p_through: through, p_received: n('received'), p_inserted: n('inserted'),
    p_duplicate: n('duplicate'), p_refused: n('refused'), p_refused_sources: refusedSources, p_refusals: refusals,
  });
  if (error) return reply(500, { error: `ack_export failed: ${error.message}` });
  return reply(200, { ok: true, checkpoint: data });
}

async function newest(table: string, source: string | null, column: string, since?: string) {
  let q = supabase.from(table).select(column);
  if (source) q = q.eq('source', source);
  if (since) q = q.gte(column, since);
  const { data, error } = await q.order(column, { ascending: !!since }).limit(1).maybeSingle();
  if (error) throw new Error(`${table} read failed: ${error.message}`);
  return (data as Record<string, string> | null)?.[column] ?? null;
}

async function coverage(url: URL) {
  const consumer = url.searchParams.get('consumer');
  if (consumer && !CONSUMER.test(consumer)) return reply(400, { error: 'consumer must be a slug' });
  const windowDays = Math.max(7, Math.min(120, Number(url.searchParams.get('window_days')) || 60));
  const today = new Date().toISOString().slice(0, 10);
  const since = new Date(Date.now() - windowDays * 86400000).toISOString().slice(0, 10);

  let checkpoint: number | null = null;
  let refused = new Set<string>();
  let receipt: Record<string, unknown> | null = null;
  if (consumer) {
    const { data, error } = await supabase.from('export_checkpoints').select('through_revision_id, acked_at, last_receipt').eq('consumer', consumer).maybeSingle();
    if (error) return reply(500, { error: `export_checkpoints read failed: ${error.message}` });
    checkpoint = data ? Number(data.through_revision_id) : 0;
    receipt = data ? { acked_at: data.acked_at, ...(data.last_receipt as Record<string, unknown>) } : null;
    refused = new Set(((data?.last_receipt as { refused_sources?: string[] } | null)?.refused_sources) || []);
  }
  const { data: health, error: healthErr } = await supabase.from('data_source_health')
    .select('source, status, last_checked, last_success').eq('pipeline', 'fwi');
  if (healthErr) return reply(500, { error: `data_source_health read failed: ${healthErr.message}` });
  const healthBy = new Map((health || []).map((h) => [h.source, h]));

  const sources = ['fwi', ...Object.keys(V2_SOURCES)];
  const rows: CoverageRow[] = [];
  try {
    for (const source of sources) {
      const isFwi = source === 'fwi';
      const table = isFwi ? 'fwi_scores' : 'signals';
      const [lastObserved, firstObserved] = await Promise.all([
        newest(table, isFwi ? null : source, 'date'),
        newest(table, isFwi ? null : source, 'date', since),
      ]);
      const { data: lastRev, error: revErr } = await supabase.from('measurement_revisions')
        .select('revision_id, recorded_at').eq('source', source).order('revision_id', { ascending: false }).limit(1).maybeSingle();
      if (revErr) throw new Error(`measurement_revisions read failed: ${revErr.message}`);
      let pending: number | null = null;
      if (checkpoint !== null) {
        const { count, error } = await supabase.from('measurement_revisions').select('revision_id', { count: 'exact', head: true })
          .eq('source', source).gt('revision_id', checkpoint);
        if (error) throw new Error(`pending count failed: ${error.message}`);
        pending = count ?? 0;
      }
      const h = healthBy.get(source);
      rows.push(coverageFor({
        source, today, firstObserved, lastObserved,
        lastRevisionId: lastRev ? Number(lastRev.revision_id) : null, lastRecordedAt: lastRev?.recorded_at ?? null,
        health: h ? { status: h.status, last_checked: h.last_checked, last_success: h.last_success } : null,
        checkpoint, pendingRevisions: pending, refusedInLastReceipt: refused.has(source),
      }));
    }
  } catch (e) {
    return reply(500, { error: (e as Error).message });
  }
  const states: Record<string, number> = {};
  for (const r of rows) states[r.state] = (states[r.state] || 0) + 1;
  return reply(200, { schema_version: SCHEMA_VERSION, as_of: new Date().toISOString(), window: { since, until: today, days: windowDays }, consumer, checkpoint, last_receipt: receipt, states, sources: rows });
}

serve(async (req) => {
  if (!TOKEN) return reply(503, { error: 'export not configured: PULSE_EXPORT_TOKEN is not set' });
  if (!authorised(req)) return reply(401, { error: 'unauthorised' });
  const url = new URL(req.url);
  const route = url.pathname.split('/').filter(Boolean).pop();
  try {
    if (req.method === 'GET' && route === 'revisions') return await revisions(url);
    if (req.method === 'GET' && route === 'coverage') return await coverage(url);
    if (req.method === 'POST' && route === 'ack') return await ack(req);
    return reply(404, { error: 'unknown route', routes: ['GET /pulse-export/revisions?after=&limit=&include=', 'GET /pulse-export/coverage?consumer=', 'POST /pulse-export/ack'] });
  } catch (e) {
    return reply(500, { error: (e as Error).message });
  }
});
