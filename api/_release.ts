// Bound the Vercel monitor to the published contract. Tests compare these
// identifiers with the Deno calculation and ingestion source registry.
export const EXPECTED_METHOD = 'fwi-v2-2026-10-26';
export const SCORED_INPUTS = [
  'adzuna', 'serpapi_jobs', 'sec_edgar', 'serpapi_linkedin', 'census_bfs_pbs', 'bls_incorporated',
  'newsapi', 'trial_hn_wide', 'trial_wikipedia', 'trial_trends',
];
export const WEIGHTED_INPUTS = [...SCORED_INPUTS, 'bls', 'fred', 'census_acs', 'openalex'];
