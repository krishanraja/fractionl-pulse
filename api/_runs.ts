import { instant, publicationDay } from '../supabase/functions/_shared/reading.js';

interface Incident {
  severity?: string;
  subject?: string;
  incident_id?: string;
}
interface Run {
  source: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  error?: string | null;
  metadata?: Incident & {
    date?: string; target_date?: string; cycle_id?: string;
    caller?: string; collection_slot?: string; forced?: boolean;
    insights_attempts?: number; insights_generated?: boolean;
    alert_expected?: Incident; ok?: boolean; message_id?: string; from?: string;
  };
}

// An earlier failure must not fall off the end of a truncated page. Bound
// this private read to the release window and insist on a complete response.
export async function readRuns(base: string, headers: Record<string, string>, since: string): Promise<Run[] | null> {
  const query = 'select=source,status,started_at,completed_at,error,metadata' +
    '&source=in.(daily-cron,ingest-signals,daily-interpretation,pipeline-alert)&status=neq.skipped' +
    `&started_at=gte.${since}T00:00:00Z&order=started_at.desc,id.desc&limit=100`;
  try {
    const response = await fetch(`${base}/rest/v1/pipeline_runs?${query}`, {
      headers: { ...headers, Prefer: 'count=exact' }, cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length > 100 || rows.some(r => !r || typeof r !== 'object')) return null;
    const range = rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0';
    return response.headers.get('content-range') === range ? rows : null;
  } catch { return null; }
}

const text = (value?: string) => typeof value === 'string' && value.trim().length > 0;
const identified = (a: Incident) => (a.severity === 'critical' || a.severity === 'warning') &&
  text(a.subject) && (a.incident_id === undefined || text(a.incident_id));
const sameIncident = (a?: Incident, b?: Incident) => !!a && !!b && identified(a) &&
  a.severity === b.severity && a.subject === b.subject && a.incident_id === b.incident_id;
const interpretation = (r: Run) => r.source === 'daily-interpretation' ||
  (r.source === 'daily-cron' && r.metadata?.insights_generated === true);

// The two clocks belong to different services. Allow five seconds of skew
// at the network boundary. Older parent rows were created at log-write time
// and cannot establish when work began. They still have to finish after a
// legacy primary. An unrelated repair cannot masquerade as that primary.
const SKEW_MS = 5000;
function confirmsPrimary(parent: Run, collections: Run[]) {
  const id = parent.metadata?.cycle_id;
  if (id !== undefined && !text(id)) return false;
  const start = Date.parse(parent.started_at), end = Date.parse(parent.completed_at!);
  const loggedAfterwards = id === undefined && end - start <= SKEW_MS;
  const candidates = collections.filter(row =>
    (row.metadata?.collection_slot === undefined || row.metadata.collection_slot === 'primary') &&
    row.metadata?.caller !== 'pg_cron_backstop' && row.metadata?.forced !== true &&
    row.metadata?.cycle_id === id &&
    (id === undefined || row.metadata?.caller === undefined || row.metadata.caller === 'vercel_daily') &&
    (loggedAfterwards || Date.parse(row.started_at) >= start - SKEW_MS) &&
    Date.parse(row.completed_at!) <= end + SKEW_MS);
  return candidates.length === 1;
}

// A new collection cannot establish that commentary ran or that a particular
// notification was accepted. Resolve a failure only with later stage evidence.
export function scheduledIssues(runs: Run[] | null, day: string, now: Date, due = day <= publicationDay(now)): string[] {
  if (!runs) return ['Scheduled receipts unavailable or incomplete'];
  const issues: string[] = [];
  const start = Date.parse(day), end = Math.min(start + 86400000 - 1, now.getTime());
  const onDay = (at: number | null) => at !== null && at >= start && at <= end;
  const target = (r: Run) => r.source === 'daily-cron' || r.source === 'pipeline-alert' ?
    r.metadata?.date : r.metadata?.target_date;
  const relevant = runs.filter(r => {
    const stamp = instant(r.started_at);
    return r.status !== 'skipped' && (target(r) === day || onDay(stamp) || stamp === null);
  });
  const terminal = (r: Run) => target(r) === day && onDay(instant(r.started_at)) && onDay(instant(r.completed_at)) &&
    Date.parse(r.completed_at!) >= Date.parse(r.started_at) && (r.status === 'error' || (r.status === 'success' && !r.error));
  const jobs = relevant.filter(r => ['daily-cron', 'ingest-signals', 'daily-interpretation'].includes(r.source));
  const completed = jobs.filter(terminal);
  const successful = completed.filter(r => r.status === 'success');
  const collections = successful.filter(r => r.source === 'ingest-signals');
  if (!collections.length) issues.push('No verified collection receipt for the reading');
  if (successful.some(parent => parent.source === 'daily-cron' && !confirmsPrimary(parent, collections))) {
    issues.push('Daily parent and collection receipts disagree');
  }
  if (due && !completed.some(r => r.source === 'daily-cron')) issues.push('Missing daily parent receipt');
  if (due && !successful.some(interpretation)) issues.push('No verified commentary receipt for the reading');

  const unresolved = jobs.some(r => {
    if (r.status === 'running') return target(r) !== day || !onDay(instant(r.started_at)) ||
      r.completed_at != null || now.getTime() - Date.parse(r.started_at) > 600000;
    if (!terminal(r)) return true;
    if (r.status === 'success') return false;
    const insightFailure = r.source === 'daily-interpretation' ||
      (r.source === 'daily-cron' && (r.metadata?.insights_attempts ?? 0) > 0 && r.metadata?.insights_generated !== true);
    return !successful.some(later => Date.parse(later.started_at) > Date.parse(r.completed_at!) &&
      (insightFailure ? interpretation(later) : later.source === 'ingest-signals'));
  });
  if (unresolved) issues.push('A scheduled run failed or did not finish');

  const alerts = relevant.filter(r => r.source === 'pipeline-alert');
  const accepted = alerts.filter(r => terminal(r) && r.status === 'success' && r.metadata?.ok === true &&
    text(r.metadata.message_id) && text(r.metadata.from) && identified(r.metadata));
  const unconfirmed = alerts.some(r => !terminal(r) || (!accepted.includes(r) && !accepted.some(next =>
    sameIncident(r.metadata, next.metadata) && Date.parse(next.started_at) > Date.parse(r.completed_at!))));
  const missing = completed.some(r => r.metadata?.alert_expected && !accepted.some(next =>
    sameIncident(r.metadata?.alert_expected, next.metadata) && Date.parse(next.started_at) >= Date.parse(r.completed_at!)));
  if (unconfirmed || missing) issues.push('Alert delivery was unconfirmed');
  return issues;
}
