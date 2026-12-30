import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { addDays, EVIDENCE_DAYS, unsupportedVotes } from './fwi-method.ts';
import { signalWindow } from './signal-window.ts';
import { isDueReading } from './reading.ts';
import { comparableDay, publishedReading } from './published.ts';
import { datedMovers } from './movers.ts';
import { interpretationBasis, withRoles, type Evidence } from './interpretation.ts';

export async function explanationEvidence(client: SupabaseClient, day?: string) {
  const { data, error } = await client.from('fwi_scores').select('*').order('date', { ascending: false }).limit(1);
  if (error) throw new Error('Reading unavailable');
  const latest = data?.[0];
  if (!publishedReading(latest) || !isDueReading(latest.date) || (day && day !== latest.date)) return null;
  const cutoff = addDays(latest.date, -30);
  const [prior, register] = await Promise.all([
    client.from('fwi_scores').select('*').eq('date', cutoff).limit(2),
    client.from('movers').select('date,skill,signal_type,change_pct').eq('date', latest.date).order('rank').limit(30),
  ]);
  if (prior.error || register.error || !Array.isArray(prior.data) || prior.data.length > 1) {
    throw new Error('Supporting evidence unavailable');
  }
  const previous = prior.data[0];
  if (prior.data.length && !comparableDay(latest, previous)) return null;
  return withRoles(interpretationBasis(latest, previous ?? null), datedMovers(register.data, latest.date));
}

// Confirm all cited observations before paying for commentary. Only fresh
// votes can be attributed to today. Raw rows stay out of the prompt.
export async function verifySupport(client: SupabaseClient, evidence: Evidence) {
  const votes = evidence.votes.map(([source, pillar, asOf, value, carried]) =>
    ({ source, pillar, asOf, value, carried }));
  const rows = await signalWindow(client, {
    from: addDays(evidence.date, 1 - EVIDENCE_DAYS), through: evidence.date, sources: votes.map(v => v.source),
  });
  return unsupportedVotes(evidence.date, votes, rows).length === 0;
}
