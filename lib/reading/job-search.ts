// Both the provider and the readers use the same search limits. Ingest
// first verifies that the recorded request matches this shape. A legacy
// public receipt without a shape used the original US depth of ten.
export const JOBS_REQUEST = { depth: 10, location_code: 2840, language_code: 'en', geography: 'US' } as const;
export const TRIAL_DEPTH = 100;

export const JOB_ROLES = [
  { phrase: 'fractional CFO', category: 'cfo' },
  { phrase: 'fractional CMO', category: 'cmo' },
  { phrase: 'fractional CTO', category: 'cto' },
  { phrase: 'fractional COO', category: 'coo' },
  { phrase: 'fractional CRO', category: 'cro' },
  { phrase: 'interim CEO', category: 'ceo' },
];

// One first page per search. The separate depth-100 trial cannot
// supply an observation in the public index. At the limit is valid,
// although the returned page cannot tell us the total number of jobs.
export function validJobCount(category: string, count: unknown, trial = false) {
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return false;
  if (category === 'aggregate') return !trial && count <= JOB_ROLES.length * JOBS_REQUEST.depth;
  return JOB_ROLES.some(role => role.category === category) && count <= (trial ? TRIAL_DEPTH : JOBS_REQUEST.depth);
}
