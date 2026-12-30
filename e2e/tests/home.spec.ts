import { expect, test } from '@playwright/test';
import { healthSchema } from '@vynlist/shared';
import { expectNoOverflow, watchProblems } from './support.js';

test('the home page loads and reaches the API', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Vynlist' })).toBeVisible();
  await expect(page.locator('main').getByRole('status')).toHaveText('El servicio funciona.');
  // Includes anything the Content-Security-Policy blocks.
  expect(problems).toEqual([]);
});

test('says so when the API is down, and recovers', async ({ page }) => {
  await page.route('**/api/health', (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto('/');
  await expect(page.locator('main').getByRole('status')).toContainText('El servicio no responde');

  await page.unroute('**/api/health');
  await page.getByRole('button', { name: 'Reintentar' }).press('Enter');
  await expect(page.locator('main').getByRole('status')).toHaveText('El servicio funciona.');
});

test('fits in 320 px without sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await expect(page.locator('main').getByRole('status')).toBeVisible();
  await expectNoOverflow(page);
});

test('health, routes and cache headers', async ({ request }) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  expect(healthSchema.parse(await health.json()).services).toEqual({
    database: 'ok',
    cache: 'ok',
    worker: 'ok',
  });

  // A route of the app answers the page; a missing file does not.
  const route = await request.get('/search');
  expect(route.status()).toBe(200);
  expect(route.headers()['cache-control']).toContain('must-revalidate');
  const html = await route.text();
  const missing = await request.get('/chunk-AAAAAAAA.js');
  expect(missing.status()).toBe(404);
  expect(missing.headers()['cache-control'] ?? '').not.toContain('immutable');

  const main = /src="(main-[^"]+\.js)"/.exec(html)?.[1];
  const script = await request.get(`/${main}`);
  expect(script.headers()['cache-control']).toContain('immutable');
  // The pages load on their own, and their names also have lowercase letters.
  const chunks = [...new Set((await script.text()).match(/chunk-[\w-]{8}\.js/g))];
  expect(chunks.length).toBeGreaterThan(0);
  for (const chunk of chunks) {
    const page = await request.get(`/${chunk}`);
    expect(page.headers()['cache-control'], chunk).toContain('immutable');
    // Zod tries to evaluate code, which the Content-Security-Policy blocks.
    expect(await page.text(), chunk).not.toContain('jitless');
  }
});
