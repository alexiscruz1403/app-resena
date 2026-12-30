import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  ADMIN_STATE,
  expectNoOverflow,
  join,
  signIn,
  stubCovers,
  watchProblems,
} from './support.js';

test('download the own data, and delete the account', async ({ browser, page }) => {
  const problems = watchProblems(page);
  const lu = await join(browser, page, 'Lu');
  await page.goto('/account');
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar mis datos' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe(`vinlist-${lu.username}.json`);
  expect(await readFile(await download.path(), 'utf8')).toContain(lu.email);
  expect(problems).toEqual([]);

  await page.getByRole('button', { name: 'Eliminar mi cuenta' }).click();
  const dialog = page.getByRole('dialog');
  await expectNoOverflow(page);
  await dialog.getByLabel('Tu contraseña', { exact: true }).fill('no es esta frase');
  await dialog.getByRole('button', { name: 'Eliminar mi cuenta' }).click();
  await expect(dialog.getByText('No es tu contraseña actual')).toBeVisible();
  await dialog.getByLabel('Tu contraseña', { exact: true }).fill(lu.password);
  await dialog.getByRole('button', { name: 'Eliminar mi cuenta' }).click();
  await expect(page.getByText('Eliminamos tu cuenta')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  await page.reload();
  await signIn(page, lu);
  await expect(page.getByRole('alert').filter({ hasText: /./ }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test.describe('the administration', () => {
  test.use({ storageState: ADMIN_STATE });

  test('goes through its sections and back to the app', async ({ page }) => {
    const problems = watchProblems(page);
    await stubCovers(page);
    await page.goto('/account');
    await page.getByRole('link', { name: 'Abrir el panel' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible();
    const chart = page.getByRole('slider', { name: 'Reseñas nuevas' });
    await chart.focus();
    await page.keyboard.press('Home');
    await expect(chart).toHaveAttribute('aria-valuenow', '1');
    await expect(page.locator('app-chart .tip')).toBeVisible();
    await expectNoOverflow(page);
    await page.getByRole('button', { name: '90 días' }).click();
    await expect(page.getByText('Por semana').first()).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Administración' });
    await nav.getByRole('link', { name: 'Recursos' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Recursos' })).toBeVisible();
    await page.getByRole('button', { name: /^Sin género/ }).click();
    await expect(page.getByRole('button', { name: /^Sin género/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await nav.getByRole('link', { name: 'Plataforma' }).click();
    const services = page.locator('app-services li');
    await expect(services).toHaveCount(9);
    await expect(services.filter({ hasText: 'Worker' })).toContainText('Funciona');
    await expect(services.filter({ hasText: 'Spotify' })).toContainText('Funciona');
    await page.getByRole('button', { name: 'Vaciar la caché' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Vaciar la caché' }).click();
    await expect(page.getByText('Caché vaciada')).toBeVisible();
    await expect(page.getByText('Vaciaste la caché de Spotify').first()).toBeVisible();

    await nav.getByRole('link', { name: 'Volver' }).click();
    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('the content can be reached without going through the navigation', async ({ page }) => {
    await page.goto('/account');
    await expect(page.locator('h1')).toBeVisible();
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Saltar al contenido' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
    await expect(page).toHaveURL(/\/account$/);
  });
});
