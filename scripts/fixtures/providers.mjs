import { origin } from './edge.mjs';
import { addDays } from '../../supabase/functions/_shared/fwi-method.ts';

export const credentials = Object.fromEntries([
  'DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD', 'CENSUS_API_KEY', 'BRAVE_API_KEY',
  'NEWS_API_KEY', 'FRED_API_KEY', 'ADZUNA_APP_ID', 'ADZUNA_APP_KEY',
].map(name => [name, 'fixture-only']));

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const years = [2021, 2022, 2023, 2024, 2025, 2026];
const census = [
  `sa,naics_sector,series,geo,year,${months.join(',')}`,
  ...years.map((year, i) => `A,NAICS54,BA_BA,US,${year},${months.map((_, n) => 1000 + i * 5 + n)}`),
].join('\n');

export function sources(fixture, calculate, log, fail) {
  return async (url, options) => {
    const { hostname, pathname, search, searchParams } = new URL(url);
    const body = options?.body && JSON.parse(options.body);
    const name = hostname === 'api.dataforseo.com' ? pathname.split('/').slice(3, 6).join('/') : hostname;
    log.push({ name, path: pathname, method: options?.method || 'GET' });
    const fault = fail({ hostname, pathname, search, searchParams, body });
    if (fault) return fault;
    if (url.startsWith(origin + '/functions/v1/calculate-fwi')) {
      const result = await calculate(search);
      return Response.json(result.body, { status: result.code });
    }
    if (hostname === 'api.dataforseo.com') {
      const envelope = tasks => Response.json({ status_code: 20000, tasks });
      if (pathname.endsWith('/task_post')) {
        return envelope(body.map(data => ({ id: 'job-' + data.tag, data, status_code: 20100 })));
      }
      if (pathname.includes('/task_get/')) {
        return envelope([{ id: decodeURIComponent(pathname.split('/').at(-1)), status_code: 20000,
          result: [{ items: [{ title: 'Example role' }] }] }]);
      }
      if (pathname.includes('/organic/')) return envelope([{ status_code: 20000, result: [{ se_results_count: 700, items: [] }] }]);
      if (pathname.includes('/google_trends/')) return envelope([{ status_code: 20000, result: [{ items: [
        { type: 'google_trends_graph', data: [{ values: [20, 21, 22, 23] }] },
      ] }] }]);
    }
    if (hostname === 'wikimedia.org') {
      const end = new Date(fixture.now).toISOString().slice(0, 10);
      return Response.json({ items: Array.from({ length: 9 }, (_, n) => ({
        views: 60, timestamp: addDays(end, -9 + n).replaceAll('-', '') + '00',
      })) });
    }
    if (hostname === 'hn.algolia.com') return Response.json({ nbHits: 10 });
    if (hostname === 'api.search.brave.com') return Response.json({ results: [{ url: 'https://example.invalid' }] });
    if (hostname === 'api.adzuna.com') return Response.json({ count: 14 });
    if (hostname === 'newsapi.org') return Response.json({ status: 'ok', totalResults: 12, articles: [] });
    if (hostname === 'efts.sec.gov') return Response.json({ hits: { total: { value: 820 } } });
    if (hostname === 'api.openalex.org') return Response.json({ meta: { count: 6 } });
    if (hostname === 'api.stlouisfed.org') return Response.json({ observations: [{ date: '2026-12-03', value: '233000' }] });
    if (hostname === 'api.census.gov') return Response.json([['Total', 'Households'], ['90000', '6000']]);
    if (hostname === 'www.census.gov') return new Response(census);
    if (hostname === 'api.bls.gov') {
      return Response.json({ status: 'REQUEST_SUCCEEDED', Results: { series: body.seriesid.map(seriesID => ({
        seriesID, data: years.flatMap((y, i) => months.map((_, n) => ({
          year: String(y), period: 'M' + String(n + 1).padStart(2, '0'), value: String(1000 + i * i * 2 + n),
        }))).reverse(),
      })) } });
    }
    throw new Error('No external transport. Missing fixture for ' + hostname);
  };
}
