import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { signalWindow } from '../_shared/signal-window.ts';
import { BACKSTOP_CALLER, mayWriteScore, missingInputs, scoredSource } from '../_shared/backstop.ts';
import { METHOD_V2_EFFECTIVE, methodFor, V2_SOURCES } from '../_shared/fwi-method.ts';
import { FREE_PROMOTED, type FreeInput } from '../_shared/free-inputs.ts';
import type { HealthReceipt } from './repair.ts';
import { samePublication, storedResult } from '../_shared/calculation.ts';
import { calculationReceipt, flaggedObservation, fraction, indexValue, verifiedTime } from '../_shared/reading.ts';

interface Run {
  id: string;
  status: 'success' | 'error' | 'running';
  started_at: string;
  completed_at: string | null;
  records_inserted: number;
  metadata: {
    target_date?: string; caller?: string; collection_slot?: string; forced?: boolean; pending_health?: HealthReceipt[];
    cycle_id?: string; signals_collected?: number; healthy_sources?: number; confidence?: number;
    degraded?: boolean; fwi_result?: { kept?: boolean };
  };
}
export interface Claim {
  id: string;
  metadata: Record<string, unknown>;
  repair: string[] | null;
  existing: string[];
  rescoreRaw: number | null;
  free: FreeInput[];
  health: HealthReceipt[];
}
interface Reply { code: number; body: Record<string, unknown> }

export function messageOf(error: unknown): string {
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Collection failed';
  // URLs may contain provider keys. Never copy query strings to a receipt.
  return message.replace(/(https?:\/\/[^\s?]+)\?[^\s]*/gi, '$1').slice(0, 320);
}

const failure = (error: string, day: string, code = 503): Reply => ({
  code, body: { success: false, retry_suppressed: true, error, date: day },
});

async function skip(client: SupabaseClient, day: string, caller: string, prior: Run, cycle?: string, claim?: Claim): Promise<Reply> {
  const active = prior.status === 'running';
  const reason = active ? 'collection_in_flight' : 'already_collected_today';
  if (!active && day >= METHOD_V2_EFFECTIVE) {
    const { data, error } = await client.from('fwi_scores').select('*').eq('date', day).maybeSingle();
    if (error || !data) return failure('Collection finished without a verifiable publication', day);
    try {
      // Only the original invocation can resume after losing its initial
      // reply. A new scheduler call gets the ordinary skip below.
      const m = prior.metadata;
      const resume = cycle && cycle === m.cycle_id && caller === m.caller && !claim;
      const stored = storedResult(data, day, resume ? m.fwi_result?.kept === true : true);
      if (resume) {
        if (prior.status !== 'success' || !verifiedTime(prior.started_at, day) ||
            !verifiedTime(prior.completed_at, day) || Date.parse(prior.completed_at!) < Date.parse(prior.started_at) ||
            !fraction(m.confidence) || !samePublication(m.fwi_result, stored)) {
          return failure('Original collection no longer matches the reading', day);
        }
        return { code: 200, body: {
          success: true, resumed: true, date: day, signals_collected: m.signals_collected,
          records_inserted: prior.records_inserted, sources_healthy: m.healthy_sources,
          confidence: m.confidence, degraded: m.degraded, fwi_result: stored,
        } };
      }
    } catch { return failure('Stored publication failed validation', day); }
  }
  const now = new Date().toISOString();
  const fields = {
    completed_at: now, status: 'skipped', records_inserted: 0,
    metadata: { ...claim?.metadata, target_date: day, caller, reason, superseded_by: prior.id },
  };
  const saved = claim
    ? await client.from('pipeline_runs').update(fields).eq('id', claim.id).eq('status', 'running').select('id').single()
    : await client.from('pipeline_runs').insert({ source: 'ingest-signals', started_at: now, ...fields });
  if (saved.error || (claim && saved.data?.id !== claim.id)) return failure('Could not confirm skip receipt', day);
  return { code: active ? 202 : 200, body: {
    ok: true, skipped: true, reason, date: day, prior_run_at: prior.started_at, caller,
  } };
}

// Claim one of two existing scheduled attempts. The read decides *which*
// work is outstanding. Migration 029 decides which concurrent caller wins.
export async function claimCollection(client: SupabaseClient, day: string, caller: string, force: boolean, cycleId?: string): Promise<Claim | Reply> {
  const cycle = !force && caller === 'vercel_daily' && cycleId &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(cycleId) ? cycleId : undefined;
  const backstop = caller === BACKSTOP_CALLER;
  const slot = backstop ? 'backstop' : 'primary';
  const history = () => client.from('pipeline_runs')
    .select('id,started_at,completed_at,status,records_inserted,metadata')
    .eq('source', 'ingest-signals').contains('metadata', { target_date: day })
    .in('status', ['success', 'running', 'error']).order('started_at', { ascending: false }).limit(20);
  const sameSlot = (r: Run) => !backstop || r.metadata?.collection_slot === 'backstop' || r.metadata?.caller === BACKSTOP_CALLER;
  if (!force) {
    const { data, error } = await history();
    if (error || !Array.isArray(data)) return failure('Cannot verify collection history', day);
    const prior = data as Run[];
    for (const run of prior.filter(r => r.status === 'running')) {
      if (!Number.isFinite(Date.parse(run.started_at))) return failure('Unknown collection start time', day);
      if (Date.now() - Date.parse(run.started_at) < 600000) return skip(client, day, caller, run);
      const { data: expired, error: expireError } = await client.from('pipeline_runs')
        .update({ status: 'error', completed_at: new Date().toISOString(), error: 'Unfinished collection exceeded ten minutes' })
        .eq('id', run.id).eq('status', 'running').eq('started_at', run.started_at).select('id').maybeSingle();
      if (expireError || !expired?.id) return failure('Cannot settle abandoned collection', day);
      run.status = 'error';
    }
    const previous = prior.find(sameSlot);
    if (previous) {
      if (previous.status !== 'success') return failure('Collection previously failed. Reconcile its receipt.', day, 409);
      return skip(client, day, caller, previous, cycle);
    }
    if (prior.length && day >= METHOD_V2_EFFECTIVE) {
      // Do not burn the only repair slot on an already unavailable store.
      try { await signalWindow(client, { from: day }); }
      catch { return failure('Cannot verify stored observations', day); }
    } else if (prior.some(r => r.status === 'success')) {
      return skip(client, day, caller, prior.find(r => r.status === 'success')!);
    }
  }
  const metadata = {
    target_date: day, caller, forced: force, ...(cycle ? { cycle_id: cycle } : {}), ...(force ? {} : { collection_slot: slot }),
  };
  const { data, error } = await client.from('pipeline_runs').insert({
    source: 'ingest-signals', started_at: new Date().toISOString(), status: 'running', metadata,
  }).select('id').single();
  if (error?.code === '23505') return failure('Another request claimed this collection', day, 409);
  if (error || !data?.id) return failure('Cannot confirm the collection claim', day);
  const claim: Claim = { id: data.id, metadata, repair: null, existing: [], rescoreRaw: null, free: [], health: [] };
  if (force) return claim;

  // The other schedule can finish after our first read but before INSERT.
  // Read its terminal state and outstanding work under the active slot.
  const stop = async (reason: string) => {
    await finishCollection(client, claim, 0, null, { failed_stage: 'claim' }, reason);
    return failure(reason, day);
  };
  const locked = await history();
  if (locked.error || !Array.isArray(locked.data) || !locked.data.some(r => r.id === claim.id && r.status === 'running')) {
    return stop('Cannot confirm the active collection');
  }
  const prior = (locked.data as Run[]).filter(r => r.id !== claim.id);
  if (prior.some(r => r.status === 'running')) return stop('Other collection in progress');
  const previous = prior.find(sameSlot) ?? (day < METHOD_V2_EFFECTIVE ? prior.find(r => r.status === 'success') : undefined);
  if (previous) {
    if (previous.status !== 'success') return stop('Other collection failed. Reconcile its receipt.');
    const reply = await skip(client, day, caller, previous, cycle, claim);
    return reply.code === 200 ? reply : stop('Cannot confirm completed collection');
  }
  if (day < METHOD_V2_EFFECTIVE) return claim;
  const rows = await signalWindow(client, { from: day, metadata: true }).catch(() => null);
  if (!rows) return stop('Cannot verify stored observations');
  // A flagged stored row is an evidence conflict, not a missing request.
  // Stop before any repair could overwrite the row or incur another call.
  if (rows.some(row => flaggedObservation(row) && (row.source === 'trial_trends_raw' ||
      row.source === 'guard_held' || Object.hasOwn(V2_SOURCES, row.source)))) {
    return stop('Unmeasured input found in the live collection. Review the source before retrying.');
  }
  // A manual or interrupted writer may have left measured evidence without
  // a matching scheduled receipt. A fresh claim cannot replace that work.
  claim.existing = [...new Set(rows.map(r =>
    scoredSource(r.source === 'guard_held' ? String(r.metadata?.source ?? '') : r.source)))];
  if (backstop) claim.free = FREE_PROMOTED.filter(source => !rows.some(row => row.source === source ||
    (row.source === 'guard_held' && row.metadata?.source === source)));
  if (claim.free.length) claim.metadata.free_repair = claim.free;
  if (prior.length) {
    const pending = prior[0].metadata?.pending_health;
    if (Array.isArray(pending)) claim.health = pending;
    claim.repair = missingInputs(rows);
    claim.metadata.repair = claim.repair;
  }
  const held = rows.some(r => r.source === 'guard_held' && r.metadata?.source === 'trial_trends');
  const raw = rows.find(r => r.source === 'trial_trends_raw');
  if (!held && !rows.some(r => r.source === 'trial_trends') && indexValue(raw?.raw_value) && raw.raw_value > 0) {
    claim.rescoreRaw = raw.raw_value;
    claim.metadata.rescore_trends = true;
  }
  return claim;
}

export async function finishCollection(client: SupabaseClient, claim: Claim, records: number, confidence: number | null, details: Record<string, unknown>, problem: string | null) {
  const { data, error } = await client.from('pipeline_runs').update({
    status: problem ? 'error' : 'success', error: problem, records_inserted: records, confidence,
    completed_at: new Date().toISOString(), metadata: { ...claim.metadata, ...details },
  }).eq('id', claim.id).eq('status', 'running').select('id').maybeSingle();
  return !error && data?.id === claim.id;
}

export async function writeScore(client: SupabaseClient, day: string, force: boolean, earlierRunFinished: boolean, url: string, auth: string) {
  const { data: saved, error } = await client.from('fwi_scores').select('*').eq('date', day).maybeSingle();
  if (error) throw new Error('Cannot verify the stored score');
  if (!mayWriteScore({ force, scored: !!saved, earlierRunFinished })) {
    if (day >= METHOD_V2_EFFECTIVE) return storedResult(saved!, day, true);
    if (!indexValue(saved?.overall_score)) throw new Error('Invalid historical score');
    return { kept: true, overall_score: saved!.overall_score, date: day };
  }

  let message = 'Calculation unavailable';
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 1500));
    let res: Response;
    try {
      res = await fetch(`${url}/functions/v1/calculate-fwi?date=${day}${force ? '&force=true' : ''}`, {
        headers: { Authorization: auth }, signal: AbortSignal.timeout(12000),
      });
    } catch {
      // Only an ordinary first-write-wins calculation can be replayed safely.
      if (force || day < METHOD_V2_EFFECTIVE) break;
      continue;
    }
    if (!res.ok) {
      message = `Calculator returned HTTP ${res.status}`;
      await res.body?.cancel();
      if (force || day < METHOD_V2_EFFECTIVE || (res.status < 500 && res.status !== 429)) break;
      continue;
    }
    const body = await res.json().catch(() => null);
    if (day >= METHOD_V2_EFFECTIVE ? !calculationReceipt(body, day, methodFor(day).id) :
        body?.date !== day || !indexValue(body?.overall_score) || body?.error) {
      throw new Error('Invalid calculation receipt');
    }
    if (day < METHOD_V2_EFFECTIVE) return body;
    const readback = await client.from('fwi_scores').select('*').eq('date', day).maybeSingle();
    if (readback.error || !readback.data) throw new Error('Cannot verify the published score');
    const confirmed = storedResult(readback.data, day, body.kept === true);
    if (!samePublication(body, confirmed)) throw new Error('Calculation does not match the stored publication');
    return confirmed;
  }
  throw new Error(message);
}
