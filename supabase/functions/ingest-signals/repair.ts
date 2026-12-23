import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { freeMeasurements, type FreeInput } from '../_shared/free-inputs.ts';
import { guardPromoted, type PromotedRow } from '../_shared/promoted.ts';
import { verifiedTime } from '../_shared/reading.ts';
import { verifiedDelivery } from '../_shared/source-health.ts';
import { PROMOTED } from '../_shared/trials.ts';

// These two public reads normally run at 05:40. Only missing and unheld
// sources are eligible at 08:00. There is no path to the paid trial batch.
export async function repairFree(client: SupabaseClient, day: string, inputs: FreeInput[]) {
  const errors: Record<string, string> = {};
  const rows: PromotedRow[] = [];
  await Promise.all(inputs.map(async input => {
    try {
      rows.push(...await freeMeasurements(input, [day]));
    } catch {
      errors[input] = 'No complete public reading on the second attempt';
    }
  }));
  try {
    const { keep, held } = await guardPromoted(client, rows, day);
    for (const row of held) errors[String(row.metadata.source)] = 'Held by the anomaly guard';
    return { keep, held, errors };
  } catch {
    for (const row of rows) errors[row.source] = 'Anomaly evidence unavailable';
    return { keep: [], held: [], errors };
  }
}

export interface HealthReceipt {
  source: string;
  status: 'healthy' | 'degraded' | 'failed';
  checked: string;
  count: number;
  refused: boolean;
}

export interface Status {
  source: string;
  status: string;
  last_success?: string;
  last_checked?: string;
}

export const verified = (row: Status, day: string) =>
  ['healthy', 'degraded'].includes(row.status) && verifiedDelivery(row, day);

// A health-only failure is recoverable without touching a provider. A
// multi-row source may have lost some roles. Restore its actual recorded
// status or fail closed. A promoted source is a single guarded observation.
export async function repairHealth(
  client: SupabaseClient, day: string, stored: Set<string>, statuses: Status[],
  receipts: HealthReceipt[], attempted: Set<string>,
): Promise<string[]> {
  const now = new Date().toISOString();
  const updates = [];
  for (const source of stored) {
    if (attempted.has(source) || statuses.some(row => row.source === source && verified(row, day))) continue;
    const receipt = receipts.find(r => r?.source === source);
    const promoted = PROMOTED.includes(source);
    if (!promoted && (!receipt || !['healthy', 'degraded'].includes(receipt.status) ||
        !Number.isInteger(receipt.count) || receipt.count < 0 || (receipt.status === 'healthy') !== (receipt.count === 0) ||
        !verifiedTime(receipt.checked, day))) continue;
    const status = promoted ? 'healthy' : receipt!.status;
    updates.push({
      source, pipeline: 'fwi', last_checked: now, last_success: promoted ? now : receipt!.checked, status,
      error_count: promoted ? 0 : receipt!.count,
      metadata: { reconciled_from: day, last_error: status === 'healthy' ? null :
        receipt?.refused ? 'Provider credentials rejected for one or more roles' : 'Some observations were unavailable or held' },
      updated_at: now,
    });
  }
  if (!updates.length) return [];
  const { error } = await client.from('data_source_health').upsert(updates, { onConflict: 'pipeline,source' });
  if (error) throw new Error('Could not reconcile stored source health');
  return updates.map(row => row.source);
}
