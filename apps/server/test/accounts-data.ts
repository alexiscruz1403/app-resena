import { TERMS_VERSION } from '@vynlist/shared';
import { hashPassword } from 'better-auth/crypto';
import type pg from 'pg';
import { expect, vi } from 'vitest';
import type { createFakeResend } from '../../../e2e/fakes/resend.js';
import type { buildApp } from '../src/app.js';
import type { Db } from '../src/db/client.js';
import { account, appUser } from '../src/db/schema.js';

type App = Awaited<ReturnType<typeof buildApp>>;
export const PASSWORD = 'clave-de-prueba';

/** Only for the test database. */
export async function clearAccounts(pool: pg.Pool): Promise<void> {
  await pool.query('TRUNCATE app_user, invitation, verification CASCADE');
  await pool.query(`DELETE FROM app_setting WHERE key = 'registration.open'`);
}

/** Keeps the cookies, like a browser. */
export class Client {
  readonly cookies = new Map<string, string>();
  readonly #app: () => App;

  constructor(app: () => App) {
    this.#app = app;
  }

  async request(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object | string | Buffer,
    headers: Record<string, string> = {},
  ) {
    const response = await this.#app().inject({
      method,
      url,
      ...(payload !== undefined && { payload }),
      headers: {
        cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
        ...headers,
      },
    });
    for (const cookie of response.cookies) {
      if (cookie.maxAge === 0) this.cookies.delete(cookie.name);
      else this.cookies.set(cookie.name, cookie.value);
    }
    return response;
  }

  get(url: string) {
    return this.request('GET', url);
  }
  post(url: string, payload?: object) {
    return this.request('POST', url, payload);
  }

  async signIn(username: string, password = PASSWORD) {
    const response = await this.post('/api/auth/sign-in', { email: emailOf(username), password });
    expect(response.json()).toEqual({ status: 'signed_in' });
    return this;
  }
}

export const emailOf = (username: string) => `${username}@example.com`;

let hash: Promise<string> | undefined;
/** An account with its email confirmed. */
export async function seedUser(
  db: Db,
  username: string,
  values: Partial<typeof appUser.$inferInsert> = {},
): Promise<string> {
  const [user] = await db
    .insert(appUser)
    .values({
      username,
      name: `Nombre de ${username}`,
      email: emailOf(username),
      emailVerified: true,
      termsVersion: TERMS_VERSION,
      termsAcceptedAt: new Date(),
      ...values,
    })
    .returning();
  await db.insert(account).values({
    userId: user!.id,
    accountId: user!.id,
    providerId: 'credential',
    password: await (hash ??= hashPassword(PASSWORD)),
  });
  return user!.id;
}

type Mailbox = Awaited<ReturnType<typeof createFakeResend>>;
/** The last email, once there are `n` for that address. */
export async function lastEmail(mailbox: Mailbox, username: string, n = 1) {
  const sent = () => mailbox.state.emails.filter(({ to }) => to.includes(emailOf(username)));
  await vi.waitFor(() => expect(sent()).toHaveLength(n), 5_000);
  return sent().at(-1)!;
}
export const codeIn = (email: { text: string }) =>
  /\b\d{3} \d{3}\b/.exec(email.text)![0].replace(' ', '');
export const tokenIn = (email: { text: string }) => /#([\w-]+)/.exec(email.text)![1]!;
