import { defineConfig, devices } from '@playwright/test';

/** Runs against the production images: `pnpm --filter @vynlist/e2e stack:up`. */
export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  workers: process.env['CI'] ? 2 : 4,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env['BASE_URL'] ?? 'http://localhost:8083',
    trace: 'retain-on-failure',
    // Its requests do not go through `page.route`. The offline tests allow it.
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'setup', testMatch: '*.setup.ts' },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, dependencies: ['setup'] },
  ],
});
