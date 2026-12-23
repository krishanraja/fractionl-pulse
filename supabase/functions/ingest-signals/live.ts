import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { flaggedObservation, indexValue } from '../_shared/reading.ts';

export interface SignalResult {
  source: string;
  signal_type: 'demand' | 'supply' | 'momentum' | 'context' | 'candidate';
  category: string;
  raw_value: number;
  normalized_value: number;
  metadata?: Record<string, unknown>;
  success: boolean;
  error?: string;
}

export type LiveReceipts = Record<string, 'measured' | 'reused' | 'unknown' | 'unavailable' | 'unconfirmed'>;

const LEDGER = 'live-collection';
const UNKNOWN = 'DataForSEO result unverified. Reconcile the request before retrying.';

// Only controlled error categories reach a public health row. An unexpected
// provider message can contain credentials, URLs or the original query.
export function liveError(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const code = message.match(/HTTP (40[123]|429|5\d\d)\b|\((4010\d|402\d\d)\)/)?.[0];
  if (code) return 'DataForSEO ' + code;
  if (/credentials are not configured/.test(message)) return 'DataForSEO credentials are not configured';
  if (/unauthori[sz]ed|not authori[sz]ed|forbidden|insufficient funds|payment required|credentials rejected/i.test(message)) {
    return 'DataForSEO credentials rejected';
  }
  if (/14-day median|unstable estimate/.test(message)) return 'DataForSEO unstable estimate';
  if (/empty LinkedIn|no measured|no graph|no measurement/i.test(message)) return 'DataForSEO returned no measurement';
  return UNKNOWN;
}

type Source = 'serpapi_linkedin' | 'trial_trends_raw';
const safeMetadata = new Set([
  'provider', 'reported_cost', 'query', 'search_operator', 'measure', 'location_code',
  'language_code', 'geography', 'requested_depth', 'items_returned', 'truncated',
  'terms', 'term_averages', 'window_term_averages', 'terms_measured', 'terms_total', 'data_points',
]);

// Store only the aggregate measurement prepared by our collector. No vendor
// payload, result documents, request headers or credentials are receipts.
function valid(result: SignalResult | null, source: Source, category: string): boolean {
  return !!result && Object.keys(result).every(k =>
    ['source', 'category', 'signal_type', 'raw_value', 'normalized_value', 'success', 'metadata'].includes(k)) &&
    result.source === source && result.category === category && result.success === true &&
    result.signal_type === (source === 'serpapi_linkedin' ? 'supply' : 'candidate') &&
    (source === 'serpapi_linkedin' ? Number.isSafeInteger(result.raw_value) && result.raw_value > 0 : indexValue(result.raw_value)) &&
    indexValue(result.normalized_value) && result.metadata?.provider === 'dataforseo' &&
    Object.keys(result.metadata).every(key => safeMetadata.has(key));
}

// One durable reservation per live POST, before network I/O. On a later
// slot only an acknowledged result may be reused, through the same guard.
// An ambiguous outcome is deliberately unavailable, including on force.
export async function liveObservation(
  client: SupabaseClient, day: string, source: Source, category: string, receipts: LiveReceipts,
  collect: () => Promise<SignalResult>,
): Promise<SignalResult> {
  const key = source + '/' + category;
  const identity = { target_date: day, input: source, category };
  const failed = (error: string): SignalResult => ({
    source, category, success: false, raw_value: 0, normalized_value: 0, error,
    signal_type: source === 'serpapi_linkedin' ? 'supply' : 'candidate',
    metadata: { provider: 'dataforseo' },
  });
  receipts[key] = 'unknown';
  const { data, error } = await client.from('pipeline_runs').insert({
    source: LEDGER, status: 'running', started_at: new Date().toISOString(), metadata: identity,
  }).select('id').single();
  if (error?.code === '23505') {
    const prior = await client.from('pipeline_runs').select('status,metadata,error')
      .eq('source', LEDGER).contains('metadata', identity).maybeSingle();
    const row = prior.data;
    if (!prior.error && row?.status === 'success' && valid(row.metadata?.measurement, source, category)) {
      receipts[key] = 'reused';
      return row.metadata.measurement;
    }
    receipts[key] = row?.status === 'error' && liveError(row.error) !== UNKNOWN ? 'unavailable' : 'unknown';
    return failed(liveError(row?.error));
  }
  if (error || !data?.id) return failed('Cannot confirm the live request reservation');

  const measured = await collect().catch(e => failed(liveError(e)));
  const result = valid(measured, source, category) ? measured : failed(liveError(measured?.error));
  const update = await client.from('pipeline_runs').update({
    status: result.success ? 'success' : 'error', completed_at: new Date().toISOString(), error: result.error ?? null,
    metadata: result.success ? { ...identity, measurement: result } : identity,
  }).eq('id', data.id).eq('status', 'running').select('id').maybeSingle();
  const confirmed = !update.error && update.data?.id === data.id;
  receipts[key] = !confirmed ? 'unconfirmed' : result.success ? 'measured' : result.error === UNKNOWN ? 'unknown' : 'unavailable';
  return result;
}

// A result can reach guarded storage even if the private receipt update
// failed. Recover only from that exact source, date and role, never an
// aggregate, an earlier day, a held row or a new provider request.
export async function reconcileLive(client: SupabaseClient, day: string): Promise<number> {
  const { data: pending, error } = await client.from('pipeline_runs').select('id,status,error,metadata')
    .eq('source', LEDGER).contains('metadata', { target_date: day }).in('status', ['running', 'error']);
  if (error || !Array.isArray(pending)) throw new Error('Live receipt lookup failed');
  let recovered = 0;
  for (const prior of pending) {
    if (prior.status === 'error') {
      if (prior.error === UNKNOWN) throw new Error(UNKNOWN);
      continue;
    }
    const { input, category } = prior.metadata || {};
    if (input === 'trial_trends_raw' ? category !== 'search_interest' :
        input !== 'serpapi_linkedin' || !['cfo', 'cmo', 'cto', 'coo'].includes(category)) throw new Error(UNKNOWN);
    const result = await client.from('signals').select('source,category,signal_type,normalized_value,raw_value,metadata')
      .eq('date', day).eq('source', input).eq('category', category).maybeSingle();
    if (result.error || !result.data || flaggedObservation(result.data)) throw new Error(UNKNOWN);
    const { source, signal_type, raw_value, normalized_value, metadata } = result.data;
    const measurement = {
      success: true, source, category, signal_type, raw_value, normalized_value,
      metadata: Object.fromEntries(Object.entries(metadata || {}).filter(([key]) => safeMetadata.has(key))),
    };
    if (!valid(measurement, input, category)) throw new Error(UNKNOWN);
    const written = await client.from('pipeline_runs').update({
      status: 'success', completed_at: new Date().toISOString(),
      metadata: { target_date: day, input, category, measurement, reconciled_from: 'guarded_storage' },
    }).eq('id', prior.id).eq('status', 'running').select('id').maybeSingle();
    if (written.error || written.data?.id !== prior.id) throw new Error(UNKNOWN);
    recovered++;
  }
  return recovered;
}
