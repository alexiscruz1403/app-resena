import { expect, test } from '@playwright/test';
import { ADMIN, ADMIN_STATE, adminLink, confirm, register } from './support.js';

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
