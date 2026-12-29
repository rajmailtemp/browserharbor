import path from 'node:path';
import { defineConfig } from '@playwright/test';

// The browser that operates the dashboard comes from the same folder as the browsers under test.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= process.env.BROWSERHARBOR_BROWSERS_DIR ?? path.resolve('.cache/browsers');

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 1 : 3,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { channel: 'chromium', viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
});
