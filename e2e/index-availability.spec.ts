import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`missing evidence cannot produce a market reading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    let available = false;
    await page.route('**/rest/v1/**', route => route.fulfill({
      json: available && route.request().url().includes('/fwi_scores?')
        ? [{ date: '2026-01-01', overall_score: 55, demand_score: 60, supply_score: 48,
             momentum_score: 54, confidence: 0.8, weights: {}, metadata: {} }]
        : [],
    }));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Index reading unavailable' })).toBeVisible();
    await expect(page.getByText(/Contracting|FWI is 0/i)).toHaveCount(0);
    available = true;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText(/Last available reading from 2026-01-01/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Fractional Working Index 55, Stable' })).toBeVisible();
    await expect(page.getByText('Index reading unavailable')).toHaveCount(0);
  });
}
