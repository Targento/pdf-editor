import { defineConfig, devices } from '@playwright/test';

// BASE_URL set → test a live site (staging / prod smoke). Otherwise serve this checkout.
const live = process.env.BASE_URL;
const port = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: live || `http://localhost:${port}/`,
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'uk-UA',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile|@smoke/ },
  ],
  webServer: live ? undefined : { command: `node scripts/serve.mjs . ${port}`, port, reuseExistingServer: !process.env.CI },
});
