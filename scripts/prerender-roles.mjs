// Each of the six roles gets a crawlable page, even in an outage. Quote
// only the validated snapshot, with its dates and underlying sample.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const ROLES_API = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-roles';
const BRIEF_API = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/export-brief';

// `phrase` is the exact string each demand collector searches for (supabase/
// functions/ingest-signals/index.ts, FRACTIONAL_ROLES). Naming it on the page is
// what makes the number checkable by the reader rather than something they have
// to take on trust. It doubles as the mid-sentence form of the label, so the
// acronym stays capitalised ("fractional CFO", never "fractional cfo").
const ROLE_DEFS = [
  { role: 'cfo', label: 'Fractional CFO', slug: 'fractional-cfo', phrase: 'fractional CFO' },
  { role: 'cmo', label: 'Fractional CMO', slug: 'fractional-cmo', phrase: 'fractional CMO' },
  { role: 'cto', label: 'Fractional CTO', slug: 'fractional-cto', phrase: 'fractional CTO' },
  { role: 'coo', label: 'Fractional COO', slug: 'fractional-coo', phrase: 'fractional COO' },
  { role: 'cro', label: 'Fractional CRO', slug: 'fractional-cro', phrase: 'fractional CRO' },
  { role: 'ceo', label: 'Interim CEO', slug: 'fractional-ceo', phrase: 'interim CEO' },
];

// The band tone is applied by CLASS, not by an inline colour, so each colour
// scheme can carry its own value. An inline `style="--band:..."` would win over
// any stylesheet rule and force one tone to serve both schemes, which left the
// band label below the 4.5:1 contrast floor in dark mode.
const BAND_CLASS = {
  Surging: 'b-surging',
  Growing: 'b-growing',
  Stable: 'b-stable',
  Cooling: 'b-cooling',
  Contracting: 'b-contracting',
};

const SOURCE_LABEL = {
  adzuna: 'Adzuna (US job boards)',
  serpapi_jobs: 'Google Jobs via DataForSEO',
};

function escape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Display convention, shared with src/lib/format.ts and the fwi-roles API: an
// index LEVEL renders as a whole number (one decimal on a multi-source blend is
// false precision, and the band boundaries are integers, so rounding keeps the
// number and its band label in lockstep). A CHANGE keeps one decimal, because a
// move of a few tenths is real signal that rounding would erase.
function lvl(n) { return String(Math.round(Number(n))); }
function abs1(n) { return Math.abs(Number(n)).toFixed(1); }
function signed(n) { return `${n > 0 ? '+' : n < 0 ? '-' : ''}${abs1(n)}`; }

function comparison(r, total) {
  if (r.rank == null || total < 2 || r.observedDays === 1 ||
      (r.observedDays === null && r.observations <= r.sources.length)) return '';
  return `${r.tied ? 'Joint rank' : 'Rank'} ${r.rank} of ${total} measured roles`;
}

function evidence(r) {
  return [
    r.observedDays !== null ? `${r.observedDays} of 7 days` : '',
    `${r.sources.length} ${r.sources.length === 1 ? 'source' : 'sources'}`,
    `${r.observations} ${r.observations === 1 ? 'observation' : 'observations'}`,
  ].filter(Boolean).join(' · ');
}

function countsRows(r) {
  return r.postings.map(p => {
    const note = p.source === 'serpapi_jobs'
      ? (p.count === 10 ? 'At the ten-result limit. There may be more matches.' : 'First page only, up to ten results.')
      : 'US postings matching the search phrase.';
    return `<div><dt>${escape(SOURCE_LABEL[p.source])}</dt><dd><strong>${p.count} ${p.count === 1 ? 'match' : 'matches'}</strong> on ${p.date}. ${note}</dd></div>`;
  }).join('');
}

function marketRows(overall) {
  if (!overall) return '';
  const rows = Object.entries(overall.components).map(([key, c]) => {
    const name = key[0].toUpperCase() + key.slice(1);
    const value = c.score === null ? 'Unmeasured and excluded' : `${c.score} · ${Math.round(c.weight * 1000) / 10}% weight`;
    return `<div><dt>${name}</dt><dd>${value}</dd></div>`;
  });
  return `<h2>Wider market on ${overall.asOf}</h2>
    <p><strong>Fractional Working Index · ${overall.shown} (${overall.label})</strong><br>
    ${Math.round(overall.coverage * 100)}% weighted input coverage. ${overall.carried.length ? `Carried forward · ${overall.carried.map(x => `${x.name} (${x.date})`).join(', ')}.` : ''}</p>
    <dl class="facts">${rows.join('')}</dl>
    <p><a href="/methodology">How the weights, adjustment and band work</a></p>`;
}

function faqFor(r, def, overall) {
  const items = [];
  const lower = def.phrase; // mid-sentence form, acronym preserved
  const live = !!(r && r.demand != null);

  if (live) {
    const move = r.change7d == null ? r.limit : r.change7d === 0 ? 'It was unchanged from the previous seven days.'
      : `It was ${r.change7d > 0 ? 'up' : 'down'} ${abs1(r.change7d)} points from the previous seven days.`;
    const context = overall ? ` The daily Fractional Working Index was ${overall.shown} (${overall.label}) on ${overall.asOf}.` : '';
    items.push({
      q: `How strong was advertised demand for ${lower} work?`,
      a: `US advertised demand measured ${r.demandDisplay} out of 100 (${r.band}) for the seven days ending ${r.asOf}. ${evidence(r)}. ${move}${context}`,
    });
  }
  items.push({
    q: `What should ${def.role === 'ceo' ? 'an' : 'a'} ${lower} charge?`,
    a: 'This index cannot estimate fees. Review rates on comparable proposals you have won and lost, including the scope and time commitment.',
  });
  items.push({
    q: `How is the ${lower} demand index calculated?`,
    a: `Pulse looks for “${def.phrase}” in US postings on Adzuna and Google Jobs via DataForSEO. It converts the counts to a 0 to 100 scale, averages the measured days for each source, then gives each reporting source equal weight. Both sources can include the same job.`,
  });
  return items;
}

/**
 * Inline styles only. These pages ship as standalone static HTML so a crawler
 * gets the full document in one request, with no CSS round trip and no JS at
 * all. Tokens mirror src/index.css (warm paper, ink indigo, the five FWI band
 * tones) in both light and dark.
 */
export const STYLES = `
:root{--bg:#fbf7ed;--surface:#f2ebdd;--fg:#07172a;--dim:#455467;--line:#c7bfaf;--primary:#103956;--on-primary:#fbf7ed}
.b-surging{--band:#086244}.b-growing{--band:#11602d}.b-stable{--band:#775206}.b-cooling{--band:#903807}.b-contracting{--band:#a02323}
@media(prefers-color-scheme:dark){
:root{--bg:#07172a;--surface:#10233b;--fg:#fbf7ed;--dim:#c5d0db;--line:#415672;--primary:#f5c463;--on-primary:#07172a}
.b-surging{--band:#38d39b}.b-growing{--band:#4ade80}.b-stable{--band:#f2c14e}.b-cooling{--band:#ff9350}.b-contracting{--band:#ff6b6b}
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);line-height:1.6;font-family:Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
.wrap{max-width:45rem;margin:0 auto;padding:20px 20px 72px;overflow-wrap:anywhere}
a{color:var(--primary);text-decoration:underline;text-underline-offset:.18em}
a:focus-visible,.tablewrap:focus-visible{outline:3px solid var(--primary);outline-offset:3px}
a:focus-visible{text-decoration:underline}
.back,.wrap>p>a,footer a[href^="/"],.crumbs a,.list a,.reference-links a{
 display:inline-flex;align-items:center;vertical-align:middle;min-height:44px;min-width:44px;max-width:100%;line-height:1.4
}
.reference-links{display:flex;flex-wrap:wrap;gap:0 1rem;padding:8px 0;margin:1rem 0;border-block:1px solid var(--line)}
.reference-links a,.back{font-size:.875rem;font-weight:600}
.back{text-decoration:none}
.facts{margin:12px 0}
.facts>div{display:grid;grid-template-columns:minmax(120px,1fr) 2fr;gap:12px;padding:12px 0;border-bottom:1px solid var(--line)}
.facts dt{font-weight:600}
.facts dd{margin:0}
.panel p:last-child{margin-bottom:0}
.panel h2{margin-top:0}
@media(max-width:30rem){.facts>div{grid-template-columns:1fr;gap:4px}}
.back:hover{text-decoration:underline}
h1,h2,.score{font-family:Georgia,"Times New Roman",serif;font-weight:400}
h1{font-size:clamp(1.75rem,5.2vw,2.5rem);line-height:1.14;letter-spacing:-.03em;margin:18px 0 10px}
h2{font-size:1.5rem;line-height:1.22;letter-spacing:-.015em;margin:38px 0 10px}
h3{font-size:0.875rem;margin:20px 0 4px;font-weight:600}
p{margin:0 0 12px}
.lede{color:var(--dim);font-size:0.9375rem;margin-bottom:22px}
.eyebrow{font-size:0.75rem;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--dim)}
.panel{background:var(--surface);border-bottom:1px solid var(--line);padding:clamp(14px,4vw,22px);margin:20px 0;position:relative;overflow:hidden}
.panel::before{content:"";position:absolute;top:0;left:0;right:0;height:2px;background:var(--band,var(--primary))}
.reading{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin:6px 0 2px}
.score{font-size:3.5rem;line-height:1;letter-spacing:-.04em;color:var(--band,var(--fg))}
.of{font-size:0.9375rem;color:var(--dim)}
.chip{display:inline-block;font-size:0.8125rem;font-weight:700;padding:3px 10px;border-left:2px solid var(--band,var(--primary));color:var(--band,var(--primary))}
.meta{font-size:0.875rem;color:var(--dim);margin-top:12px}
.meta span{display:inline-block;margin-right:16px}
.tablewrap{overflow-x:auto;margin:8px 0 4px}
table{width:100%;border-collapse:collapse;font-size:0.875rem;min-width:340px}
th,td{text-align:left;padding:8px 14px 8px 0;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:0.75rem;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);font-weight:700}
td.num{font-weight:600;white-space:nowrap}
td.dim,.dim{color:var(--dim)}
.roles{list-style:none;padding:0;margin:8px 0 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:6px}
.roles a{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;text-decoration:none;font-size:0.875rem;min-height:44px;padding:10px 12px;border:1px solid var(--line);background:var(--surface)}
.roles a:hover{border-color:var(--primary)}
.roles .n{color:var(--dim);margin-left:auto}
.onward{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0 0}
.onward a{display:flex;align-items:center;max-width:100%;min-height:44px;text-decoration:none;font-size:0.875rem;font-weight:600;padding:10px 16px;border:1px solid var(--line)}
.onward a.solid{background:var(--primary);color:var(--on-primary);border-color:var(--primary)}
.onward a:hover{border-color:var(--primary)}
.faq{margin:0}
.faq dt{font-weight:600;font-size:0.875rem;margin:18px 0 4px}
.faq dd{margin:0;font-size:0.875rem;color:var(--dim)}
footer{margin-top:44px;padding-top:18px;border-top:1px solid var(--line);font-size:0.8125rem;color:var(--dim)}
`.trim();

function rolePage(def, r, data, site) {
  const overall = data && data.overall ? data.overall : null;
  const live = !!(r && r.demand != null);
  const bandClass = live ? BAND_CLASS[r.band] || '' : '';
  const canonical = `${site}/${def.slug}`;
  const lower = def.phrase; // mid-sentence form, acronym preserved
  const ogImage = `${site}/api/og?role=${def.role}&${live ? `asOf=${r.asOf}&level=${r.demandDisplay}` : 'static=1'}`;

  const title = live
    ? `${def.label} demand · ${r.demandDisplay} of 100 (${r.band}), week ending ${r.asOf} | Pulse`
    : `${def.label} Demand Index | Fractional Working Index`;

  const move = !live || r.change7d == null ? '' : r.change7d === 0 ? ' Unchanged from the previous week.'
    : ` ${signed(r.change7d)} points from the previous week.`;
  const desc = live
    ? `US advertised demand for ${lower} work was ${r.demandDisplay} of 100 (${r.band}) for the week ending ${r.asOf}. ${evidence(r)}.${move}`
    : `How Pulse measures US advertised demand for ${lower} work, what job postings miss and where to check the latest data.`;

  const faq = faqFor(r, def, overall);

  const ld = [
    {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: `${def.label} Demand Index`,
      alternateName: `${def.label} demand, Fractional Working Index`,
      description: desc,
      url: canonical,
      isAccessibleForFree: true,
      creator: { '@type': 'Organization', name: 'Fractionl', url: 'https://fractionl.ai' },
      publisher: { '@type': 'Organization', name: 'Fractionl', url: 'https://fractionl.ai' },
      isPartOf: { '@type': 'Dataset', name: 'Fractional Working Index (FWI)', url: site },
      variableMeasured: {
        '@type': 'PropertyValue',
        name: `${def.label} advertised demand`,
        unitText: 'index, 0 to 100',
        ...(live ? { value: r.demandDisplay, minValue: 0, maxValue: 100 } : {}),
      },
      measurementTechnique: `Job postings naming the exact phrase "${def.phrase}", from Adzuna's US index and Google Jobs via DataForSEO, normalised to 0 to 100, averaged within each source across the measured days in a seven-day window, then averaged across sources. SEC Form D filing velocity is tracked separately as financing context, not a validated forecast.`,
      spatialCoverage: 'United States',
      ...(live ? { temporalCoverage: `${data.from}/${r.asOf}` } : {}),
      ...(live && r.asOf ? { dateModified: r.asOf } : {}),
      distribution: [
        { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: ROLES_API, name: 'Per-role demand indices (JSON, no auth)' },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Fractional Working Index', item: site },
        { '@type': 'ListItem', position: 2, name: `${def.label} demand`, item: canonical },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ];

  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(desc)}">`,
    `<link rel="canonical" href="${canonical}">`,
    '<meta name="author" content="Fractionl">',
    '<meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">',
    '<meta property="og:type" content="article">',
    '<meta property="og:site_name" content="Pulse by Fractionl">',
    `<meta property="og:title" content="${escape(title)}">`,
    `<meta property="og:description" content="${escape(desc)}">`,
    `<meta property="og:url" content="${canonical}">`,
    `<meta property="og:image" content="${escape(ogImage)}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${escape(def.label)} demand reading from the Fractional Working Index">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escape(title)}">`,
    `<meta name="twitter:description" content="${escape(desc)}">`,
    `<meta name="twitter:image" content="${escape(ogImage)}">`,
    `<meta name="twitter:image:alt" content="${escape(def.label)} demand reading from the Fractional Working Index">`,
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
    '<link rel="shortcut icon" href="/favicon.ico">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    `<link rel="alternate" type="application/rss+xml" title="Fractional Working Index weekly" href="${site}/feed.xml">`,
    `<style>${STYLES}</style>`,
    ...ld.map((x) => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, '\\u003c')}</script>`),
  ].join('');

  const others = ROLE_DEFS.filter((d) => d.slug !== def.slug)
    .map((d) => {
      const o = data && Array.isArray(data.roles) ? data.roles.find((x) => x.slug === d.slug) : null;
      const n = o && o.demand != null ? `<span class="n">${lvl(o.demand)}</span>` : '';
      return `<li><a href="/${d.slug}"><span>${escape(d.label)}</span>${n}</a></li>`;
    })
    .join('');

  const rank = live ? comparison(r, data.rolesMeasured) : '';
  const readingPanel = live
    ? `<section class="panel ${bandClass}" aria-label="Advertised demand">
        <div class="eyebrow">Week ending ${r.asOf}</div>
        <div class="reading"><span class="score">${r.demandDisplay}</span><span class="of">of 100</span><span class="chip">${r.band}</span></div>
        <p class="meta">${escape(evidence(r))}</p>
        ${rank ? `<p>${rank}. Average ${lvl(data.roleAverage)}.</p>` : ''}
        ${r.change7d !== null ? `<p><strong>${r.change7d === 0 ? 'Unchanged' : escape(signed(r.change7d)) + ' points'}</strong> vs ${data.prior.from} to ${data.prior.to} (${r.priorObservedDays} of 7 days).</p>` : `<p>${escape(r.limit)}</p>`}
      </section>`
    : `<section class="panel" aria-label="Advertised demand">
        <h2>Reading unavailable</h2>
        <p>${data ? `No verified ${escape(lower)} observations for the week ending ${data.asOf}.` : 'This page could not verify a current window.'} A missing reading says nothing about the number of jobs.</p>
      </section>`;

  const body = `<main class="wrap">
    <a class="back" href="/">&larr; Pulse, the Fractional Working Index</a>
    <h1>${escape(def.label)} demand index</h1>
    <p class="lede">US job postings that mention “${escape(lower)}” over seven days. Referrals and agreed fees fall outside this measure.</p>
    ${readingPanel}
    <div class="onward"><a class="solid" href="/?view=role&amp;role=${def.role}">Check the latest ${escape(def.label)} reading</a></div>
    ${live ? `<h2>What was counted</h2>
      <dl class="facts">${countsRows(r)}</dl>
      <p class="dim">Each count comes from the most recent day that source reported. The score uses all measured days from ${data.from} to ${r.asOf}. The same job may appear in both sources, so keep the counts separate.</p>` : ''}
    ${marketRows(overall)}
    <h2>How to read the scale</h2>
    <p>The labels describe the level. A high level can still fall from one week to the next.</p>
    <p>Surging starts at 75. Growing covers 60 to 74, Stable 45 to 59, Cooling 30 to 44 and Contracting 0 to 29.</p>
    <p class="dim">The wider market index includes SEC Form D filings as financing context. Pulse has yet to establish whether they predict future hiring. Supply is measured only at market level.</p>

    <h2>Questions</h2>
    <dl class="faq">${faq.map((f) => `<dt>${escape(f.q)}</dt><dd>${escape(f.a)}</dd>`).join('')}</dl>

    <h2>Other roles${data ? ` · week ending ${data.asOf}` : ''}</h2>
    <ul class="roles">${others}</ul>

    <h2>Go deeper</h2>
    <div class="onward">
      <a href="${ROLES_API}">Per-role JSON, no auth</a>
      <a href="${BRIEF_API}">Weekly brief</a>
      <a href="/feed.xml">RSS</a>
    </div>

    <footer>
      <p><a href="https://fractionl.ai">Fractionl</a> publishes this private index for information only.</p>
      <p>This page is a dated snapshot. Cite the Fractional Working Index with the role, window and link.</p>
      <p>Pulse is a Mindmaker LLC company. Mindmaker Ltd in the UK. <a href="/terms">Terms</a> &middot; <a href="/privacy">Privacy</a></p>
    </footer>
  </main>`;

  return `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
}

/**
 * Writes all six role pages into `dist`. Always writes every page, with or
 * without live numbers, and returns the slugs written so the sitemap can be
 * built from what actually exists.
 */
export function buildRolePages(distDir, site, data) {
  const written = [];
  let withNumbers = 0;

  for (const def of ROLE_DEFS) {
    const r = data?.roles.find(x => x.role === def.role);
    if (r && r.demand != null) withNumbers += 1;
    mkdirSync(join(distDir, def.slug), { recursive: true });
    writeFileSync(join(distDir, def.slug, 'index.html'), rolePage(def, r, data, site));
    written.push(def.slug);
  }

  console.log(
    `prerender: wrote ${written.length} per-role pages (${withNumbers} with a dated reading${withNumbers < written.length ? ', the rest number-free by design' : ''})`,
  );
  return written;
}

/**
 * Rewrites dist/sitemap.xml from the routes this build actually produced, so the
 * sitemap cannot drift back into advertising URLs that 404. public/sitemap.xml is
 * the checked-in copy of the same set; this overwrites it in dist with a fresh
 * lastmod, which the daily redeploy keeps current.
 */
export function buildSitemap(distDir, site, roleSlugs, extra = []) {
  const lastmod = new Date().toISOString().slice(0, 10);
  const url = (loc, changefreq, priority, mod = lastmod) =>
    `  <url><loc>${loc}</loc><lastmod>${mod}</lastmod><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;
  // `extra` entries carry their own lastmod: an answer page's date is the day
  // its content changed, not the day of the build, so it stays honest.
  const urls = [
    url(`${site}/`, 'daily', '1.0'),
    ...roleSlugs.map((s) => url(`${site}/${s}`, 'daily', '0.8')),
    url(`${site}/pricing`, 'monthly', '0.6'),
    url(`${site}/terms`, 'yearly', '0.3'),
    url(`${site}/privacy`, 'yearly', '0.3'),
    ...extra.map((e) => url(e.loc, e.changefreq, e.priority, e.lastmod)),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  writeFileSync(join(distDir, 'sitemap.xml'), xml);
  console.log(`prerender: wrote sitemap with ${urls.length} URLs, every one of them produced by this build`);
}
