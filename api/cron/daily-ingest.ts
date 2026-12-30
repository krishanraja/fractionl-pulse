import type { VercelRequest, VercelResponse } from '../_types.js';
import { loadConfig } from '../_config.js';
import { readRuns, scheduledIssues } from '../_runs.js';
import { cronAllowed } from '../_cron-auth.js';
import { WEIGHTED_INPUTS } from '../_release.js';
import { interpretationReceipt } from '../../supabase/functions/_shared/interpretation.js';
import { collectionReceipt, count, type IngestResult } from '../../supabase/functions/_shared/collection-receipt.js';
import { publishedReading } from '../../supabase/functions/_shared/published.js';
import { fraction } from '../../supabase/functions/_shared/reading.js';

const CRON_SECRET = process.env.CRON_SECRET || '';
const threshold = Number(process.env.COMPLETENESS_ALERT_THRESHOLD || '0.75');
const floor = Number(process.env.MIN_HEALTHY_SOURCES_V2 || '10');

interface Call<T> { ok: boolean; status?: number; result?: T; error?: string; attempts: number }
interface Alert { accepted: boolean; recorded: boolean; severity: string }

// Retries are only for a transient failure before ingest has acknowledged its
// durable claim. Never repeat an ambiguous metered insights call or an email.
async function call<T>(url: string, headers: Record<string, string>, ingest = false): Promise<Call<T>> {
  const max = ingest ? 3 : 1;
  // Reserve time for the outcome, receipt and any alert in a 300 s worker.
  const deadline = Date.now() + (ingest ? 210000 : 30000);
  for (let attempt = 1; attempt <= max; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: false, error: 'No response before deadline', attempts: attempt - 1 };
    let response: Response;
    try {
      response = await fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(Math.min(85000, remaining)) });
    } catch {
      if (attempt === max) return { ok: false, error: 'No response before deadline', attempts: attempt };
      await new Promise(resolve => setTimeout(resolve, 5000 * attempt));
      continue;
    }
    const body = await response.json().catch(() => null);
    if (response.ok) {
      if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Invalid response', attempts: attempt };
      return { ok: true, status: response.status, result: body as T, attempts: attempt };
    }
    if (body?.retry_suppressed || attempt === max || (response.status !== 429 && response.status < 500)) {
      return { ok: false, error: `HTTP ${response.status}${body?.retry_suppressed ? ', retry suppressed' : ''}`, attempts: attempt };
    }
    await new Promise(resolve => setTimeout(resolve, 5000 * attempt));
  }
  return { ok: false, error: 'No valid response', attempts: max };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!cronAllowed(req.headers, CRON_SECRET)) return res.status(401).json({ error: 'Unauthorized' });
  const config = loadConfig();
  if (!config.ok || !fraction(threshold) || !count(floor) || floor > WEIGHTED_INPUTS.length) {
    return res.status(500).json({ error: 'misconfigured', missing: config.missing, message: config.message || 'Invalid coverage thresholds' });
  }
  const start = new Date().toISOString();
  const cycle = crypto.randomUUID();
  const today = start.slice(0, 10);
  const headers = { Authorization: `Bearer ${config.serviceKey}`, 'Content-Type': 'application/json' };
  const rest = { ...headers, apikey: config.serviceKey };
  const base = config.supabaseUrl;
  const record = async (row: Record<string, unknown>) => {
    try {
      const response = await fetch(`${base}/rest/v1/pipeline_runs`, {
        method: 'POST', headers: { ...rest, Prefer: 'return=minimal' },
        body: JSON.stringify(row), signal: AbortSignal.timeout(5000),
      });
      if (response.ok) return true;
    } catch { /* Caller reports the unconfirmed receipt. */ }
    console.error('[Cron] Unconfirmed receipt for', row.source);
    return false;
  };

  async function alert(severity: 'warning' | 'critical', subject: string, details: Record<string, unknown>): Promise<Alert> {
    const started = new Date().toISOString();
    let ack: { id?: unknown; from?: unknown; ok?: unknown } | null = null;
    let status = 0;
    try {
      const response = await fetch(`${base}/functions/v1/send-pipeline-alert`, {
        method: 'POST', headers, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ severity, subject, details }),
      });
      status = response.status;
      if (response.ok) ack = await response.json();
    } catch { /* Ambiguous acceptance. Record it without sending twice. */ }
    const accepted = ack?.ok === true && typeof ack.id === 'string' && !!ack.id.trim() &&
      typeof ack.from === 'string' && !!ack.from.trim();
    const recorded = await record({
      source: 'pipeline-alert', started_at: started, completed_at: new Date().toISOString(),
      status: accepted ? 'success' : 'error', records_inserted: 0,
      error: accepted ? null : 'Provider acceptance unconfirmed',
      metadata: { date: today, incident_id: cycle, severity, subject, ok: accepted, status, ...(accepted ? { from: ack?.from, message_id: ack?.id } : {}) },
    });
    return { accepted, recorded, severity };
  }

  const ingest = await call<IngestResult>(`${base}/functions/v1/ingest-signals?date=${today}&caller=vercel_daily`,
    { ...headers, 'X-Pulse-Cycle': cycle }, true);
  const result = ingest.result;
  if (ingest.ok && !collectionReceipt(result, today, ingest.status)) {
    ingest.ok = false;
    ingest.error = 'Invalid collection or calculation receipt';
  }
  if (ingest.ok && result?.skipped === true) {
    const skipped = { skipped: true, reason: result.reason, date: today };
    if (result.reason === 'collection_in_flight') return res.status(202).json({ ...skipped, ok: true });
    const runs = await readRuns(base, rest, today);
    const issues = scheduledIssues(runs, today, new Date(), true);
    if (!issues.length) return res.status(200).json({ ...skipped, ok: true, verified: true });
    // A second caller may see the committed score before the first parent
    // finishes. Do not duplicate its paid work or incident notification.
    const recorded = await record({
      source: 'daily-cron', started_at: start, completed_at: new Date().toISOString(), status: 'skipped',
      records_inserted: 0, error: 'Daily cycle unconfirmed',
      metadata: { ...skipped, cycle_id: cycle, ingest_attempts: ingest.attempts, issues },
    });
    return res.status(503).json({ ...skipped, ok: false, retry_suppressed: true, issues, recorded });
  }
  const kept = !!result?.fwi_result?.kept;
  let insights: Call<unknown> = { ok: false, attempts: 0 };
  if (ingest.ok && !kept) {
    insights = await call<unknown>(`${base}/functions/v1/generate-pulse-insights?date=${today}`, headers);
    insights.ok = insights.ok && interpretationReceipt(insights.result, result!.fwi_result!);
  }

  // Report partial delivery even above the existing email thresholds.
  const degraded = ingest.ok && (result!.degraded === true || result!.confidence! < 1 ||
    result!.sources_healthy! < WEIGHTED_INPUTS.length || result!.fwi_result!.confidence < 1);
  const low = ingest.ok && (result!.confidence! < threshold || result!.sources_healthy! < floor);
  const missingInsights = ingest.ok && !kept && !insights.ok;
  // A collection can end in an error after its reading is out. Look before
  // the email says which happened. Null means the archive could not be read.
  let reading: string | false | null = null;
  if (!ingest.ok) {
    try {
      const response = await fetch(`${base}/rest/v1/fwi_scores?date=eq.${today}&select=*`,
        { headers: rest, cache: 'no-store', signal: AbortSignal.timeout(4000) });
      const rows = response.ok ? await response.json() : null;
      if (Array.isArray(rows) && !rows.length) reading = false;
      else if (Array.isArray(rows) && rows.length === 1 && publishedReading(rows[0]) && rows[0].date === today) {
        const { overall_score: score, metadata } = rows[0];
        reading = `${score} (${metadata!.band!.low} to ${metadata!.band!.high})`;
      }
    } catch { /* The email says that publication is unconfirmed. */ }
  }
  const subject = ingest.ok
    ? missingInsights ? `Reading published for ${today}, but its written commentary failed`
      : `Reading published for ${today}, but with too few inputs`
    : reading ? `Reading published for ${today}, but some data collection failed`
      : reading === false ? `No reading published yet for ${today}: data collection failed`
        : `Data collection failed for ${today}, and we could not check whether a reading was published`;
  const problem = ingest.error ?? (missingInsights ? 'Insights unavailable' : null);
  const expected = !ingest.ok || missingInsights || low ? {
    incident_id: cycle, severity: ingest.ok || reading ? 'warning' : 'critical', subject,
  } as const : undefined;
  const recorded = await record({
    source: 'daily-cron', started_at: start, completed_at: new Date().toISOString(),
    status: problem ? 'error' : 'success',
    records_inserted: ingest.ok ? result?.records_inserted ?? result?.signals_collected : 0,
    confidence: ingest.ok ? result?.confidence : null,
    error: problem,
    metadata: {
      date: today, cycle_id: cycle, resumed: result?.resumed === true, alert_expected: expected,
      ingest_attempts: ingest.attempts, insights_generated: insights.ok,
      insights_attempts: insights.attempts, kept, low_coverage: low, degraded,
    },
  });

  let warning: Alert | null = null;
  if (expected || !recorded) {
    const details: Record<string, unknown> = {
      Date: today,
      ...(ingest.ok ? {} : { 'Published reading': reading || (reading === false ? 'None yet. The 08:00 UTC run tries again' : 'Could not check') }),
      Attempts: ingest.attempts, Error: problem || 'None',
      'Run recorded': recorded, 'Insights attempted': insights.attempts,
    };
    if (low) {
      details.Completeness = result?.confidence;
      details['Healthy sources'] = result?.sources_healthy;
      try {
        const response = await fetch(`${base}/rest/v1/data_source_health?status=in.(failed,degraded)&pipeline=eq.fwi&select=source`,
          { headers: rest, signal: AbortSignal.timeout(4000) });
        const rows = response.ok ? await response.json() : null;
        details['Affected sources'] = Array.isArray(rows)
          ? rows.map(r => r?.source).filter(s => WEIGHTED_INPUTS.includes(s)).join(', ') || 'Unconfirmed'
          : 'Unavailable';
      } catch { details['Affected sources'] = 'Unavailable'; }
    }
    warning = recorded && expected
      ? await alert(expected.severity, expected.subject, details)
      : await alert('critical', `Missing daily receipt for ${today}`, details);
  }
  const observed = recorded && (!warning || (warning.accepted && warning.recorded));
  const success = ingest.ok && observed;
  return res.status(success ? 200 : 500).json({
    success, date: today, status: !success ? 'error' : warning || degraded ? 'degraded' : 'healthy',
    ingest: {
      ok: ingest.ok, attempts: ingest.attempts, signals_collected: result?.signals_collected,
      confidence: result?.confidence, fwi_score: ingest.ok ? result?.fwi_result?.overall_score : undefined, error: ingest.error,
    },
    insights_generated: insights.ok,
    insights: { ok: insights.ok, attempts: insights.attempts, skipped: kept },
    recorded, alert: warning, triggered_at: start,
  });
}
