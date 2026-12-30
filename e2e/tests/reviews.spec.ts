import { expect, type Page, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';
import { expectCenteredPortrait, expectNoOverflow, memberState, watchProblems } from './support.js';

const ALBUM = `/release/${id('marea')}`;
const SINGLE = `/release/${id('mareasingle')}`;
const OTHER = `/release/${id('suelto3n')}`;

test.use({
  // Playwright reads the fixtures from the first parameter.
  // eslint-disable-next-line no-empty-pattern
  storageState: async ({}, use, info) => use(memberState(info.project.name)),
});

/** Each test rates other records: they share the account. */
async function start(page: Page) {
  const problems = watchProblems(page);
  await page.route(/^https?:\/\/(?!localhost)/, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>',
    }),
  );
  return problems;
}
const song = (page: Page, n: number) =>
  page.getByRole('button', { name: new RegExp(`Texto de Spotify ${n} `) });
const dial = (page: Page) => page.getByRole('slider');
const mine = (page: Page) => page.locator('app-my-score').first();
/** On a phone it is in a sheet. */
const save = (page: Page) => page.getByRole('button', { name: /^Guardar( y seguir)?$/ });

test('rating a song in the album changes the single', async ({ page }) => {
  const problems = await start(page);
  await page.goto(ALBUM);
  await song(page, 1).click();
  await expect(dial(page)).toBeFocused();
  await dial(page).fill('83');
  await page.getByLabel('Comentario').fill('Abre como si nada');
  await save(page).click();
  await expect(page.getByRole('status').getByText('“Texto de Spotify 1”: 8.3')).toBeVisible();
  // On to the next one.
  await expect(page.getByRole('heading', { name: 'Texto de Spotify 2' })).toBeVisible();
  await dial(page).fill('60');
  await save(page).click();
  await expect(page.getByRole('heading', { name: 'Texto de Spotify 3' })).toBeVisible();
  await expect(mine(page)).toContainText('7.2');
  await expect(mine(page)).toContainText('2 de 12 canciones, parcial');

  await page.goto(SINGLE);
  await expect(mine(page)).toContainText('8.3');
  await expect(song(page, 1)).toContainText('Con comentario');

  // And back: the single has only that song.
  await song(page, 1).click();
  await dial(page).fill('40');
  await save(page).click();
  await expect(mine(page)).toContainText('4.0');
  await page.goto(ALBUM);
  await expect(mine(page)).toContainText('5.0');
  expect(problems).toEqual([]);
});

test('turn the dial, with the finger or the mouse', async ({ page }) => {
  await start(page);
  await page.goto(`/release/${id('madera')}`);
  await song(page, 1).click();
  const face = page.locator('.dial');
  await expect(face).toBeVisible();
  // The sheet comes in from below, and the center has to be the final one.
  let box = (await face.boundingBox())!;
  await expect(async () => {
    const before = box;
    await page.waitForTimeout(150);
    box = (await face.boundingBox())!;
    expect(box).toEqual(before);
  }).toPass();
  /** From the center, clockwise from the right, as the scale is drawn. */
  const at = (degrees: number, distance: number) => {
    const angle = (degrees * Math.PI) / 180;
    return [
      box.x + box.width * (0.5 + distance * Math.cos(angle)),
      box.y + box.height * (0.5 + distance * Math.sin(angle)),
    ] as const;
  };
  const turn = async (from: number, to: number) => {
    await page.mouse.move(...at(from, 0.2));
    await page.mouse.down();
    for (let n = 1; n <= 10; n++) await page.mouse.move(...at(from + ((to - from) * n) / 10, 0.2));
    await page.mouse.up();
  };
  // 270 degrees are 90 tenths. It starts in 7, from wherever it is grabbed.
  await turn(-150, -135);
  await expect(dial(page)).toHaveValue('75');
  await expect(page.locator('app-rating-card output')).toHaveText('7.5');
  // It stops at the end, without going on from the lowest score.
  await turn(-90, 60);
  await expect(dial(page)).toHaveValue('100');
  await turn(0, 60);
  await expect(dial(page)).toHaveValue('100');
  // A press on the scale goes to that score. The 1 is at the bottom left.
  await page.mouse.click(...at(135, 0.36));
  await expect(dial(page)).toHaveValue('10');
});

test('review a record, edit it and delete it with its scores', async ({ page }) => {
  await start(page);
  await page.goto(OTHER);
  await song(page, 1).click();
  await dial(page).fill('90');
  await save(page).click();
  await expect(mine(page)).toContainText('9.0');
  // The score is there at once, and the sheet of the phone closes a moment later.
  await expect(page.getByText('“Texto de Spotify 1”: 9.0')).toBeVisible();

  const text = page.getByLabel('Tu reseña del disco');
  await text.fill('Corto y perfecto');
  await page.getByRole('button', { name: 'Guardar reseña' }).click();
  await expect(page.getByText('Reseña guardada')).toBeVisible();
  await page.locator('app-release-text').getByRole('link', { name: 'Ver tu reseña' }).click();

  await expect(page).toHaveURL(/\/review\//);
  await expect(page.getByText('Corto y perfecto')).toBeVisible();
  await expect(page.locator('app-review-card')).toContainText('9.0');
  await expect(page.locator('app-review-card')).toContainText('Sencillo 4');
  await expectNoOverflow(page);

  await page.getByRole('link', { name: 'Editar' }).click();
  await text.fill('Corto y casi perfecto');
  // The notice of the first time can still be there.
  const edited = page.waitForResponse((response) => response.url().endsWith('/api/sync'));
  await page.getByRole('button', { name: 'Guardar reseña' }).click();
  expect((await edited).status()).toBe(200);

  await page.goBack();
  await expect(page.getByText('Corto y casi perfecto')).toBeVisible();
  await page.getByRole('button', { name: 'Borrar' }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(OTHER));
  await expect(mine(page)).toContainText('Sin puntuar');
});

test('the review of a record has what was said of each song', async ({ page }) => {
  await start(page);
  // The other tests rate its first songs, from the album.
  await page.goto(`/release/${id('mareadeluxe')}`);
  await song(page, 40).click();
  await dial(page).fill('77');
  await page.getByLabel('Comentario').fill('Buen comienzo');
  await save(page).click();
  await expect(page.getByText('“Texto de Spotify 40”: 7.7')).toBeVisible();
  await page.reload();
  await page.locator('app-release-text').getByRole('link', { name: 'Ver tu reseña' }).click();

  const songs = page.locator('app-review-songs');
  await expect(songs.getByText('Texto de Spotify 40')).toBeHidden();
  await songs.getByText('Puntajes por canción').click();
  await expect(songs.getByRole('listitem')).toHaveCount(60);
  await expect(songs.getByRole('listitem').nth(39)).toContainText('7.7');
  await expect(songs.getByText('Buen comienzo')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoOverflow(page);
});

test('rate with the keyboard, and remove the score by holding', async ({ page }) => {
  await start(page);
  await page.goto(`/artist/${id('vera')}`);
  await dial(page).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect(dial(page)).toHaveAttribute('aria-valuetext', '7.3');
  await save(page).press('Enter');
  await expect(mine(page)).toContainText('7.3');

  const hold = page.getByRole('button', { name: 'Mantené: borrar' });
  await hold.click();
  await expect(mine(page)).toContainText('7.3');
  await hold.click({ delay: 1500 });
  await expect(mine(page)).toContainText('Sin puntuar');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(mine(page)).toContainText('7.3');
});

test('on a phone, the photo of an artist goes before the name, in the middle', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Next to the name on a computer');
  await start(page);
  await page.goto(`/artist/${id('costa')}`);
  await expectCenteredPortrait(page, 'Costa Fantasma');
});

test('leaving with a changed score saves it', async ({ page, isMobile }) => {
  await start(page);
  await page.goto(`/release/${id('arena')}`);
  await song(page, 1).click();
  await dial(page).fill('65');
  if (isMobile) {
    // Closing the sheet is the way of not saving, and it can be undone.
    await page.getByRole('button', { name: 'Cerrar' }).click();
    await expect(mine(page)).toContainText('Sin puntuar');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect(dial(page)).toHaveValue('65');
    return;
  }
  await page.getByRole('link', { name: 'Costa Fantasma' }).click();
  await expect(page.getByText('“Texto de Spotify 1”: 6.5')).toBeVisible();
  await page.goBack();
  await expect(mine(page)).toContainText('6.5');
});

test('fits in 320 px, with the sheet open too', async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/release/${id('sintapa')}`);
  await song(page, 1).click();
  await dial(page).fill('100');
  await save(page).click();
  await expect(page.getByRole('heading', { name: 'Texto de Spotify 2' })).toBeVisible();
  await expectNoOverflow(page);
  await expect(page.locator('dialog.sheet')).toHaveJSProperty('scrollLeft', 0);
  const inside = await page
    .locator('dialog.sheet')
    .evaluate((sheet) => sheet.scrollWidth - sheet.clientWidth);
  expect(inside).toBe(0);
});
