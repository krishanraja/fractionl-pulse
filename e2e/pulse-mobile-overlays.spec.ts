import { expect, test, type Page } from '@playwright/test';

import { installFixtures } from './fixtures';

const ACCEPTANCE_WIDTHS = [320, 344, 375, 390, 412, 430, 768, 1024, 1100, 1200, 1280, 1440, 1920];

// The reviewed reference renderer is Linux Chromium. Keep the same
// interaction assertions on every engine, and attach the other images
// for inspection without treating different system fonts as equivalent.
async function inspect(page: Page, name: string, fullPage = false) {
  const job = test.info();
  if (job.project.use.browserName === 'chromium' && process.platform === 'linux') {
    await expect(page).toHaveScreenshot(name, { fullPage });
  } else {
    await job.attach(name, {
      contentType: 'image/png',
      body: await page.screenshot({ fullPage, animations: 'disabled' }),
    });
  }
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectTouchTargets(page: Page, selector: string) {
  const heights = await page.locator(selector).evaluateAll((elements) => elements
    .filter((element) => {
      const style = getComputedStyle(element);
      return style.display !== 'none' && style.visibility !== 'hidden';
    })
    .map((element) => element.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(0);
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
}

async function expectNoDuplicateIds(page: Page) {
  const duplicates = await page.evaluate(() => {
    const ids = [...document.querySelectorAll<HTMLElement>('[id]')].map((element) => element.id);
    return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  });
  expect(duplicates).toEqual([]);
}

for (const width of ACCEPTANCE_WIDTHS) {
  test(`Pulse remains contained at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 1024 ? 844 : 900 });
    await installFixtures(page);
    await page.goto('/');
    const indexSurface = page.locator(width < 1024 ? '.pulse-mobile-index' : '.pulse-desktop-index');
    await expect(width < 1024 ? indexSurface.locator('.pulse-mobile-score') : indexSurface.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(indexSurface.locator(width < 1024 ? '.pulse-mobile-score > strong' : '.pulse-score-number')).toHaveText('49');
    await expect(indexSurface.getByRole('link', { name: /Band 44 to 54/ })).toBeVisible();
    await expect(indexSurface.locator(width < 1024 ? '.pulse-mobile-coverage' : '.pulse-score-meta')).toContainText('93%');
    await expectNoHorizontalOverflow(page);
    await expect(indexSurface.getByText('US fractional leadership', { exact: true })).toBeVisible();
    await expect(page.getByText(/Over seven days, Fractional CFO demand scored/).filter({visible:true}).first()).toBeVisible();
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    await inspect(page, `pulse-index-${width}.png`, width >= 1024);
  });
}

test.describe('mobile Pulse overlays', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installFixtures(page);
    await page.goto('/');
    await expect(page.locator('.pulse-mobile-bottom-nav')).toBeVisible();
  });

  test('Sources and methods is branded, scrollable, and never covered by navigation', async ({ page }) => {
    await expect(page.getByRole('link', { name: /Band 44 to 54/ })).toBeVisible();
    const trigger = page.getByRole('button', { name: 'Sources and methods' }).first();
    await trigger.click();

    const surface = page.locator('.pulse-method-drawer');
    await expect(surface).toBeVisible();
    await expect(page.locator('.pulse-mobile-bottom-nav')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Sources and methods' })).toBeVisible();
    await expectTouchTargets(page, '.pulse-method-drawer button, .pulse-method-drawer a, .pulse-method-drawer summary');

    const fonts = await surface.evaluate((element) => ({
      title: getComputedStyle(element.querySelector('h2')!).fontFamily,
      control: getComputedStyle(element.querySelector('summary')!).fontFamily,
    }));
    // One face on every surface: B612, shipped from this origin.
    expect(fonts.title.toLowerCase()).toContain('b612');
    expect(fonts.control.toLowerCase()).toContain('b612');

    await page.locator('.pulse-method-scroll').evaluate((element) => element.scrollTo(0, element.scrollHeight));
    const footer = page.locator('.pulse-method-footer');
    await expect(footer.getByRole('link', { name: 'View the current raw data' })).toBeVisible();
    const footerBox = await footer.boundingBox();
    const visibleHeight = await page.evaluate(() => window.visualViewport?.height ?? window.innerHeight);
    expect(footerBox).not.toBeNull();
    expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(visibleHeight + 1);
    await inspect(page, 'pulse-method-mobile.png');

    await page.getByRole('button', { name: 'Close sources and methods' }).click();
    await expect(page.locator('.pulse-mobile-bottom-nav')).toBeVisible();
    await expect(trigger).toBeFocused();
  });

  test('Ask the Index follows the visible viewport and exposes the streamed answer', async ({ page }) => {
    await expect(page.getByRole('link', { name: /Band 44 to 54/ })).toBeVisible();
    await page.locator('.pulse-mobile-bottom-nav').getByRole('button', { name: 'Ask' }).click();
    const surface = page.locator('.pulse-ask-surface');
    const input = page.getByLabel('What are you deciding?');

    await expect(surface).toBeVisible();
    await expect(page.locator('.pulse-mobile-bottom-nav')).toHaveCount(0);
    await expect(input).toBeFocused();
    await expectTouchTargets(page, '.pulse-ask-surface button, .pulse-ask-surface input');
    await page.keyboard.press('Shift+Tab');
    expect(await surface.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await input.focus();
    await page.setViewportSize({ width: 390, height: 480 });
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pulse-visual-height'))).toBe('480px');
    await expect.poll(() => surface.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(481);

    const composerBox = await page.locator('.pulse-ask-composer').boundingBox();
    const visibleHeight = await page.evaluate(() => window.visualViewport?.height ?? window.innerHeight);
    expect(composerBox).not.toBeNull();
    expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(visibleHeight + 1);

    await input.fill('Should I raise my rates?');
    await input.press('Enter');
    await expect(input).not.toBeFocused();
    const answer = page.getByRole('region', { name: 'Answer' });
    await expect(answer.getByText(/On 2026-12-22 the US-focused FWI was 49/)).toBeVisible();
    await expect(answer.getByText('Your pipeline may differ from the US picture.')).toBeVisible();
    await expect(page.getByText('Check pending proposals before changing your terms.')).toBeVisible();
    await inspect(page, 'pulse-ask-keyboard-mobile.png');

    await page.keyboard.press('Escape');
    await expect(page.locator('.pulse-mobile-bottom-nav')).toBeVisible();
    await expect(page.locator('.pulse-mobile-bottom-nav').getByRole('button', { name: 'Ask' })).toBeFocused();
  });
});

test.describe('Pulse navigation and design-system integrity', () => {
  test('uses one evidence destination and no legacy cards on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await installFixtures(page);
    await page.goto('/');

    await page.locator('.pulse-mobile-menu-button').click();
    const menu = page.locator('#pulse-mobile-menu');
    await expect(menu.getByRole('button', { name: /source/i })).toHaveCount(1);
    await expect(menu.getByRole('button', { name: 'Source status' })).toBeVisible();
    await menu.getByRole('button', { name: 'Source status' }).click();

    await expect(page.getByRole('heading', { name: 'Where the data comes from' })).toBeVisible();
    await expect(page.locator('.pulse-source-register')).toBeVisible();
    await expect(page.locator('.pulse-source-row')).toHaveCount(14);
    await expect(page.locator('.pulse-mobile-secondary').locator('.rounded-lg, .glass-card, .data-badge, .text-muted-foreground')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoDuplicateIds(page);

    const typography = await page.locator('.pulse-product-frame').evaluate((element) => ({
      ui: getComputedStyle(element).fontFamily,
      editorial: getComputedStyle(element.querySelector('#sources-heading')!).fontFamily,
      sourceRadius: getComputedStyle(element.querySelector('.pulse-source-row')!).borderRadius,
    }));
    expect(typography.ui.toLowerCase()).toContain('b612');
    expect(typography.editorial.toLowerCase()).toContain('b612');
    expect(typography.sourceRadius).toBe('0px');

    await page.getByRole('button', { name: /how the index is calculated/i }).click();
    await expect(page.getByRole('heading', { name: 'Sources and methods' })).toBeVisible();
    await page.getByRole('button', { name: 'Close sources and methods' }).click();

    await page.goto('/?view=signals');
    await expect(page.locator('.pulse-signal-card')).toHaveCount(2);
    await expect(page.locator('.pulse-mobile-secondary').locator('.rounded-lg, .glass-card, .data-badge, .text-muted-foreground')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoDuplicateIds(page);

    await page.goto('/?view=insights');
    await expect(page.locator('.pulse-insight-card')).toHaveCount(4);
    await expect(page.locator('.pulse-mobile-secondary').locator('.rounded-lg, .glass-card, .data-badge, .text-muted-foreground')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoDuplicateIds(page);
  });

  test('uses one evidence destination on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installFixtures(page);
    await page.goto('/');

    const rail = page.getByRole('navigation', { name: 'Primary navigation' });
    await expect(rail.getByRole('button', { name: /sources/i })).toHaveCount(1);
    await expect(rail.getByRole('button', { name: 'Methods', exact: true })).toHaveCount(0);
    await expect(rail.getByRole('button', { name: 'Sources', exact: true })).toBeVisible();
  });
});
