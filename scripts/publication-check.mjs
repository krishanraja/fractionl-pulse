// Daily publication check. Read-only, dependency-free, public data only.
//
// Replaces scheduled check-ins (Krish, 2026-10-23: "all of this needs to be
// antifragile, claude schedules suck"). .github/workflows/publication-check.yml
// runs it every day after the 06:00 ingest and the 06:40 rebuild; on failure it
// opens an issue assigned to Krish, and it closes that issue itself when the
// next run passes.
//
// It asserts what a reader would see, not what the pipeline says about itself:
//   - today's reading exists on the public API
//   - from the 2026-10-26 seam: method v2 with its link record, a band, a whole
//     number, no retired input among the contributors
//   - the page title and the RSS feed carry the reading (and its band from the seam)
//   - the changelog states the fixed link amount once a v2 reading exists
//   - no retired or replaced source still has a health row after the seam, and
//     every promoted trial input has one
//
// Run:  node scripts/publication-check.mjs [--json] [--seam=YYYY-MM-DD]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { publicationDay, requireDueDay } from './publication-day.mjs';
import { calendarDay, isDueReading, validBand } from '../supabase/functions/_shared/reading.ts';
import { changelogPage, citationIssues, homepageReading, methodologyPage } from './surface-evidence.mjs';
import { dailyDiscrepancies, citingDay, displaysReading, linkedMethod, publicationText, sameReading, supportedReading } from './reading-evidence.mjs';
import { dailyRows, dueReading } from './publication-evidence.mjs';
import { releaseChecks, releaseRecords } from './official-evidence.mjs';
import { historyGaps, validContributors } from './observations.mjs';
import { EVIDENCE_DAYS } from '../supabase/functions/_shared/fwi-method.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://pulse.fractionl.ai';
const s = readFileSync(join(ROOT, 'src/lib/supabase.ts'), 'utf8');
const SB = { url: s.match(/DEFAULT_SUPABASE_URL\s*=\s*'([^']+)'/)[1], key: s.match(/(eyJ[A-Za-z0-9._-]+)/)[1] };
const method = readFileSync(join(ROOT, 'supabase/functions/_shared/fwi-method.ts'), 'utf8');
// --seam=YYYY-MM-DD overrides the seam date, so the v2 checks can be shown to
// fail on a v1 day (a negative control) before the real seam arrives.
const SEAM = (process.argv.find((a) => a.startsWith('--seam=')) || '').split('=')[1] || method.match(/METHOD_V2_EFFECTIVE\s*=\s*'([^']+)'/)[1];
const list = (name) => [...method.match(new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`))[1].matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
// Retired inputs and the two the promoted trials replaced (hn, wikipedia_pageviews):
// none may appear among the contributors or keep a health row after the seam.
const RETIRED = [...list('RETIRED_AT_V2'), ...list('REPLACED_AT_V2')];
const PROMOTED = (readFileSync(join(ROOT, 'supabase/functions/_shared/trials.ts'), 'utf8').match(/PROMOTED\s*=\s*\[([^\]]*)\]/)?.[1].match(/'([a-z0-9_]+)'/g) || []).map((x) => x.slice(1, -1));
const JSON_MODE = process.argv.includes('--json');

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
async function get(url, json = true) {
  try {
    const r = await fetch(url, { headers: { ...(new URL(url).origin === SB.url ? { apikey: SB.key, Authorization: `Bearer ${SB.key}` } : {}), 'User-Agent': 'pulse-publication-check/1.0' }, signal: AbortSignal.timeout(30000) });
    return { status: r.status, body: !r.ok ? null : json ? await r.json().catch(() => null) : await r.text() };
  } catch { return { status: 0, body: null }; }
}

// The day whose reading is due: before 09:00 UTC that is yesterday
// (scripts/publication-day.mjs), so a late scheduled run never fails a day
// whose ingest has not run yet.
const today = publicationDay();
const { status, body: cur } = await get(`${SB.url}/functions/v1/fwi-api/current`);
check('public API answers', status === 200 && cur?.score, `HTTP ${status}`);
const asOf = cur?.meta?.asOf;
check("today's reading is published", isDueReading(asOf, new Date(), today), `asOf ${asOf}, today ${today}`);

if (calendarDay(asOf) && asOf >= SEAM) {
  const m = cur.meta.method;
  check('reading uses method v2 with its link record', linkedMethod(m),
    m ? `${m.id}, link ${m.link_offset} over n = ${m.link_window?.n}` : 'no method record');
  const b = cur.score?.band;
  check('reading is a whole number with a band', validBand(cur.score?.overall, b),
    `${cur.score?.overall} (${b?.low} to ${b?.high})`);
  const contributors = Array.isArray(cur.contributors) ? cur.contributors : [];
  const retiredIn = contributors.filter(c => c && RETIRED.includes(c.source)).map(c => c.source);
  check('dated, valid source votes', validContributors(contributors, asOf), `${contributors.length} contributors`);
  check('published votes support the reading and band', supportedReading(cur), publicationText(cur) || 'missing');
  check('citation matches the dated reading', citingDay(cur), cur?.meta?.citation || 'missing');
  const history = (await get(`${SB.url}/functions/v1/fwi-api/history?months=2`)).body?.history;
  check('history matches the current reading and method', sameReading(history, cur), asOf);
  const gaps = historyGaps(Array.isArray(history) ? history : [], today, SEAM);
  check('30 dated readings use the applicable method', !gaps.length, gaps.join(', ') || 'complete');
  const due = await dueReading(today, cur, history, SB, get);
  check('archive confirms the day due', !!due, publicationText(due) || `unverified ${today}`);
  const [rows, records, unconfirmed, methodPage] = await Promise.all([
    dailyRows(SB, today, asOf, EVIDENCE_DAYS).catch(() => null), releaseRecords(), citationIssues(cur, due),
    get(`${SITE}/methodology`, false),
  ]);
  check('dated citation opens the verified reading', !unconfirmed.length, unconfirmed.join(', ') || 'dated document confirmed');
  const document = methodologyPage(methodPage.status === 200 ? methodPage.body : null, cur.meta.owner);
  check('visible method gives votes, weights, sources and limits', document.method, 'method table and limits on /methodology');
  check('owner and corrections link agree with the API', document.owner, 'visible owner, email text and mail link on /methodology');
  const { study } = document;
  check('external comparison gives a date, r, n and confidence interval',
    !!study && typeof cur.meta.validation?.status === 'string' && cur.meta.validation.status.trim().length > 0,
    study ? `${study.dated}, r = ${study.r} across ${study.n} weeks, 95% CI ${study.low} to ${study.high}` : 'study incomplete');
  const discrepant = new Set([...dailyDiscrepancies(cur, rows), ...(due && due !== cur ? dailyDiscrepancies(due, rows) : [])]);
  check('all votes match their dated observations', !discrepant.size, [...discrepant].join(', ') || 'matched');
  const differences = [...releaseChecks(cur, rows, records), ...(due && due !== cur ? releaseChecks(due, rows, records) : [])]
    .filter(r => r.issue).map(r => `${r.source} on ${r.day} (${r.issue})`);
  check('official votes match their dated evidence', !differences.length, differences.join(', ') || 'no contradiction');
  check('no retired input among the contributors', retiredIn.length === 0, retiredIn.join(', ') || `${(cur.contributors || []).length} contributors`);
  const changelog = await get(`${SITE}/changelog`, false);
  check('changelog states the fixed link amount', changelog.status === 200 && changelogPage(changelog.body, m), 'offset and link window on /changelog');
  const healthRead = await get(`${SB.url}/rest/v1/data_source_health?select=source&pipeline=eq.fwi`);
  const health = Array.isArray(healthRead.body) ? healthRead.body.filter(row => row?.source) : [];
  const stale = health.map((h) => h.source).filter((x) => RETIRED.includes(x));
  check('no health row left for a retired or replaced input', healthRead.status === 200 && health.length > 0 && stale.length === 0, stale.join(', ') || 'none');
  const unwatched = PROMOTED.filter((p) => !health.some((h) => h.source === p));
  check('every promoted input has a health row', PROMOTED.length > 0 && unwatched.length === 0, unwatched.join(', ') || PROMOTED.join(', '));
}

const home = (await get(`${SITE}/`, false)).body;
const title = (home || '').match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
const shown = publicationText(cur);
check('page title carries the reading', asOf >= SEAM ? displaysReading(title, cur) : /Fractional Working Index: \d/.test(title), title);

// The RSS feed is a surface too (point 4: the band on every surface). Found
// 2026-10-26: its titles still read "46 (Stable)" after the seam.
if (shown && asOf >= SEAM) {
  check('homepage quote matches the dated API reading', homepageReading(home, cur), shown);
  const feed = (await get(`${SB.url}/functions/v1/fwi-feed?format=json`)).body;
  const top = feed?.items?.[0];
  check('RSS feed carries the reading with its band', top?.date === asOf && displaysReading(top?.title, cur), top?.title ?? 'no feed item');
}

requireDueDay(today);
const failed = results.filter((r) => !r.ok);
if (JSON_MODE) console.log(JSON.stringify({ date: today, seam: SEAM, ok: failed.length === 0, results }, null, 2));
else {
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} — ${r.detail}`);
  console.log(`\n${results.length - failed.length}/${results.length} publication checks passed for ${today}`);
}
process.exit(failed.length ? 1 : 0);
