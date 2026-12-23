// Fetch both public responses in parallel and check them after both
// return. An outage leaves the affected routes available without a quote.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { renderPublicPages } from './prerender-public.mjs';
import { currentSnapshot } from '../supabase/functions/_shared/public-reading.ts';
import { roleSnapshot } from '../supabase/functions/_shared/public-roles.ts';
import { ROLES_API, buildRolePages, buildSitemap, STYLES } from './prerender-roles.mjs';
import { buildAnswerHub, buildStandingPages, sitemapAnswerEntries } from './answers-lib.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const API = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current';
const SITE = 'https://pulse.fractionl.ai';

function escape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function fetchPublic(api, transport) {
  try {
    const res = await transport(api, { signal: AbortSignal.timeout(15000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

function movement({delta, comparedWith}) {
  if (!comparedWith || delta === null) return '';
  if (delta === 0) return `Unchanged from ${comparedWith}.`;
  const n = Math.abs(delta);
  return `${delta > 0 ? 'Up' : 'Down'} ${n} point${n === 1 ? '' : 's'} from ${comparedWith}.`;
}

export async function prerender({ dist = join(root, 'dist'), transport = fetch, clock = () => new Date(), editorialDay } = {}) {
  const HTML_PATH = join(dist, 'index.html');
  const [data, roles, pages] = await Promise.all([
    fetchPublic(API, transport), fetchPublic(ROLES_API, transport), renderPublicPages(root),
  ]);
  const now = clock();
  const reading = currentSnapshot(data, now);
  const byRole = roleSnapshot(roles, now, reading);
  const { score, label, asOf, shown: scoreText } = reading ?? {};
  const weights = reading
    ? Object.entries(reading.components).map(([pillar, c]) =>
      c.score === null ? `${pillar} unmeasured` : `${pillar} ${Math.round(c.weight * 1000) / 10}%`).join(', ')
    : 'normally 50% demand, 20% supply and 30% culture';
  const methodology = `Up to ten inputs vote. Four more provide context. The pillar weights are ${weights}. A fixed adjustment links the series to readings before 26 October 2026.`;
  const deltaPhrase = reading ? movement(reading) : '';
  const title = reading
    ? `Fractional Working Index: ${scoreText}, ${label}, reading of ${asOf} | Pulse by Fractionl`
    : 'Pulse by Fractionl | The Fractional Working Index';
  const delivery = reading
    ? `${Math.round(reading.coverage * 100)}% weighted input coverage. ${reading.votes} of 10 inputs voted.` +
      (reading.carried.length ? ` Carried forward · ${reading.carried.map(v => `${v.name} (${v.date})`).join(', ')}.` : '')
    : '';
  const description = reading
    ? [`Fractional Working Index on ${asOf} · ${scoreText} out of 100 (${label}).`, deltaPhrase, delivery, 'The index has yet to pass external validation.'].filter(Boolean).join(' ')
    : 'A private 0 to 100 composite of fractional executive market signals. See how Pulse measures demand, supply and culture and how to check a reading.';

  // ---- schema.org JSON-LD ----
  const datasetLd = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'Fractional Working Index (FWI)',
    alternateName: 'FWI',
    description,
    '@id': `${SITE}/#dataset`,
    url: `${SITE}/`,
    isAccessibleForFree: true,
    inLanguage: 'en',
    creator: { '@id': 'https://fractionl.ai/#organization' },
    publisher: { '@id': 'https://fractionl.ai/#organization' },
    // There is no open-data licence; the terms of use grant free reading and
    // citation with attribution, so they are what a licence field should point at.
    license: `${SITE}/terms`,
    usageInfo: `${SITE}/methodology#how-to-cite-it`,
    creditText: 'Fractional Working Index (FWI), Pulse by Fractionl',
    keywords: ['fractional leadership', 'fractional executives', 'fractional CFO', 'fractional CMO', 'fractional CTO', 'fractional COO', 'fractional CRO', 'interim CEO', 'labour market index'],
    spatialCoverage: { '@type': 'Place', name: 'United States' },
    measurementTechnique: `${methodology} The band reflects sensitivity to the source mix. External validation results are at ${SITE}/methodology.`,
    variableMeasured: [
      { '@type': 'PropertyValue', name: 'Fractional Working Index (overall)', unitText: 'index, 0 to 100', minValue: 0, maxValue: 100, ...(reading ? { value: score, description: `${scoreText}, reading of ${asOf}` } : {}) },
      ...(reading ? [
        { '@type': 'PropertyValue', name: 'Lower band limit', value: reading.band.low },
        { '@type': 'PropertyValue', name: 'Upper band limit', value: reading.band.high },
      ] : []),
      ...['demand', 'supply', 'culture'].map(key => {
        const component = reading?.components[key];
        return { '@type': 'PropertyValue', name: `${key[0].toUpperCase()}${key.slice(1)} pillar`, minValue: 0, maxValue: 100,
          ...(component ? component.score === null ? { description: 'Unmeasured and excluded' }
            : { value: component.score, description: `Weight ${Math.round(component.weight * 1000) / 10}%` } : {}) };
      }),
      { '@type': 'PropertyValue', name: 'Data completeness', description: 'Weighted share of tracked inputs that arrived for the reading.', minValue: 0, maxValue: 1, ...(reading ? { value: reading.coverage } : {}) },
    ],
    ...(asOf ? { dateModified: asOf, temporalCoverage: asOf } : {}),
    distribution: [
      { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: API, name: 'Current FWI (JSON, no auth)' },
      { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: API.replace('/current', '/history?months=12'), name: 'FWI history (JSON, no auth)' },
      { '@type': 'DataDownload', encodingFormat: 'text/markdown', contentUrl: 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/export-brief', name: 'Weekly brief (Markdown)' },
    ],
  };

  const orgLd = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': 'https://fractionl.ai/#organization',
    name: 'Fractionl',
    url: 'https://fractionl.ai',
    logo: { '@type': 'ImageObject', url: `${SITE}/android-chrome-512x512.png`, width: 512, height: 512 },
    email: 'hello@krishraja.com',
    brand: { '@type': 'Brand', name: 'Pulse by Fractionl' },
    parentOrganization: { '@type': 'Organization', name: 'Mindmaker LLC' },
    description: 'Fractionl publishes Pulse and the Fractional Working Index, a free 0 to 100 composite of fractional leadership market health, recalculated after each successful daily ingest and read through a weekly brief.',
  };

  const siteLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE}/#website`,
    name: 'Pulse by Fractionl',
    alternateName: 'Fractional Working Index',
    url: `${SITE}/`,
    inLanguage: 'en',
    publisher: { '@id': 'https://fractionl.ai/#organization' },
    about: { '@id': `${SITE}/#dataset` },
  };

  const ld = (x) => JSON.stringify(x).replace(/</g, '\\u003c');
  const jsonLdBlock =
    `\n    <script type="application/ld+json">${ld(datasetLd)}</script>` +
    `\n    <script type="application/ld+json">${ld(orgLd)}</script>` +
    `\n    <script type="application/ld+json">${ld(siteLd)}</script>\n`;

  // ---- noscript content for non-JS crawlers ----
  const noscriptBlock = `
      <noscript>
        <style>${STYLES}</style>
        <main class="wrap">
          <h1>Fractional Working Index (FWI)</h1>
          ${reading
            ? `<p>Reading of <time datetime="${asOf}">${asOf}</time></p>
               <p><strong>${escape(scoreText)} / 100 (${escape(label)})</strong> ${escape(deltaPhrase)}</p>
               <p>${escape(delivery)}</p>
               <p>The band shows how much the reading depends on which sources voted. Coverage measures delivery.</p>`
            : '<p>This page could not verify a current reading. Check the dated record before quoting a number.</p>'}
          <p>Pulse measures signals of fractional executive work in the US. ${escape(methodology)} The measure has yet to pass external validation.</p>
          <p>This is a static page. <a href="${API}">Check the latest reading</a> or <a href="${API.replace('/current', '/history?months=12')}">read the dated history</a> in JSON.</p>
          <nav class="reference-links" aria-label="About the reading"><a href="/methodology">How it is made</a> <a href="/changelog">Changes</a> <a href="/answers">Answers</a> <a href="https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/export-brief">Weekly brief</a></nav>
          <p>Published by <a href="https://fractionl.ai">Fractionl</a>. Pulse is a Mindmaker LLC company. Mindmaker Ltd in the UK. <a href="/terms">Terms</a> &middot; <a href="/privacy">Privacy</a></p>
        </main>
      </noscript>
  `;

  let html = readFileSync(HTML_PATH, 'utf8');
  // A shared page can outlive the redeploy. Its image must agree with
  // the quote on the page or show a neutral card.
  const ogUrl = reading ? `${SITE}/api/og?asOf=${asOf}&amp;level=${score}&amp;low=${reading.band.low}&amp;high=${reading.band.high}` : `${SITE}/api/og?static=1`;
  html = html.replaceAll(`content="${SITE}/api/og"`, `content="${ogUrl}"`);

  // 1. title
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escape(title)}</title>`);

  // 2. description + OG/Twitter (replace content of the existing tags)
  html = html.replace(/(<meta name="description" content=")[^"]*(")/, `$1${escape(description)}$2`);
  html = html.replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${escape(title)}$2`);
  html = html.replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${escape(description)}$2`);
  html = html.replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${escape(title)}$2`);
  html = html.replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${escape(description)}$2`);

  // 3. canonical (was missing, audit gap)
  if (!html.includes('rel="canonical"')) {
    html = html.replace('</head>', `    <link rel="canonical" href="${SITE}/" />\n  </head>`);
  }

  // 4. JSON-LD before </head>
  html = html.replace('</head>', `${jsonLdBlock}  </head>`);

  // 5. noscript before </body>
  html = html.replace('</body>', `${noscriptBlock}  </body>`);

  writeFileSync(HTML_PATH, html);

  function writeAppRouteShell({ path, file = `${path.replace(/^\//, '')}/index.html`, title: routeTitle, description: routeDescription, indexable, noscript }) {
    const canonical = `${SITE}${path}`;
    const fallback = pages.get(path) ?? `<style>${STYLES}</style><main class="wrap">${noscript}</main>`;
    let routeHtml = html
      .replace(/<title>[\s\S]*?<\/title>/, `<title>${escape(routeTitle)}</title>`)
      .replace(/(<meta name="description" content=")[^"]*(")/, `$1${escape(routeDescription)}$2`)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${escape(routeTitle)}$2`)
      .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${escape(routeDescription)}$2`)
      .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${canonical}$2`)
      .replace(/(<meta property="og:image" content=")[^"]*(")/, `$1${SITE}/og-image.png$2`)
      .replace(/(<meta property="og:image:alt" content=")[^"]*(")/, `$1Pulse by Fractionl: the market instrument for fractional leadership$2`)
      .replace(/(<meta name="twitter:image:alt" content=")[^"]*(")/, `$1Pulse by Fractionl: the market instrument for fractional leadership$2`)
      .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${escape(routeTitle)}$2`)
      .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${escape(routeDescription)}$2`)
      .replace(/(<meta name="twitter:image" content=")[^"]*(")/, `$1${SITE}/og-image.png$2`)
      .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${canonical}" />`)
      .replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')
      .replace(/\s*<noscript>\s*<style>[\s\S]*?<\/style>\s*<main class="wrap">[\s\S]*?<\/main>\s*<\/noscript>\s*(?=<\/body>)/, '');

    const robots = indexable ? 'index, follow, max-snippet:-1, max-image-preview:large' : 'noindex, nofollow';
    const routeLd = indexable
      ? `\n    <script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: routeTitle,
          description: routeDescription,
          url: canonical,
          isPartOf: { '@type': 'WebSite', name: 'Pulse by Fractionl', url: SITE },
        })}</script>`
      : '';

    routeHtml = routeHtml
      .replace('</head>', `    <meta name="robots" content="${robots}" />${routeLd}\n  </head>`)
      .replace('</body>', `    <noscript>${fallback}</noscript>\n  </body>`);

    // A page that answers for every unknown address has no address of its own.
    if (file === '404.html') routeHtml = routeHtml.replace(/\s*<link rel="canonical" href="[^"]*" \/>/, '');
    const out = join(dist, file);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, routeHtml);
  }

  // Vercel serves 404.html, with a 404 status, for any address no file answers.
  // Every route in src/App.tsx is written as a file by this build, so there is no
  // catch-all rewrite: with one, a mistyped or removed address returned 200 and the
  // home page. scripts/routes.test.mjs fails if a route is added without its file.
  writeAppRouteShell({
    path: '/404', file: '404.html',
    title: 'Page not found | Pulse by Fractionl',
    description: 'There is no page at this address.',
    indexable: false,
    noscript: '<h1>Page not found</h1><p>There is no page at this address. <a href="/">Go to the Fractional Working Index</a>.</p>',
  });

  writeAppRouteShell({
    path: '/pricing',
    title: 'Pulse pricing | Public index and benchmark partnerships',
    description: 'The public index is free. Eligible US and UK placement firms can apply for a proposed 90-day pilot. Comparisons depend on data rights, coverage and privacy checks.',
    indexable: true,
  });

  writeAppRouteShell({
    path: '/terms',
    title: 'Terms of use | Pulse by Fractionl',
    description: 'The terms for using Pulse, the Fractional Working Index, its public API and MCP tools. Pulse is operated by Mindmaker LLC and Mindmaker Ltd.',
    indexable: true,
  });

  writeAppRouteShell({
    path: '/privacy',
    title: 'Privacy policy | Pulse by Fractionl',
    description: 'What Pulse collects, why, who processes it and how to ask for a copy or deletion. Pulse is operated by Mindmaker LLC and Mindmaker Ltd.',
    indexable: true,
  });

  writeAppRouteShell({
    path: '/login',
    title: 'Sign in or create an account | Pulse by Fractionl',
    description: 'Create a Pulse account to save your fractional role and manage an optional API key. The market index remains public without an account.',
    indexable: false,
    noscript: '<h1>Pulse account</h1><p>Enable JavaScript to sign in, create an account or manage an API key. You can <a href="/">read the public index</a> without signing in.</p>',
  });

  console.log(
    reading
      ? `prerender: verified FWI ${scoreText} (${label}) + Dataset JSON-LD + noscript into dist/index.html`
      : 'prerender: current reading unavailable or unsupported at build time, injected static JSON-LD + noscript (no live number) into dist/index.html',
  );

  const roleSlugs = buildRolePages(dist, SITE, byRole);
  const options = { root, distDir: dist, site: SITE, baseStyles: STYLES };
  const answers = buildAnswerHub({ ...options, editorialDay });
  const standing = buildStandingPages(options);
  buildSitemap(dist, SITE, roleSlugs, [...standing, ...sitemapAnswerEntries(answers, SITE)]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await prerender();
