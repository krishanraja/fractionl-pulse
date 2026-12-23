import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { installFixtures, today } from './fixtures';

// Shared automated checks complement the keyboard and visual assertions.
// Never interpret a scan as proof of assistive technology support.
async function audit(page: Page, state: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (!await page.evaluate(() => 'axe' in window)) {
    await page.addScriptTag({ content: axe.source });
  }
  const result = await page.evaluate(async () => {
    const analysis = await (window as Window & typeof globalThis & { axe: typeof axe }).axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    });
    return {
      tool: analysis.testEngine, passes: analysis.passes.length,
      review: analysis.incomplete.map(rule => rule.id),
      issues: analysis.violations.map(({ id, nodes }) => ({
        id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
      })),
    };
  });
  await test.info().attach(state, { body: JSON.stringify(result), contentType: 'application/json' });
  expect(result.passes).toBeGreaterThan(0);
  expect(result.issues, state).toEqual([]);
}

for (const width of [320, 1280]) {
  test(`the source register separates repair from the dated vote at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    const results = await installFixtures(page);
    const health = results.health;
    results.health = [];
    await page.goto('/?view=data');
    const heading = page.getByRole('heading', { name: 'Source health' });
    await expect(page.getByText('No checks have been reported.')).toBeVisible();
    await expect(page.getByText(/10 of 10 inputs voted/)).toBeVisible();
    await expect(page.getByText(/Google Trends.*used its 2026-12-20 observation/)).toBeVisible();
    await audit(page, 'empty-health');
    const retry = page.getByRole('button', { name: 'Retry source checks' });
    results.health = health;
    await retry.focus();
    await page.keyboard.press('Enter');
    const entries = page.getByRole('article');
    await expect(entries).toHaveCount(14);
    await expect(heading).toBeFocused();
    await expect(page.getByText('9 of 10 voting inputs healthy · 13 of 14 healthy overall')).toBeVisible();
    const trends = entries.filter({ hasText: 'Google Trends' });
    await expect(trends).toContainText('Needs attention');
    await expect(trends).toContainText('Last success · 2026-12-20');
    await expect(trends).toContainText('Carried from 2026-12-20');
    expect(results.calls.filter(name => name === 'data_source_health')).toHaveLength(2);
    // A later collection can succeed without rewriting an existing reading.
    results.health = health.map(entry => ({
      ...entry, status: 'healthy', last_checked: today + 'T08:00:00Z', last_success: today + 'T08:00:00Z',
    }));
    await page.reload();
    await expect(page.getByText('10 of 10 voting inputs healthy · 14 of 14 healthy overall')).toBeVisible();
    await expect(trends).toContainText('Healthy');
    await expect(trends).toContainText('Carried from 2026-12-20');
    await expect(trends).not.toContainText('Vote dated ' + today);
    await audit(page, 'source-recovery');
  });

  test(`dated reading, role and optional account are accessible to automated checks at ${width}px`, async ({page}) => {
    await page.setViewportSize({ width, height: 760 });
    await installFixtures(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Copy citation' })).toBeVisible();
    await audit(page, 'index');
    await page.goto('/?view=role&role=cto');
    await expect(page.getByRole('table', { name: 'Weekly demand by role' })).toBeVisible();
    await audit(page, 'role');
    await page.goto('/login?next=api');
    await expect(page.locator('input[type=email]')).toBeVisible();
    await audit(page, 'optional-sign-in');
  });
}
