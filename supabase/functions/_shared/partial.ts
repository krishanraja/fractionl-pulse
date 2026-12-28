import { JOB_ROLES } from './job-search.ts';

// The searches each input makes in a day. An input still counts when some of
// them fail, so the receipt has to say how many it rests on. This describes the
// stored evidence. It changes no reading, weight or score.
const SEARCHES: Record<string, readonly string[]> = {
  adzuna: JOB_ROLES.map(role => role.category),
  serpapi_jobs: JOB_ROLES.map(role => role.category),
  serpapi_linkedin: ['cfo', 'cmo', 'cto', 'coo'],
};

export interface Partial { measured: number; expected: number; missing: string[] }

/** Inputs measured on some of their searches only. An input with none is missing, not partial. */
export function partialInputs(
  rows: Array<{ source: string; category?: string | null }>, trends?: Record<string, unknown>,
): Record<string, Partial> {
  const out: Record<string, Partial> = {};
  for (const [source, expected] of Object.entries(SEARCHES)) {
    const stored = new Set(rows.filter(r => r.source === source).map(r => r.category));
    const missing = expected.filter(category => !stored.has(category));
    if (missing.length && missing.length < expected.length) {
      out[source] = { measured: expected.length - missing.length, expected: expected.length, missing };
    }
  }
  const terms = trends?.terms, averages = trends?.term_averages;
  if (Array.isArray(terms) && Array.isArray(averages)) {
    const missing = terms.filter((_, i) => averages[i] == null).map(String);
    if (missing.length && missing.length < terms.length) {
      out.trial_trends = { measured: terms.length - missing.length, expected: terms.length, missing };
    }
  }
  return out;
}
