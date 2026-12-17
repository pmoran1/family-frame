import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './mockup/test',
  testMatch: '*.spec.mjs',
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  use: {
    browserName: 'chromium',
    viewport: { width: 800, height: 1280 },
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
});
