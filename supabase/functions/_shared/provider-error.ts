import { ACCOUNT_REFUSAL } from './account-refusal.ts';

// A failed response, exception or redirect may include a request URL,
// account details or part of a payload. Publish a category, never an excerpt.
// Stable strings also work when an older health row reaches the input watch.
// Bought or not bought: the supplier's own list could not settle it.
export const UNCONFIRMED_PURCHASE = 'Paid request could not be confirmed with the supplier';
export const NEVER_RECEIVED = 'DataForSEO never received this request';
export const REPLY_LOST = 'DataForSEO holds this request but its reply was lost';

const fixed = new Set([
  UNCONFIRMED_PURCHASE,
  NEVER_RECEIVED, REPLY_LOST,
  'Provider request failed', 'Provider response could not be verified', 'Provider request timed out',
  'Provider credentials rejected', 'Provider credentials are not configured', 'Provider connection failed',
  'Incomplete OpenAlex results', 'NewsAPI rejected query', 'Missing household counts', 'Invalid household counts',
  'BLS daily threshold reached', 'BLS rejected the request', 'Invalid BLS series value', 'Insufficient, stale or constant monthly series', 'Missing search results',
  'Wikimedia has no complete 7-day window ending in the last three days',
  'No complete public reading on the second attempt', 'Anomaly evidence unavailable',
  'Some observations were unavailable or held', 'Held by the anomaly guard',
  'Google Jobs result does not match its prepared request', 'Google Jobs returned more items than the requested depth',
  'Prepared task ID is missing', 'Unmatched job response. Reconcile the submission IDs.',
  'Expected one distinct task ID for each of the six roles', 'Trial and production IDs overlap',
  'Tasks were accepted but the production ledger update failed', 'Trial receipt could not be confirmed',
]);

export function blsRejection(messages: unknown): string {
  const limit = Array.isArray(messages) && messages.some(m =>
    typeof m === 'string' && /\bdaily (?:query )?(?:threshold|limit)\b/i.test(m));
  return limit ? 'BLS daily threshold reached' : 'BLS rejected the request';
}

export function providerError(error: unknown): string {
  const message = typeof error === 'string' ? error
    : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : '';
  if (fixed.has(message)) return message;
  const http = message.match(/\bHTTP ([45]\d{2})\b/i);
  if (http) return `HTTP ${http[1]}`;
  const code = message.match(/\(([45]\d{4})\)/);
  if (code) return `DataForSEO request failed (${code[1]})`;
  if (/credentials are not configured|^No [A-Z_]+_KEY\b/.test(message)) return 'Provider credentials are not configured';
  if (ACCOUNT_REFUSAL.test(message)) return 'Provider credentials rejected';
  const hold = message.match(/^held by the anomaly guard \(z (-?\d{1,5}(?:\.\d{1,3})?)\)$/i);
  if (hold) return `held by the anomaly guard (z ${hold[1]})`;
  if (/anomaly guard|guard held/i.test(message)) return 'Held by the anomaly guard';
  if (/timeout|timed out|abort/i.test(message)) return 'Provider request timed out';
  if (/connection|fetch failed|network/i.test(message)) return 'Provider connection failed';
  if (/JSON|parse|malformed|invalid|missing|unverified|incomplete|empty|no verified/i.test(message)) {
    return 'Provider response could not be verified';
  }
  return 'Provider request failed';
}
