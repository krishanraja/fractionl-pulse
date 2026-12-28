import { type DataForSeoTask, JOBS_REQUEST, parseGoogleJobs, taskIdentifier, TRIAL_DEPTH } from './dataforseo.ts';
import { JOB_ROLES } from './job-search.ts';
export { JOB_ROLES };

export type JobReceipt = { id: string; category: string; phrase: string };

export function completeJobs(tasks: unknown): tasks is JobReceipt[] {
  return Array.isArray(tasks) && tasks.length === JOB_ROLES.length &&
    tasks.every(t => taskIdentifier(t?.id)) &&
    new Set(tasks.map(t => t.id)).size === JOB_ROLES.length &&
    JOB_ROLES.every(role => tasks.some(t => t.category === role.category && t.phrase === role.phrase));
}

// The live index and the trial use the same phrases but different pages
// of results. A supplier may omit optional echoes. It cannot contradict
// the request, and a saved request must include the full measurement.
function matchesRequest(value: unknown, trial: boolean, required: boolean) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  const request = { ...JOBS_REQUEST, depth: trial ? TRIAL_DEPTH : JOBS_REQUEST.depth };
  return Object.entries(request).every(([key, expected]) =>
    (!required && !Object.hasOwn(data, key)) || data[key] === expected ||
    (typeof expected === 'number' && data[key] === String(expected))
  );
}

function matchesReply(task: DataForSeoTask, role: typeof JOB_ROLES[number], date: string, trial: boolean) {
  return task.data === undefined || echoesRequest(task.data, role, date, trial);
}

/** An echo of our request may leave fields out. It may not contradict them. */
export function echoesRequest(data: Record<string, unknown>, role: typeof JOB_ROLES[number], date: string, trial: boolean) {
  const tag = `${trial ? 'pulse-trial' : 'pulse'}:${date}:${role.category}`;
  return matchesRequest(data, trial, false) &&
    (data.tag === undefined || data.tag === tag) &&
    (data.keyword === undefined ||
      (typeof data.keyword === 'string' && data.keyword.toLowerCase() === role.phrase.toLowerCase()));
}

export function separateJobs(primary: JobReceipt[], trial: JobReceipt[]) {
  return trial.every(t => !primary.some(p => p.id === t.id));
}

export function preparedJobs(metadata: Record<string, unknown> | null | undefined, trial: boolean) {
  if (!metadata || !completeJobs(metadata.tasks) ||
      (metadata.submission_state !== undefined && metadata.submission_state !== 'accepted') ||
      (metadata.request_count !== undefined && metadata.request_count !== JOB_ROLES.length)) return null;
  if (trial) {
    if (!completeJobs(metadata.trial_tasks) || !separateJobs(metadata.tasks, metadata.trial_tasks) ||
        !matchesRequest(metadata.trial_request, true, true) || metadata.trial_state !== 'accepted') return null;
    return metadata.trial_tasks;
  }
  // Earlier production batches predate request receipts and used the
  // original depth-ten US request. Never infer over a damaged receipt.
  if (Object.hasOwn(metadata, 'request') && !matchesRequest(metadata.request, false, true)) return null;
  return metadata.tasks;
}

export function jobResults(
  tasks: DataForSeoTask<Record<string, unknown>>[], receipt: JobReceipt, date: string, trial: boolean,
) {
  if (tasks.length !== 1 || tasks[0]?.id !== receipt.id || !matchesReply(tasks[0], receipt, date, trial)) {
    throw new Error('Google Jobs result does not match its prepared request');
  }
  const items = parseGoogleJobs(tasks[0]);
  if (items.length > (trial ? TRIAL_DEPTH : JOBS_REQUEST.depth)) {
    throw new Error('Google Jobs returned more items than the requested depth');
  }
  return items;
}

// Match the echo of our own request, never the order in which a vendor
// returned results. Retain the IDs separately if the batch needs reconciliation.
export function matchJobs(tasks: DataForSeoTask[], date: string, trial: boolean, roles = JOB_ROLES): JobReceipt[] {
  const prefix = trial ? 'pulse-trial' : 'pulse';
  const receipts = tasks.map(task => {
    const role = roles.find(r => task.data?.tag === `${prefix}:${date}:${r.category}`);
    if (!role || !task.id || !matchesReply(task, role, date, trial)) {
      throw new Error('Unmatched job response. Reconcile the submission IDs.');
    }
    return { id: task.id, ...role };
  });
  if (roles === JOB_ROLES ? !completeJobs(receipts) : receipts.length !== roles.length) throw new Error('Expected one distinct task ID for each of the six roles');
  return receipts;
}
