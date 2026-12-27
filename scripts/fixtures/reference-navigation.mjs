// Inspect the actual build with scripts disabled, including the home fallback.
// The browser sees only files from dist, even if a page contains external links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';

const origin = 'http://127.0.0.1:3624';
const read = file => readFileSync('dist/' + file);
const paths = [...read('sitemap.xml').toString().matchAll(/<loc>(.*?)<\/loc>/g)]
  .map(m => new URL(m[1]).pathname)
  .filter(p => !['/pricing', '/terms', '/privacy'].includes(p));
const documents = new Map(paths.map(path => [path, read(path === '/' ? 'index.html' : path.slice(1) + '/index.html')]));
documents.set('/login', read('login/index.html'));
documents.set('/404', read('404.html'));

test('readers can reach reference navigation at phone sizes without JavaScript', async () => {
  assert.ok(paths.includes('/') && paths.includes('/methodology') && paths.includes('/answers'));
  assert.equal(paths.filter(p => p.startsWith('/fractional-')).length, 6);
  const engine = process.env.PULSE_BROWSER || 'chromium';
  const driver = [chromium, firefox, webkit].find(browser => browser.name() === engine);
  assert.ok(driver, 'Choose chromium, firefox or webkit for PULSE_BROWSER');
  const browser = await driver.launch({ executablePath: process.env[`PLAYWRIGHT_${engine.toUpperCase()}_EXECUTABLE_PATH`] });
  const problems = [];
  let views = 0, controls = 0;
  try {
    for (const [width, colorScheme, scale] of [[390, 'light', 1], [320, 'dark', 2]]) {
      const page = await browser.newPage({
        viewport: { width, height: 620 }, javaScriptEnabled: false, serviceWorkers: 'block', colorScheme,
      });
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (documents.has(url.pathname)) return route.fulfill({ contentType: 'text/html', body: documents.get(url.pathname) });
        if (/^\/assets\/[\w.-]+\.css$/.test(url.pathname)) {
          return route.fulfill({ contentType: 'text/css', body: read(url.pathname.slice(1)) });
        }
        return route.abort();
      });
      for (const path of documents.keys()) {
        await page.goto(origin + path);
        const result = await page.evaluate(zoom => {
          document.documentElement.style.fontSize = zoom * 100 + '%';
          // Prose links have a different WCAG exception. Here the reader
          // is navigating a collection, a menu, or a stand-alone action.
          const links = [...document.querySelectorAll('main a[href]')].filter(a =>
            a.matches('nav a, .onward a, .roles a, .list a, .back, main.wrap > p a, footer a[href^="/"]') ||
            (a.parentElement.tagName === 'P' && a.textContent.trim() === a.parentElement.textContent.trim())
          );
          const errors = [];
          if (document.documentElement.scrollWidth > innerWidth) errors.push('page overflow');
          if (!links.length) errors.push('empty navigation');
          for (const link of links) {
            link.scrollIntoView({ block: 'center' });
            const r = link.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (r.width < 43.99 || r.height < 43.99 || r.left < -0.5 || r.right > innerWidth + 0.5 || !link.contains(hit)) {
              errors.push([link.textContent.trim().slice(0, 50), Math.round(r.width), Math.round(r.height)]);
            }
          }
          return { controls: links.length, errors };
        }, scale);
        views++;
        controls += result.controls;
        if (result.errors.length) problems.push({ path, width, errors: result.errors });
      }
      await page.close();
    }
    console.log(JSON.stringify({ engine, views, controls, affected: problems.length, findings: problems.reduce((n, p) => n + p.errors.length, 0) }));
    assert.deepEqual(problems, []);
  } finally {
    await browser.close();
  }
});

test('a role page keeps its needle on paper and in high contrast', async () => {
  const engine = process.env.PULSE_BROWSER || 'chromium';
  const driver = [chromium, firefox, webkit].find(browser => browser.name() === engine);
  const browser = await driver.launch({ executablePath: process.env[`PLAYWRIGHT_${engine.toUpperCase()}_EXECUTABLE_PATH`] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 900 }, javaScriptEnabled: false, serviceWorkers: 'block' });
    // A drawn needle needs a reading. Without one the page says so and has no scale.
    const html = documents.get('/fractional-cfo').toString();
    if (!html.includes('class="sheet"')) return;
    await page.route('**/*', route => new URL(route.request().url()).pathname === '/fractional-cfo'
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    await page.goto(origin + '/fractional-cfo');
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.sheet').evaluate(e => getComputedStyle(e).getPropertyValue('print-color-adjust')), 'exact');
    await page.emulateMedia({ media: 'screen', forcedColors: 'active' });
    const colours = await page.locator('.sheet').evaluate(e => ({
      needle: getComputedStyle(e, '::after').backgroundColor, ground: getComputedStyle(document.body).backgroundColor,
      point: getComputedStyle(e, '::before').borderTopColor, side: getComputedStyle(e, '::before').borderLeftColor,
    }));
    assert.notEqual(colours.needle, colours.ground);
    assert.notEqual(colours.point, colours.ground);
    // The point is a triangle only while its sides stay clear.
    assert.equal(colours.side, 'rgba(0, 0, 0, 0)');
  } finally {
    await browser.close();
  }
});
