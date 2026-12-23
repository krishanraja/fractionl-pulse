import type { FWIData } from './types.ts';
import { citationText } from '../../supabase/functions/_shared/publication.ts';

export function citation(data: FWIData, now = new Date()): string | null {
  const { asOf, today, monthly } = data;
  const last = monthly.dates.length - 1;
  if (monthly.dates[last] !== asOf || monthly.overall[last] !== today.overall) return null;
  return citationText(asOf, today.overall, today.range, monthly.confidence[last], now,
    { estimated: data.archiveSupply === 'simulated_estimate' });
}
