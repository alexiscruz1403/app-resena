import { randomUUID } from 'node:crypto';
import type { OwnRelease } from '@vynlist/shared';
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';
import {
  ADMIN_STATE,
  expectCenteredPortrait,
  expectNoOverflow,
  join,
  type Person,
  watchProblems,
} from './support.js';

// Each one registers two accounts first.
test.describe.configure({ timeout: 60_000 });

/** Two new people in each test, so that they do not depend on each other. */
async function people(browser: Browser, names: [string, string]) {
  const open = async (name: string) => {
    const context = await browser.newContext(test.info().project.use);
    await context.route(/^https?:\/\/(?!localhost)/, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>',
      }),
    );
    const page = await context.newPage();
    const person = await join(browser, page, name);
    return { context, page, person, problems: watchProblems(page) };
  };
  return [await open(names[0]), await open(names[1])] as const;
}
/** Through the API, because other tests cover it from the screen. */
async function save(page: Page, path: string, version: number, data: object) {
  const response = await page.request.put(`/api/reviews/${path}`, {
    data: { opId: randomUUID(), version, ...data },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function review(page: Page, artist: string, score: number, body: string) {
  // The API knows an artist once it was opened.
  expect((await page.request.get(`/api/resources/artist/${id(artist)}`)).ok()).toBe(true);
  await save(page, `artist/${id(artist)}`, 0, { score, body });
}
const setPublic = async (page: Page) =>
  expect((await page.request.patch('/api/me', { data: { isPublic: true } })).ok()).toBe(true);
const profile = (person: Person) => `/profile/${person.username}`;
const inDialog = (page: Page, name: string) =>
  page.getByRole('dialog').getByRole('button', { name, exact: true });
const toast = (page: Page, text: string) =>
  expect(page.getByRole('status').getByText(text)).toBeVisible();
const close = (...contexts: BrowserContext[]) => Promise.all(contexts.map((c) => c.close()));

test('a private profile opens with the request accepted, and reaches the feed', async ({
  browser,
  isMobile,
}) => {
  const [ana, lola] = await people(browser, ['Ana', 'Lola']);
  await review(lola.page, 'vera', 8.5, 'Una voz enorme');

  await ana.page.goto('/feed');
  await expect(ana.page.getByText('Todavía no seguís a nadie.')).toBeVisible();
  await ana.page.goto(profile(lola.person));
  await expect(ana.page.getByText('Este perfil es privado')).toBeVisible();
  await expect(ana.page.getByText('Una voz enorme')).toBeHidden();
  await ana.page.getByRole('button', { name: /^Pedir seguir/ }).click();
  await expect(ana.page.getByText(/Cuando Lola acepte/)).toBeVisible();

  await lola.page.goto('/');
  await lola.page
    .getByRole('link', { name: /Perfil.*Hay solicitudes de seguimiento/ })
    .first()
    .click();
  await lola.page.getByRole('button', { name: 'Aceptar a Ana' }).click();
  await toast(lola.page, 'Ana ya puede ver tu perfil');
  await expect(lola.page.getByRole('link', { name: '1 Seguidores' })).toBeVisible();
  if (isMobile) await expectCenteredPortrait(lola.page, 'Lola');

  await ana.page.goto('/feed');
  const item = ana.page.locator('app-review-item');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Una voz enorme');
  await expectNoOverflow(ana.page);
  await item.locator('button.like').click();
  await expect(item.locator('button.like')).toHaveAttribute('aria-pressed', 'true');

  // All of the card opens it, also where there is nothing.
  const box = (await item.boundingBox())!;
  await item.click({ position: { x: box.width - 4, y: 4 } });
  await expect(ana.page).toHaveURL(/\/review\//);
  await ana.page.goBack();
  await expect(ana.page).toHaveURL(/\/feed$/);
  for (const name of ['Una voz enorme', 'Puntaje: 8.5. Ver la reseña de Lola']) {
    await item.getByRole('link', { name, exact: true }).click();
    await expect(ana.page).toHaveURL(/\/review\//);
    await ana.page.goBack();
    await expect(ana.page).toHaveURL(/\/feed$/);
  }
  // Whoever wrote it and what it is about go to their own page.
  for (const [name, url] of [
    [/@lola/, /\/profile\/lola/],
    [/Vera/, /\/artist\//],
  ] as const) {
    await item.getByRole('link', { name }).first().click();
    await expect(ana.page).toHaveURL(url);
    await ana.page.goBack();
    await expect(ana.page).toHaveURL(/\/feed$/);
  }

  await item.getByRole('link', { name: /comentario/ }).click();
  await ana.page.getByRole('textbox').fill('Coincido en todo');
  await ana.page.getByRole('button', { name: 'Comentar', exact: true }).click();
  await expect(ana.page.getByRole('heading', { name: '1 comentario' })).toBeVisible();
  await expectNoOverflow(ana.page);
  // The list from before knows about it.
  await ana.page.goBack();
  await expect(item.getByRole('link', { name: /1 comentario/ })).toBeVisible();

  await lola.page.goto(profile(lola.person));
  await lola.page
    .locator('app-review-item')
    .getByRole('link', { name: /1 comentario/ })
    .click();
  await expect(lola.page.getByText('Coincido en todo')).toBeVisible();
  expect(ana.problems).toEqual([]);
  expect(lola.problems).toEqual([]);
  await close(ana.context, lola.context);
});

test('after a block, neither sees the other', async ({ browser }) => {
  const [ana, lola] = await people(browser, ['Ana', 'Lola']);
  await setPublic(lola.page);
  await review(lola.page, 'costa', 7, 'Solo para amigos');
  await ana.page.goto(profile(lola.person));
  await ana.page.getByRole('button', { name: /^Seguir/ }).click();
  await toast(ana.page, 'Seguís a Lola');
  await expect(ana.page.getByText('Solo para amigos')).toBeVisible();

  await lola.page.goto(profile(ana.person));
  await lola.page.getByRole('button', { name: 'Bloquear' }).click();
  await inDialog(lola.page, 'Bloquear').click();
  await expect(lola.page.getByRole('heading', { name: 'Bloqueaste a Ana' })).toBeVisible();

  await ana.page.goto(profile(lola.person));
  await expect(ana.page.getByText('Este perfil no está disponible')).toBeVisible();
  await ana.page.goto('/feed');
  await expect(ana.page.getByText('Todavía no seguís a nadie.')).toBeVisible();
  await ana.page.goto(`/search?q=${lola.person.username}&kind=people`);
  await expect(ana.page.getByText('No encontramos a nadie')).toBeVisible();

  await lola.page.goto('/account');
  await lola.page.getByRole('button', { name: 'Desbloquear a Ana' }).click();
  await expect(lola.page.getByText('No bloqueaste a nadie.')).toBeVisible();
  await ana.page.goto(profile(lola.person));
  await expect(ana.page.getByText('Solo para amigos')).toBeVisible();
  await close(ana.context, lola.context);
});

test('a report hides a review, and its author knows why', async ({ browser }) => {
  const [ana, lola] = await people(browser, ['Ana', 'Lola']);
  await setPublic(lola.page);
  await review(lola.page, 'vera', 2, 'Comprá en mi tienda');
  await ana.page.goto(profile(lola.person));
  await ana.page.getByRole('link', { name: /comentario/ }).click();
  await ana.page.getByRole('button', { name: 'Denunciar la reseña de Lola' }).click();
  const dialog = ana.page.getByRole('dialog');
  await dialog.getByRole('combobox').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: /Enviar|Denunciar/ }).click();
  await toast(ana.page, 'Denuncia enviada');

  const context = await browser.newContext({
    ...test.info().project.use,
    storageState: ADMIN_STATE,
  });
  const admin = await context.newPage();
  await admin.goto('/admin/reports');
  const report = admin
    .locator('app-report-case')
    .filter({ hasText: `@${lola.person.username}` })
    .first();
  await expect(report).toContainText('Comprá en mi tienda');
  await expect(report).toContainText(`@${ana.person.username}`);
  await expectNoOverflow(admin);
  await report.getByLabel('Motivo de tu decisión').fill('Es publicidad');
  await report.getByRole('button', { name: 'Ocultar reseña' }).click();
  await toast(admin, 'Contenido oculto. El motivo quedó registrado');
  await admin.goto('/admin/platform');
  await expect(
    admin.getByText(`Ocultaste una reseña de @${lola.person.username}`).first(),
  ).toBeVisible();

  await ana.page.goto(profile(lola.person));
  await expect(ana.page.getByText('Todavía no hay reseñas.')).toBeVisible();

  await lola.page.goto(profile(lola.person));
  await lola.page.getByRole('link', { name: 'Ver el motivo' }).first().click();
  await expect(lola.page.getByText('Es publicidad')).toBeVisible();
  await expect(lola.page.getByText(ana.person.username)).toBeHidden();
  await expectNoOverflow(lola.page);
  await close(ana.context, lola.context, context);
});

test('the feed goes back to the same place', async ({ browser }) => {
  const [ana, lola] = await people(browser, ['Ana', 'Lola']);
  await setPublic(lola.page);
  await ana.page.request.put(`/api/following/${lola.person.username}`);
  // More than a page of records with one song.
  for (let n = 0; n < 12; n++) {
    const release = id(`suelto${n}n`);
    expect((await lola.page.request.get(`/api/resources/release/${release}`)).ok()).toBe(true);
    const own = await lola.page.request.get(`/api/reviews/release/${release}`);
    const [song] = ((await own.json()) as OwnRelease).songs;
    await save(lola.page, `recording/${song!.trackId}`, song!.version, { score: 7, release });
  }

  const { page } = ana;
  await page.goto('/feed');
  const items = page.locator('app-review-item');
  await expect(items).toHaveCount(10);
  await items.last().scrollIntoViewIfNeeded();
  await expect(items).toHaveCount(12);
  const addresses = await items
    .locator('a[href^="/review/"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  expect(new Set(addresses.map((address) => address?.split('#')[0])).size).toBe(12);

  const last = items.nth(11).getByRole('link', { name: /comentario/ });
  await last.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await last.click();
  await expect(page).toHaveURL(/\/review\//);
  await page.goBack();
  await expect(items).toHaveCount(12);
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before))
    .toBeLessThan(3);
  await close(ana.context, lola.context);
});

test('the link of a public profile says who it is, and only that one', async ({
  browser,
  request,
}) => {
  const [ana, lola] = await people(browser, ['Ana', 'Lola']);
  await setPublic(lola.page);
  const pageOf = async (path: string) => (await request.get(path)).text();
  const shared = await pageOf(profile(lola.person));
  expect(shared).toContain('<meta property="og:title" content="Lola" />');
  expect(shared).toContain(`@${lola.person.username} en Vynlist`);
  const secret = await pageOf(profile(ana.person));
  expect(secret).not.toContain('og:');
  expect(secret).toBe(await pageOf('/profile/nadie_con_este_usuario'));
  expect(secret).toBe(await pageOf('/profile/edit'));

  const visitor = await browser.newContext(test.info().project.use);
  const page = await visitor.newPage();
  const problems = watchProblems(page);
  await page.goto(profile(lola.person));
  await expect(page.getByRole('heading', { name: 'Lola' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Iniciar sesión' })).toBeVisible();
  await expectNoOverflow(page);
  expect(problems).toEqual([]);
  await page.goto(profile(ana.person));
  await expect(page.getByText('Este perfil no está disponible')).toBeVisible();
  await close(ana.context, lola.context, visitor);
});
