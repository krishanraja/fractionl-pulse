// Selection is part of a generation's evidence. Preserve the exact order
// because model topic members are indices into this list.
type Signal = {
  id: string; source: string; rising_label: string | null;
  rising_value: number | null; engagement: number | null;
};
const score = (s: Signal) => (s.rising_label ? 100 : 0) + (s.rising_value || 0) + (s.engagement || 0);
function counts(rows: readonly Signal[]) {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.source, (totals.get(row.source) ?? 0) + 1);
  return Object.fromEntries([...totals].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function sampleRadar<T extends Signal>(rows: readonly T[], available: number | null, pageSize: number, ceiling: number) {
  const limit = 450;
  const complete = available !== null && available === rows.length && rows.length <= ceiling
    && new Set(rows.map(row => row.id)).size === rows.length;
  const ranked = complete ? [...rows].sort((a, b) => score(b) - score(a)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, limit) : [];
  return {
    ranked,
    selection: {
      docs_available: available, docs_read: rows.length, complete,
      truncated: available === null || available > rows.length,
      order: 'id ascending', page_size: pageSize, read_ceiling: ceiling, model_input_limit: limit,
      sources_read: counts(rows),
      sample: {
        rule: 'priority = (100 if rising_label else 0) + rising_value + engagement, descending; id ascending on ties',
        size: ranked.length, of: rows.length, selected_ids: ranked.map(row => row.id), sources: counts(ranked),
      },
    },
  };
}
