import { calculationReceipt, fraction, type Calculation } from './reading.ts';
import { methodFor } from './fwi-method.ts';
import { TRACKED } from './source-health.ts';

// Both the Vercel parent and service trigger distinguish committed work,
// a duplicate, an active slot and a failed or contradictory response.
export interface IngestResult {
  date?: string;
  success?: boolean;
  ok?: boolean;
  signals_collected?: number;
  degraded?: boolean;
  records_inserted?: number;
  confidence?: number;
  sources_healthy?: number;
  skipped?: boolean;
  resumed?: boolean;
  reason?: string;
  error?: string;
  fwi_result?: Calculation & { error?: string };
}

export const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export function collectionReceipt(result: IngestResult | undefined, day: string, status: number | undefined) {
  if (!result || result.date !== day || result.error ||
      (result.ok !== undefined && result.ok !== true) || (result.success !== undefined && result.success !== true)) return false;
  if (result.skipped === true) {
    const consistent = status === 200 ? result.reason === 'already_collected_today' :
      status === 202 && result.reason === 'collection_in_flight';
    return consistent && (result.resumed === undefined || result.resumed === false) &&
      (result.fwi_result === undefined || calculationReceipt(result.fwi_result, day, methodFor(day).id));
  }
  return status === 200 && (result.skipped === undefined || result.skipped === false) && result.success === true &&
    (result.records_inserted === undefined || count(result.records_inserted)) &&
    (result.resumed === undefined || typeof result.resumed === 'boolean') &&
    (result.degraded === undefined || typeof result.degraded === 'boolean') &&
    count(result.signals_collected) && fraction(result.confidence) &&
    count(result.sources_healthy) && result.sources_healthy <= TRACKED.length &&
    calculationReceipt(result.fwi_result, day, methodFor(day).id);
}
