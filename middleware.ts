// Vercel Routing Middleware: counts visits from AI crawlers to the public
// pages, so we can see which assistants read the site. It never changes,
// delays or blocks a response: it returns nothing (the request continues as
// if this file did not exist), reports in the background through waitUntil,
// and swallows every error. Every visitor gets the same page.
//
// Counts only: host, path and bot slug go to the ingest. Never an IP address,
// the full user agent, a query string or a cookie.
//
// AEO_CRAWLER_TOKEN is required; when it is unset this does nothing.
// AEO_CRAWLER_URL optionally overrides the ingest endpoint.
import { crawlerVisit } from './scripts/ai-crawlers.mjs';

export const config = {
  // Public pages and their Markdown copies only: never /assets, images,
  // fonts, scripts, styles or /api.
  matcher: [
    '/',
    '/answers',
    '/answers/:path*',
    '/methodology',
    '/changelog',
    '/(fractional-[a-z]+)',
    '/(llms(?:-full)?\\.txt)',
    '/(.*\\.md)',
  ],
};

const DEFAULT_INGEST = 'https://controlcenter.krishraja.com/api/growth/crawler-visits';

type Context = { waitUntil?: (promise: Promise<unknown>) => void };

export default function middleware(request: Request, context?: Context): undefined {
  try {
    const token = process.env.AEO_CRAWLER_TOKEN;
    if (!token) return undefined;
    if (request.method !== 'GET' && request.method !== 'HEAD') return undefined;
    const visit = crawlerVisit(request.url, request.headers.get('user-agent'));
    if (!visit) return undefined;
    const report = fetch(process.env.AEO_CRAWLER_URL || DEFAULT_INGEST, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(visit),
    }).then(
      () => undefined,
      () => undefined,
    );
    context?.waitUntil?.(report);
  } catch {
    // A counter must never break a page.
  }
  return undefined;
}
