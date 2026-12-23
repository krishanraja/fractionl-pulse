// The latest publishable day is bounded by the UTC release schedule, not by
// a rolling 48-hour timer or the reader's timezone. Used by the site and jobs.
export const PUBLICATION_CUTOFF_UTC_HOUR = 9;

export function publicationDay(now = new Date()): string {
  return new Date(now.getTime() - PUBLICATION_CUTOFF_UTC_HOUR * 3600000).toISOString().slice(0, 10);
}

export function nextUpdate(now = new Date()) {
  const next = new Date(publicationDay(now));
  next.setUTCHours(PUBLICATION_CUTOFF_UTC_HOUR + 24);
  return next.toISOString();
}

export function publicationCache(day: string, now = new Date(), expiresBy = Infinity) {
  if (!isDueReading(day, now)) return 'no-store';
  const deadline = Math.min(expiresBy, Date.parse(nextUpdate(now)));
  const remaining = Math.max(0, Math.floor((deadline - now.getTime()) / 1000));
  return `public, max-age=${Math.min(300, remaining)}, must-revalidate`;
}

export function calendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function isDueReading(date: unknown, now = new Date(), due = publicationDay(now)): boolean {
  return calendarDay(date) && date >= due && date <= now.toISOString().slice(0, 10);
}

export function indexValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

export function validBand(overall: unknown, band: unknown): band is { low: number; high: number } {
  if (!indexValue(overall) || !Number.isInteger(overall) || !band || typeof band !== 'object') return false;
  const { low, high } = band as { low?: unknown; high?: unknown };
  return indexValue(low) && indexValue(high) && Number.isInteger(low) && Number.isInteger(high) &&
    low <= overall && high >= overall;
}

export function fraction(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

// The calculator acknowledges a measured day, including a first-write-wins
// replay. A transport success, preview or arbitrary numeric body is insufficient.
export interface Calculation {
  success: true;
  date: string;
  method: string;
  dry_run: false;
  overall_score: number;
  band: { low: number; high: number };
  confidence: number;
  kept?: boolean;
}

export function calculationReceipt(value: unknown, day: string, method: string): value is Calculation {
  if (!value || typeof value !== 'object' || !calendarDay(day)) return false;
  const r = value as Partial<Calculation> & { error?: unknown };
  return r.success === true && r.dry_run === false && !r.error && r.date === day && r.method === method &&
    (r.kept === undefined || typeof r.kept === 'boolean') && fraction(r.confidence) && validBand(r.overall_score, r.band);
}

// Browser timezones and JS Date parsing of malformed calendar days must not
// change a source, job or cache receipt. The database emits ISO timestamps.
export function instant(iso: unknown): number | null {
  if (typeof iso !== 'string' || !calendarDay(iso.slice(0, 10)) ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(iso)) return null;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : null;
}

export function verifiedTime(iso: unknown, day: string, now = new Date()) {
  const time = instant(iso);
  return time !== null && calendarDay(day) && time >= Date.parse(day) && time <= now.getTime();
}

// PostgREST can select these three status fields without shipping contributor
// metadata to a browser. Edge queries may already hold the whole record.
export const MEASUREMENT_FLAGS = 'simulated:metadata->simulated,estimated:metadata->estimated,synthetic:metadata->synthetic';

export function flaggedObservation(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const record = row as Record<string, unknown>;
  const flags = (obj: Record<string, unknown>) => ['simulated', 'estimated', 'synthetic'].some(key => {
    const value = obj[key];
    return value != null && value !== false && value !== 0 && value !== '0' && value !== 'false';
  });
  return flags(record) || Boolean(record.metadata && typeof record.metadata === 'object' &&
    flags(record.metadata as Record<string, unknown>));
}
