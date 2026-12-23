// The register is a dated cross-section. Never coerce a missing percentage to
// zero or silently drop an invalid member and describe the rest as complete.
export type Movement = {
  skill: string; type: 'demand' | 'supply' | 'culture'; change_pct: number; note: string;
};

export function datedMovers(items: unknown, date: string): Movement[] | null {
  if (!Array.isArray(items)) return null;
  const result: Movement[] = [];
  const seen = new Set<string>();
  for (const m of items) {
    const type = m?.signal_type === 'momentum' ? 'culture' : m?.signal_type;
    if (!m || m.date !== date || !['demand', 'supply', 'culture'].includes(type) ||
        typeof m.skill !== 'string' || !m.skill.trim() || !Number.isFinite(m.change_pct) ||
        (m.note != null && typeof m.note !== 'string')) return null;
    const skill = m.skill.trim();
    const key = type + '|' + skill.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    result.push({ type, skill, change_pct: m.change_pct, note: m.note?.trim() ?? '' });
  }
  return result;
}
