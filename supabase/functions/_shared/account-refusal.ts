// https://docs.dataforseo.com/v3/appendix/errors/ (checked 2026-12-22).
// An HTTP 401 is an access failure. The vendor's five-digit *response*
// codes can also describe timeouts, missing results and concurrency limits.
// Keep those on the two-day rule. Only a confirmed zero-task HTTP refusal
// can qualify for the separate manual reconciliation path.
export const DATAFORSEO_AUTH_CODES: readonly number[] = [40100, 40104];
const ACCOUNT_CODES = [
  ...DATAFORSEO_AUTH_CODES, 40200, 40201, 40203, 40204, 40207, 40208, 40210,
];
export const ACCOUNT_REFUSAL = new RegExp([
  String.raw`HTTP 40[123]\b`,
  String.raw`\((?:${ACCOUNT_CODES.join('|')})\)`,
  'not authori[sz]ed',
  'unauthori[sz]ed',
  'forbidden',
  'payment required',
  'insufficient funds',
  String.raw`invalid (api )?key`,
  String.raw`api key (is )?(invalid|missing|expired|revoked)`,
  String.raw`credentials? (are |is )?(not configured|invalid|rejected|missing)`,
].join('|'), 'i');
