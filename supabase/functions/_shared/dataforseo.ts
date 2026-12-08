export const DATAFORSEO_API_BASE = 'https://api.dataforseo.com/v3';

export interface DataForSeoTask<T = unknown> {
  id?: string;
  status_code?: number;
  status_message?: string;
  cost?: number;
  data?: Record<string, unknown>;
  result?: T[] | null;
}

export interface DataForSeoEnvelope<T = unknown> {
  status_code?: number;
  status_message?: string;
  tasks_error?: number;
  tasks?: Array<DataForSeoTask<T>>;
}

export class DataForSeoError extends Error {
  readonly statusCode?: number;
  readonly httpStatus?: number;

  constructor(message: string, options: { statusCode?: number; httpStatus?: number } = {}) {
    super(message);
    this.name = 'DataForSeoError';
    this.statusCode = options.statusCode;
    this.httpStatus = options.httpStatus;
  }
}

export function dataForSeoAuthHeader(login: string, password: string): string {
  if (!login || !password) throw new DataForSeoError('DataForSEO credentials are not configured');
  return `Basic ${btoa(`${login}:${password}`)}`;
}

export function validateDataForSeoEnvelope<T>(
  envelope: DataForSeoEnvelope<T>,
  acceptedTaskCodes: number[] = [20000],
): Array<DataForSeoTask<T>> {
  if (!envelope || typeof envelope !== 'object') {
    throw new DataForSeoError('DataForSEO returned an invalid response body');
  }
  if (envelope.status_code !== 20000) {
    throw new DataForSeoError(
      `DataForSEO request failed (${envelope.status_code ?? 'missing'}): ${envelope.status_message || 'unknown error'}`,
      { statusCode: envelope.status_code },
    );
  }
  const tasks = envelope.tasks;
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new DataForSeoError('DataForSEO response did not contain any tasks');
  }
  for (const task of tasks) {
    if (!acceptedTaskCodes.includes(task.status_code ?? -1)) {
      throw new DataForSeoError(
        `DataForSEO task failed (${task.status_code ?? 'missing'}): ${task.status_message || 'unknown error'}`,
        { statusCode: task.status_code },
      );
    }
  }
  return tasks;
}

async function parseResponse<T>(response: Response): Promise<DataForSeoEnvelope<T>> {
  let body: DataForSeoEnvelope<T>;
  try {
    body = await response.json() as DataForSeoEnvelope<T>;
  } catch {
    throw new DataForSeoError(`DataForSEO returned non-JSON HTTP ${response.status}`, { httpStatus: response.status });
  }
  if (!response.ok) {
    throw new DataForSeoError(
      `DataForSEO HTTP ${response.status}: ${body.status_message || 'request failed'}`,
      { statusCode: body.status_code, httpStatus: response.status },
    );
  }
  return body;
}

export async function dataForSeoPost<T>(
  path: string,
  tasks: Array<Record<string, unknown>>,
  credentials: { login: string; password: string },
  options: { acceptedTaskCodes?: number[]; fetchImpl?: typeof fetch } = {},
): Promise<Array<DataForSeoTask<T>>> {
  const fetchImpl = options.fetchImpl || fetch;
  // Paid POSTs are intentionally attempted once. An ambiguous response must be
  // reconciled using the caller's idempotency ledger before any resubmission.
  const response = await fetchImpl(`${DATAFORSEO_API_BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: dataForSeoAuthHeader(credentials.login, credentials.password),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(tasks),
  });
  return validateDataForSeoEnvelope(await parseResponse<T>(response), options.acceptedTaskCodes || [20000]);
}

export async function dataForSeoGet<T>(
  path: string,
  credentials: { login: string; password: string },
  options: { fetchImpl?: typeof fetch } = {},
): Promise<Array<DataForSeoTask<T>>> {
  const fetchImpl = options.fetchImpl || fetch;
  const response = await fetchImpl(`${DATAFORSEO_API_BASE}${path}`, {
    headers: { Authorization: dataForSeoAuthHeader(credentials.login, credentials.password) },
  });
  return validateDataForSeoEnvelope(await parseResponse<T>(response));
}

export function requireTaskResult<T>(task: DataForSeoTask<T>): T[] {
  if (!Array.isArray(task.result)) throw new DataForSeoError('DataForSEO task result is missing or delayed');
  return task.result;
}

function numericValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

// Absent is null, never 0. Google Trends returns null for a term in a period it
// has no reading for, and marks a whole incomplete period `missing_data: true`.
// Coercing either to 0 turns "not measured" into "measured as zero", which for a
// low-volume term set drags the tail average to 0 — the reading is then dropped
// downstream as an empty supply signal and the day silently loses the source.
// The repo's own rule everywhere else is that an unmeasured value stays null;
// this parser is where that rule was being broken.
export function parseTrendsSeries(task: DataForSeoTask<Record<string, unknown>>): Array<Array<number | null>> {
  const result = requireTaskResult(task);
  const items = result.flatMap((entry) => Array.isArray(entry.items) ? entry.items as Array<Record<string, unknown>> : []);
  const graph = items.find((item) => item.type === 'google_trends_graph');
  const points = Array.isArray(graph?.data) ? graph.data as Array<Record<string, unknown>> : [];
  return points.map((point) => {
    const values = Array.isArray(point.values) ? point.values : [];
    if (point.missing_data === true) return values.map(() => null);
    return values.map((value) => {
      if (value === null || value === undefined) return null;
      if (typeof value === 'object') {
        const record = value as Record<string, unknown>;
        const raw = record.value ?? record.extracted_value;
        return raw === null || raw === undefined ? null : numericValue(raw);
      }
      return numericValue(value);
    });
  });
}

// The mean of the most recent `window` points that actually carry a reading for
// this term. Points with no data are skipped rather than counted as zero, so a
// trailing incomplete period cannot depress the average. Returns null when the
// term has no reading at all in the series — which is a different fact from 0.
export function recentTermAverage(
  timeline: Array<Array<number | null>>,
  termIndex: number,
  window: number,
): number | null {
  const measured: number[] = [];
  for (let i = timeline.length - 1; i >= 0 && measured.length < window; i--) {
    const value = timeline[i]?.[termIndex];
    if (typeof value === 'number') measured.push(value);
  }
  if (measured.length === 0) return null;
  return measured.reduce((a, b) => a + b, 0) / measured.length;
}

export function parseRelatedQueries(task: DataForSeoTask<Record<string, unknown>>): Array<{ query: string; value: number }> {
  const result = requireTaskResult(task);
  const items = result.flatMap((entry) => Array.isArray(entry.items) ? entry.items as Array<Record<string, unknown>> : []);
  const lists = items.filter((item) => item.type === 'google_trends_queries_list');
  const output: Array<{ query: string; value: number }> = [];
  for (const list of lists) {
    const dataContainers = Array.isArray(list.data)
      ? list.data as Array<Record<string, unknown>>
      : list.data && typeof list.data === 'object'
        ? [list.data as Record<string, unknown>]
        : [];
    const containers = [list, ...dataContainers];
    for (const container of containers) {
      for (const group of ['top', 'rising']) {
        const rows = Array.isArray(container[group]) ? container[group] as Array<Record<string, unknown>> : [];
        for (const row of rows) {
          const query = [row.query, row.keyword, row.topic_title].find((value) => typeof value === 'string') as string | undefined;
          if (query) output.push({ query, value: numericValue(row.value) });
        }
      }
    }
  }
  return output;
}

export function parseOrganicCount(task: DataForSeoTask<Record<string, unknown>>): number {
  const result = requireTaskResult(task);
  return result.reduce((total, entry) => total + numericValue(entry.se_results_count), 0);
}

export function parsePeopleAlsoAsk(task: DataForSeoTask<Record<string, unknown>>): Array<{ question: string; url?: string }> {
  const result = requireTaskResult(task);
  const items = result.flatMap((entry) => Array.isArray(entry.items) ? entry.items as Array<Record<string, unknown>> : []);
  const questions: Array<{ question: string; url?: string }> = [];
  for (const item of items.filter((candidate) => candidate.type === 'people_also_ask')) {
    const candidates = [
      item,
      ...(Array.isArray(item.items) ? item.items as Array<Record<string, unknown>> : []),
      ...(Array.isArray(item.expanded_element) ? item.expanded_element as Array<Record<string, unknown>> : []),
    ];
    for (const candidate of candidates) {
      const question = [candidate.title, candidate.question].find((value) => typeof value === 'string') as string | undefined;
      if (!question) continue;
      const url = [candidate.url, candidate.link].find((value) => typeof value === 'string') as string | undefined;
      questions.push({ question, url });
    }
  }
  return questions;
}

export function parseGoogleJobs(task: DataForSeoTask<Record<string, unknown>>): Array<Record<string, unknown>> {
  const result = requireTaskResult(task);
  return result.flatMap((entry) => Array.isArray(entry.items) ? entry.items as Array<Record<string, unknown>> : []);
}

/**
 * The production Google Jobs request, in one place so the preparer and ingest
 * record the same thing. Ingest reads the depth back from the preparation
 * ledger, never from here, so a ledger written before this constant existed
 * falls back to the depth that was in force then (10).
 */
export const JOBS_REQUEST = { depth: 10, location_code: 2840, language_code: 'en', geography: 'US' } as const;
export const TRIAL_DEPTH = 100;

/**
 * What a depth-limited search asked for and what came back. A count equal to
 * the requested depth is the provider's cap, not a measurement: CFO, CMO, COO
 * and CTO read exactly 10 every day to 2026-10-23 at depth 10. `at_cap` is
 * recorded so a reader can tell a ceiling from a level.
 */
export function depthReceipt(requestedDepth: number, returned: number): {
  requested_depth: number; returned_count: number; at_cap: boolean; truncated: boolean;
} {
  const depth = Number.isFinite(requestedDepth) && requestedDepth > 0 ? requestedDepth : 0;
  const at = depth > 0 && returned >= depth;
  return { requested_depth: depth, returned_count: returned, at_cap: at, truncated: at };
}

/** Items DataForSEO returned on an organic page, beside its estimated total. */
export function parseOrganicItemsCount(task: DataForSeoTask<Record<string, unknown>>): number {
  const result = requireTaskResult(task);
  return result.reduce((n, entry) => n + (Array.isArray(entry.items) ? entry.items.length : 0), 0);
}
