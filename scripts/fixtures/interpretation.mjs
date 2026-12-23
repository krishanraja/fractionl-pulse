// Synthetic text for the 49-point, 93%-coverage reading. No provider
// request. Keep this file out of the application bundle.
import { reading } from './reading.mjs';
import { datedMovers } from '../../supabase/functions/_shared/movers.ts';
import { interpretationBasis, withRoles } from '../../supabase/functions/_shared/interpretation.ts';

export const register = [
  {date:'2026-12-22', skill:'Fractional CFO', signal_type:'demand',change_pct:18,
    note:'Adzuna role score above the daily mean.'},
  {date:'2026-12-22', skill:'Interim CEO', signal_type:'demand',change_pct:-12,
    note:'Adzuna role score below the daily mean.'},
];
const statements = [
  ['summary','A one-point move leaves the index stable',
    'The index reads 49, up from 48 on 22 November. That small move sits inside the current band of 44 to 54.', ['2026-12-22']],
  ['opportunity','Check finance searches first',
    'The CFO score sits 18% above the daily role average on Adzuna. Compare that with the number of new finance searches in your own pipeline.', ['adzuna']],
  ['trend','Watch how the two job sources compare',
    'Adzuna reads 55 and Google Jobs reads 41. One day of disagreement gives little reason to assume a change in hiring.', ['adzuna','serpapi_jobs']],
  ['recommendation','Check availability before promising a start date',
    'The availability score of 67 combines profile estimates with official series. Ask shortlisted executives about their capacity before committing to a date.', ['serpapi_linkedin','bls_incorporated','census_bfs_pbs']],
];

export function commentary() {
  const current = reading();
  const prior = reading('2026-11-22', {shift:-1});
  return {
    context: withRoles(interpretationBasis(current, prior), datedMovers(register, current.date)),
    insights_json: statements.map(([type,title,body,relatedSignals])=>({
      type, title, body, relatedSignals:[...relatedSignals], confidence:current.confidence,
    })),
    generated_at:'2026-12-22T06:20:00Z',
    valid_until:'2026-12-22T18:20:00Z',
  };
}
