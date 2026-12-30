import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { id } from '../fakes/spotify.js';
import { expectNoOverflow, join, type Person, signIn } from './support.js';

const ALBUM = `/release/${id('madera')}`;
const TRACKS = 10;

// Each one registers someone first, and waits for the app to be in the device.
test.describe.configure({ timeout: 90_000 });

const openDevice = async (browser: Browser) => {
  const context = await browser.newContext({ ...test.info().project.use, serviceWorkers: 'allow' });
  return { context, page: await context.newPage() };
};

/** Someone new, in a device that already has the app. */
async function start(browser: Browser, name = 'Ana') {
  const { context, page } = await openDevice(browser);
  const person = await join(browser, page, name);
  await keepApp(page);
  return { context, page, person };
}

/** The service worker brings everything before it answers for the page. */
async function keepApp(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(async () => {
    const missing = await page.evaluate(async () => {
      const { assetGroups } = (await (await fetch('/ngsw.json?ngsw-bypass')).json()) as {
        assetGroups: { urls: string[] }[];
      };
      const kept = await Promise.all(assetGroups[0]!.urls.map((url) => caches.match(url)));
      return kept.filter((file) => !file).length;
    });
    expect(missing).toBe(0);
  }).toPass({ timeout: 30_000 });
}

async function saveAlbum(page: Page) {
  await page.goto(ALBUM);
  await page.getByRole('button', { name: 'Guardar sin conexión' }).click();
  // The first time, it offers to install the app.
  const dialog = page.getByRole('dialog', { name: 'Instalá la app antes de guardar' });
  await dialog.getByRole('button', { name: 'Guardar igual' }).click();
  await expect(page.getByRole('button', { name: 'Guardado sin conexión' })).toBeVisible();
}

const state = (page: Page) => page.getByRole('banner').getByRole('status');
const mine = (page: Page) => page.locator('app-my-score').first();
const song = (page: Page, n: number) =>
  page.getByRole('button', { name: new RegExp(`Canción ${n} `) });
const save = (page: Page) => page.getByRole('button', { name: /^Guardar( y seguir)?$/ });

async function rate(page: Page, score: number, comment?: string) {
  await page.getByRole('slider').fill(`${score * 10}`);
  if (comment) await page.getByLabel('Comentario').fill(comment);
  await save(page).click();
}

/** What Spotify gives can not stay in the device (docs/LEGAL.md). */
async function expectNothingOfSpotify(page: Page) {
  const kept = await page.evaluate(async () => {
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const database = await done(indexedDB.open('vinlist'));
    const stores = [...database.objectStoreNames];
    const rows = await Promise.all(
      stores.map((name) => done(database.transaction(name).objectStore(name).getAll())),
    );
    database.close();
    return JSON.stringify([rows, { ...localStorage }]);
  });
  expect(kept).toContain('/api/auth/session');
  expect(kept).not.toMatch(/Texto de Spotify|Madera Fina|scdn\.co/);
}

async function cut(context: BrowserContext, page: Page) {
  await context.setOffline(true);
  await expect(state(page)).toHaveText('Sin conexión');
}

async function otherDevice(browser: Browser, person: Person) {
  const other = await openDevice(browser);
  await signIn(other.page, person);
  await expect(other.page.getByRole('heading', { name: `Hola, ${person.name}` })).toBeVisible();
  return other;
}

test('rate a whole record without a connection, and see it on another device', async ({
  browser,
}) => {
  const { context, page, person } = await start(browser);
  await saveAlbum(page);
  await cut(context, page);

  // Closed and opened again.
  await page.goto('/saved');
  await expect(page.getByText('Podés puntuar y comentar lo que guardaste.')).toBeVisible();
  await page.getByRole('link', { name: /Madera Propia/ }).click();
  await expect(page.getByRole('heading', { name: 'Madera Propia' })).toBeVisible();
  // Nothing of Spotify stays in the device.
  await expect(page.locator('main')).not.toContainText('Texto de Spotify');
  await expect(page.locator('main img[src*="scdn.co"]')).toHaveCount(0);
  await expect(page.getByText(/Las reseñas y el promedio son de: hoy/)).toBeVisible();

  await song(page, 1).click();
  for (let n = 1; n <= TRACKS; n++) {
    await expect(page.locator('app-rating-card h2')).toContainText(`Canción ${n}`);
    await rate(page, n === 1 ? 10 : 8, n === 1 ? 'Desde el avión' : undefined);
  }
  await expect(mine(page)).toContainText('8.2');
  await expect(state(page)).toHaveText(`${TRACKS} pendientes`);

  // It is still there after opening it again.
  await page.goto(ALBUM);
  await expect(mine(page)).toContainText('8.2');
  await page.goto('/saved');
  await expect(page.getByRole('heading', { name: `${TRACKS} cambios pendientes` })).toBeVisible();
  await expect(page.getByText('Puntaje de “Canción 1”')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoOverflow(page);

  await context.setOffline(false);
  await expect(page.getByRole('heading', { name: 'Todo sincronizado' })).toBeVisible();
  await expect(state(page)).toHaveText('Al día');

  const other = await otherDevice(browser, person);
  await other.page.goto(ALBUM);
  await expect(mine(other.page)).toContainText('8.2');
  await Promise.all([context.close(), other.context.close()]);
});

test('choose between what two devices left', async ({ browser }) => {
  const { context, page, person } = await start(browser);
  await saveAlbum(page);
  await cut(context, page);
  // It was opened with a connection, so it still has the names of Spotify.
  await page.getByRole('button', { name: /Texto de Spotify 1 / }).click();
  await rate(page, 9, 'La de acá');
  await expectNothingOfSpotify(page);
  await expect(state(page)).toHaveText('1 pendiente');

  const other = await otherDevice(browser, person);
  await other.page.goto(ALBUM);
  await other.page.getByRole('button', { name: /Texto de Spotify 1 / }).click();
  await rate(other.page, 5, 'La de allá');
  await expect(mine(other.page)).toContainText('5.0');

  await page.goto('/saved');
  await context.setOffline(false);
  const conflict = page.locator('app-conflict');
  await expect(conflict.getByRole('heading')).toHaveText('Elegí una versión de “Canción 1”');
  await expect(conflict.getByRole('radio', { name: /En este dispositivo/ })).toBeChecked();
  await expect(conflict).toContainText('La de acá');
  await expect(conflict).toContainText('La de allá');
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoOverflow(page);

  await conflict.getByRole('radio', { name: /En otro dispositivo/ }).check();
  await conflict.getByRole('checkbox').check();
  await conflict.getByRole('button', { name: 'Usar esta versión' }).click();
  await expect(page.getByText('“Canción 1” quedó en 5.0')).toBeVisible();
  await expect(conflict).toHaveCount(0);

  await other.page.reload();
  await expect(mine(other.page)).toContainText('5.0');
  await other.page.getByRole('button', { name: /Texto de Spotify 1 / }).click();
  await expect(other.page.getByLabel('Comentario')).toHaveValue('La de allá\n\nLa de acá');
  await Promise.all([context.close(), other.context.close()]);
});

test('sign out with changes to send says what is lost', async ({ browser }) => {
  const { context, page, person } = await start(browser);
  await saveAlbum(page);
  await cut(context, page);
  await page.goto(ALBUM);
  await song(page, 1).click();
  await rate(page, 9);
  await expect(state(page)).toHaveText('1 pendiente');

  await page.goto('/account');
  const signOut = page.getByRole('button', { name: 'Cerrar sesión' }).first();
  const dialog = page.getByRole('dialog');
  await signOut.click();
  await expect(dialog).toContainText('No se puede enviar 1 cambio. Si salís ahora, se pierde.');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(state(page)).toHaveText('1 pendiente');

  await signOut.click();
  await dialog.getByRole('button', { name: 'Salir y perderlos' }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText('Para entrar hace falta conexión.')).toBeVisible();

  // The server closes the session as soon as it can be told.
  await context.setOffline(false);
  await expect(page.getByText('Para entrar hace falta conexión.')).toBeHidden();
  expect(((await (await page.request.get('/api/auth/session')).json()) as { me: unknown }).me).toBe(
    null,
  );
  await signIn(page, person);
  await expect(page.getByRole('heading', { name: `Hola, ${person.name}` })).toBeVisible();
  await page.goto('/saved');
  await expect(page.getByText('No hay discos guardados en este dispositivo.')).toBeVisible();
  await context.close();
});

test('what a person can not see any more leaves the device', async ({ browser }) => {
  const ana = await start(browser);
  const lola = await start(browser, 'Lola');
  await lola.page.request.patch('/api/me', { data: { isPublic: true } });
  const profile = `/profile/${lola.person.username}`;
  const { page } = ana;
  const kept = () => page.waitForResponse((r) => r.url().endsWith('/api/me/offline') && r.ok());

  await page.goto(profile);
  await page.waitForLoadState('networkidle');
  let refreshed = kept();
  await page.getByRole('button', { name: /^Seguir/ }).click();
  await refreshed;
  await page.waitForLoadState('networkidle');
  await cut(ana.context, page);
  await page.goto(profile);
  await expect(page.getByText(/Este perfil se descargó hoy/)).toBeVisible();

  const blocked = await lola.page.request.put(`/api/blocks/${ana.person.username}`);
  expect(blocked.ok(), await blocked.text()).toBe(true);
  refreshed = kept();
  await ana.context.setOffline(false);
  await refreshed;
  await expect(state(page)).toHaveText('Al día');
  await page.waitForLoadState('networkidle');
  await cut(ana.context, page);
  await page.goto(profile);
  await expect(page.getByRole('heading', { name: 'Este perfil necesita conexión' })).toBeVisible();
  await Promise.all([ana.context.close(), lola.context.close()]);
});

test('the recommendations are there without a connection', async ({ browser }) => {
  test.setTimeout(240_000);
  const { context, page, person } = await start(browser, 'Reco');
  const release = id('norte');
  const changes = [1, 2, 3, 4, 5].map((n) => ({
    type: 'save',
    kind: 'recording',
    id: id(`nortex${n}x`),
    opId: crypto.randomUUID(),
    version: 0,
    score: 9,
    body: null,
    release,
  }));
  const sent = await page.request.post('/api/sync', {
    data: { account: person.username, changes, saved: [] },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  await expect(async () => {
    const answer = await page.request.get('/api/recommendations');
    expect(((await answer.json()) as { status: string }).status).toBe('ready');
  }).toPass({ timeout: 180_000, intervals: [3_000] });

  const kept = page.waitForResponse((r) => r.url().endsWith('/api/me/offline') && r.ok());
  await page.goto('/');
  await kept;
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'Para escuchar' })).toBeVisible();
  await cut(context, page);
  await page.goto('/');
  await expect(page.getByText(/Esta lista es de: hoy/)).toBeVisible();
  const list = page.locator('app-recommendations');
  expect(await list.getByRole('listitem').count()).toBeGreaterThanOrEqual(10);
  await expect(list).toContainText('Similar a Nómada Sur');
  await expect(list.locator('img')).toHaveCount(0);
  await expectNothingOfSpotify(page);
  await context.close();
});
