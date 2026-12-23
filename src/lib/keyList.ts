import { instant } from '../../supabase/functions/_shared/reading.ts';

export interface KeyEntry {
  id: string;
  label: string;
  usage: string;
}

export function activeKeys(data: unknown, now = new Date()): KeyEntry[] | null {
  const rows = (data as {keys?: unknown} | null)?.keys;
  if (!Array.isArray(rows)) return null;
  const active: KeyEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id) ||
        typeof row.is_active !== 'boolean') return null;
    seen.add(row.id);
    if (!row.is_active) continue;
    const last = instant(row.last_used_at);
    const valid = Number.isSafeInteger(row.requests_used) && row.requests_used >= 0 &&
      ((row.last_used_at === null && row.requests_used === 0) || (last !== null && last <= now.getTime()));
    const today = now.toISOString().slice(0,10);
    const used = last !== null && new Date(last).toISOString().slice(0,10) < today ? 0 : row.requests_used;
    const limit = Number.isSafeInteger(row.requests_limit) && row.requests_limit >= 0 ? row.requests_limit : null;
    const label = typeof row.label === 'string' && row.label.trim() ? row.label.trim() : 'API key';
    const daily = row.tier === 'enterprise' ? '' : limit !== null ? ` of ${limit.toLocaleString('en-US')}` : '';
    active.push({
      id: row.id, label: `${label} · ${row.id.slice(0, 8)}`,
      usage: valid ? `${used.toLocaleString('en-US')}${daily} requests today (UTC)` : 'Usage unavailable',
    });
  }
  return active;
}
