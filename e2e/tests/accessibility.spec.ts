import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';
import { ADMIN_STATE, stubCovers } from './support.js';

const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectAccessible(page: Page, where: string) {
  for (const colorScheme of ['light', 'dark'] as const) {
    // Without motion nothing is measured halfway through an animation.
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze();
    const found = violations.flatMap(({ id: rule, nodes }) =>
      nodes.map((node) => `${rule}: ${node.html.slice(0, 200)} ${node.failureSummary ?? ''}`),
    );
    expect.soft(found, `${where}, ${colorScheme}`).toEqual([]);
  }
}

async function check(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('h1').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.bone')).toHaveCount(0);
  await expectAccessible(page, path);
}

test('the pages without a session', async ({ page }) => {
  // Many pages, each one measured twice.
  test.slow();
  for (const path of [
    '/',
    '/login',
    '/register',
    '/forgot-password',
    '/invite',
    '/terms',
    '/privacy',
  ]) {
    await check(page, path);
  }
});

/** Before the app opens: only `theme.js` can have set it. */
test('the chosen theme is there from the start', async ({ browser }) => {
  const context = await browser.newContext({ storageState: ADMIN_STATE, colorScheme: 'light' });
  const page = await context.newPage();
  const html = page.locator('html');
  await page.goto('/install');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Usar tema oscuro' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.route(/main-.*\.js$/, (route) => route.abort());
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#3f0857');
  await context.close();
});

test.describe('with a session', () => {
  test.use({ storageState: ADMIN_STATE });
  test.beforeEach(({ page }) => stubCovers(page));

  test('the catalog and the own pages', async ({ page }) => {
    test.slow();
    for (const path of [
      '/',
      '/feed',
      '/search?q=marea',
      `/release/${id('marea')}`,
      `/artist/${id('costa')}`,
      '/saved',
      '/profile/admin',
      '/profile/admin/followers',
      '/hidden',
      '/profile/edit',
      '/account',
      '/account/password',
      '/install',
    ]) {
      await check(page, path);
    }
  });

  test('the administration, with its dialogs', async ({ page }) => {
    test.slow();
    // Two records with the same song, for the possible duplicates.
    const title = `Doble ${Math.random().toString(36).slice(2, 8)}`;
    for (const release of ['Uno', 'Dos']) {
      const response = await page.request.post('/api/admin/resources/releases', {
        data: {
          title: `${title} ${release}`,
          artist: 'Dúo',
          kind: 'single',
          year: null,
          genres: [],
          tracks: [title],
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
    }
    for (const path of ['/admin', '/admin/reports', '/admin/platform', '/admin/resources']) {
      await check(page, path);
    }
    await expect(page.getByRole('heading', { name: /posibles? duplicados?/ })).toBeVisible();
    await page.getByRole('button', { name: 'Agregar recurso' }).click();
    await expectAccessible(page, 'add a record');
  });
});
