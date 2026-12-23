// Scheduled read-only diagnostics. A short page is not necessarily the last
// page. Stop if PostgREST cannot identify the range or the row count changes.
export async function publicRows({ url, key }, path, transport = fetch) {
  const target = new URL('/rest/v1/' + path, url);
  const table = path.split('?')[0];
  if (target.protocol !== 'https:' || !target.searchParams.has('order')) throw new Error('Expected an ordered HTTPS read');
  const out = [];
  let total = null;
  for (let page = 0; page < 100; page++) {
    target.searchParams.set('limit','1000');
    target.searchParams.set('offset',String(out.length));
    const response = await transport(new URL(target), {
      headers: { apikey:key, Authorization:`Bearer ${key}`, Prefer:'count=exact' },
      redirect:'error', cache:'no-store', signal:AbortSignal.timeout(30000),
    });
    if (![200,206].includes(response.status)) throw new Error(`Read of ${table} returned HTTP ${response.status}`);
    const batch = await response.json();
    const range = response.headers.get('content-range');
    if (!Array.isArray(batch) || batch.length > 1000) throw new Error(`Invalid ${table} page`);
    if (!batch.length && range === '*/0' && !out.length) return [];
    const match = /^(\d+)-(\d+)\/(\d+)$/.exec(range);
    const count = Number(match?.[3]);
    if (!match || !batch.length || !Number.isSafeInteger(count) || count < out.length + batch.length ||
        Number(match[1]) !== out.length || Number(match[2]) !== out.length + batch.length - 1 ||
        (total !== null && count !== total)) throw new Error(`Incomplete or changing ${table} range`);
    total = count;
    out.push(...batch);
    if (out.length === total) return out;
  }
  throw new Error(`Page limit reached reading ${table}`);
}
