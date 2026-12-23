// Citability score, computed from live evidence. Read-only unless --record.
//
// docs/CITABILITY.md defines ten points. This scores every one of them against
// what a stranger can check: the public API, the public pages and the public
// `signals` table, with the public key. Nothing here reads a secret.
//
// Why it exists (Krish, 2026-10-26): "the overall north star of this
// repository is that we maintain 10/10 data collection consistently for a
// number of months so that this becomes a sellable product eventually." A score
// that is re-scored by hand on a good day says nothing about months; a score
// recorded every day, by a machine, from the evidence, does.
//
//   node scripts/citability.mjs             print today's score
//   node scripts/citability.mjs --json      the same as JSON
//   node scripts/citability.mjs --date=YYYY-MM-DD   score as of a day (negative control)
//   node scripts/citability.mjs --record    also append today's line to
//                                           docs/citability-log.jsonl (once per
//                                           date) and print the 10/10 streak
//   node scripts/citability.mjs --due       exit 0 when the due day has no line
//                                           yet, 3 when it has. No live reads.
//   node scripts/citability.mjs --recorded  verified log summary only (JSON)
//
// Two rules make point 2 hold up over months (docs/CITABILITY.md, "How it is
// measured"):
//   - Monthly official series (Census, BLS) are judged on their release record,
//     read with the pipeline's own code: a day is delivered when the reading
//     that day had a release no more than three months old, and the series
//     moves when its score changed across the releases of the last 62 days.
//     They must also vote in today's reading, so collection itself is tested.
//   - An input with too little history to judge is PENDING, never a pass.
import { mcpRequest } from './mcp-request.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { changelogPage, citationIssues, homepageReading, methodologyPage } from './surface-evidence.mjs';
import { dailyDiscrepancies, publicationText, citingDay, displaysReading, indexTool, sameReading, supportedReading } from './reading-evidence.mjs';
import { dailyEvidence, historyGaps, MONTHLY, validContributors } from './observations.mjs';
import { readGoal, streakWindow, timingNote } from './streak-window.mjs';
import { calendarDay, isDueReading, validBand } from '../supabase/functions/_shared/reading.ts';
import { addDays as shift, METHOD_V2_EFFECTIVE as SEAM, V2_SOURCES as V2, officialScore } from '../supabase/functions/_shared/fwi-method.ts';
import { releaseChecks, releaseRecords } from './official-evidence.mjs';
import { RELEASE_DAY } from '../supabase/functions/_shared/official-supply.ts';
import { dirname, join } from 'node:path';
import { dailyLog, reconcile, recordedDay } from './citability-log.mjs';
import { dailyRows, dueReading } from './publication-evidence.mjs';
import { publicationDay, requireDueDay } from './publication-day.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://pulse.fractionl.ai';
const LOG = join(ROOT, 'docs/citability-log.jsonl');
const s = readFileSync(join(ROOT, 'src/lib/supabase.ts'), 'utf8');
const SB = { url: s.match(/DEFAULT_SUPABASE_URL\s*=\s*'([^']+)'/)[1], key: s.match(/(eyJ[A-Za-z0-9._-]+)/)[1] };
const ingest = readFileSync(join(ROOT, 'supabase/functions/ingest-signals/index.ts'), 'utf8');
const PROBATIONARY = [...(ingest.match(/PROBATIONARY_SOURCES[^=]*=\s*\[([\s\S]*?)\]/)?.[1] || '').matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);

const JSON_MODE = process.argv.includes('--json');
const RECORD = process.argv.includes('--record');

// --date=YYYY-MM-DD scores as if on that day: a negative control (a future
// date must fail point 1). Never combined with --record.
// Without --date, "today" is the day whose reading is due (scripts/publication-day.mjs):
// a late scheduled run before 09:00 UTC scores and records the day before.
const override = process.argv.find(x => x.startsWith('--date='));
const today = override === undefined ? publicationDay() : override.slice(7);
if (!calendarDay(today)) throw new Error('Expected a calendar date YYYY-MM-DD');
// The target is the North Star metric block's (docs/NORTH_STAR.md), not a copy.
const goal = readGoal(readFileSync(join(ROOT, 'docs/NORTH_STAR.md'), 'utf8'));
const { target } = goal;
if (process.argv.includes('--recorded')) {
  if (RECORD) throw new Error('A recorded summary is read-only');
  const summary = recordedDay(dailyLog(LOG).days, today);
  if (!summary.recorded || !target) throw new Error('Missing score or North Star target');
  console.log(JSON.stringify({ date: today, ...summary, streak_target_days: target }));
  process.exit(0);
}
if (process.argv.includes('--due')) {
  const recorded = dailyLog(LOG).days.has(today);
  console.log(JSON_MODE ? JSON.stringify({ date: today, recorded }) : `${today} is ${recorded ? 'already' : 'not yet'} recorded in docs/citability-log.jsonl`);
  process.exit(recorded ? 3 : 0);
}
if (RECORD && process.argv.some((x) => x.startsWith('--date='))) throw new Error('--record scores today only');
const H = { apikey: SB.key, Authorization: `Bearer ${SB.key}`, 'User-Agent': 'pulse-citability/1.0' };
async function get(url, json = true) {
  try {
    const headers = new URL(url).origin === SB.url ? H : { 'User-Agent': H['User-Agent'] };
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return { status: r.status, body: null };
    return { status: r.status, body: json ? await r.json().catch(() => null) : await r.text() };
  } catch (e) { return { status: 0, body: null, error: e.message }; }
}
const points = [];
const score = (n, name, value, evidence, gap = null) => points.push({ n, name, value, evidence, gap });

// ---- reads -----------------------------------------------------------------
const cur = (await get(`${SB.url}/functions/v1/fwi-api/current`)).body;
const history = (await get(`${SB.url}/functions/v1/fwi-api/history?months=2`)).body?.history;
const hist = Array.isArray(history) ? history : [];
const asOf = cur?.meta?.asOf;
const v2 = calendarDay(asOf) && asOf >= SEAM;
const band = cur?.score?.band;
const shown = publicationText(cur);
const due = await dueReading(today, cur, hist, SB, get);
const dueShown = publicationText(due);
const dueVotes = Array.isArray(due?.contributors) ? due.contributors.filter(c => c && c.scored !== false) : [];
const sources = Object.keys(V2);
const contributors = Array.isArray(cur?.contributors) ? cur.contributors : [];
const votes = contributors.filter(c => c && c.scored !== false);
const validVotes = validContributors(contributors, asOf);
const allVotes = validVotes && sources.every(source => votes.some(c => c.source === source));
const dueAllVotes = validContributors(due?.contributors, today) &&
  sources.every(source => dueVotes.some(v => v.source === source));
const official = await releaseRecords();
const monthsBetween = (period, day) => { const [y, m] = period.split('-').map(Number); const [Y, M] = day.split('-').map(Number); return (Y - y) * 12 + (M - m); };
const signals = await dailyRows(SB, today, asOf);
const discrepancies = new Set([...dailyDiscrepancies(cur, signals), ...(due !== cur ? dailyDiscrepancies(due, signals) : [])]);
const releases = [...releaseChecks(cur, signals, official), ...(due !== cur ? releaseChecks(due, signals, official) : [])];
for (const { day, source, issue } of releases) {
  // An unavailable release already costs delivery under point 2. An actual
  // contradiction with a measured vote also invalidates construction.
  if (issue && issue !== 'release unavailable') discrepancies.add(`${source} on ${day} (${issue})`);
}
const [home, methodology, changelog, feed, llms, unconfirmed] = await Promise.all([
  get(`${SITE}/`, false), get(`${SITE}/methodology`, false), get(`${SITE}/changelog`, false),
  get(`${SB.url}/functions/v1/fwi-feed?format=json`), get(`${SITE}/llms.txt`, false), citationIssues(cur, due),
]);
const mcp = await fetch(`${SB.url}/functions/v1/mcp`, {
  ...mcpRequest(1, 'tools/list'), signal: AbortSignal.timeout(30000),
})
  .then(async (r) => ({ status: r.status, text: await r.text() })).catch(() => ({ status: 0, text: '' }));

// ---- 1 Fresh ---------------------------------------------------------------
{
  const missing = historyGaps(hist, today, SEAM);
  const consistent = !!due && sameReading(hist, cur);
  const ok = isDueReading(asOf, new Date(), today) && missing.length === 0 && consistent;
  score(1, 'Fresh', ok ? 1 : 0, `due ${today}, latest ${asOf}; ${30 - missing.length}/30 days in /fwi-api/history`, ok ? null : !consistent ? 'Missing or inconsistent due and current readings' : `missing: ${missing.join(', ') || 'today'}`);
}

// ---- 2 Inputs collecting, continuous, moving -------------------------------
const inputs = {};
{
  const gaps = [], pending = [];
  for (const src of sources) {
    if (MONTHLY.includes(src)) {
      const { series, error } = official[src];
      const voted = dueVotes.some(c => c.source === src && c.asOf === today);
      if (!series) { gaps.push(`${src}: release record unreadable (${error})`); inputs[src] = { pillar: V2[src], error }; continue; }
      const missed = [], scores = new Set();
      for (let d = shift(today, -61); d <= today; d = shift(d, 1)) {
        const o = officialScore(series, d, RELEASE_DAY[src]);
        if (o) scores.add(o.score);
        if (d >= shift(today, -29) && (!o || monthsBetween(o.period, d) > 3)) missed.push(d);
      }
      const delivered = 30 - missed.length;
      inputs[src] = { pillar: V2[src], basis: 'release record', delivered, pct: Math.round((delivered / 30) * 1000) / 10, missed, misses_left: Math.max(0, 3 - missed.length),
        movement_window_days: 62, distinct_values: scores.size, moved: scores.size > 1, judgeable: true, voted_today: voted, clear_on: missed.length > 3 ? shift(missed.at(-4), 30) : null };
      if (delivered < 27) gaps.push(`${src} release current on ${delivered}/30 days`);
      if (scores.size < 2) gaps.push(`${src} did not move across its releases in 62 days`);
      if (!voted) gaps.push(`${src} did not vote on ${today}`);
      continue;
    }
    const ev = dailyEvidence(signals, src, today);
    inputs[src] = ev;
    if (ev.delivered < 27) gaps.push(`${src} delivered ${ev.delivered}/30 days${ev.clear_on ? ` (clears ${ev.clear_on} if it misses no more)` : ''}`);
    if (!ev.judgeable) pending.push(`${src} (${ev.stored_days} stored days, needs 14 to judge movement)`);
    else if (!ev.moved) gaps.push(`${src} did not move in 28 days`);
  }
  if (PROBATIONARY.length) gaps.push(`probationary sources awaiting a decision: ${PROBATIONARY.join(', ')}`);
  const wrongCount = !v2 || !dueAllVotes;
  if (wrongCount) gaps.push(`contributors do not list all ${sources.length} composite inputs`);
  // Pending is not a pass: a point is 1 only when every input has been judged.
  // 1: every input passes and none is pending. 0.5 ("partly true, the gap
  // named"): at least 7 of 10 inputs pass every check. Otherwise 0.
  const failing = sources.filter((x) => gaps.some((g) => g.startsWith(`${x} `) || g.startsWith(`${x}:`)) || pending.some((p) => p.startsWith(`${x} `)));
  const passShare = (sources.length - failing.length) / sources.length;
  const value = failing.length === 0 && !PROBATIONARY.length && !wrongCount ? 1 : passShare >= 0.7 ? 0.5 : 0;
  score(2, 'Inputs collecting, continuous and moving', value,
    `${sources.length - failing.length} of ${sources.length} composite inputs pass every check (delivered on 27+ of 30 days, moved in their window)`,
    [...gaps, ...pending.map((p) => `pending: ${p}`)].join('; ') || null);
}

// ---- 3 Construction --------------------------------------------------------
{
  const m = cur?.meta?.method;
  const scored = votes;
  const perSource = new Set(scored.map((c) => c.source)).size === scored.length;
  const ok = v2 && perSource && allVotes && dueAllVotes && supportedReading(cur) && !discrepancies.size;
  score(3, 'Built so a careful analyst accepts it', ok ? 1 : 0, `${m?.id ?? 'no method record'}; ${scored.length} scored contributors, one per source: ${perSource}`, ok ? null : discrepancies.size ? `vote evidence: ${[...discrepancies].join(', ')}` : 'the dated method, votes, pillars or weights do not support the published reading');
}

// ---- 4 Precision and band --------------------------------------------------
{
  const title = home.body?.match?.(/<title>([^<]*)<\/title>/)?.[1] ?? '';
  const top = feed.body?.items?.[0];
  const checks = {
    api: validBand(cur?.score?.overall, band),
    citation: citingDay(cur),
    title: displaysReading(title, cur),
    headline: homepageReading(home.body, cur),
    feed: top?.date === asOf && displaysReading(top?.title, cur),
  };
  const bad = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  score(4, 'Honest precision and a stated band', bad.length ? 0 : 1, `${shown ?? cur?.score?.overall} on API, citation, page, title and RSS`, bad.length ? `no band on: ${bad.join(', ')}` : null);
}

// ---- 5 Sources per number --------------------------------------------------
{
  const c = contributors;
  const ok = validVotes;
  score(5, 'Sources visible per number', ok ? 1 : 0, `${c.length} contributors with name, value and as-of date`, ok ? null : 'contributors missing or incomplete');
}

const document = methodologyPage(methodology.status === 200 ? methodology.body : null, cur?.meta?.owner);

// ---- 6 Validation with n ---------------------------------------------------
{
  const { study } = document;
  const status = cur?.meta?.validation?.status;
  const ok = !!study && typeof status === 'string' && !!status.trim();
  const evidence = study ? `${study.dated}, r = ${study.r} across ${study.n} weeks, 95% CI ${study.low} to ${study.high}` : 'no complete study';
  score(6, 'External validation stated with its n', ok ? 1 : 0,
    `/methodology#validation ${evidence}, API status "${status || 'none'}"`,
    ok ? null : 'validation needs a dated official comparison with r, n, confidence interval and API status');
}

// ---- 7 Methodology page ----------------------------------------------------
{
  const ok = document.method;
  score(7, 'A methodology page people can quote', ok ? 1 : 0,
    `/methodology HTTP ${methodology.status}, visible method, weights, inputs and limits checked`,
    ok ? null : 'methodology page missing, incomplete or inconsistent with the method');
}

// ---- 8 Changelog -----------------------------------------------------------
{
  const ok = changelog.status === 200 && changelogPage(changelog.body, cur?.meta?.method);
  score(8, 'A changelog of methodology seams', ok ? 1 : 0, `/changelog HTTP ${changelog.status}; seam entry and its fixed link amount present`, ok ? null : 'changelog missing the seam entry, its link amount, or has an unfilled placeholder');
}

// ---- 9 Citation and machine access -----------------------------------------
{
  const checks = { citation: !unconfirmed.length, history: hist.length > 0 && sameReading(hist, cur), llms: llms.status === 200 && /pulse\.fractionl\.ai/.test(llms.body || ''), mcp: mcp.status === 200 && indexTool(mcp.text) };
  const bad = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  score(9, 'Stable citation URL, suggested citation and machine access', bad.length ? 0 : 1, 'Dated citation, returned document, /fwi-api/history, llms.txt, MCP tools/list',
    bad.length ? `failing: ${[...bad, ...unconfirmed].join(', ')}` : null);
}

// ---- 10 Owner and contact --------------------------------------------------
{
  const ok = document.owner;
  score(10, 'A named owner and a contact', ok ? 1 : 0, 'Krish Raja and hello@krishraja.com on /methodology and in meta.owner', ok ? null : 'owner or contact missing, or a dead fractionl.ai address shown');
}

const total = points.reduce((a, p) => a + p.value, 0);
const record = { date: today, score: total, as_of: due?.meta.asOf ?? null, reading: dueShown, points: Object.fromEntries(points.map((p) => [p.n, p.value])), gaps: points.filter((p) => p.gap).map((p) => `${p.n}: ${p.gap}`) };

// ---- record and streak -----------------------------------------------------
if (!override && !RECORD) requireDueDay(today);
const summary = reconcile(LOG, record, RECORD);
const { streak_days_at_10: streak, first_10: first10 } = summary;

const outlook = streakWindow({ ...record, ...summary, inputs }, goal);
if (JSON_MODE) console.log(JSON.stringify({ ...record, ...summary, outlook, latest_as_of: asOf, streak_target_days: target, inputs, points }, null, 2));
else {
  console.log(timingNote(outlook));
  console.log(`Daily record: ${summary.recorded?.score ?? "missing"}. Current check follows.`);
  console.log(`CITABILITY ${total} / 10 on ${today} (reading ${dueShown ?? 'unverified'}, latest ${asOf ?? 'missing'})\n`);
  for (const p of points) console.log(`${String(p.value).padEnd(3)} ${p.n}. ${p.name}\n      ${p.evidence}${p.gap ? `\n      gap: ${p.gap}` : ''}`);
  console.log('\nInputs (point 2):');
  for (const [src, i] of Object.entries(inputs)) {
    const moved = !i.judgeable ? 'pending' : i.moved ? 'yes' : 'NO';
    const delivery = i.clear_on ? `  delivery clears ${i.clear_on}` : '';
    const variation = i.movement_lost_if_flat_on ? `  movement lost if flat on ${i.movement_lost_if_flat_on}` : '';
    console.log(`  ${src.padEnd(18)} ${String(i.delivered ?? '?').padStart(2)}/30 delivered  misses left ${i.misses_left ?? '?'}` +
      `  moved ${moved} (${i.movement_window_days ?? '?'}d, ${i.distinct_values ?? '?'} values)${delivery}${variation}`);
  }
  console.log(`\nStreak at 10/10: ${streak}${target ? ` of ${target}` : ''} day(s)${first10 ? `, first 10 on ${first10}` : ', not yet reached'}; ${summary.recorded_days} day(s) recorded in docs/citability-log.jsonl`);
}
