// Renders the static social card (public/og-image.png, 1200x630) and every app
// icon from public/favicon.svg, with headless Chromium. Run by hand when the
// look, the mark or the promise changes:
//
//   npm run og:render
//   CHROME=/path/to/chrome npm run og:render   (use a specific Chromium)
//
// Not part of the build: Vercel has no browser, and the PNGs are committed.
// The homepage and role pages keep their live-number cards from /api/og; this
// card serves every page that has no live reading of its own (pricing, terms,
// privacy, the answer hub). The headline is the approved public promise from
// docs/CORPORATE_STRATEGY.md, the line under the scale is the front page's and
// the last one the sign-in page's (scripts/og-card.test.mjs holds them to it).
// The card carries no number, so it cannot go stale.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pub = join(root, 'public');
const inline = (file, type) => `data:${type};base64,${readFileSync(join(pub, file)).toString('base64')}`;
const ICON = readFileSync(join(pub, 'favicon.svg'), 'utf8');

// The colours, face and scale of src/pulse-look.css.
const ZONES = [['Contracting', 30], ['Cooling', 15], ['Stable', 15], ['Growing', 15], ['Surging', 25]];
const card = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:"B612";src:url("${inline('fonts/b612-latin-400-normal.woff2', 'font/woff2')}");font-weight:400}
@font-face{font-family:"B612";src:url("${inline('fonts/b612-latin-700-normal.woff2', 'font/woff2')}");font-weight:700}
*{box-sizing:border-box;margin:0}
body{position:relative;width:1200px;height:630px;overflow:hidden;background:#f8dedb;color:#0a1b3d;font-family:"B612";word-spacing:-.04em;-webkit-font-smoothing:antialiased}
body>*{position:absolute;left:56px}
.brand{top:44px;display:flex;align-items:center;gap:12px;font-size:28px;line-height:1;font-weight:700;letter-spacing:-.02em}
.brand svg{width:44px;height:20px;fill:#0a1b3d}
h1{top:104px;left:52px;width:1120px;font-size:78px;line-height:1;font-weight:700;letter-spacing:-.042em}
.names{top:290px;width:1088px;display:flex;font-size:23px;line-height:38px;color:#37416b}
.names span{text-align:center;white-space:nowrap}
.sheet{top:330px;width:1088px;height:164px;border-block:3px solid #0a1b3d;background:linear-gradient(90deg,transparent 0 30%,#f2ccc6 30% 45%,transparent 45% 60%,#f2ccc6 60% 75%,transparent 75%)}
.sheet i{position:absolute;top:0;bottom:0;width:1px;background:#cb645d}
.sub{top:518px;width:1100px;font-size:22px;line-height:1;letter-spacing:-.017em;white-space:nowrap}
.foot{top:570px;width:1088px;display:flex;justify-content:space-between;font-size:22px;line-height:1;color:#37416b}
.foot b{color:#0a1b3d}
</style></head><body>
<div class="brand"><svg viewBox="0 0 34 16"><path d="M0 6.5h34v3H0zM0 2h3v12H0zM31 2h3v12h-3z"/><circle cx="19" cy="8" r="6"/></svg>Pulse by Fractionl</div>
<h1>Read the fractional leadership<br>market like an instrument.</h1>
<div class="names">${ZONES.map(([name, share]) => `<span style="width:${share}%">${name}</span>`).join('')}</div>
<div class="sheet">${[30, 45, 60, 75].map(n => `<i style="left:${n}%"></i>`).join('')}</div>
<p class="sub">The Fractional Working Index: a daily measure of hiring activity, executive availability and market interest.</p>
<div class="foot"><b>pulse.fractionl.ai</b><span>Free to read without an account</span></div>
</body></html>`;

// Maskable icon: the mark sits inside the central 80% safe zone, so a circular
// or squircle mask never clips it. The other icons keep the favicon's own size.
const maskable = ICON.replace('translate(96 91)', 'translate(144 134) scale(.7375)');
const ICONS = [
  ['favicon.png', 32, ICON], ['favicon-64.png', 64, ICON], ['apple-touch-icon.png', 180, ICON],
  ['android-chrome-192x192.png', 192, ICON], ['android-chrome-512x512.png', 512, ICON],
  ['android-chrome-maskable-512x512.png', 512, maskable],
];

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(card, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(pub, 'og-image.png'), type: 'png' });

  // Links made before 26 December 2026 can still point at the vector card. It holds the same picture.
  writeFileSync(join(pub, 'og-image.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Pulse by Fractionl"><image width="1200" height="630" href="${inline('og-image.png', 'image/png')}"/></svg>\n`);

  const icon = async (size, svg) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    return page.screenshot({ type: 'png' });
  };
  for (const [file, size, svg] of ICONS) writeFileSync(join(pub, file), await icon(size, svg));

  // favicon.ico holds three PNG sizes behind the plain ICO directory.
  const sizes = [16, 32, 48];
  const images = [];
  for (const size of sizes) images.push(await icon(size, ICON));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(images[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  writeFileSync(join(pub, 'favicon.ico'), Buffer.concat([head, ...images]));
} finally {
  await browser.close();
}

const size = (f) => {
  const b = readFileSync(join(pub, f));
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};
console.log(`og:render wrote ${['og-image.png', ...ICONS.map(([file]) => file)].map(f => `public/${f} (${size(f)})`).join(', ')} and public/favicon.ico`);
