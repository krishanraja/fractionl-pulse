/** `?months=`: 3 when absent, 1 to 12 when a whole number, null when it is not a number. */
export function monthsParam(raw: string | null): number | null {
  if (raw == null || raw.trim() === '') return 3;
  if (!/^-?\d+$/.test(raw.trim())) return null;
  return Math.min(12, Math.max(1, parseInt(raw, 10)));
}

/** Postgres unique violation: the row is already there. Any other error is a fault, not a duplicate. */
export const isDuplicate = (error: { code?: string } | null | undefined): boolean => error?.code === '23505';

// A March 31 request for one month begins at the end of February.
export function historyStart(now: Date, months: number) {
  const since = new Date(now);
  since.setUTCDate(1);
  since.setUTCMonth(since.getUTCMonth() - months);
  const monthEnd = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + 1, 0));
  since.setUTCDate(Math.min(now.getUTCDate(), monthEnd.getUTCDate()));

  return since.toISOString().slice(0, 10);
}
