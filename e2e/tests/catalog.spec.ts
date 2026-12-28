import { expect, type Page, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';

/** Covers and players come from Spotify: here they are answered without leaving the computer. */
async function preparar(page: Page) {
  const problemas: string[] = [];
  const aSpotify: string[] = [];
  page.on('console', (mensaje) => {
    if (mensaje.type() === 'error') problemas.push(mensaje.text());
  });
  page.on('pageerror', (error) => problemas.push(error.message));
  await page.route(/^https?:\/\/(?!localhost)/, (route) => {
    const url = route.request().url();
    if (!url.startsWith('https://i.scdn.co/')) aSpotify.push(url);
    return url.startsWith('https://i.scdn.co/')
      ? route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>',
        })
      : route.fulfill({ contentType: 'text/html', body: '<p>player</p>' });
  });
  return { problemas, aSpotify };
}

const sinDesborde = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);

test('search, open a record, listen and go back', async ({ page }) => {
  const { problemas, aSpotify } = await preparar(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Buscar', exact: true }).click();
  await page.getByLabel('Disco o artista').fill('marea');
  await expect(page).toHaveURL(/q=marea/);

  await page
    .locator(`a[href="/release/${id('marea')}"]`)
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Marea Baja' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(12);
  await expect(page.getByRole('link', { name: 'Abrir en Spotify' })).toBeVisible();
  expect(aSpotify).toEqual([]);

  await page.getByRole('button', { name: 'Escuchar 30 segundos' }).click();
  await expect(page.frameLocator('iframe').getByText('player')).toBeVisible();
  expect(aSpotify).toHaveLength(1);

  await page.goBack();
  await expect(page.getByLabel('Disco o artista')).toHaveValue('marea');
  await expect(page.locator(`a[href="/release/${id('marea')}"]`).first()).toBeVisible();
  // Includes anything the Content-Security-Policy blocks.
  expect(problemas).toEqual([]);
});

test('pages and filters a discography, and keeps the place when going back', async ({ page }) => {
  await preparar(page);
  await page.goto(`/artist/${id('costa')}`);
  await expect(page.getByText('1 a 10 de 25')).toBeVisible();
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await expect(page.getByText('11 a 20 de 25')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Discografía' })).toBeFocused();

  const discos = page.locator('section a[href^="/release/"]');
  await discos.first().click();
  await expect(page).toHaveURL(/\/release\//);
  await page.goBack();
  await expect(page.getByText('11 a 20 de 25')).toBeVisible();

  await page.getByRole('button', { name: /^Álbumes/ }).click();
  await expect(page.getByRole('button', { name: /^Álbumes/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page).toHaveURL(/kind=album/);
});

test('a record opened twice comes from Redis', async ({ request }) => {
  const ruta = `/api/resources/release/${id('mareadeluxe')}`;
  expect((await request.get(ruta)).status()).toBe(200);
  expect((await request.get(ruta)).headers()['x-cache']).toBe('HIT');
});

test('fits in 320 px without sideways scroll', async ({ page }) => {
  await preparar(page);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const ruta of [
    '/search?q=marea',
    `/release/${id('mareadeluxe')}`,
    `/release/${id('sintapa')}`,
    `/artist/${id('costa')}`,
  ]) {
    await page.goto(ruta);
    await expect(page.locator('main li').first()).toBeVisible();
    await sinDesborde(page);
  }
});

test('a record that does not exist says so', async ({ page }) => {
  await preparar(page);
  await page.goto(`/release/${id('nada')}`);
  await expect(page.getByRole('heading', { name: 'No encontramos este disco' })).toBeVisible();
});
