import { type Browser, expect, test } from '@playwright/test';
import {
  ADMIN_STATE,
  confirm,
  expectNoOverflow,
  fromEmail,
  type Person,
  register,
  signIn,
  watchProblems,
} from './support.js';

/** A white pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==',
  'base64',
);

const newPerson = (name: string): Person => {
  const username = `${name.toLowerCase()}_${Math.random().toString(36).slice(2, 10)}`;
  return { name, username, email: `${username}@example.com`, password: 'una frase muy larga' };
};

async function openAsAdmin(browser: Browser) {
  const context = await browser.newContext({ storageState: ADMIN_STATE });
  return { context, page: await context.newPage() };
}

test('from the invitation to a private profile that others can not read', async ({
  browser,
  page,
}) => {
  const lu = newPerson('Lu');
  const problems = watchProblems(page);
  const admin = await openAsAdmin(browser);

  await admin.page.goto('/admin/platform');
  await admin.page.getByRole('button', { name: 'Crear invitación' }).click();
  const dialog = admin.page.getByRole('dialog');
  await dialog.getByLabel('Nota').fill(lu.username);
  await dialog.getByRole('button', { name: 'Crear invitación' }).click();
  const link = await dialog.getByLabel('Enlace').inputValue();
  expect(link).toContain('/invite#');
  await dialog.getByRole('button', { name: 'Listo' }).click();
  await expect(admin.page.getByText(lu.username)).toBeVisible();

  await register(page, link, lu);
  await page.getByLabel('Código').fill('12');
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('El código tiene 6 números.')).toBeVisible();
  await confirm(page, lu);

  // The invitation works once.
  await admin.context.clearCookies();
  await admin.page.goto('about:blank');
  await admin.page.goto(link);
  await expect(
    admin.page.getByRole('heading', { name: 'Esta invitación ya se usó' }),
  ).toBeVisible();
  await admin.context.close();

  await page.getByRole('link', { name: 'Perfil', exact: true }).click();
  await page.getByRole('link', { name: 'Editar perfil' }).click();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'yo.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByRole('button', { name: 'Quitar foto' })).toBeVisible();
  await page.getByLabel('Descripción').fill('Escucho de todo');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Cambios guardados')).toBeVisible();
  await expect(page.getByText('Escucho de todo')).toBeVisible();
  await expect(page.locator('header app-avatar img')).toHaveJSProperty('naturalWidth', 512);

  // From another account: the photo, the name and the user, on the page and in the API.
  const other = await openAsAdmin(browser);
  await other.page.goto(`/profile/${lu.username}`);
  await expect(other.page.getByRole('heading', { level: 1, name: 'Lu' })).toBeVisible();
  await expect(other.page.getByText('Este perfil es privado')).toBeVisible();
  await expect(other.page.getByText('Escucho de todo')).toHaveCount(0);
  const answer = await other.page.request.get(`/api/profiles/${lu.username}`);
  expect(await answer.json()).toEqual({
    access: 'limited',
    username: lu.username,
    name: 'Lu',
    photo: expect.stringMatching(/^\/api\/photos\//),
  });
  // And nothing at all without a session.
  const visitor = await browser.newContext();
  expect((await visitor.request.get(`/api/profiles/${lu.username}`)).status()).toBe(401);
  await visitor.close();

  await page.getByRole('link', { name: 'Cuenta', exact: true }).click();
  await page.getByRole('switch', { name: 'Perfil público' }).click();
  await expect(page.getByText('Tu perfil es público')).toBeVisible();
  await other.page.reload();
  await expect(other.page.getByText('Escucho de todo')).toBeVisible();
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.getByRole('switch', { name: 'Perfil público' })).not.toBeChecked();
  await other.context.close();
  expect(problems).toEqual([]);
});

test('change and recover the password', async ({ browser, page }) => {
  const admin = await openAsAdmin(browser);
  const invitation = await admin.page.request.post('/api/admin/platform/invitations', {
    data: {},
  });
  const { url } = (await invitation.json()) as { url: string };
  await admin.context.close();
  const tomi = newPerson('Tomi');
  await register(page, url, tomi);
  await confirm(page, tomi);

  const second = await browser.newContext();
  const phone = await second.newPage();
  await signIn(phone, tomi);
  await expect(phone.getByRole('heading', { name: 'Hola, Tomi' })).toBeVisible();

  await page.goto('/account/password');
  await page.getByRole('textbox', { name: 'Contraseña actual' }).fill('no es esta frase');
  await page.getByRole('textbox', { name: 'Contraseña nueva' }).fill('otra frase muy larga');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByText('No es tu contraseña actual')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Contraseña nueva' })).toHaveValue(
    'otra frase muy larga',
  );
  await page.getByRole('textbox', { name: 'Contraseña actual' }).fill(tomi.password);
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByText('Contraseña cambiada')).toBeVisible();

  // The other device goes back to sign in.
  await phone.getByRole('link', { name: 'Perfil', exact: true }).click();
  await expect(phone.getByText('Se cerró la sesión en este dispositivo')).toBeVisible();
  await phone.getByRole('link', { name: 'Olvidé mi contraseña' }).click();
  // The page before also has an email field.
  await expect(phone.getByRole('heading', { name: 'Recuperar la contraseña' })).toBeVisible();
  await phone.getByLabel('Email').fill(tomi.email);
  await phone.getByRole('button', { name: 'Enviar enlace' }).click();
  await expect(phone.getByRole('heading', { name: 'Revisá tu correo' })).toBeVisible();

  const reset = await fromEmail(tomi.email, /http\S+\/reset-password#\S+/);
  await phone.goto(reset);
  const password = 'la tercera es la vencida';
  await phone.getByRole('textbox', { name: 'Contraseña nueva' }).fill(password);
  await phone.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(phone.getByText('Cerramos todas tus sesiones')).toBeVisible();
  await signIn(phone, { ...tomi, password });
  await expect(phone.getByRole('heading', { name: 'Hola, Tomi' })).toBeVisible();
  await second.close();
});

test('the pages of the accounts fit in 320 px', async ({ browser, page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/', '/login', '/forgot-password', '/terms', '/privacy', '/invite']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    await expectNoOverflow(page);
  }
  const admin = await openAsAdmin(browser);
  await admin.page.setViewportSize({ width: 320, height: 640 });
  for (const path of [
    '/',
    '/profile/admin',
    '/profile/edit',
    '/account',
    '/account/password',
    '/admin/platform',
    '/admin/resources',
  ]) {
    await admin.page.goto(path);
    await expect(admin.page.locator('h1')).toBeVisible();
    await expectNoOverflow(admin.page);
  }
  await admin.context.close();
});

test('the administrator adds, corrects and finds a record of their own', async ({ browser }) => {
  const { context, page } = await openAsAdmin(browser);
  const title = `Demo ${Math.random().toString(36).slice(2, 10)}`;
  await page.goto('/admin/resources');
  await page.getByRole('button', { name: 'Agregar recurso' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Título').fill(title);
  await dialog.getByLabel('Artista').fill('Los del Garage');
  await dialog.getByLabel('Tipo').selectOption('EP');
  await dialog.getByLabel('Canciones').fill('Intro\nFinal');
  await dialog.getByRole('button', { name: 'Agregar recurso' }).click();
  await expect(page.getByText('Recurso agregado')).toBeVisible();

  await page.getByLabel('Disco o artista').fill(title);
  await page.getByRole('button', { name: `Editar ${title}` }).click();
  await dialog.getByLabel('Año').fill('2024');
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Cambios guardados')).toBeVisible();

  await page.goto(`/search?q=${encodeURIComponent(title)}`);
  await page
    .getByRole('link', { name: new RegExp(title) })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByText('EP, 2024')).toBeVisible();
  await expect(page.getByText('Spotify', { exact: false })).toHaveCount(0);

  // Opening a result leaves it in the recent searches.
  await page.goto('/search');
  await expect(page.getByRole('heading', { name: 'Búsquedas recientes' })).toBeVisible();
  await page.getByRole('button', { name: `Borrar “${title}”` }).click();
  await expect(page.getByRole('button', { name: title })).toHaveCount(0);
  await context.close();
});
