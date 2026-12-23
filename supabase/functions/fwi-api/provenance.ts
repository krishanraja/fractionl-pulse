import type { ArchiveRow } from '../_shared/published.ts';
import { METHOD_V2_EFFECTIVE } from '../_shared/fwi-method.ts';
import { fraction, indexValue, instant } from '../_shared/reading.ts';

type Details = NonNullable<ArchiveRow['metadata']>;

// Project only the named fields of a verified reading. New diagnostic
// fields on the stored method or its link window must stay internal.
export function publicMethod(method: Details['method']) {
  if (!method) return null;
  const { id, effective, link_offset, computed_at, link_window: { first, last, n } } = method;
  return {
    id, effective, link_offset, link_window: { first, last, n },
    computed_at: instant(computed_at) === null ? undefined : computed_at,
  };
}

const count = (n?: number) => n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
const level = (n?: number) => indexValue(n) ? n : undefined;

// Preserve the known June restatements and their original levels. A later
// correction can extend this list deliberately, without exposing arbitrary
// free text, internal notes or an entire nested weights object.
export function publicQuality(row: ArchiveRow) {
  const q = row.metadata?.data_quality;
  if (!q) return null;
  const original = q.original_weights;
  const historical = row.date < METHOD_V2_EFFECTIVE;
  const cleanup = 'placeholder_nulled_2026-06-02';
  const simulation = 'simulated_supply_backfill_2026_06_05';
  return {
    supply: q.supply,
    culture: q.culture,
    carried_votes: historical ? undefined : q.carried_votes,
    demand_signal_count: count(q.demand_signal_count),
    supply_signal_count: count(q.supply_signal_count),
    culture_signal_count: count(q.culture_signal_count),
    ...(historical ? {
      cleanup: q.cleanup === cleanup ? cleanup : undefined,
      culture_cleanup: q.culture_cleanup === cleanup ? cleanup : undefined,
      supply_simulation_tag: q.supply_simulation_tag === simulation ? simulation : undefined,
      original_weights: original && fraction(original.demand) && fraction(original.supply) && fraction(original.culture)
        ? { demand: original.demand, supply: original.supply, culture: original.culture } : undefined,
      original_supply_score: level(q.original_supply_score),
      original_overall_score: level(q.original_overall_score),
      original_momentum_score: level(q.original_momentum_score),
      overall_before_culture_cleanup: level(q.overall_before_culture_cleanup),
    } : {}),
  };
}
