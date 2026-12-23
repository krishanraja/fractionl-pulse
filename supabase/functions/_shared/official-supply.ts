// Official monthly supply series for FWI method v2 (Ruling, Krish, 2026-10-23).
// A public file contains the current version of earlier periods. Its values
// can differ from those published originally. Store the scoring window on
// each new observation. Do not use a revised file to rewrite old readings.
//
//   census_bfs_pbs   Census Business Formation Statistics, business applications,
//                    NAICS 54 professional, scientific and technical services,
//                    seasonally adjusted, monthly from 2004. New consultancies and
//                    one-person firms are where fractional executives incorporate.
//   bls_incorporated BLS Current Population Survey, incorporated self-employed,
//                    employment level (FRED LNU02048984), monthly from 1989,
//                    not seasonally adjusted, so it is scored on its
//                    year-over-year change.

import { blsRejection } from './provider-error.ts';

export const CENSUS_BFS_MONTHLY_URL = 'https://www.census.gov/econ/bfs/csv/bfs_monthly.csv';
export const BLS_INCORPORATED_ID = 'LNU02048984';
export const FRED_INCORPORATED_URL = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${BLS_INCORPORATED_ID}`;
export const USER_AGENT = 'pulse-fwi/2.0 (+https://pulse.fractionl.ai/methodology)';

// Day of the following month from which a period counts as published. Census
// releases BFS monthly around the middle of the next month; BLS publishes the
// CPS on the first Friday. Both are set later than the agencies' calendars.
export const RELEASE_DAY = { census_bfs_pbs: 20, bls_incorporated: 12 } as const;

export type Point = { period: string; value: number };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseCensusBfs(csv: string, sector = 'NAICS54', series = 'BA_BA'): Point[] {
  const [head, ...lines] = csv.trim().split(/\r?\n/);
  const cols = head.split(',');
  if (!['sa','naics_sector','series','geo','year',...MONTHS].every(name =>
      cols.includes(name) && cols.indexOf(name) === cols.lastIndexOf(name))) {
    throw new Error('Missing or ambiguous Census series columns');
  }
  const at = (name: string) => cols.indexOf(name);
  const out: Point[] = [];
  for (const line of lines) {
    const c = line.split(',');
    if (c[at('sa')] !== 'A' || c[at('naics_sector')] !== sector || c[at('series')] !== series || c[at('geo')] !== 'US') continue;
    if (c.length !== cols.length) throw new Error('Incomplete Census release row');
    const year = c[at('year')];
    MONTHS.forEach((m, i) => {
      const v = c[at(m)];
      if (/^\d{4}$/.test(year) && v?.trim() && Number.isFinite(Number(v)) && Number(v) >= 0) out.push({ period: `${year}-${String(i + 1).padStart(2, '0')}`, value: Number(v) });
    });
  }
  return uniqueMonths(out);
}

export function parseFredCsv(csv: string): Point[] {
  const [head, ...lines] = csv.trim().split(/\r?\n/);
  if (head !== `observation_date,${BLS_INCORPORATED_ID}` && head !== `DATE,${BLS_INCORPORATED_ID}`) {
    throw new Error('Unexpected FRED series');
  }
  const points: Point[] = [];
  for (const line of lines) {
    const cols = line.split(',');
    const [date, value] = cols;
    if (cols.length !== 2 || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(date)) throw new Error('Invalid FRED monthly row');
    if (value === '.' || !value.trim()) continue;
    if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error('Invalid FRED level');
    points.push({ period: date.slice(0, 7), value: Number(value) });
  }
  return uniqueMonths(points);
}

function uniqueMonths(points: Point[]) {
  if (new Set(points.map(p => p.period)).size !== points.length) throw new Error('Duplicate monthly release');
  return points.sort((a, b) => a.period.localeCompare(b.period));
}

async function text(url: string): Promise<string> {
  let last = 0;
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': USER_AGENT } });
    if (r.ok) return await r.text();
    last = r.status;
    if (i === 3 || (r.status < 500 && r.status !== 429)) break;
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
  throw new Error(`${url} -> HTTP ${last}`);
}

// BLS API response -> points. Monthly periods are M01..M12; M13 is an annual average.
export function parseBlsApi(json: { status?: string; message?: string[]; Results?: { series?: Array<{ seriesID?: string; data?: Array<{ year: string; period: string; value: string }> }> } }): Point[] {
  if (json.status !== 'REQUEST_SUCCEEDED') throw new Error(blsRejection(json.message));
  const series = json.Results?.series;
  if (!Array.isArray(series) || series.length !== 1 || series[0]?.seriesID !== BLS_INCORPORATED_ID ||
      !Array.isArray(series[0].data)) throw new Error('Unexpected BLS series');
  const data: Point[] = [];
  for (const row of series[0].data) {
    if (row?.period === 'M13') continue;
    if (typeof row?.year !== 'string' || !/^\d{4}$/.test(row.year) || typeof row.period !== 'string' ||
        !/^M(0[1-9]|1[0-2])$/.test(row.period)) throw new Error('Invalid BLS monthly row');
    if (row.value === '-' || row.value === '.') continue;
    if (typeof row.value !== 'string' || !/^\d+(?:\.\d+)?$/.test(row.value) ||
        !Number.isFinite(Number(row.value))) throw new Error('Invalid BLS level');
    data.push({period: row.year + '-' + row.period.slice(1), value: Number(row.value)});
  }
  return uniqueMonths(data);
}

// BLS's own API first (keyless, the same service the bls context collector
// already calls daily); FRED's CSV mirror of the same series as the fallback,
// because its endpoint answers 403/503 to some clients.
async function incorporatedSelfEmployed(): Promise<{ points: Point[]; via: string }> {
  const year = new Date().getUTCFullYear();
  try {
    const r = await fetch('https://api.bls.gov/publicAPI/v2/timeseries/data/', {
      method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
      body: JSON.stringify({ seriesid: [BLS_INCORPORATED_ID], startyear: String(year - 5), endyear: String(year) }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const points = parseBlsApi(await r.json());
    if (points.length >= 49) return { points, via: 'api.bls.gov' };
    throw new Error(`only ${points.length} months`);
  } catch {
    console.warn('[official-supply] BLS API unavailable. Using the FRED mirror.');
    return { points: parseFredCsv(await text(FRED_INCORPORATED_URL)), via: 'fred.stlouisfed.org' };
  }
}

// Collect independently so a refusal or timeout does not erase the other
// series, and a targeted backstop does not re-fetch the healthy provider.
export async function fetchOfficialSeries(source: keyof typeof RELEASE_DAY): Promise<{ points: Point[]; via: string }> {
  if (source === 'bls_incorporated') return incorporatedSelfEmployed();
  return { points: parseCensusBfs(await text(CENSUS_BFS_MONTHLY_URL)), via: 'census.gov' };
}

export async function fetchOfficialSupply(): Promise<{ census_bfs_pbs: Point[]; bls_incorporated: Point[]; via: Record<string, string> }> {
  const [census, bls] = await Promise.all([fetchOfficialSeries('census_bfs_pbs'), fetchOfficialSeries('bls_incorporated')]);
  return { census_bfs_pbs: census.points, bls_incorporated: bls.points, via: { census_bfs_pbs: census.via, bls_incorporated: bls.via } };
}
