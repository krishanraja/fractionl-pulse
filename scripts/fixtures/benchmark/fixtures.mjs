// Generated cases only. These constants have no connection to clients,
// service credentials, FWI, billing, or a production privacy rule.
import { addDays } from '../../../supabase/functions/_shared/fwi-method.ts';

export const reviewDay = '2026-12-22';
export const cutoff = addDays(reviewDay, -1);
export const mode = 'synthetic-mandates-v1';
export const policy = Object.freeze({ mode, minRecords: 10, maxShare: 0.5, disclosureReview: 'fixture-only' });
export const selections = Object.freeze({
  'uk-cfo': ['UK', 'CFO', 'fractional'],
  'us-cfo': ['US', 'CFO', 'fractional'],
  'us-cto': ['US', 'CTO', 'fractional'],
  'uk-cto': ['UK', 'CTO', 'fractional'],
  'uk-coo': ['UK', 'COO', 'interim'],
  'us-ceo': ['US', 'CEO', 'interim'],
});
export const buyer = 'FX01';
export const code = n => 'FX' + String(n).padStart(2, '0');

function partner(n) {
  return {
    partner: code(n), group: code(n), market: n % 2 === 0 ? 'US' : 'UK',
    operations: ['collective', 'placement', 'marketplace'][n % 3],
    source: ['ATS', 'CRM', 'marketplace'][n % 3],
    annualEngagements: n === 1 ? 180 : 120, roles: ['CFO', 'CTO', 'COO'], specialist: true, dedicatedResearchTeam: false,
    rights: 'aggregate-fill-speed', effective: '2025-01-01', expires: '2027-01-01',
    active: true, reviewed: true, disposition: 'allowed', through: cutoff, missingDays: [],
  };
}

export function fixture() {
  const rows = [];
  const partners = Array.from({ length: 11 }, (_, i) => partner(i + 1));
  const feeds = Array.from({ length: 365 }, (_, i) => addDays(cutoff, -i));
  // Thresholds are cumulative counts, with individual dates spread across
  // intervals. A record is one opened mandate, never an application.
  function series(org, key, count, d7, d14, d30, later) {
    const [country, role, model] = selections[key];
    for (let i = 0; i < count; i++) {
      const age = 52 + (i * 73 + org * 41 + role.charCodeAt(1)) % 301;
      const opened = addDays(cutoff, -age);
      const delay = i < d7 ? 1 + i % 7 : i < d14 ? 8 + i % 7 :
        i < d30 ? 15 + i % 16 : i < later ? 31 + i % 18 : null;
      const cancelled = delay === null && i % 3 === 0;
      const serial = String(rows.length + 1).padStart(6, '0');
      rows.push({
        partner: code(org), mandate: 'SYN-M' + serial, sourceRow: 'SYN-R' + serial,
        revision: 1, replaces: 0, operation: 'replace', observed: cutoff,
        country, role, model, opened, accepted: delay === null ? null : addDays(opened, delay),
        cancelled: cancelled ? addDays(opened, 9 + i % 22) : null,
        outcome: delay !== null ? 'accepted' : cancelled ? 'cancelled' : 'open',
        currency: country === 'UK' ? 'GBP' : 'USD', feeUnit: model === 'fractional' ? 'month' : 'day',
        feeBand: ['B1', 'B2', 'B3'][i % 3], expectedDays: 180, actualDays: delay !== null && age > 240 ? 180 : null,
        verified: true, origin: partners[org - 1].source,
      });
    }
  }
  series(1, 'uk-cfo', 80, 8, 20, 40, 48);
  series(1, 'us-cfo', 60, 9, 24, 42, 48);
  series(1, 'us-cto', 40, 8, 16, 24, 28);
  series(1, 'uk-cto', 40, 6, 14, 26, 32);
  series(1, 'uk-coo', 20, 2, 6, 10, 14);
  for (let n = 2; n <= partners.length; n++) {
    // Deliberately different partner results, with balanced pooled totals.
    const drift = n % 2 === 0 ? 1 : -1;
    series(n, 'uk-cfo', 40, 4 + drift, 16 + 2 * drift, 26 + drift, 30);
    series(n, 'us-cfo', 40, 6 - drift, 14 - drift, 24 + drift, 28);
    series(n, 'us-cto', 20, 4 + drift, 8 + drift, 12 - drift, 14);
    if (n <= 3) series(n, 'uk-cto', 40, 4, 16, 22, 27);
    if (n <= 5) series(n, 'uk-coo', 2, 0, 1, 1, 1);
  }
  return { mode, cutoff, generated: reviewDay, feeds, partners, rows };
}

export function replacement(row, changes = {}) {
  return { ...row, ...changes, revision: row.revision + 1, replaces: row.revision, observed: reviewDay };
}

export function scenario(name) {
  const input = fixture();
  switch (name) {
    case 'current': break;
    case 'corrected': {
      // Four acceptances were recorded as day 31+ instead of day 14.
      // Correct timing, keeping the identity and the denominator fixed.
      for (const i of [40, 41, 42, 43]) {
        const row = input.rows[i];
        input.rows.push(replacement(row, { accepted: addDays(row.opened, 14) }));
      }
      break;
    }
    case 'stale': input.partners[2].through = addDays(cutoff, -7); break;
    case 'withdrawn': input.partners[2].disposition = 'withdrawn'; break;
    case 'missing': input.feeds.splice(22, 1); break;
    case 'empty': input.rows = []; break;
    default: throw new Error('Unknown synthetic case');
  }
  return input;
}
