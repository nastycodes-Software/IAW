import { defineConfig } from '@playwright/test';

/**
 * Browser-level tests load the built extension (dist/) into a real browser.
 * IAW_BROWSER=brave runs them in the locally installed Brave instead of Chromium.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
});
