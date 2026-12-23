// A feed item must survive a changed homepage, disabled JS and a restated
// historical reading. The server may only use the public, anonymous read.
import { archiveReading, type ArchiveRow } from '../supabase/functions/_shared/published.ts';
import { calendarDay } from '../supabase/functions/_shared/reading.ts';
import { label } from '../supabase/functions/_shared/calculation.ts';
import { citationText, SITE } from '../supabase/functions/_shared/publication.ts';
import { inputNames } from '../supabase/functions/_shared/input-names.ts';

const fields = 'date,overall_score,demand_score,supply_score,momentum_score,confidence,weights,metadata';
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
type Settings = { VITE_SUPABASE_URL?: string; VITE_SUPABASE_ANON_KEY?: string; VITE_SUPABASE_PUBLISHABLE_KEY?: string };

function documentFor(day: string | null, row: ArchiveRow | null, status: number, now: Date) {
  const band = row?.metadata?.band;
  const simulated = row?.metadata?.data_quality?.supply === 'simulated_estimate';
  const score = row && (band ? String(row.overall_score) : row.overall_score.toFixed(1));
  const line = row && citationText(row.date, row.overall_score, band, row.confidence, now, { estimated: simulated });
  const title = row && line
    ? `Fractional Working Index on ${row.date} · ${score}${band ? ` (${band.low} to ${band.high})` : ''}, ${label(row.overall_score)}${simulated ? ' · Simulated supply' : ''}`
    : day ? `No verified reading for ${day}` : 'Invalid reading date';
  const carried = band ? row?.metadata?.votes?.filter(v => v.carried) : [];
  const quote = row && line ? `
    <p class="date"><time datetime="${day}">${day}</time> · US fractional leadership</p>
    <h1>Fractional Working Index</h1>
    ${simulated ? '<p><strong>Restated with simulated supply.</strong> The availability component is an estimate.</p>' : ''}
    <p class="reading"><strong>${score}</strong> ${label(row.overall_score)}</p>
    <p>${band ? `Band ${band.low} to ${band.high}.` : 'Earlier method. Published without a band.'} Data coverage ${Math.round(row.confidence * 100)}%.</p>
    ${carried?.map(v => `<p>${escape(inputNames[v.source])} used the observation from ${v.as_of}.</p>`).join('') ?? ''}
    <h2>Citation</h2>
    <p class="citation">${escape(line)}</p>
    <p>This US index measures hiring activity, executive availability and market interest. It has yet to pass external validation. This page shows the latest verified version of the dated reading.</p>`
    : `<h1>${title}</h1><p>${status === 400 ? 'Use a single calendar date in YYYY-MM-DD format, up to today.' :
      status === 404 ? 'There is no public reading for that day.' : 'Pulse could not verify this date. Try again later.'} No other day has been substituted.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<title>${title} | Pulse by Fractionl</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${row ? `<link rel="canonical" href="${SITE}/reading?week=${day}">` : '<meta name="robots" content="noindex">'}
<style>
  body{margin:0;background:#fbf7ed;color:#07172a}
  .reading-document{box-sizing:border-box;max-width:44rem;margin:auto;padding:clamp(1rem,5vw,3rem);font:1rem/1.55 Georgia,serif;overflow-wrap:anywhere}
  .reading-document :is(.date,nav){font:700 .875rem/1.5 Arial,sans-serif}
  .reading-document h1,.reading-document h2{font-weight:400;line-height:1.1}
  .reading-document .reading{margin:.5rem 0;font-size:1.5rem}
  .reading-document .reading strong{font:400 clamp(4rem,15vw,7rem)/1 Georgia,serif;margin-right:.5rem}
  .reading-document .citation{padding:1rem;background:#f2ebdd;user-select:all}
  .reading-document nav{border-top:1px solid #9d988c;display:flex;flex-wrap:wrap;gap:0 1.5rem}
  .reading-document a{color:inherit;display:inline-flex;align-items:center;min-height:44px;text-underline-offset:3px}
  .reading-document a:focus-visible{outline:2px solid #07172a;outline-offset:3px}
</style>
${day ? '<script type="module" src="/dated-entry.js"></script>' : ''}
</head>
<body>
<div id="root"><main class="reading-document">
  <p class="date">Pulse by Fractionl</p>
  ${quote}
  <nav aria-label="Read more"><a href="/">Latest reading</a><a href="/methodology">Methodology</a><a href="/changelog">Changes</a><a href="/answers/how-to-cite-the-fractional-working-index">Citation guide</a></nav>
</main></div>
</body></html>`;
}

export async function datedPage(request: Request, settings: Settings, transport = fetch, now = new Date()) {
  const dates = new URL(request.url).searchParams.getAll('week');
  const day = dates.length === 1 && calendarDay(dates[0]) && dates[0] <= now.toISOString().slice(0, 10)
    ? dates[0] : null;
  const respond = (status: number, row: ArchiveRow | null = null) => new Response(
    request.method === 'HEAD' ? null : documentFor(day, row, status, now), {
      status, headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  if (!day) return respond(400);
  const base = settings.VITE_SUPABASE_URL;
  const key = settings.VITE_SUPABASE_ANON_KEY || settings.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!base || !key) return respond(503);
  try {
    const url = new URL('/rest/v1/fwi_scores', base);
    if (url.protocol !== 'https:') return respond(503);
    url.search = new URLSearchParams({ select: fields, date: `eq.${day}`, limit: '2' }).toString();
    const result = await transport(url, {
      headers: { apikey: key }, signal: AbortSignal.timeout(4000), redirect: 'error', cache: 'no-store',
    });
    if (result.status !== 200) return respond(503);
    const rows = await result.json();
    if (Array.isArray(rows) && !rows.length) return respond(404);
    if (!Array.isArray(rows) || rows.length !== 1 || !archiveReading(rows[0], now) || rows[0].date !== day) {
      return respond(503);
    }
    return respond(200, rows[0]);
  } catch {
    return respond(503);
  }
}

export default {
  fetch(request: Request) {
    return datedPage(request, {
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
      VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
      VITE_SUPABASE_PUBLISHABLE_KEY: process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    });
  },
};
