// Synthetic, structurally complete score rows shared by the API and UI tests.
// Never write these observations to a data store.
import {
  addDays, band, compositeFromVotes, coverageFor, METHOD_V2_EFFECTIVE, METHOD_V2_ID, V2_SOURCES,
} from '../../supabase/functions/_shared/fwi-method.ts';

export function reading(date = '2026-12-22', options = {}) {
  const { shift = 0, constant, withoutSupply = false, offset = -9.5, carry = 'trial_trends' } = options;
  const values = [55, 41, 87, 99, 64, 38, 64, 40, 44, 52];
  const votes = Object.entries(V2_SOURCES).map(([source, pillar], i) => ({
    source, pillar,
    value: constant ?? values[i] + (pillar === 'demand' ? 2 * shift : 0),
    carried: source === carry, asOf: source === carry ? addDays(date, -2) : date,
  })).filter(v => !withoutSupply || v.pillar !== 'supply');
  const { weights, raw, pillars } = compositeFromVotes(votes);
  const sources = [...votes.filter(v => !v.carried).map(v => v.source), 'fred', 'bls', 'openalex', 'census_acs'];
  return {
    date, overall_score: Math.round(raw + offset),
    demand_score: Math.round(pillars.demand), momentum_score: Math.round(pillars.culture),
    supply_score: pillars.supply === null ? null : Math.round(pillars.supply),
    confidence: coverageFor(sources), weights,
    metadata: {
      method: {
        id: METHOD_V2_ID, effective: METHOD_V2_EFFECTIVE, link_offset: offset,
        link_window: { n: 28, first: '2026-09-28', last: '2026-10-25' },
      },
      band: band(votes, offset, date), sources,
      votes: votes.map(({ asOf, ...v }) => ({ ...v, as_of: asOf })),
      data_quality: { carried_votes: votes.filter(v => v.carried).map(v => v.source) },
    },
  };
}
