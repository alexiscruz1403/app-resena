import type { Release } from '@vinlist/shared';
import { expect, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';
import { ADMIN, ADMIN_STATE, adminLink, confirm, join, memberState, register } from './support.js';

test.describe.configure({ mode: 'serial' });

test('create the administrator', async ({ page }) => {
  const existing = await page.request.post('/api/auth/sign-in', {
    data: { email: ADMIN.email, password: ADMIN.password },
  });
  if (existing.ok()) {
    // The stack was already used, and that request left the session in this browser.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hola, Admin' })).toBeVisible();
  } else {
    await register(page, adminLink(), ADMIN);
    await confirm(page, ADMIN);
  }
  await page.context().storageState({ path: ADMIN_STATE });
});

for (const project of ['desktop', 'mobile']) {
  test(`create a member for ${project}`, async ({ browser, page }) => {
    await join(browser, page, 'Lu');
    await page.context().storageState({ path: memberState(project) });
  });
}

test('bring the data of the records to save', async ({ browser }) => {
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  // The worker brings one at a time, after someone opens it.
  for (const name of ['marea', 'mareasingle', 'madera']) {
    await expect(async () => {
      const response = await admin.request.get(`/api/resources/release/${id(name)}`);
      expect(((await response.json()) as Release).savable).toBe(true);
    }).toPass({ timeout: 25_000 });
  }
  await admin.close();
});
