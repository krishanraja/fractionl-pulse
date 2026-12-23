// PostgREST may cap a page below the requested range. Verify a stable total,
// advance by actual rows and reject repeated boundaries before returning any
// data. Callers must order by the whole unique key and request count=exact.
type Page = { data: unknown[] | null; count: number | null; error: unknown };
export type PageReader = (start: number, end: number) => PromiseLike<Page>;

export async function orderedRows<T>(
  fetchPage: PageReader,
  identity: (row: T) => string,
  ceiling = 20000,
): Promise<T[]> {
  const rows: T[] = [];
  const earlier = new Set<string>();
  let total: number | null = null;
  for (let page = 0; page < 100; page++) {
    const { data, count, error } = await fetchPage(rows.length, rows.length + 999);
    if (error || !Array.isArray(data) || data.length > 1000 || count == null ||
        !Number.isSafeInteger(count) || count > Math.min(ceiling, 20000) || count < rows.length + data.length ||
        (total !== null && count !== total) || (!data.length && count !== 0)) {
      throw new Error('Incomplete or changing database range');
    }
    total = count;
    const keys = (data as T[]).map(identity);
    if (keys.some(key => earlier.has(key))) throw new Error('Overlapping database pages');
    for (const key of keys) earlier.add(key);
    rows.push(...data as T[]);
    if (rows.length === total) return rows;
  }
  throw new Error('Database page limit reached');
}

export const signalIdentity = (row: { date: string; source: string; signal_type?: string; category: string }) =>
  JSON.stringify([row.date, row.source, row.signal_type, row.category]);
