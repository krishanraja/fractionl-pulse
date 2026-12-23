// The three trial inputs promoted into the composite at the 2026-10-26 seam
// (Ruling, Krish, 2026-10-23): trial_wikipedia, trial_hn_wide, trial_trends.
//
// They keep their trial_* names and 'candidate' rows, so the 60 days of history
// the chain link and the band read stay one series. Being scored, they get what
// every scored input gets: the hold-then-confirm anomaly guard and a health row.
// collect-trials owns trial_wikipedia and trial_hn_wide; ingest-signals owns
// trial_trends, because it is derived from the Trends reading ingest collects.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { flaggedObservation, indexValue } from './reading.ts';
import { signalWindow } from './signal-window.ts';
import { addDays } from './fwi-method.ts';
import { Z_SCORED_MIN_SD, anomalyDecision } from './outlier.ts';
import { PROMOTED, trailingZScore } from './trials.ts';

export interface PromotedRow {
  date: string; source: string; signal_type: 'candidate'; category: string;
  raw_value: number; normalized_value: number; metadata: Record<string, unknown>;
}

// Same rule as ingest-signals applies to its own inputs from the seam: a reading
// more than 3 sd from the source's last eight is held as a guard_held row and
// scored only if the next day confirms it.
export async function guardPromoted(supabase: SupabaseClient, rows: PromotedRow[], today: string): Promise<{ keep: PromotedRow[]; held: PromotedRow[] }> {
  if (rows.some(flaggedObservation)) throw new Error('Cannot promote unmeasured evidence');
  const judged = rows.filter((r) => r.date === today && PROMOTED.includes(r.source));
  if (!judged.length) return { keep: rows, held: [] };
  const hist = await signalWindow(supabase, {
    from: addDays(today, -30), through: addDays(today, -1), sources: [...new Set(judged.map(r => r.source))],
  });
  const history: Record<string, number[]> = {};
  for (const h of hist) {
    if (flaggedObservation(h)) continue;
    if (!indexValue(h.normalized_value)) throw new Error('Invalid anomaly history');
    const key = `${h.source}_${h.category}`;
    if ((history[key] ||= []).length < 8) history[key].push(Number(h.normalized_value));
  }
  const heldData = await signalWindow(supabase, { from: addDays(today, -1), sources: ['guard_held'] });
  const heldYesterday: Record<string, number> = {};
  for (const h of heldData) {
    if (flaggedObservation(h)) continue;
    if (!indexValue(h.normalized_value)) throw new Error('Invalid held reading');
    heldYesterday[String(h.category)] = h.normalized_value;
  }

  const keep: PromotedRow[] = [], held: PromotedRow[] = [];
  for (const r of rows) {
    if (!judged.includes(r)) { keep.push(r); continue; }
    const key = `${r.source}_${r.category}`;
    const d = anomalyDecision(r.normalized_value, history[key] || [], heldYesterday[key] ?? null, Z_SCORED_MIN_SD[r.source]);
    if (d.action === 'hold') {
      console.warn(`[Anomaly Guard] HELD ${key}: ${r.normalized_value} is ${d.z} sd from ${d.mean} (sd ${d.sd})`);
      held.push({ date: today, source: 'guard_held', signal_type: 'candidate', category: key, raw_value: r.raw_value, normalized_value: r.normalized_value,
        metadata: { source: r.source, category: r.category, z: d.z, mean: d.mean, sd: d.sd } });
      continue;
    }
    if (d.action === 'confirm') r.metadata = { ...r.metadata, guard: 'confirmed_level_change', held_yesterday: d.held, z: d.z };
    keep.push(r);
  }
  return { keep, held };
}

// One health row per promoted source this run owns, attributed from what was
// persisted, as ingest-signals does for its own inputs.
export async function writePromotedHealth(supabase: SupabaseClient, owned: string[], persisted: string[], errors: Record<string, string | undefined>, collector = 'collect-trials') {
  const now = new Date().toISOString();
  const rows = owned.map((source) => persisted.includes(source)
    ? { source, pipeline: 'fwi', last_checked: now, last_success: now, status: 'healthy', error_count: 0, metadata: { last_error: null, collector }, updated_at: now }
    : { source, pipeline: 'fwi', last_checked: now, status: 'failed', error_count: 1, metadata: { last_error: errors[source] || 'no reading survived collection or the anomaly guard', collector }, updated_at: now });
  // Healthy and failed upsert separately so a failure keeps the prior last_success.
  let saved = true;
  for (const batch of [rows.filter((r) => r.status === 'healthy'), rows.filter((r) => r.status !== 'healthy')]) {
    if (!batch.length) continue;
    const { error } = await supabase.from('data_source_health').upsert(batch, { onConflict: 'pipeline,source' });
    if (error) { saved = false; console.warn('[Health] Promoted-source health write failed'); }
  }
  return saved;
}

// Both the daily vote and the pre-promotion archive need the complete
// history. Preserve the original preference for the newer raw source if
// both are present on the same day.
export async function trendsHistory(client: SupabaseClient, from: string, through: string) {
  const sources = ['serpapi_trends', 'trial_trends_raw'];
  const rows = await signalWindow(client, { from, through, sources });
  const raw: Record<string, number> = {};
  for (const source of sources) {
    for (const r of rows) {
      if (r.source !== source || flaggedObservation(r) || !Number.isFinite(r.raw_value) || Number(r.raw_value) <= 0) continue;
      raw[r.date] = Number(r.raw_value);
    }
  }
  return raw;
}

// Score against measured readings in the previous 28 calendar days.
export async function trendsRowFor(supabase: SupabaseClient, date: string, rawToday: number): Promise<PromotedRow | null> {
  const raw = await trendsHistory(supabase, addDays(date, -28), addDays(date, -1));
  const trailing = Array.from({ length: 28 }, (_, i) => raw[addDays(date, -(i + 1))]).filter((x) => x !== undefined);
  const score = trailingZScore(rawToday, trailing);
  return score == null ? null : { date, source: 'trial_trends', signal_type: 'candidate', category: 'search_interest_z', raw_value: rawToday, normalized_value: score, metadata: { trailing_days: trailing.length, backfilled: false } };
}

// A delayed 05:40 collection and the 08:00 repair may finish in either
// order. Insert each free measurement or hold once. On a duplicate, read the
// winner and attribute health to that result, never to the losing payload.
export async function persistFree(
  client: SupabaseClient, day: string, owned: string[], observations: PromotedRow[], report: Record<string, string>,
) {
  const inserted: PromotedRow[] = [], measured: string[] = [];
  const belongs = (row: PromotedRow, source: string) =>
    row.source === source || (row.source === 'guard_held' && row.metadata?.source === source);
  for (const source of owned) {
    const incoming = observations.find(row => row.date === day && belongs(row, source));
    if (incoming) {
      const { data, error } = await client.from('signals').upsert([incoming], {
        onConflict: 'date,source,signal_type,category', ignoreDuplicates: true,
      }).select('source');
      if (error && error.code !== '23505') {
        report[source] = 'failed: could not store reading';
        continue;
      }
      if (!error && data?.length === 1) {
        inserted.push(incoming);
        if (incoming.source === source) measured.push(source);
        continue;
      }
    }
    // A hold and a measurement have different row keys. The unique logical
    // input in 029 arbitrates between them even during a concurrent insert.
    const saved = await signalWindow(client, {
      from: day, types: ['candidate'], sources: [source, 'guard_held'], metadata: true,
    }).catch(() => null);
    const matching = saved?.filter(row => belongs(row as PromotedRow, source));
    if (matching?.length !== 1 || flaggedObservation(matching[0]) || !indexValue(matching[0].normalized_value) ||
        !Number.isFinite(matching[0].raw_value)) {
      if (incoming || !report[source]) report[source] = 'failed: cannot confirm stored observation';
      continue;
    }
    if (matching[0].source === source) {
      measured.push(source);
      report[source] = 'kept the first stored observation';
    } else report[source] = 'held by the anomaly guard on the first attempt';
  }
  return { inserted, measured };
}
