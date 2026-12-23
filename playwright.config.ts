import { defineConfig } from '@playwright/test';

const browserName = process.env.PULSE_BROWSER || 'chromium';
if (browserName !== 'chromium' && browserName !== 'firefox' && browserName !== 'webkit') {
  throw new Error('Choose chromium, firefox or webkit for PULSE_BROWSER');
}
const port = Number(process.env.PULSE_TEST_PORT || 3610);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid PULSE_TEST_PORT');
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      maxDiffPixelRatio: 0.004,
    },
  },
  use: {
    browserName,
    launchOptions: { executablePath: process.env[`PLAYWRIGHT_${browserName.toUpperCase()}_EXECUTABLE_PATH`] },
    baseURL,
    serviceWorkers: 'block',
    timezoneId: 'UTC',
    colorScheme: 'light',
    locale: 'en-US',
    contextOptions: { reducedMotion: 'reduce' },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node e2e/server.mjs ${port}`,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
