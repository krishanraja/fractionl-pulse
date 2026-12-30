// Small, dependency-free checks of the specific documents Pulse publishes.
// These inspect public HTML before hydration. Browser journeys cover the UI.
import { label } from '../supabase/functions/_shared/calculation.ts';
import { calendarDay } from '../supabase/functions/_shared/reading.ts';
import { citationText, SITE } from '../supabase/functions/_shared/publication.ts';
import { METHOD_V3_ID, PILLAR_WEIGHTS, V2_SOURCES } from '../supabase/functions/_shared/fwi-method.ts';
import { citingDay, displaysReading, linkPublished, publicationText } from './reading-evidence.mjs';

// These controlled templates also run in a no-install reporting job. Skip
// native hidden subtrees before looking for evidence. CSS rules, clipping
// and hydration still need a rendered check.
const emptyTag = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
function hidden(tag, attributes) {
  const names = new Map();
  for (const m of attributes.matchAll(/\s+([^\s="'<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) {
    names.set(m[1].toLowerCase(), (m[2] ?? m[3] ?? m[4] ?? '').trim().toLowerCase());
  }
  if (names.has('hidden') || names.has('inert') || names.get('aria-hidden') === 'true') return true;
  if ((tag === 'dialog' || tag === 'details') && !names.has('open')) return true;
  return /(?:^|;)\s*(?:display\s*:\s*none|(?:content-)?visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?%?)\s*(?:!important\s*)?(?:;|$)/i
    .test(names.get('style') ?? '');
}
function markup(page) {
  if (typeof page !== 'string') return '';
  const document = page.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  let container = '', depth = 0, start = 0, result = '';
  for (const token of document.matchAll(/<(\/?)([a-z][\w:-]*)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi)) {
    const tag = token[2].toLowerCase();
    if (container) {
      if (tag === container) depth += token[1] ? -1 : 1;
      if (!depth) {
        start = token.index + token[0].length;
        container = '';
      }
    } else if (!token[1] && hidden(tag, token[3])) {
      result += document.slice(start, token.index);
      start = token.index + token[0].length;
      if (!emptyTag.test(tag)) { container = tag; depth = 1; }
    }
  }
  return container ? '' : result + document.slice(start);
}

function mainContent(html) {
  const found = [...html.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main>/gi)];
  return found.length === 1 ? found[0][1] : '';
}

const text = page => page.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&minus;|−/g, '-')
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
function one(page, pattern) {
  const found = [...page.matchAll(pattern)];
  return found.length === 1 ? text(found[0][1]) : '';
}

// The current documents use an article inside main. The earlier published
// template used a bare article. Never borrow owner details from the footer.
function article(html) {
  const container = /<main\b/i.test(html) ? mainContent(html) : html;
  const articles = [...container.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)];
  return articles.length === 1 ? articles[0][1] : '';
}
function part(body, heading) {
  const sections = [...body.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2\b|$)/gi)]
    .filter(s => heading.test(text(s[1])));
  return sections.length === 1 ? sections[0][2] : '';
}

// Check the declared pillar weights, not the effective weights on a day
// when a pillar is absent. Look for each input only in its assigned pillar.
const names = {
  adzuna:'Adzuna', serpapi_jobs:'Google Jobs', sec_edgar:'SEC',
  census_bfs_pbs:'Census', bls_incorporated:'BLS', serpapi_linkedin:'LinkedIn',
  newsapi:'NewsAPI', trial_hn_wide:'Hacker News', trial_wikipedia:'Wikipedia', trial_trends:'Google Trends',
};
function explainsVotes(section) {
  const paragraphs = [...section.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => text(m[1]));
  if (!paragraphs.some(p => /\bone vote per source\b/i.test(p) && /\b(?:averaged|several rows|one value)\b/i.test(p))) return false;
  const rows = [...section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m =>
    [...m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => text(cell[1]))).filter(r => r.length);
  return rows.length === Object.keys(PILLAR_WEIGHTS).length && Object.entries(PILLAR_WEIGHTS).every(([pillar, fraction]) => {
    const matching = rows.filter(r => r[0].toLowerCase() === pillar);
    if (matching.length !== 1 || matching[0].length !== 3) return false;
    const [, weight, inputs] = matching[0];
    return weight === `${Math.round(fraction * 100)}%` && !!inputs && Object.entries(V2_SOURCES).every(([id, assigned]) =>
      !!names[id] && new RegExp(`\\b${names[id]}\\b`).test(inputs) === (pillar === assigned));
  });
}

function corrections(body, owner) {
  const address = 'hello@krishraja.com';
  if (owner?.name !== 'Krish Raja' || owner.corrections !== address) return false;
  const lines = [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(p => p[1])
    .filter(line => /\b(?:Owner|Corrections):/i.test(text(line)));
  if (lines.length !== 1 || !/\bOwner:\s*Krish Raja\b.*\bCorrections:\s*hello@krishraja\.com\b/i.test(text(lines[0]))) return false;
  const links = [...lines[0].matchAll(/<a\b[^>]*\shref=["'](mailto:[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  return links.length === 1 && links[0][1] === 'mailto:' + address && text(links[0][2]) === address;
}

export function methodologyPage(page, owner) {
  const html = markup(page);
  const body = article(html);
  const title = one(html, /<title>([\s\S]*?)<\/title>/gi);
  const heading = one(body, /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi);
  const rules = part(body, /\bmethod\b.*26 October 2026.*\bv2\b/i);
  const limits = text(part(body, /^Limits$/i));
  const method = /^How the Fractional Working Index is made\b/.test(title) &&
    /^How the Fractional Working Index is made\b/.test(heading) &&
    explainsVotes(rules) && /\bUS only\b/i.test(limits) && /\bno input counts actual fractional engagements\b/i.test(limits);
  return {
    method,
    owner: corrections(body, owner) && !/@fractionl\.ai\b/i.test(html),
    study: validationStatement(body),
  };
}

export function changelogPage(page, method) {
  const html = markup(page);
  const body = article(html);
  const seam = part(body, method?.id === METHOD_V3_ID ? /^11 January 2027:\s*method v3\b/i : /^26 October 2026:\s*method v2\b/i);
  return /\bFractional Working Index changelog\b/i.test(one(body, /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)) &&
    !/\{\{/.test(html) && (text(body).match(/\bFixed at the first v2 run\b/gi) || []).length === 1 &&
    linkPublished(seam, method);
}

export function homepageReading(page, current) {
  const html = markup(page);
  const body = mainContent(html);
  const shown = publicationText(current);
  if (!shown || !displaysReading(one(html, /<title>([\s\S]*?)<\/title>/gi), current)) return false;
  if ((html.match(/<h1\b/gi) ?? []).length !== 1 || one(body, /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi) !== 'Fractional Working Index (FWI)') return false;
  const main = text(body);
  const quote = `${shown} / 100 (${label(current.score.overall)})`;
  const day = current.meta.asOf;
  if (!calendarDay(day)) return false;
  // Both the earlier "as of" line and the current dated heading are public.
  const start = main.replace(/^Fractional Working Index \(FWI\)\s*/, '');
  const dated = `Reading of ${day} ${quote}`;
  if (/<time\b/i.test(html) && one(body, /<time datetime="([^"]+)"/gi) !== day) return false;
  return (start.startsWith(dated) && (!start[dated.length] || /[\s.,]/.test(start[dated.length]))) ||
    (start.startsWith(quote) && start.slice(quote.length, quote.length + 110).match(/\bas of (\d{4}-\d\d-\d\d)\b/)?.[1] === day);
}

// A department or an acronym alone does not identify the comparison.
// These named official series are outside the measured composite.
function heldOut(row) {
  if (/\b(?:in[- ]sample|NAICS\s*54|used in (?:the )?(?:score|index)|incorporated self[- ]employ\w*)\b/i.test(row)) return false;
  return [
    /\bCensus (?:BFS )?(?:weekly (?:high[- ]propensity )?|high[- ]propensity )business applications\b/i,
    /\bCensus BFS weekly\b/i,
    /\b(?:initial jobless claims|FRED ICSA)\b/i,
    /\bJOLTS (?:openings in )?professional(?: and business)? services\b/i,
    /\bSEC 8-K (?:filings announcing )?interim (?:appointments|chief financial|chief executive)\b/i,
  ].some(pattern => pattern.test(row));
}

function study(row) {
  if (!/\b95%\s+(?:CI\b|confidence interval\b)/i.test(row)) return null;
  const r = row.match(/\br\s*=\s*(-?\d+(?:\.\d+)?)(?![\d.])/i);
  const n = row.match(/\b(\d+) weeks\b/);
  const interval = row.match(/\b95%\s+(?:CI|confidence interval)[: ]+\s*(-?\d+(?:\.\d+)?)\s+to\s+(-?\d+(?:\.\d+)?)(?=[\s,]|\.?(?:$|\s))/i);
  if (!r || !n || !interval) return null;
  // Keep the comparison attached to its own statistics. A reference to a
  // pending official test cannot qualify a result about another variable.
  const comparisons = row.slice(0, r.index).split(/\b(?:vs\.?|versus|compared (?:with|to)|against)\s+/i);
  const measure = comparisons.at(-1);
  if (comparisons.length > 2 || !heldOut(measure) || /[.!?]\s|\bpending\b/i.test(measure) ||
      (row.match(/\br\s*=/gi) ?? []).length !== 1 || (row.match(/\b\d+ weeks\b/gi) ?? []).length !== 1) return null;
  const [value, count, low, high] = [r[1], n[1], interval[1], interval[2]].map(Number);
  return Number.isSafeInteger(count) && count > 0 && low >= -1 && high <= 1 && low < high &&
    value >= low && value <= high ? { r:value, n:count, low, high } : null;
}

export function validationStatement(page, now = new Date()) {
  const html = markup(page);
  const starts = [...html.matchAll(/<(h2|div|section)\b[^>]*\sid=["']validation["'][^>]*>/gi)];
  if (starts.length !== 1) return null;
  const fragment = html.slice(starts[0].index + starts[0][0].length).split(/<h[12]\b|<\/(?:main|section|div)>/i, 1)[0];
  const section = text(fragment);
  const dated = section.match(/\bAs of (\d{1,2} [A-Z][a-z]+ \d{4})\b/)?.[1];
  const instant = new Date(`${dated} UTC`);
  if (!dated || !Number.isFinite(instant.getTime()) || instant > now ||
      instant.toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric', timeZone:'UTC' }) !== dated ||
      !/\b95%\s+(?:CI\b|confidence interval\b)/i.test(section)) return null;
  // A date, sample count, coefficient and interval from different studies
  // cannot be combined into evidence for a single comparison.
  const rows = [...fragment.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const candidates = [];
  if (rows.length) {
    const headers = [...rows[0][1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(v => text(v[1]));
    const ci = headers.findIndex(title => /^95%\s+(CI|confidence interval)$/i.test(title));
    if (ci < 0) return null;
    for (const [, row] of rows.slice(1)) {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(v => text(v[1]));
      if (cells.length !== headers.length) continue;
      cells[ci] = `95% CI ${cells[ci]}`;
      candidates.push(cells.join(' '));
    }
  } else {
    const paragraphs = [...fragment.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(p => text(p[1]));
    candidates.push(...(paragraphs.length ? paragraphs : [section]));
  }
  const result = candidates.map(study).find(Boolean);
  return result ? { dated, ...result } : null;
}

export function archivedPage(page, reading, now = new Date()) {
  const html = markup(page);
  const body = mainContent(html);
  const day = reading?.meta?.asOf, shown = publicationText(reading);
  if (!calendarDay(day) || !shown) return false;
  const { overall, band } = reading.score;
  const coverage = reading.meta.dataCompleteness;
  const quote = citationText(day, overall, band, coverage, now);
  const title = `Fractional Working Index on ${day} · ${shown}, ${label(overall)} | Pulse by Fractionl`;
  const canonical = `${SITE}/reading?week=${day}`;
  const bandLine = `Band ${band.low} to ${band.high}. Data coverage ${Math.round(coverage * 100)}%.`;
  return !!quote && one(html, /<title>([\s\S]*?)<\/title>/gi) === title &&
    one(html, /<link rel="canonical" href="([^"]+)"/gi) === canonical &&
    one(body, /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi) === 'Fractional Working Index' &&
    one(body, /<time datetime="([^"]+)"/gi) === day && one(body, /<time\b[^>]*>([\s\S]*?)<\/time>/gi) === day &&
    one(body, /<p class="reading">([\s\S]*?)<\/p>/gi) === `${overall} ${label(overall)}` &&
    one(body, /<p>(Band [\s\S]*?)<\/p>/gi) === bandLine &&
    one(body, /<p class="citation">([\s\S]*?)<\/p>/gi) === quote;
}

// A citation in a response is evidence to compare, never an arbitrary URL to
// follow. Accept the documented same-origin redirect once. Send no API key.
async function destination(reading, request, origin) {
  const day = reading?.meta?.asOf;
  if (!calendarDay(day) || !publicationText(reading)) return 'unverifiable reading';
  const url = `${origin}/?week=${day}`;
  const options = { redirect:'manual', cache:'no-store', signal:AbortSignal.timeout(15000) };
  try {
    let response = await request(url, options);
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      const expected = `${origin}/reading?week=${day}`;
      if (!location || new URL(location,url).href !== expected) return 'unexpected redirect';
      response = await request(expected, options);
    }
    if (response.status !== 200) return `HTTP ${response.status}`;
    if (!/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '')) return 'no HTML document';
    if (!archivedPage(await response.text(),reading)) return 'dated document does not match';
    return null;
  } catch { return 'dated document unavailable'; }
}

// A preview can use its own route. The document and citation must still
// name the canonical URL. Never infer the origin from a supplier response.
export async function citationIssues(current, due, request = fetch, origin = SITE) {
  const issues = [];
  if (!citingDay(current) || !current.meta.citation.endsWith(`/?week=${current.meta.asOf}`)) {
    issues.push('suggested citation lacks the matching dated link');
  }
  const readings = due && due !== current ? [current,due] : [current];
  const checks = await Promise.all(readings.map(r => destination(r,request,origin)));
  checks.forEach((issue, i) => {
    if (issue) issues.push(`${readings[i]?.meta?.asOf ?? 'undated'}: ${issue}`);
  });
  return issues;
}
