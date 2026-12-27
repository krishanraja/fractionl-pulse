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
  // The full stop stays inside the date's span: the daily check reads this page with its tags taken out.
  const quote = row && line ? `
    <p class="date"><time datetime="${day}">${day}</time> · US fractional leadership</p>
    <h1>Fractional Working Index</h1>
    ${simulated ? '<p><strong>Restated with simulated supply.</strong> The availability component is an estimate.</p>' : ''}
    <p class="reading"><strong>${score}</strong> ${label(row.overall_score)}</p>
    <p>${band ? `Band ${band.low} to ${band.high}.` : 'Earlier method. Published without a band.'} Data coverage ${Math.round(row.confidence * 100)}%.</p>
    ${carried?.map(v => `<p>${escape(inputNames[v.source])} used the observation from ${v.as_of}.</p>`).join('') ?? ''}
    <h2>Citation</h2>
    <p class="citation">${escape(line).replace(/\d{1,2} [A-Z][a-z]+ \d{4}\./g, '<span class="day">$&</span>')}</p>
    <p>This US index measures hiring activity, executive availability and market interest. It has yet to pass external validation. This page shows the latest verified version of the dated reading.</p>`
    : `<h1 class="withheld">${day ? title.replace(day, `<span class="day">${day}</span>`) : title}</h1><p>${status === 400 ? 'Use a single calendar date in YYYY-MM-DD format, up to today.' :
      status === 404 ? 'There is no public reading for that day.' : 'Pulse could not verify this date. Try again later.'} No other day has been substituted.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<title>${title} | Pulse by Fractionl</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/b612-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/b612-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
${row ? `<link rel="canonical" href="${SITE}/reading?week=${day}">` : '<meta name="robots" content="noindex">'}
<style>
  @font-face{font-family:"B612";src:url("/fonts/b612-latin-400-normal.woff2") format("woff2");font-weight:400;font-display:swap}
  @font-face{font-family:"B612";src:url("/fonts/b612-latin-700-normal.woff2") format("woff2");font-weight:700;font-display:swap}
  @font-face{font-family:"Pulse Parens";src:url("/fonts/overpass-parens-400.woff2") format("woff2");font-weight:400;unicode-range:U+0028-0029;font-display:swap}
  @font-face{font-family:"Pulse Parens";src:url("/fonts/overpass-parens-700.woff2") format("woff2");font-weight:700;unicode-range:U+0028-0029;font-display:swap}
  @font-face{font-family:"Pulse Fallback";src:local("Arial"),local("Liberation Sans"),local("Helvetica");font-weight:400;size-adjust:109.4%;ascent-override:88.2%;descent-override:22.9%;line-gap-override:0%}
  @font-face{font-family:"Pulse Fallback";src:local("Arial Bold"),local("Arial-BoldMT"),local("Liberation Sans Bold"),local("Helvetica Bold");font-weight:700;size-adjust:101.9%;ascent-override:94.7%;descent-override:24.5%;line-gap-override:0%}
  :root{color-scheme:only light}
  body{margin:0;background:#f8dedb;color:#0a1b3d}
  .reading-document{box-sizing:border-box;max-width:95rem;margin:auto;padding:16px 16px 40px;font:400 1.0625rem/1.55 "Pulse Parens","B612","Pulse Fallback",sans-serif;letter-spacing:-.008em;word-spacing:-.04em;font-variant-numeric:lining-nums tabular-nums;overflow-wrap:anywhere}
  .reading-document p{max-width:44rem;margin:0 0 12px;text-wrap:pretty}
  .reading-document :is(.date,nav){font-weight:700}
  .reading-document h1{font-size:clamp(2.5rem,13.4vw,5.5rem);line-height:.94;letter-spacing:-.042em;margin:14px 0 22px -.04em;text-wrap:balance}
  .reading-document h1.withheld{line-height:1.05}
  .reading-document .day{white-space:nowrap}
  .reading-document h2{font-size:1.625rem;line-height:1.15;letter-spacing:-.025em;margin:34px 0 10px}
  .reading-document .reading{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 24px;max-width:none;margin:0 0 20px;padding:26px 0 22px;border-block:2px solid #0a1b3d;font-size:2.75rem;line-height:1;font-weight:700;letter-spacing:-.04em}
  .reading-document .reading strong{font-size:clamp(8.5rem,24vw,17.25rem);line-height:.8;letter-spacing:-.055em}
  .reading-document .citation{max-width:none;padding:22px 20px 24px;background:#0a1b3d;color:#f8dedb;font-size:1.1875rem;line-height:1.45;user-select:all}
  .reading-document nav{border-top:2px solid #0a1b3d;margin-top:34px;padding-top:10px;display:flex;flex-wrap:wrap;gap:0 1.5rem}
  .reading-document a{color:inherit;display:inline-flex;align-items:center;min-height:44px;text-underline-offset:.2em}
  .reading-document a:focus-visible{outline:3px solid #0a1b3d;outline-offset:3px}
  @media print{.reading-document .citation{border-block:2px solid #0a1b3d;padding:14px 0;background:none;color:#0a1b3d}.reading-document nav{display:none}}
  @media(min-width:64rem){.reading-document{padding:20px 40px 56px}}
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
