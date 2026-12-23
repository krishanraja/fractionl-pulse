import { test, expect } from '@playwright/test';

import { installFixtures, today } from './fixtures';

for (const width of [390, 1440]) {
  test(`missing evidence cannot produce a market reading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const fixture = await installFixtures(page);
    const saved = fixture.scores;
    fixture.scores = [];
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Index reading unavailable' })).toBeVisible();
    await expect(page.getByText(/Contracting|FWI is 0/i)).toHaveCount(0);
    fixture.scores = saved.slice(1);
    const retry = page.getByRole('button', { name: 'Try again' });
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/Last available reading from 2026-12-21/)).toBeVisible();
    await expect(page.getByRole('region', { name: /Fractional Working Index 48, Stable/ })).toBeVisible();
    await expect(page.getByText('Index reading unavailable')).toHaveCount(0);
    await expect(page.getByRole('main')).toBeFocused();
    await expect(page.getByRole('main')).toHaveAccessibleDescription(/48, Stable, as of 2026-12-21/);
    await expect(page.getByText('Cite only as historical.', { exact: false })).toBeVisible();
    fixture.scores = saved;
    await page.getByRole('button', {name:'Check again'}).click();
    await expect(page.getByRole('region', { name: /Fractional Working Index 49, Stable/ })).toBeVisible();
    await expect(page.getByText(/Last available reading from/)).toHaveCount(0);
    await expect(page.locator('.pulse-score-meta:visible, .pulse-mobile-coverage:visible')).toContainText(today);
  });
}

for (const width of [375, 390, 1440]) {
  test(`the reading reserves the chart while evidence is still pending at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    const fixture = await installFixtures(page);
    let resume!: () => void;
    const gate = new Promise<void>(done => { resume = done; });
    const request = '**/rest/v1/fwi_scores**';
    await page.route(request, async route => { await gate; await route.fallback(); });
    const phone = width < 1024;
    const first = phone ? page.getByRole('button', {name:/What changed/})
      : page.getByRole('combobox', {name:'Choose role'});
    const top = async () => (await first.boundingBox())!.y;
    let reserved: number;
    try {
      await page.goto('/');
      await expect(page.locator('.pulse-loading-copy:visible')).toBeVisible();
      await expect(page.getByRole('button', {name:'Copy citation'})).toHaveCount(0);
      await expect(page.getByRole('button', {name:phone ? 'Ask' : 'Ask the Index', exact:true}).first()).toBeDisabled();
      if (phone) await expect(first).toBeDisabled();
      reserved = await top();
    } finally {
      resume();
    }
    await expect(page.getByRole('button', {name:'Copy citation'})).toBeVisible();
    await expect(first).toBeEnabled();
    await expect.poll(() => top().then(y => Math.abs(y - reserved))).toBeLessThan(4);
    expect(fixture.calls.filter(x => x === 'fwi_scores')).toHaveLength(1);
  });
}

test('a missing explanation module leaves the verified reading and an exit', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const fixture = await installFixtures(page);
  const asset = /\/src\/components\/AskIndexModal\.tsx(?:\?.*)?$/;
  await page.route(asset, route => route.abort());
  await page.goto('/');
  const ask = page.getByRole('button', {name:'Ask', exact:true});
  await expect(ask).toBeEnabled();
  await ask.focus();
  await page.keyboard.press('Enter');
  const fallback = page.getByRole('dialog', {name:'Ask the Index'});
  await expect(fallback.getByRole('alert')).toContainText('We couldn’t open');
  await expect(fallback.getByRole('button', {name:'Close'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask).toBeFocused();
  await expect(page.getByRole('region', { name: /Fractional Working Index 49/ })).toBeVisible();
  await ask.click();
  await page.unroute(asset);
  await fallback.getByRole('button', {name:'Reload Pulse'}).click();
  await expect(ask).toBeEnabled();
  await ask.click();
  await expect(page.getByLabel('What are you deciding?')).toBeVisible();
  expect(fixture.asks).toHaveLength(0);
});

test('a slow methodology download is cancellable and cannot reopen itself', async ({page}) => {
  await page.setViewportSize({width: 390, height: 640});
  await installFixtures(page);
  let resume!: () => void;
  const slow = new Promise<void>(done => { resume = done; });
  await page.route(/\/src\/components\/MethodologyDrawer\.tsx(?:\?.*)?$/, async route => {
    await slow;
    await route.fallback();
  });
  await page.goto('/');
  const methods = page.getByRole('button', {name:'Sources and methods', exact:true});
  try {
    await methods.focus();
    await page.keyboard.press('Enter');
    const fallback = page.getByRole('dialog');
    await expect(fallback.getByRole('status')).toContainText('Opening Sources and methods');
    await fallback.getByRole('button', {name:'Close'}).click();
    await expect(methods).toBeFocused();
  } finally {
    resume();
  }
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await methods.click();
  await expect(page.getByRole('dialog').getByRole('heading', {name:'Sources and methods'})).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`Escape cancels the first frame of a pending dialog at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const fixture = await installFixtures(page);
    let resume!: () => void;
    const gate = new Promise<void>(done => { resume = done; });
    const asset = /\/src\/components\/AskIndexModal\.tsx(?:\?.*)?$/;
    await page.route(asset, async route => { await gate; await route.fallback(); });
    await page.goto('/');
    const ask = page.getByRole('button', { name: width < 1024 ? 'Ask' : 'Ask the Index', exact: true });
    await expect(ask).toBeEnabled();
    try {
      await ask.focus();
      const opened = await ask.evaluate(button => {
        if (!(button instanceof HTMLButtonElement)) return false;
        button.click();
        return new Promise<boolean>(resolve => requestAnimationFrame(() => {
          const dialog = document.querySelector('dialog:modal');
          resolve(!!dialog && dialog.contains(document.activeElement));
        }));
      });
      expect(opened).toBe(true);
      await page.keyboard.press('Escape');
      await expect(ask).toBeFocused();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } finally {
      resume();
    }
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(ask).toBeFocused();
    expect(fixture.asks).toHaveLength(0);
  });
}

test('a blocked entry script has a working reload with no automatic attempts', async ({page}) => {
  await page.setViewportSize({width: 320, height: 600});
  const fixture = await installFixtures(page);
  const module = /\/src\/main\.tsx(?:\?.*)?$/;
  let attempts = 0;
  await page.route(module, route => {
    attempts++;
    return route.abort();
  });
  await page.goto('/');
  const reload = page.getByRole('button', {name:'Reload Pulse'});
  await expect(reload).toBeVisible();
  expect(fixture.calls).toEqual([]);
  expect(attempts).toBe(1);
  await page.unroute(module);
  await reload.click();
  await expect(page.getByRole('region', { name: /Fractional Working Index 49/ })).toBeVisible();
  await expect(reload).toHaveCount(0);
  expect(fixture.asks).toHaveLength(0);
});

test('both recovery actions fit above the phone navigation when the reading is missing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const fixture = await installFixtures(page);
  fixture.scores = [];
  await page.goto('/');
  const review = page.getByRole('button', { name: 'Review data sources' });
  await expect(review).toBeVisible();
  for (const [width, height] of [[320, 568], [375, 667], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const button of [page.getByRole('button', { name: 'Try again' }), review]) {
      const box = await button.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const target = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 4);
        return {
          height: rect.height,
          fits: rect.top >= 0 && rect.bottom <= innerHeight && el.contains(target),
          offset: window.scrollY,
        };
      });
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.offset).toBe(0);
      expect(box.fits, 'the bottom edge must accept a tap at width ' + width).toBe(true);
    }
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await review.click();
  await expect(page.getByRole('heading', { name: 'Where the data comes from' })).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
});
