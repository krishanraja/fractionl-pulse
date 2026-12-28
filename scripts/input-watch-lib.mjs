// The input watch: which index inputs need someone today, and why.
//
// Found 2026-11-18: DataForSEO stopped accepting Pulse's login on 13 November.
// Three of the ten index inputs went dark, the North Star streak slipped a day
// for every day it lasted, and for six days no issue was assigned to anyone.
// The daily check only opened one when the publication check failed or the
// score fell from 10, and the score had never been 10. This names the failure
// on the day it happens.
//
// Three rules, all read from evidence a stranger can check (the citability
// record and the public `data_source_health` table):
//   account  the provider refused Pulse's account today (login, key or
//            billing). Only Krish can fix it, so it fires on day one.
//   unconfirmed  a paid request was sent and the supplier could not say whether
//            it arrived. Nothing was bought again. Fires on day one, because
//            the day's reading is lost unless someone checks.
//   missed   the input delivered nothing today or yesterday, whatever the
//            cause. One missed day is noise; two in a row is an incident.
// Pure: no network, no clock. scripts/input-watch.mjs supplies the evidence.

import { VOTERS, verifiedDelivery } from '../supabase/functions/_shared/source-health.ts';
import { calendarDay, instant, verifiedTime } from '../supabase/functions/_shared/reading.ts';
import { ACCOUNT_REFUSAL } from '../supabase/functions/_shared/account-refusal.ts';
import { providerError, UNCONFIRMED_PURCHASE } from '../supabase/functions/_shared/provider-error.ts';
export { ACCOUNT_REFUSAL };

// An older health row may include unfiltered vendor text. Neither the
// issue nor the retained receipt needs it, even on an account refusal.
export function publicHealth(row) {
  const error = row.metadata?.last_error;
  return {
    source: row.source, status: row.status, last_success: row.last_success, last_checked: row.last_checked,
    metadata: {
      last_error: error ? providerError(error) : null,
      ...(row.metadata?.provider === 'dataforseo' ? { provider: 'dataforseo' } : {}),
    },
  };
}

// Absence of a new incident is not evidence of recovery. A single ordinary
// miss is quiet, but it cannot close an earlier incident.
export function recoveryEvidence({ today, inputs, health, now = new Date() }) {
  const unverified = Object.keys(inputs ?? {}).filter(key => !VOTERS.includes(key)), pending = [];
  for (const source of VOTERS) {
    const input = inputs?.[source];
    const rows = Array.isArray(health) ? health.filter(row => row?.source === source) : [];
    const row = rows[0];
    const checked = instant(row?.last_checked), success = instant(row?.last_success);
    if (rows.length !== 1 || !verifiedTime(row.last_checked, today, now) ||
        (row.last_success != null && (success == null || success > checked)) ||
        input?.error || !Array.isArray(input?.missed) || new Set(input.missed).size !== input.missed.length ||
        input.missed.some(d => !calendarDay(d) || d > today || d < shift(today, -29)) ||
        !Number.isInteger(input.delivered) || input.delivered !== 30 - input.missed.length ||
        !['healthy', 'degraded', 'failed'].includes(row.status)) {
      unverified.push(source);
    } else if (row.status !== 'healthy' || input.missed.includes(today) || input.voted_today === false ||
               !verifiedDelivery(row, today, now)) {
      pending.push(source);
    }
  }
  return { complete: !pending.length && !unverified.length, unverified, pending };
}

const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const day = (ts) => (typeof ts === 'string' ? ts.slice(0, 10) : null);

/**
 * @param {object} args
 * @param {string} args.today YYYY-MM-DD
 * @param {Record<string, {missed?: string[]}>} args.inputs citability --json `inputs`
 * @param {Array<{source: string, status?: string, last_success?: string, last_checked?: string, metadata?: {last_error?: string, provider?: string}}>} args.health
 * @returns {Array<{source: string, rule: 'account'|'unconfirmed'|'missed', detail: string, last_success: string|null, provider: string|null}>}
 */
export function findInputAlerts({ today, inputs, health }) {
  const yesterday = shift(today, -1);
  const bySource = Object.fromEntries((health || []).map((h) => [h.source, h]));
  const alerts = [];
  for (const [source, input] of Object.entries(inputs || {})) {
    const h = bySource[source];
    const lastError = h?.metadata?.last_error || null;
    const lastSuccess = day(h?.last_success);
    const provider = h?.metadata?.provider || null;
    const missed = new Set(input?.missed || []);
    const refusedToday = !!lastError && ACCOUNT_REFUSAL.test(lastError)
      && day(h.last_checked) === today && h.status !== 'healthy' && (lastSuccess !== today || h.status === 'degraded');
    if (refusedToday) {
      alerts.push({ source, rule: 'account', detail: lastError, last_success: lastSuccess, provider });
    } else if (lastError === UNCONFIRMED_PURCHASE && day(h.last_checked) === today && h.status !== 'healthy') {
      alerts.push({ source, rule: 'unconfirmed', detail: lastError, last_success: lastSuccess, provider });
    } else if (missed.has(today) && missed.has(yesterday)) {
      alerts.push({ source, rule: 'missed', detail: lastError || 'no row collected and no error recorded', last_success: lastSuccess, provider });
    }
  }
  return alerts;
}

/** Markdown for the issue: what failed, and what only Krish can do. */
export function alertBody({ today, alerts, runUrl }) {
  const account = alerts.filter((a) => a.rule === 'account');
  const unconfirmed = alerts.filter((a) => a.rule === 'unconfirmed');
  const missed = alerts.filter((a) => a.rule === 'missed');
  const row = (a) => `| \`${a.source}\` | ${a.provider ?? '–'} | ${a.last_success ?? 'never'} | ${a.detail.replace(/\|/g, '\\|').slice(0, 220)} |`;
  const table = (list) => ['| Input | Provider | Last success | Last error |', '|---|---|---|---|', ...list.map(row)];
  return [
    `${alerts.length} index input${alerts.length === 1 ? '' : 's'} need${alerts.length === 1 ? 's' : ''} attention on ${today}.`,
    '',
    ...(account.length ? [
      '### Refused by the provider: only Krish can fix this',
      'Check the provider account, access permissions and existing budget limits. A cost warning does not authorise spending. If credentials changed, update the matching Supabase Edge Function secret. No redeploy is needed.',
      '',
      ...table(account),
      '',
    ] : []),
    ...(unconfirmed.length ? [
      '### A paid request the supplier could not confirm',
      'The request may or may not have been charged. Nothing was bought again. Look for the day\'s tags in the DataForSEO account before anyone buys a replacement.',
      '',
      ...table(unconfirmed),
      '',
    ] : []),
    ...(missed.length ? [
      '### Missed today and yesterday',
      'No reading for two days in a row. Inputs that share a provider usually share a cause: look there first.',
      '',
      ...table(missed),
      '',
    ] : []),
    runUrl ? `Run: ${runUrl}` : '',
    'Rules: `scripts/input-watch-lib.mjs`. This issue is commented on each day the failure lasts and closes itself on the first day every input is back.',
  ].filter((l, i, all) => !(l === '' && all[i - 1] === '')).join('\n').trim();
}

// The bar: citability point 2 needs a reading on 27 of the last 30 days from
// every input. The two rules above miss an input that fails one day at a time:
// on 2026-12-21 three inputs were at or past their last allowed miss and the
// status issue said nothing needed attention. This lists them every day until
// they are clear. It is a list, not an incident: it starts no investigation.
export const DELIVERY_BAR = 27;

/** @returns {Array<{source: string, delivered: number, missed: string[], clear_on: string|null, below: boolean}>} */
export function findAtBar({ inputs }) {
  return Object.entries(inputs || {})
    .filter(([, i]) => typeof i?.delivered === 'number' && i.delivered <= DELIVERY_BAR)
    .map(([source, i]) => ({ source, delivered: i.delivered, missed: i.missed || [], clear_on: i.clear_on ?? null, below: i.delivered < DELIVERY_BAR }))
    .sort((a, b) => a.delivered - b.delivered);
}

export function barBody({ today, atBar, health, runUrl }) {
  const by = Object.fromEntries((health || []).map((h) => [h.source, h]));
  const row = (a) => `| \`${a.source}\` | ${a.delivered} | ${a.below ? '**below**' : 'no misses left'} | ${a.missed.slice(-5).join(', ')} | ${a.clear_on ?? 'n/a'} | ${String(by[a.source]?.metadata?.last_error ?? 'none recorded').replace(/\|/g, '\\|').slice(0, 160)} |`;
  return [
    `As of ${today}, ${atBar.filter(a => a.below).length} below the delivery threshold of ${DELIVERY_BAR} days in 30. ${atBar.filter(a => !a.below).length} exactly at the threshold.`,
    'An input at 27 passes the delivery test. A fourth miss in the same 30-day window blocks a perfect day. Movement and the other checks still apply.',
    '',
    '| Input | Delivered of 30 | State | Latest missed days | Clears on | Last error |',
    '|---|---|---|---|---|---|',
    ...atBar.map(row),
    '',
    'A clear date assumes no further miss. Check the cause of the newest miss in the source receipt. See `scripts/input-watch-lib.mjs`.',
    runUrl ? `The daily check closes this watch when every input has a miss to spare. [View run](${runUrl})` : 'The daily check closes this watch when every input has a miss to spare.',
  ].join('\n');
}
