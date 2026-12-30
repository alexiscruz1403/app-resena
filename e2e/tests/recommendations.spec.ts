import { expect, type Page, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';
import { expectNoOverflow, join, stubCovers, watchProblems } from './support.js';

// The worker waits 30 seconds to group the changes, and asks MusicBrainz once per second.
test.describe.configure({ timeout: 240_000 });
test.use({ actionTimeout: 15_000 });

const list = (page: Page) => page.locator('app-recommendations').getByRole('listitem');

async function rateSongs(page: Page, from: number, to: number) {
  await page.goto(`/release/${id('norte')}`);
  await page.getByRole('button', { name: new RegExp(`Texto de Spotify ${from} `) }).click();
  // Saving goes on to the next song.
  for (let n = from; n <= to; n++) {
    await expect(page.getByRole('heading', { name: `Texto de Spotify ${n}` })).toBeVisible();
    await page.getByRole('slider').fill('90');
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/sync') && r.ok());
    await page.getByRole('button', { name: /^Guardar( y seguir)?$/ }).click();
    await saved;
  }
}

test('five scores bring recommendations, and one with a score goes away', async ({
  browser,
  page,
}) => {
  // Before joining, because it ends on the home page, which already asks for covers.
  await stubCovers(page);
  await join(browser, page, 'Reco');
  const problems = watchProblems(page);
  await page.goto('/');
  await expect(page.getByText('Con 5 puntajes te recomendamos música')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Buscar música' })).toBeVisible();

  await rateSongs(page, 1, 4);
  await page.goto('/');
  await expect(page.getByText('Te falta 1 puntaje para recibir recomendaciones')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4');

  await rateSongs(page, 5, 5);
  await page.goto('/');
  // It comes on its own.
  await expect(page.getByRole('heading', { name: 'Para escuchar' })).toBeVisible({
    timeout: 180_000,
  });
  expect(await list(page).count()).toBeGreaterThanOrEqual(10);
  await expect(list(page).filter({ hasText: 'Oeste' })).toContainText(
    'Más de Nómada Sur, que te gusta',
  );
  await expect(list(page).filter({ hasText: 'Norte' })).toHaveCount(0);
  const first = list(page).filter({ hasText: /^\s*Banda Propia 1\s*Artista/ });
  await expect(first).toContainText('Similar a Nómada Sur');
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoOverflow(page);

  await first.getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Banda Ajena 1' })).toBeVisible();
  await page.getByRole('slider').fill('70');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/sync') && r.ok());
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await saved;
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Para escuchar' })).toBeVisible();
  await expect(first).toHaveCount(0);
  expect(await list(page).count()).toBeGreaterThanOrEqual(10);
  expect(problems).toEqual([]);
});
