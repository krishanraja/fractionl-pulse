// Settle a Google Jobs purchase whose answer was lost, without a person and
// without paying twice.
//
// The supplier is asked first, for free, which tasks carry our own tag for the
// day. If all six are there they are adopted. If some or all are missing, and
// the evidence that they were never received is complete, the missing ones are
// bought once more, at most once a day. Anything less certain is recorded as
// unknown and raised by the input watch. Nothing is bought on a guess.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { dataForSeoPost, JOBS_REQUEST, taskIdentifier, TRIAL_DEPTH } from './dataforseo.ts';
import { type Credentials, listRequests, readyJobs, SETTLE_MS, since } from './dataforseo-requests.ts';
import { completeJobs, echoesRequest, JOB_ROLES, type JobReceipt, matchJobs, preparedJobs, separateJobs } from './job-receipt.ts';
import { ACCOUNT_REFUSAL } from './account-refusal.ts';
import { NEVER_RECEIVED, providerError, UNCONFIRMED_PURCHASE } from './provider-error.ts';

const SOURCE = 'prepare-dataforseo-jobs';
const PATH = '/serp/google/jobs/task_post';
// A submission still marked running after this has lost its function.
const ABANDONED_MS = 10 * 60000;

export type Recovery =
  | 'nothing_to_settle' // no receipt, a verified one, or a submission still in progress
  | 'adopted'           // the supplier had all six; their IDs are now in the receipt
  | 'resubmitted'       // proven missing, bought once
  | 'unknown';          // unclear; nothing was bought

interface Row { id: string; status: string; error: string | null; started_at: string; metadata: Record<string, unknown> | null }

interface Search { found: JobReceipt[]; cost: number; absenceProven: boolean }

/** Which of the day's six tagged tasks the supplier holds. Null when it cannot be read, or contradicts our request. */
async function search(date: string, trial: boolean, started: number, reported: unknown, credentials: Credentials): Promise<Search | null> {
  const prefix = trial ? 'pulse-trial' : 'pulse';
  const [requests, ready] = await Promise.all([listRequests('serp', started, credentials), readyJobs(credentials)]);
  if (!requests && !ready) return null;
  const jobs = (requests ?? []).filter(r => r.url.includes(PATH));
  const found: JobReceipt[] = [];
  let cost = 0;
  for (const role of JOB_ROLES) {
    const tag = `${prefix}:${date}:${role.category}`;
    const listed = jobs.filter(r => r.metadata?.tag === tag).sort((a, b) => a.posted - b.posted);
    if (listed.some(r => !echoesRequest(r.metadata!, role, date, trial))) return null;
    const id = listed[0]?.id ?? ready?.find(t => t.tag === tag)?.id;
    if (!id) continue;
    found.push({ id, category: role.category, phrase: role.phrase });
    cost += listed[0]?.cost ?? 0;
  }
  // Absence is a claim about the whole list, so every part of it must hold:
  // both reads arrived, enough time passed, the list shows our tag on an
  // earlier day, no job request is unlabelled, and every ID the supplier gave
  // us at the time belongs to a task we found.
  const nameless = jobs.some(r => since(r, started) && typeof r.metadata?.tag !== 'string');
  const echoes = jobs.some(r => /^pulse:\d{4}-\d\d-\d\d:/.test(String(r.metadata?.tag)) && !String(r.metadata?.tag).startsWith(`pulse:${date}:`));
  const ids = Array.isArray(reported) ? reported.filter(taskIdentifier) : [];
  return {
    found, cost,
    absenceProven: !!requests && !!ready && echoes && !nameless && Date.now() - started >= SETTLE_MS &&
      ids.every(id => found.some(t => t.id === id)),
  };
}

export async function recoverJobs(
  client: SupabaseClient, credentials: Credentials, date: string, options: { resubmit: boolean },
): Promise<Recovery> {
  if (!credentials.login || !credentials.password) return 'nothing_to_settle';
  const { data, error } = await client.from('pipeline_runs').select('id,status,error,metadata,started_at')
    .eq('source', SOURCE).contains('metadata', { target_date: date })
    .order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (error || !data) return 'nothing_to_settle';
  const row = data as Row, metadata = row.metadata ?? {};
  const started = Date.parse(String(metadata.first_submitted_at ?? row.started_at));
  // Every write names the exact state it read, so of two callers one wins.
  const write = async (fields: Record<string, unknown>, from: Pick<Row, 'status' | 'started_at'> = row) => {
    const saved = await client.from('pipeline_runs').update(fields)
      .eq('id', row.id).eq('status', from.status).eq('started_at', from.started_at).select('id').maybeSingle();
    return !saved.error && saved.data?.id === row.id;
  };
  if (!Number.isFinite(started)) return 'unknown';

  if (row.status === 'success') {
    const primary = preparedJobs(metadata, false);
    if (!primary || !['pending', 'unconfirmed'].includes(String(metadata.trial_state)) || metadata.trial_checked_at) return 'nothing_to_settle';
    // The trial batch is a test lane outside the index. Its tasks are adopted
    // when they exist. They are never bought again.
    const result = await search(date, true, started, metadata.trial_reported_ids, credentials);
    if (!result) return 'unknown';
    const whole = completeJobs(result.found) && separateJobs(primary, result.found);
    if (!whole && !result.absenceProven) return 'unknown';
    const saved = await write({ metadata: { ...metadata, trial_checked_at: new Date().toISOString(), ...(whole ? {
      trial_state: 'accepted', trial_request: { ...JOBS_REQUEST, depth: TRIAL_DEPTH }, trial_tasks: result.found,
      trial_reported_cost: result.cost, trial_recovered: 'adopted',
    } : { trial_state: 'unconfirmed' }) } });
    return saved && whole ? 'adopted' : 'unknown';
  }
  if (row.status !== 'error' && !(row.status === 'running' && Date.now() - Date.parse(row.started_at) >= ABANDONED_MS)) return 'nothing_to_settle';

  const accept = (tasks: JobReceipt[], cost: number, recovered: string, extra: Record<string, unknown>) => ({
    completed_at: new Date().toISOString(), status: 'success', error: null, records_inserted: 0,
    metadata: {
      target_date: date, provider: 'dataforseo', submission_state: 'accepted', trial_state: 'not_submitted',
      tasks, request: JOBS_REQUEST, request_count: tasks.length, reported_cost: cost, recovered, ...extra,
    },
  });
  const history = { first_submitted_at: new Date(started).toISOString() };
  const again = Number(metadata.automatic_resubmissions) || 0;
  const unknown = async (from: Pick<Row, 'status' | 'started_at'>, extra: Record<string, unknown> = {}, cause = UNCONFIRMED_PURCHASE) => {
    // An account refusal needs its own remedy, so its reason is kept.
    const reason = row.error && ACCOUNT_REFUSAL.test(row.error) ? row.error : cause;
    await write({
      status: 'error', error: reason, completed_at: new Date().toISOString(),
      metadata: { ...metadata, ...history, submission_state: 'unknown', provider_checked_at: new Date().toISOString(), ...extra },
    }, from);
    return 'unknown' as const;
  };

  const result = await search(date, false, started, metadata.reported_task_ids, credentials);
  if (result && completeJobs(result.found)) {
    return await write(accept(result.found, result.cost, 'adopted', { ...history, ...(again ? { automatic_resubmissions: again } : {}) }))
      ? 'adopted' : 'unknown';
  }
  if (!result?.absenceProven) return unknown(row);
  if (!options.resubmit || again) {
    // Known to be missing, and buying now would come too late or a second time.
    return unknown(row, { provider_tasks_found: result.found.length }, NEVER_RECEIVED);
  }

  const missing = JOB_ROLES.filter(role => !result.found.some(t => t.category === role.category));
  const claimed = { status: 'running', started_at: new Date().toISOString() };
  if (!await write({ ...claimed, completed_at: null, error: null, metadata: {
    ...metadata, ...history, submission_state: 'resubmitting', automatic_resubmissions: 1, adopted_tasks: result.found,
  } })) return 'unknown';
  let reported: string[] = [];
  try {
    const submitted = await dataForSeoPost<Record<string, unknown>>(PATH, missing.map(role => ({
      keyword: role.phrase, location_code: JOBS_REQUEST.location_code, language_code: JOBS_REQUEST.language_code,
      depth: JOBS_REQUEST.depth, tag: `pulse:${date}:${role.category}`,
    })), credentials, { acceptedTaskCodes: [20000, 20100], onTaskIds: ids => { reported = ids; } });
    const tasks = [...result.found, ...matchJobs(submitted, date, false, missing)];
    if (!completeJobs(tasks)) throw new Error('Expected one distinct task ID for each of the six roles');
    const cost = submitted.reduce((sum, task) => sum + (Number(task.cost) || 0), result.cost);
    const saved = await write(accept(tasks, cost, 'resubmitted', { ...history, automatic_resubmissions: 1, resubmitted_roles: missing.map(r => r.category) }), claimed);
    return saved ? 'resubmitted' : 'unknown';
  } catch (cause) {
    console.error('[DataForSEO Jobs Recovery] second submission unconfirmed:', providerError(cause));
    return unknown(claimed, { automatic_resubmissions: 1, adopted_tasks: result.found,
      reported_task_ids: [...(Array.isArray(metadata.reported_task_ids) ? metadata.reported_task_ids : []), ...reported] });
  }
}
