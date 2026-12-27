import { expect, test, type Locator, type Page } from '@playwright/test';
import { installFixtures, today } from './fixtures';
import { reading } from '../scripts/fixtures/reading.mjs';

// What a person would see, measured from the rendered page. A style rule can be
// present and still lose, so these read boxes and pixels, never class names alone.

const overlap = (page: Page, first: Locator, second: Locator) => Promise.all([first, second].map(l => l.evaluate(el => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const { left, right, top, bottom } = range.getBoundingClientRect();
  return { left, right, top, bottom };
}))).then(([a, b]) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0);

/** The share of a mark's box that is not its background, read from a screenshot. */
async function painted(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip });
  return page.evaluate(async data => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), draw = canvas.getContext('2d')!;
    draw.drawImage(bitmap, 0, 0);
    const { data: p } = draw.getImageData(0, 0, bitmap.width, bitmap.height);
    let n = 0;
    for (let i = 4; i < p.length; i += 4) {
      if (Math.abs(p[i] - p[0]) + Math.abs(p[i + 1] - p[1]) + Math.abs(p[i + 2] - p[2]) > 240) n++;
    }
    return n / (p.length / 4);
  }, shot.toString('base64'));
}

/** Draws the box around a mark that has no size of its own: its ink is in ::before. */
async function around(mark: Locator, reach: number) {
  await mark.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = (await mark.boundingBox())!;
  return { x: Math.round(box.x + box.width / 2 - reach), y: Math.round(box.y + box.height / 2 - reach), width: reach * 2, height: reach * 2 };
}

for (const width of [320, 344, 346]) {
  test(`the way back never prints over the name at ${width}px`, async ({ page }) => {
    test.slow(); // five pages
    await page.setViewportSize({ width, height: 700 });
    await installFixtures(page);
    for (const path of ['/pricing', '/login', '/terms', '/privacy', '/no-such-page']) {
      await page.goto(path);
      const back = page.getByRole('link', { name: 'Back to the index' });
      await expect(back).toBeVisible();
      expect(await overlap(page, page.locator('.pl-product'), back), path).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
    }
  });
}

for (const width of [1024, 1100, 1200, 1279, 1440]) {
  test(`every top link shows and no column heading runs into the next at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await installFixtures(page);
    await page.goto('/?view=signals');
    const links = page.getByRole('navigation', { name: 'Resources' }).getByRole('link');
    await expect(links).toHaveText(['Citation guide', 'Partner access', 'Sign in']);
    for (const link of await links.all()) await expect(link).toBeVisible();
    const top = page.locator('.pl-top-in :is(nav a, nav button, .pl-product)');
    for (let i = 1; i < await top.count(); i++) expect(await overlap(page, top.nth(i - 1), top.nth(i))).toBe(false);
    const heads = page.getByRole('columnheader').filter({ visible: true });
    await expect(heads.first()).toBeVisible();
    for (let i = 1; i < 3; i++) expect(await overlap(page, heads.nth(i - 1), heads.nth(i)), `heading ${i}`).toBe(false);
  });
}

test('Ask in the top bar puts the reader in the question box', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installFixtures(page);
  await page.goto('/');
  const ask = page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Ask', exact: true });
  await expect(ask).toBeEnabled();
  await ask.click();
  await expect(page.locator('#pulse-ask-question')).toBeFocused();
  await expect(page.locator('#pulse-ask-question')).toBeInViewport();
});

for (const [width, height] of [[320, 568], [344, 882], [360, 740], [375, 812], [390, 664], [390, 844], [1024, 768], [1280, 720], [1440, 900]]) {
  test(`the reading and Copy citation share the first screen at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await installFixtures(page);
    await page.goto('/');
    const box = await page.getByRole('button', { name: 'Copy citation' }).boundingBox();
    const nav = page.locator('.pulse-mobile-bottom-nav');
    const bar = await nav.count() ? await nav.boundingBox() : null;
    expect(box!.y + box!.height).toBeLessThanOrEqual(bar?.y ?? height);
  });
}

for (const [width, height] of [[360, 740], [375, 812], [390, 664], [390, 844], [1280, 720], [1440, 900]]) {
  test(`a dated or overdue reading keeps Copy citation on the first screen at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const fixture = await installFixtures(page);
    for (const state of ['dated', 'overdue']) {
      if (state === 'overdue') fixture.scores = fixture.scores.slice(4);
      await page.goto(state === 'dated' ? '/?week=2026-12-20' : '/');
      await expect(page.locator('.pl-warning')).toBeVisible();
      const box = await page.getByRole('button', { name: 'Copy citation' }).boundingBox();
      const nav = page.locator('.pulse-mobile-bottom-nav');
      const bar = await nav.count() ? await nav.boundingBox() : null;
      expect(box!.y + box!.height, state).toBeLessThanOrEqual(bar?.y ?? height);
    }
  });
}

for (const [width, height] of [[667, 375], [844, 390]]) {
  test(`the whole number is on the first screen of a phone on its side at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await installFixtures(page);
    await page.goto('/');
    await expect(page.locator('.pulse-score-number')).toHaveText('49');
    const box = await page.locator('.pulse-score-number').boundingBox();
    const bar = await page.locator('.pulse-mobile-bottom-nav').boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y);
  });
}

for (const width of [390, 1440]) {
  test(`paper keeps every mark and a citation in dark ink at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installFixtures(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Copy citation' })).toBeVisible();

    // A browser drops grounds and drawn marks on paper unless the page asks it to keep them.
    await page.emulateMedia({ media: 'print' });
    for (const mark of ['.pl-mark', '.pl-bracket', '.pl-whisker', '.pl-band', '.pl-weight-track span', '.pl-shape']) {
      expect(await page.locator(mark).first().evaluate(e => getComputedStyle(e).getPropertyValue('print-color-adjust')), mark).toBe('exact');
    }
    await expect(page.locator('.pulse-mobile-bottom-nav').filter({ visible: true })).toHaveCount(0);
    // The citation is dark words on the sheet itself, so it survives a printer that drops grounds anyway.
    const cite = await page.locator('.pl-cite').evaluate(e => ({ ground: getComputedStyle(e).backgroundColor, ink: getComputedStyle(e).color }));
    expect(cite.ground).toBe('rgba(0, 0, 0, 0)');
    expect(cite.ink.match(/\d+/g)!.slice(0, 3).reduce((sum, n) => sum + Number(n), 0)).toBeLessThan(150);
  });

  test(`high contrast keeps every mark at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installFixtures(page);
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('/');
    const votes = page.locator('.pl-row-vote .pl-mark');
    await expect(votes).toHaveCount(10);
    for (const mark of [votes.first(), votes.last(), page.locator('.pl-row-strip .pl-mark').first(),
      page.locator('.pl-row-day .pl-mark-dot').first(), page.locator('.pl-row-pillar .pl-mark').first()]) {
      expect(await painted(page, await around(mark, 14))).toBeGreaterThan(0.05);
    }
    for (const label of await page.locator('.pl-bracket b').all()) {
      await label.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const box = (await label.boundingBox())!;
      expect(await painted(page, { x: box.x - 2, y: box.y - 2, width: box.width + 4, height: box.height + 4 })).toBeGreaterThan(0.08);
    }
    if (width === 1440) expect(await painted(page, await around(page.locator('.pl-row-day .pl-mark-tick:not(.is-hollow)').last(), 8))).toBeGreaterThan(0.05);
  });
}

test('the page has its paper form before the browser counts the sheets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installFixtures(page);
  await page.goto('/');
  await expect(page.locator('.pulse-score-number')).toHaveText('49');
  await expect(page.locator('.pulse-desktop-index')).toBeVisible();
  // The switch has to be done when the event returns: a later one leaves a blank sheet at the end.
  expect(await page.evaluate(() => { dispatchEvent(new Event('beforeprint')); return Boolean(document.querySelector('.pulse-mobile-index')); })).toBe(true);
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  await expect(page.locator('.pulse-desktop-index')).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`nothing is drawn on the scale until there is a reading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await installFixtures(page);
    let resume!: () => void;
    fixture.pauseRead = new Promise<void>(done => { resume = done; });
    for (const path of ['/', '/?view=role']) {
      await page.goto(path);
      const plot = page.locator('.pl-reading');
      await expect(plot).toBeVisible();
      await page.waitForTimeout(150);
      const box = (await plot.boundingBox())!;
      // Between the last zone line and the end of the sheet, and in the middle where two dashes used to read as a bar at 50.
      for (const [from, to] of [[0.46, 0.59], [0.77, 0.98]]) {
        expect(await painted(page, { x: box.x + box.width * from, y: box.y + 4, width: box.width * (to - from), height: box.height - 8 }), path).toBe(0);
      }
    }
    resume();
    await page.goto('/');
    await expect(page.locator('.pulse-score-number')).toHaveText('49');
    const box = (await page.locator('.pl-reading').boundingBox())!;
    expect(await painted(page, { x: box.x + box.width * 0.46, y: box.y + 4, width: box.width * 0.13, height: box.height - 8 })).toBeGreaterThan(0.1);
  });
}

test('votes and roles are read one at a time', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installFixtures(page);
  await page.goto('/');
  const votes = page.getByRole('list', { name: 'Weights for this reading' }).getByRole('listitem');
  await expect(votes).toHaveCount(13);
  await expect(votes.nth(1)).toHaveText(/^Adzuna US jobs\s*\d/);
  await expect(page.getByRole('list', { name: 'Fractional CFO' }).getByRole('listitem').filter({ hasText: /^Fractional CMO/ })).toHaveCount(1);
});

for (const width of [320, 344, 390, 1100]) {
  test(`no date is split across two lines at ${width}px`, async ({ page }) => {
    test.slow(); // seven views
    await page.setViewportSize({ width, height: 844 });
    const fixture = await installFixtures(page);
    const split = () => page.evaluate(() => {
      const found: string[] = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        for (const hit of node.textContent!.matchAll(/\d{4}-\d{2}-\d{2}/g)) {
          const range = document.createRange();
          range.setStart(node, hit.index);
          range.setEnd(node, hit.index + hit[0].length);
          if (new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1) found.push(node.textContent!.trim());
        }
      }
      return found;
    });
    for (const path of ['/', '/?week=2026-12-20', '/?view=role', '/?view=signals', '/?view=insights', '/?view=data']) {
      await page.goto(path);
      await expect(page.locator('main')).toContainText(/\d{4}-\d{2}-\d{2}/);
      expect(await split(), path).toEqual([]);
    }
    // An overdue reading adds a sentence of its own above the title.
    fixture.scores = fixture.scores.slice(4);
    await page.goto('/');
    await expect(page.locator('.pl-warning')).toContainText('2026-12-18');
    expect(await split(), 'overdue').toEqual([]);
  });
}

test('a band at either end of the scale reads "91 to 100", with both its spaces', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installFixtures(page);
  await page.goto('/');
  await expect(page.locator('.pl-bracket b')).toHaveCount(2);
  // Every pair of limits that puts both numbers on one side of the bar.
  const lines = await page.evaluate(async () => {
    const { draw } = await import(/* @vite-ignore */ '/e2e/plot.tsx' as string) as typeof import('./plot');
    const pairs: [number, number][] = [];
    for (let low = 0; low < 8; low++) for (let high = low; high <= 30; high++) pairs.push([low, high]);
    for (let high = 93; high <= 100; high++) for (let low = 70; low <= high; low++) pairs.push([low, high]);
    const out: { want: string; said: string; clear: boolean; inside: boolean }[] = [];
    for (const [low, high] of pairs) {
      const at = document.createElement('div');
      at.className = 'pl-index';
      document.querySelector('main')!.append(at);
      draw(at, low, high);
      while (!at.querySelector('.pl-bracket')) await new Promise(requestAnimationFrame);
      const label = at.querySelector('.pl-bracket')!, texts = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      // The gap a reader sees on each side of "to", from where the letters really stand.
      const letters: { c: string; left: number; right: number }[] = [];
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        for (let i = 0; i < node.nodeValue!.length; i++) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const { left, right } = range.getBoundingClientRect();
          if (node.nodeValue![i].trim()) letters.push({ c: node.nodeValue![i], left, right });
        }
      }
      letters.sort((a, b) => a.left - b.left);
      const bar = label.getBoundingClientRect(), sheet = at.querySelector('.pl-field .pl-c')!.getBoundingClientRect();
      out.push({
        want: `${low} to ${high}`, said: letters.map((l, i) => (i && l.left - letters[i - 1].right > 2 ? ' ' : '') + l.c).join(''),
        clear: letters[0].left >= bar.right || letters.at(-1)!.right <= bar.left,
        inside: letters[0].left >= sheet.left && letters.at(-1)!.right <= sheet.right,
      });
      at.remove();
    }
    return out;
  });
  expect(lines.length).toBeGreaterThan(300);
  for (const line of lines) expect(line, line.want).toMatchObject({ said: line.want, clear: true, inside: true });
});

for (const width of [320, 344, 360, 390, 430, 480, 599]) {
  test(`coverage stands under the change, on the date's line, with no 30-day comparison at ${width}px`, async ({ page }) => {
    test.slow(); // five levels
    await page.setViewportSize({ width, height: 844 });
    const fixture = await installFixtures(page);
    const votes = [55, 41, 87, 99, 64, 38, 64, 40, 44, 52];
    for (const [level, size] of [['Contracting', 0.4], ['Cooling', 0.75], ['Stable', 1], ['Growing', 1.45], ['Surging', 1.9]] as const) {
      fixture.scores = [reading(today, { values: votes.map(v => Math.min(100, Math.round(v * size))) })];
      await page.goto('/');
      const plot = page.locator('.pl-plot-today');
      await expect(plot.locator('.pl-level')).toHaveText(level);
      const box = async (what: Locator) => (await what.boundingBox())!;
      const comparison = await box(plot.getByText('No 30-day comparison')), range = await box(plot.locator('.pl-range'));
      const coverage = await box(plot.getByText('data coverage')), date = await box(plot.locator('.pl-asof'));
      const edge = (await box(plot)).x;
      expect(coverage.x - edge, `${level}: coverage starts at the left edge`).toBeLessThan(2);
      expect(coverage.y, `${level}: under the change`).toBeGreaterThanOrEqual(comparison.y + comparison.height - 1);
      expect(coverage.y, `${level}: under the band`).toBeGreaterThanOrEqual(range.y + range.height - 4);
      expect(Math.abs(coverage.y + coverage.height / 2 - date.y - date.height / 2), `${level}: beside the date`).toBeLessThan(14);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
}
