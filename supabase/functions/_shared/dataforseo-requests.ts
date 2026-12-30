// What DataForSEO itself says it received from us.
//
// A paid POST can lose its answer: a timeout, a dropped connection, a save that
// failed. Whether it was bought is then a question for the supplier, never a
// guess. Two reads answer it, and neither is charged
// (https://docs.dataforseo.com/v3/serp/id_list/,
// https://docs.dataforseo.com/v3/keywords_data/id_list/ and
// https://docs.dataforseo.com/v3/serp/google/jobs/tasks_ready/, read 2026-12-28):
//   id_list      every request of the account in a time window, live ones and
//                unfinished ones included, with the parameters we posted
//   tasks_ready  finished tasks nobody has collected yet, with our own tag
import { dataForSeoGet, dataForSeoPost, taskIdentifier } from './dataforseo.ts';

export interface Credentials { login: string; password: string }
export interface ProviderRequest {
  id: string;
  url: string;
  posted: number;
  cost: number;
  metadata: Record<string, unknown> | null;
}
export type RequestState = 'sent' | 'absent' | 'unknown';

const MINUTE = 60000;
// These reads are free and only run after an answer was lost. At 10 seconds the
// 08:00 check of 2026-12-30 gave up too, and left the day's receipts open.
const PAGE = 1000, PAGES = 5, READ_MS = 25000;
// The supplier's clock and ours can differ a little.
const CLOCK_MS = 2 * MINUTE;
// A slow request can still be on its way. Nothing is called absent before this.
export const SETTLE_MS = 15 * MINUTE;
// Far enough back to include yesterday's requests of the same kind.
const LOOK_BACK_MS = 36 * 60 * MINUTE;

const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' +00:00';
const instantOf = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \+00:00$/.test(value)
    ? Date.parse(value.replace(' ', 'T').replace(' ', '')) : NaN;

/** Our requests since shortly before `started`, or null when the list cannot be trusted as whole. */
export async function listRequests(
  family: 'serp' | 'keywords_data', started: number, credentials: Credentials,
): Promise<ProviderRequest[] | null> {
  const found = new Map<string, ProviderRequest>();
  const window = { datetime_from: stamp(started - LOOK_BACK_MS), datetime_to: stamp(Date.now()) };
  try {
    for (let page = 0; page < PAGES; page++) {
      const [task] = await dataForSeoPost<Record<string, unknown>>(`/${family}/id_list`,
        [{ ...window, limit: PAGE, offset: page * PAGE, sort: 'asc', include_metadata: true }],
        credentials, { timeoutMs: READ_MS });
      const rows = task.result ?? [];
      if (!Array.isArray(rows)) return null;
      for (const row of rows) {
        const posted = instantOf(row?.datetime_posted);
        if (!taskIdentifier(row?.id) || typeof row.url !== 'string' || !Number.isFinite(posted)) return null;
        const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? row.metadata as Record<string, unknown> : null;
        found.set(row.id, { id: row.id, url: row.url, posted, cost: Number(row.cost) || 0, metadata });
      }
      if (rows.length < PAGE) return [...found.values()];
    }
  } catch { /* An unreadable list proves nothing. */ }
  return null;
}

/** Finished Google Jobs tasks not collected yet, or null when the list cannot be read. */
export async function readyJobs(credentials: Credentials): Promise<Array<{ id: string; tag: string }> | null> {
  try {
    const [task] = await dataForSeoGet<Record<string, unknown>>('/serp/google/jobs/tasks_ready', credentials, { timeoutMs: READ_MS });
    return (task.result ?? []).flatMap(row => taskIdentifier(row?.id) && typeof row.tag === 'string' ? [{ id: row.id, tag: row.tag }] : []);
  } catch { return null; }
}

export const since = (request: ProviderRequest, started: number) => request.posted >= started - CLOCK_MS;

/**
 * Did the supplier receive this one request? `absent` needs proof: a whole
 * list, enough time passed, no request that cannot be told apart, and the same
 * request visible from an earlier day, which shows the list does echo it.
 */
export function requestState(
  requests: ProviderRequest[] | null, path: string, started: number,
  same: (metadata: Record<string, unknown>) => boolean,
): RequestState {
  if (!requests || !Number.isFinite(started)) return 'unknown';
  const kind = requests.filter(r => r.url.includes(path));
  const ours = kind.filter(r => r.metadata && same(r.metadata));
  if (ours.some(r => since(r, started))) return 'sent';
  const nameless = kind.some(r => since(r, started) && !r.metadata);
  return !nameless && ours.length > 0 && Date.now() - started >= SETTLE_MS ? 'absent' : 'unknown';
}
