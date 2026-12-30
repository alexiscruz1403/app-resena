import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type Browser, expect, type Page } from '@playwright/test';

export const ADMIN_STATE = 'test-results/.auth/admin.json';
/** Someone without reviews for each project, because the two run at once. */
export const memberState = (project: string) => `test-results/.auth/${project}.json`;
export const ADMIN = {
  name: 'Admin',
  username: 'admin',
  email: 'admin@example.com',
  password: 'a password for the tests',
};
const RESEND = process.env['RESEND_URL'] ?? 'http://localhost:8084';

const inStack = (service: string, ...command: string[]) =>
  execFileSync('docker', ['compose', 'exec', '-T', service, ...command], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
  }).trim();

/** Everyone in the tests registers from the same address, which has a limit. */
function forgetRegistrations(): void {
  const keys = inStack('redis', 'redis-cli', '--scan', '--pattern', '*:register:*');
  if (keys) inStack('redis', 'redis-cli', 'del', ...keys.split(/\s+/));
}

/** A link that works once, as in the first deploy. */
export const adminLink = () => inStack('api', 'node', 'dist/cli/invite-admin.js');

/** The last email to someone that has what is looked for. */
export async function fromEmail(to: string, pattern: RegExp): Promise<string> {
  let found: string | undefined;
  await expect(async () => {
    const response = await fetch(`${RESEND}/emails?to=${encodeURIComponent(to)}`);
    const emails = (await response.json()) as { text: string }[];
    found = emails
      .toReversed()
      .map((email) => pattern.exec(email.text)?.[0])
      .find(Boolean);
    expect(found).toBeTruthy();
  }).toPass({ timeout: 10_000 });
  return found!;
}

export const CODE = /\b\d{3} ?\d{3}\b/;

export type Person = typeof ADMIN;

export const newPerson = (name: string): Person => {
  const username = `${name.toLowerCase()}_${Math.random().toString(36).slice(2, 10)}`;
  return { name, username, email: `${username}@example.com`, password: 'una frase muy larga' };
};

export async function register(page: Page, link: string, person: Person): Promise<void> {
  await page.goto(link);
  await page.getByRole('textbox', { name: 'Nombre' }).fill(person.name);
  await page.getByRole('textbox', { name: 'Usuario' }).fill(person.username);
  await page.getByRole('textbox', { name: 'Email' }).fill(person.email);
  await page.getByRole('textbox', { name: 'Contraseña' }).fill(person.password);
  await page.getByRole('checkbox').check();
  forgetRegistrations();
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Confirmá tu email' })).toBeVisible();
}

export async function confirm(page: Page, person: Person): Promise<void> {
  await page.getByLabel('Código').fill(await fromEmail(person.email, CODE));
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('heading', { name: `Hola, ${person.name}` })).toBeVisible();
}

export async function signIn(page: Page, { email, password }: Person): Promise<void> {
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Contraseña' }).fill(password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
}

/** Includes anything the Content-Security-Policy blocks. */
export function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/** The covers of the fake Spotify do not exist. */
export const stubCovers = (page: Page) =>
  page.route('https://i.scdn.co/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>',
    }),
  );

export const expectNoOverflow = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    page.url(),
  ).toBe(0);

/** On a phone the picture goes above the name, in the middle of the screen. */
export async function expectCenteredPortrait(page: Page, who: string): Promise<void> {
  // By its text: while it loads there is another title, which goes away.
  const name = page.getByRole('heading', { level: 1, name: who });
  await expect(name).toBeVisible();
  const portrait = (await page.locator('.portrait').boundingBox())!;
  expect(portrait.y + portrait.height).toBeLessThanOrEqual((await name.boundingBox())!.y);
  const middle = await page.evaluate(() => document.documentElement.clientWidth / 2);
  expect(Math.abs(portrait.x + portrait.width / 2 - middle)).toBeLessThan(2);
}

/** A new account without going through the administration. */
export async function join(browser: Browser, page: Page, name: string): Promise<Person> {
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const person = newPerson(name);
  const response = await admin.request.post('/api/admin/platform/invitations', {
    data: { note: person.username },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { url } = (await response.json()) as { url: string };
  await admin.close();
  await register(page, url, person);
  await confirm(page, person);
  return person;
}
