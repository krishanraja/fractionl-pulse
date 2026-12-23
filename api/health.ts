import type { VercelRequest, VercelResponse } from './_types.js';
import { loadConfig } from './_config.js';
import { calendarDay, isDueReading, publicationDay } from '../supabase/functions/_shared/reading.js';
import { publishedReading, type PublishedRow } from '../supabase/functions/_shared/published.js';
import { sourceChecks, type SourceCheck } from '../supabase/functions/_shared/source-health.js';
import { readRuns, scheduledIssues } from './_runs.js';

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  const now = new Date();
  const due = publicationDay(now);
  const config = loadConfig();
  if (!config.ok) {
    return res.status(503).json({ status: 'misconfigured', issues: [config.message], missing: config.missing, checked_at: now.toISOString() });
  }
  const headers = { Authorization: `Bearer ${config.serviceKey}`, apikey: config.serviceKey };
  const read = async <T>(path: string): Promise<T[] | null> => {
    try {
      const response = await fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
        headers, cache: 'no-store', signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return null;
      const rows = await response.json();
      return Array.isArray(rows) ? rows : null;
    } catch { return null; }
  };
  const [scores, runs, health] = await Promise.all([
    read<PublishedRow>('fwi_scores?select=date,overall_score,demand_score,supply_score,momentum_score,weights,confidence,metadata&order=date.desc&limit=2'),
    readRuns(config.supabaseUrl, headers, due),
    read<SourceCheck>('data_source_health?select=source,status,last_checked,last_success&pipeline=eq.fwi'),
  ]);
  const issues: string[] = [];
  const latest = scores?.[0];
  const valid = publishedReading(latest, now) && isDueReading(latest.date, now);
  if (!valid) issues.push(`No verifiable reading for the day due ${due}`);
  const dueRows = scores?.filter(row => row?.date === due) ?? [];
  // Today's early publication must not conceal a missing previous UTC day.
  if (valid && (dueRows.length !== 1 || (latest.date !== due && !publishedReading(dueRows[0], now)))) {
    issues.push(`Missing, conflicting or unverified publication due ${due}`);
  }
  const day = valid ? latest.date : due;
  issues.push(...scheduledIssues(runs, day, now));
  // A newer score before cutoff cannot settle yesterday's parent,
  // commentary or alert. Check both dates against the same receipt page.
  if (day !== due && runs) {
    issues.push(...scheduledIssues(runs, due, now, true).map(issue => `${due}: ${issue}`));
  }

  const missing = sourceChecks(health ?? [], day, now)
    .filter(row => row.status !== 'healthy').map(row => row.source);
  if (missing.length) issues.push(`Missing, late or degraded sources (${missing.length}): ${missing.join(', ')}`);
  const healthy = issues.length === 0;
  return res.status(healthy ? 200 : 503).json({
    status: healthy ? 'healthy' : 'degraded', issues, due, checked_at: now.toISOString(),
    as_of: calendarDay(latest?.date) ? latest?.date : null,
  });
}
