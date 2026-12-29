import { expect, type Locator, type Page, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';
import { ADMIN_STATE, expectNoOverflow, watchProblems } from './support.js';

/** Covers and players come from Spotify: here they are answered without leaving the computer. */
async function prepare(page: Page) {
  const problems = watchProblems(page);
  const spotifyRequests: string[] = [];
  await page.route(/^https?:\/\/(?!localhost)/, (route) => {
    const url = route.request().url();
    if (!url.startsWith('https://i.scdn.co/')) spotifyRequests.push(url);
    return url.startsWith('https://i.scdn.co/')
      ? route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>',
        })
      : route.fulfill({ contentType: 'text/html', body: '<p>player</p>' });
  });
  return { problems, spotifyRequests };
}

/** Goes down to the end, opens the last record and comes back to the same place. */
async function expectReturns(page: Page, releases: Locator, end: Locator) {
  await expect(async () => {
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect(end).toBeVisible({ timeout: 300 });
  }).toPass();
  await releases.last().scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(300);
  await releases.last().click();
  await expect(page).toHaveURL(/\/release\//);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goBack();
  await expect(releases.last()).toBeInViewport();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(before, -1);
}

test.use({ storageState: ADMIN_STATE });

test('search, open a record, listen and go back', async ({ page }) => {
  const { problems, spotifyRequests } = await prepare(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Buscar', exact: true }).click();
  await page.getByLabel('Disco, artista o persona').fill('marea');
  await expect(page).toHaveURL(/q=marea/);

  await page
    .locator(`a[href="/release/${id('marea')}"]`)
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Marea Baja' })).toBeVisible();
  await expect(page.locator('button.song')).toHaveCount(12);
  await expect(page.getByRole('link', { name: 'Abrir en Spotify' })).toBeVisible();
  expect(spotifyRequests).toEqual([]);

  await page.getByRole('button', { name: 'Escuchar 30 segundos' }).click();
  await expect(page.frameLocator('iframe').getByText('player')).toBeVisible();
  expect(spotifyRequests).toHaveLength(1);

  await page.goBack();
  await expect(page.getByLabel('Disco, artista o persona')).toHaveValue('marea');
  await expect(page.locator(`a[href="/release/${id('marea')}"]`).first()).toBeVisible();
  // Includes anything the Content-Security-Policy blocks.
  expect(problems).toEqual([]);
});

test('loads a discography while going down, and keeps the place when going back', async ({
  page,
}) => {
  await prepare(page);
  await page.goto(`/artist/${id('costa')}`);
  const releases = page.locator('section a[href^="/release/"]');
  await expectReturns(page, releases, page.getByText('25 de 25 discos'));
  await expect(releases).toHaveCount(25);

  await page.getByRole('button', { name: /^Álbumes/ }).click();
  await expect(page.getByRole('button', { name: /^Álbumes/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page).toHaveURL(/kind=album/);
});

test('loads more results while going down, and keeps the place when going back', async ({
  page,
}) => {
  await prepare(page);
  await page.goto('/search?q=costa&kind=singles');
  const releases = page.locator('section a[href^="/release/"]');
  await expect(releases.first()).toBeVisible();
  await expectReturns(page, releases, page.getByText('Sencillo 20', { exact: true }));
});

/** Presses a filter further down than the top of the page, and expects not to move. */
async function expectStays(page: Page, filter: Locator, address: RegExp) {
  await filter.evaluate((button) => scrollBy(0, button.getBoundingClientRect().top - 120));
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(40);
  await filter.click();
  await expect(page).toHaveURL(address);
  await expect(page.locator('main [aria-busy=true]')).toHaveCount(0);
  await expect(page.locator('main a[href^="/release/"]').first()).toBeVisible();
  // The router moves the page a bit after the navigation.
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(before, -1);
}

test('filtering a discography keeps the place', async ({ page }) => {
  await prepare(page);
  await page.goto(`/artist/${id('costa')}`);
  const filter = (name: RegExp) => page.getByRole('button', { name });
  await expect(filter(/^Sencillos/)).toBeVisible();
  // On a wide screen the filters are near the top.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  await expectStays(page, filter(/^Sencillos/), /kind=single/);
  // Only three records.
  await expectStays(page, filter(/^Álbumes/), /kind=album/);
});

test('filtering a search keeps the place', async ({ page }) => {
  await prepare(page);
  await page.goto('/search?q=costa');
  const filter = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(page.locator('main a[href^="/release/"]').first()).toBeVisible();
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  await expectStays(page, filter('Sencillos'), /kind=singles/);
  await expectStays(page, filter('Álbumes'), /kind=albums/);
});

test('a record opened twice comes from Redis', async ({ request }) => {
  const path = `/api/resources/release/${id('mareadeluxe')}`;
  expect((await request.get(path)).status()).toBe(200);
  expect((await request.get(path)).headers()['x-cache']).toBe('HIT');
});

test('fits in 320 px without sideways scroll', async ({ page }) => {
  await prepare(page);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of [
    '/search?q=marea',
    `/release/${id('mareadeluxe')}`,
    `/release/${id('sintapa')}`,
    `/artist/${id('costa')}`,
  ]) {
    await page.goto(path);
    await expect(page.locator('main li').first()).toBeVisible();
    await expectNoOverflow(page);
  }
});

test('a record that does not exist says so', async ({ page }) => {
  await prepare(page);
  await page.goto(`/release/${id('nada')}`);
  await expect(page.getByRole('heading', { name: 'No encontramos este disco' })).toBeVisible();
});
