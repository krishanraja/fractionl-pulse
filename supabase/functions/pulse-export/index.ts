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
// checkpoint forward (ack_export, migrations 026 and 033).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { addDays, V2_SOURCES } from '../_shared/fwi-method.ts';
import { calendarDay, instant } from '../_shared/reading.ts';
import { CONSUMER, deliveryPage, expectedDelivery, id, PAGE_LIMIT, readReceipt } from '../_shared/delivery.ts';
import {
  coverageFor,
  type CoverageRow,
  MAX_LIMIT,
  parseCursor,
  parseInclude,
  SCHEMA_VERSION,
} from '../_shared/pulse-export.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');
const TOKEN = Deno.env.get('PULSE_EXPORT_TOKEN') || '';
const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

function authorised(req: Request): boolean {
  const got = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
  if (!TOKEN || got.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ TOKEN.charCodeAt(i);
  return diff === 0;
}

const unavailable = () => reply(503, { error: 'Export evidence is unavailable. Read the checkpoint before retrying.' });
const conflict = () => reply(409, { error: 'Delivery does not match the revision range or current checkpoint' });

async function page(after: number, limit: number, include: Set<string>, through?: number) {
  const query = supabase.from('measurement_revisions')
    .select(
      'revision_id, entity, row_id, op, observed_on, source, signal_type, category, raw_value, normalized_value, metadata, recorded_at',
    )
    .gt('revision_id', after);
  if (through != null) query.lte('revision_id', through);
  const { data, error } = await query.order('revision_id', { ascending: true }).limit(limit);
  return error ? null : deliveryPage(data, after, limit, include);
}

async function revisions(url: URL) {
  const p = url.searchParams;
  if (['after', 'limit', 'include'].some((key) => p.getAll(key).length > 1)) {
    return reply(400, { error: 'Ambiguous cursor' });
  }
  const cur = parseCursor(p.get('after'), p.get('limit'));
  if ('error' in cur) return reply(400, { error: cur.error });
  const include = parseInclude(p.get('include'));
  if ([...include].some((x) => !['trial', 'candidate', 'context', 'synthetic'].includes(x))) {
    return reply(400, { error: 'Unknown inclusion' });
  }
  const batch = await page(cur.after, cur.limit, include);
  if (!batch) return unavailable();
  // Advance past filtered records too, without fabricating empty pages on errors.
  return reply(200, {
    schema_version: SCHEMA_VERSION,
    after: cur.after,
    next_after: batch.next,
    has_more: batch.scanned === cur.limit,
    scanned: batch.scanned,
    returned: batch.rows.length,
    include: [...include],
    max_limit: MAX_LIMIT,
    rows: batch.rows,
  });
}

async function ack(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'body must be JSON' });
  }
  const r = readReceipt(body);
  if (!r) return reply(400, { error: 'Invalid delivery receipt' });
  const expected = expectedDelivery(r);
  let cursor = r.from;
  for (let i = 0; i < PAGE_LIMIT && cursor < r.through; i++) {
    const batch = await page(cursor, MAX_LIMIT, new Set(), r.through);
    if (!batch) return unavailable();
    if (!batch.scanned || batch.next > r.through) return conflict();
    expected.include(batch.rows);
    cursor = batch.next;
  }
  if (cursor !== r.through || !expected.matches()) return conflict();

  const { data, error } = await supabase.rpc('ack_export', {
    p_consumer: r.consumer,
    p_from: r.from,
    p_through: r.through,
    p_received: r.received,
    p_inserted: r.inserted,
    p_duplicate: r.duplicate,
    p_refused: r.refused,
    p_refused_sources: r.sources,
    p_refusals: r.refusals,
  });
  if (error?.code === 'PT409') return conflict();
  if (
    error || !data || data.consumer !== r.consumer || data.through_revision_id !== r.through ||
    data.checked !== true || typeof data.replayed !== 'boolean'
  ) return unavailable();
  return reply(200, { ok: true, checkpoint: data });
}

async function coverage(url: URL) {
  const p = url.searchParams;
  const consumer = p.get('consumer');
  if (p.getAll('consumer').length > 1 || (consumer !== null && !CONSUMER.test(consumer))) {
    return reply(400, { error: 'Invalid consumer' });
  }
  const raw = p.get('window_days') ?? '60';
  if (p.getAll('window_days').length > 1 || !/^[1-9][0-9]{0,2}$/.test(raw)) {
    return reply(400, { error: 'Invalid window' });
  }
  const windowDays = Math.max(7, Math.min(120, Number(raw)));
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const since = addDays(today, 1 - windowDays);
  const sources = ['fwi', ...Object.keys(V2_SOURCES)];
  const { data, error } = await supabase.rpc('export_delivery_evidence', {
    p_consumer: consumer,
    p_sources: sources,
    p_since: since,
    p_until: today,
  });
  if (
    error || !Array.isArray(data?.sources) || data.sources.length !== sources.length ||
    (consumer ? !id(data.checkpoint) : data.checkpoint !== null)
  ) return unavailable();

  const { checkpoint, receipt } = data;
  if (
    checkpoint
      ? receipt?.through !== checkpoint || !id(receipt.from) || receipt.from > checkpoint ||
        instant(receipt.acked_at) === null
      : receipt != null
  ) return unavailable();
  const rows: CoverageRow[] = [];
  for (const source of sources) {
    const s = data.sources.find((item: { source: string }) => item?.source === source);
    if (
      !s || (s.first_day !== null && (!calendarDay(s.first_day) || s.first_day < since)) ||
      (s.last_day !== null && (!calendarDay(s.last_day) || s.last_day > today)) ||
      ((s.first_day === null) !== (s.last_day === null)) || s.first_day > s.last_day ||
      (s.revision_id !== null &&
        (!id(s.revision_id) || instant(s.recorded_at) === null || Date.parse(s.recorded_at) > now.getTime())) ||
      (consumer ? !id(s.pending) : s.pending !== null) || typeof s.covered !== 'boolean' ||
      typeof s.refused !== 'boolean' || !id(s.withdrawals)
    ) return unavailable();
    rows.push(coverageFor({
      source,
      today,
      firstObserved: s.first_day,
      lastObserved: s.last_day,
      lastRevisionId: s.revision_id,
      lastRecordedAt: s.recorded_at,
      health: s.health,
      checkpoint,
      pendingRevisions: s.pending,
      refusedInLastReceipt: s.refused,
      covered: s.covered,
      withdrawals: s.withdrawals,
    }));
  }
  const states: Record<string, number> = {};
  for (const r of rows) states[r.state] = (states[r.state] || 0) + 1;
  return reply(200, {
    schema_version: SCHEMA_VERSION,
    as_of: now.toISOString(),
    window: { since, until: today, days: windowDays },
    consumer,
    checkpoint,
    last_receipt: receipt,
    states,
    sources: rows,
  });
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
    return reply(404, {
      error: 'unknown route',
      routes: [
        'GET /pulse-export/revisions?after=&limit=&include=',
        'GET /pulse-export/coverage?consumer=',
        'POST /pulse-export/ack',
      ],
    });
  } catch {
    return unavailable();
  }
});
