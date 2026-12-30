import { TERMS_VERSION } from '@vinlist/shared';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeResend } from '../../../e2e/fakes/resend.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import { appUser, invitation, session } from '../src/db/schema.js';
import { createInvitation } from '../src/modules/admin/invitations.js';
import { deleteExpired } from '../src/modules/auth/cleanup.js';
import {
  clearAccounts,
  Client,
  codeIn,
  emailOf,
  lastEmail,
  PASSWORD,
  seedUser,
  tokenIn,
} from './accounts-data.js';
import { databaseUrl, downRedisUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 4);
const redis = new Redis(redisUrl);
let mailbox: Awaited<ReturnType<typeof createFakeResend>>;
let app: Awaited<ReturnType<typeof buildApp>>;

const start = async (extra: Record<string, string> = {}) => {
  app = await buildApp(testEnv({ RESEND_API_KEY: 'key', RESEND_URL: mailbox.url, ...extra }));
  if (!extra['REDIS_URL']) {
    await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
  }
};
const browser = () => new Client(() => app);
const person = (username: string, extra: object = {}) => ({
  name: 'Ana',
  username,
  email: emailOf(username),
  password: PASSWORD,
  termsVersion: TERMS_VERSION,
  ...extra,
});
const invite = async () => (await createInvitation(db, 'http://localhost', {})).split('#')[1]!;
const openRegistration = () =>
  pool.query(`INSERT INTO app_setting (key, value) VALUES ('registration.open', 'true')`);
/** As if the minute between two codes had already passed. */
const nextMinute = () => redis.flushdb();

/** Registers and confirms. */
async function join(username: string) {
  const client = browser();
  const response = await client.post(
    '/api/auth/register',
    person(username, { invitation: await invite() }),
  );
  expect(response.statusCode).toBe(201);
  const code = codeIn(await lastEmail(mailbox, username));
  expect((await client.post('/api/auth/confirm-email', { code })).statusCode).toBe(204);
  return client;
}

beforeEach(async () => {
  mailbox = await createFakeResend();
  await redis.flushdb();
  await clearAccounts(pool);
});
afterEach(async () => {
  await app.close();
  await mailbox.close();
});
afterAll(async () => {
  await clearAccounts(pool);
  redis.disconnect();
  await pool.end();
});

describe('register', () => {
  it('goes from the invitation to a session, private by default', async () => {
    await start();
    const token = await invite();
    const client = browser();
    expect((await client.get(`/api/invitations/${token}`)).json()).toEqual({ status: 'ok' });
    const registered = await client.post(
      '/api/auth/register',
      person('ana', { invitation: token, email: ' ANA@example.com ' }),
    );
    expect(registered.statusCode).toBe(201);
    expect(registered.json()).toEqual({ email: 'ana@example.com', resendIn: 60 });
    expect(registered.headers['set-cookie']).toMatch(/HttpOnly; SameSite=Lax/);
    // Not in yet.
    expect((await client.get('/api/auth/session')).json()).toEqual({ me: null });
    expect((await client.get('/api/me')).statusCode).toBe(401);
    expect((await client.get('/api/auth/pending')).json().email).toBe('ana@example.com');

    const code = codeIn(await lastEmail(mailbox, 'ana'));
    const confirmed = await client.post('/api/auth/confirm-email', { code });
    expect(confirmed.statusCode).toBe(204);
    expect((await client.get('/api/me')).json()).toEqual({
      username: 'ana',
      name: 'Ana',
      bio: null,
      photo: null,
      email: 'ana@example.com',
      isPublic: false,
      role: 'user',
      termsAccepted: true,
    });
    expect((await client.get('/api/auth/session')).json().me.username).toBe('ana');
    expect((await client.get(`/api/invitations/${token}`)).json()).toEqual({ status: 'used' });
    expect((await client.get('/api/auth/pending')).statusCode).toBe(401);
  });

  it('gives the last place to only one of two people, with invitations and without them', async () => {
    await start({ MAX_GUESTS: '1' });
    const token = await invite();
    const both = (extra: object) =>
      Promise.all(
        ['ana', 'beto'].map((name) => browser().post('/api/auth/register', person(name, extra))),
      );
    const invited = await both({ invitation: token });
    expect(invited.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(invited.find((r) => r.statusCode === 409)!.json().error).toBe('invitation_used');

    await clearAccounts(pool);
    await openRegistration();
    const open = await both({});
    expect(open.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(open.find((r) => r.statusCode === 409)!.json().error).toBe('no_places');
  });

  it('never creates a seventh account', async () => {
    await start();
    await openRegistration();
    await seedUser(db, 'admin', { role: 'admin' });
    for (const n of [1, 2, 3, 4, 5]) await seedUser(db, `user${n}`);
    expect((await browser().get('/api/registration')).json()).toEqual({ open: true, full: true });
    const response = await browser().post('/api/auth/register', person('septima'));
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe('no_places');
    const admin = await browser().signIn('admin');
    expect((await admin.post('/api/admin/platform/invitations', {})).statusCode).toBe(409);
    expect(await db.$count(appUser)).toBe(6);
  });

  it('is closed without an invitation, and says what is wrong with the ones that fail', async () => {
    await start();
    const send = async (token?: string) =>
      (await browser().post('/api/auth/register', person('ana', { invitation: token }))).json()
        .error;
    expect(await send()).toBe('invitation_required');
    expect(await send('a'.repeat(32))).toBe('invitation_unknown');
    const expired = await invite();
    await db.update(invitation).set({ expiresAt: new Date(0) });
    expect(await send(expired)).toBe('invitation_expired');
    await db.delete(invitation);
    const revoked = await invite();
    await db.update(invitation).set({ revokedAt: new Date() });
    expect(await send(revoked)).toBe('invitation_revoked');
    expect((await browser().get('/api/invitations/zzz')).json()).toEqual({ status: 'unknown' });
  });

  it('names the field that is already taken', async () => {
    await start();
    await openRegistration();
    await seedUser(db, 'ana');
    const send = async (body: object) => (await browser().post('/api/auth/register', body)).json();
    expect(await send(person('ana', { email: 'otra@example.com' }))).toMatchObject({
      error: 'username_taken',
      details: [{ field: 'username' }],
    });
    expect(await send(person('otra', { email: 'Ana@Example.com' }))).toMatchObject({
      error: 'email_taken',
      details: [{ field: 'email' }],
    });
    expect((await send(person('edit'))).error).toBe('username_taken');
    expect((await send(person('Ana B'))).details[0].field).toBe('username');
    expect((await send(person('beto', { termsVersion: '0' }))).error).toBe('terms_changed');
  });
});

describe('code', () => {
  const register = async (username = 'ana') => {
    const client = browser();
    await client.post('/api/auth/register', person(username, { invitation: await invite() }));
    return client;
  };
  const confirm = async (client: Client, code: string) =>
    (await client.post('/api/auth/confirm-email', { code })).statusCode;
  const other = (code: string) => (code === '111111' ? '222222' : '111111');

  it('stops working after five wrong attempts', async () => {
    await start();
    const client = await register();
    const code = codeIn(await lastEmail(mailbox, 'ana'));
    for (let i = 0; i < 5; i++) expect(await confirm(client, other(code))).toBe(400);
    expect(await confirm(client, code)).toBe(400);
    expect((await client.get('/api/me')).statusCode).toBe(401);
  });

  it('expires', async () => {
    await start();
    const client = await register();
    const code = codeIn(await lastEmail(mailbox, 'ana'));
    await pool.query(`UPDATE verification SET expires_at = now() - interval '1 second'`);
    const response = await client.post('/api/auth/confirm-email', { code });
    expect(response.json()).toMatchObject({ error: 'wrong_code', details: [{ field: 'code' }] });
  });

  it('can be asked for again after a minute, and only the last one works', async () => {
    await start();
    const client = await register();
    const first = codeIn(await lastEmail(mailbox, 'ana'));
    const early = await client.post('/api/auth/resend-code');
    expect(early.statusCode).toBe(429);
    expect(Number(early.headers['retry-after'])).toBeGreaterThan(50);
    await nextMinute();
    expect((await client.post('/api/auth/resend-code')).statusCode).toBe(200);
    const second = codeIn(await lastEmail(mailbox, 'ana', 2));
    if (first !== second) expect(await confirm(client, first)).toBe(400);
    expect(await confirm(client, second)).toBe(204);
  });

  it('goes to the corrected email, without registering again', async () => {
    await start();
    await seedUser(db, 'taken');
    const client = await register();
    const old = codeIn(await lastEmail(mailbox, 'ana'));
    await nextMinute();
    const taken = await client.post('/api/auth/correct-email', { email: emailOf('taken') });
    expect(taken.json().error).toBe('email_taken');
    await nextMinute();
    const corrected = await client.post('/api/auth/correct-email', { email: emailOf('nueva') });
    expect(corrected.json().email).toBe(emailOf('nueva'));
    const code = codeIn(await lastEmail(mailbox, 'nueva'));
    if (old !== code) expect(await confirm(client, old)).toBe(400);
    expect(await confirm(client, code)).toBe(204);
    expect((await client.get('/api/me')).json().email).toBe(emailOf('nueva'));
  });

  it('is asked for again on another device, after the right password', async () => {
    await start();
    await register();
    await lastEmail(mailbox, 'ana');
    const client = browser();
    const wrong = await client.post('/api/auth/sign-in', {
      email: emailOf('ana'),
      password: 'otra-clave-larga',
    });
    expect(wrong.json().error).toBe('wrong_credentials');
    expect(client.cookies.size).toBe(0);
    await nextMinute();
    const right = await client.post('/api/auth/sign-in', {
      email: emailOf('ana'),
      password: PASSWORD,
    });
    expect(right.json()).toEqual({ status: 'unconfirmed' });
    expect(await confirm(client, codeIn(await lastEmail(mailbox, 'ana', 2)))).toBe(204);
  });
});

describe('password', () => {
  it('changes with the current one, closes the other sessions and sends an email', async () => {
    await start();
    await seedUser(db, 'ana');
    const [here, there] = [await browser().signIn('ana'), await browser().signIn('ana')];
    const change = (currentPassword: string, newPassword: string) =>
      here.post('/api/auth/change-password', { currentPassword, newPassword });
    expect((await change('incorrecta', 'clave-nueva-123')).json()).toMatchObject({
      error: 'wrong_password',
      details: [{ field: 'currentPassword' }],
    });
    expect((await change(PASSWORD, PASSWORD)).json().details[0].field).toBe('newPassword');
    expect((await change(PASSWORD, 'clave-nueva-123')).statusCode).toBe(204);
    expect((await here.get('/api/me')).statusCode).toBe(200);
    expect((await there.get('/api/me')).statusCode).toBe(401);
    expect((await lastEmail(mailbox, 'ana')).text).toContain('/forgot-password');
    await browser().signIn('ana', 'clave-nueva-123');
  });

  it('is recovered with a link that works once and closes every session', async () => {
    await start();
    await seedUser(db, 'ana');
    const signedIn = await browser().signIn('ana');
    const client = browser();
    const forgot = () => client.post('/api/auth/forgot-password', { email: emailOf('ana') });
    expect((await forgot()).statusCode).toBe(204);
    const first = tokenIn(await lastEmail(mailbox, 'ana'));
    await nextMinute();
    await forgot();
    const token = tokenIn(await lastEmail(mailbox, 'ana', 2));
    const reset = async (link: string) =>
      (await client.post('/api/auth/reset-password', { token: link, password: 'clave-nueva-123' }))
        .statusCode;
    expect(await reset(first)).toBe(400);
    expect(await reset(token)).toBe(204);
    expect(await reset(token)).toBe(400);
    expect((await signedIn.get('/api/me')).statusCode).toBe(401);
    await lastEmail(mailbox, 'ana', 3);
    await browser().signIn('ana', 'clave-nueva-123');
  });

  it('never says whether an email has an account', async () => {
    await start();
    await seedUser(db, 'ana');
    const ask = async (name: string) => {
      const responses = [];
      for (let i = 0; i < 2; i++) {
        const { statusCode, body } = await browser().post('/api/auth/forgot-password', {
          email: emailOf(name),
        });
        responses.push([statusCode, JSON.parse(body || 'null')?.error]);
      }
      return responses;
    };
    expect(await ask('ana')).toEqual(await ask('nadie'));
    const signIn = async (name: string) =>
      (
        await browser().post('/api/auth/sign-in', { email: emailOf(name), password: 'incorrecta' })
      ).json();
    expect(await signIn('ana')).toEqual(await signIn('nadie'));
  });
});

describe('session', () => {
  it('ends when the person signs out', async () => {
    await start();
    const client = await join('ana');
    const cookies = new Map(client.cookies);
    expect((await client.post('/api/auth/sign-out')).statusCode).toBe(204);
    expect((await client.get('/api/me')).statusCode).toBe(401);
    // Also for whoever kept a copy of the cookie.
    for (const [name, value] of cookies) client.cookies.set(name, value);
    expect((await client.get('/api/me')).statusCode).toBe(401);
  });

  it('limits the attempts to sign in, also without Redis', async () => {
    for (const extra of [{}, { REDIS_URL: downRedisUrl }] as Record<string, string>[]) {
      await app?.close();
      await start(extra);
      const attempt = () =>
        browser().post('/api/auth/sign-in', { email: emailOf('ana'), password: 'incorrecta' });
      for (let i = 0; i < 5; i++) expect((await attempt()).statusCode).toBe(401);
      expect((await attempt()).json().error).toBe('too_many_requests');
    }
  });

  it('asks to accept the terms again when they change', async () => {
    await start();
    await seedUser(db, 'ana', { termsVersion: '0' });
    const client = await browser().signIn('ana');
    expect((await client.get('/api/me')).json().termsAccepted).toBe(false);
    const blocked = await client.get('/api/searches');
    expect([blocked.statusCode, blocked.json().error]).toEqual([403, 'terms_required']);
    await client.post('/api/auth/accept-terms', { termsVersion: TERMS_VERSION });
    expect((await client.get('/api/searches')).statusCode).toBe(200);
  });

  it('refuses what another site sends', async () => {
    await start();
    await seedUser(db, 'ana');
    const client = await browser().signIn('ana');
    const from = async (origin: string) =>
      (await client.request('PATCH', '/api/me', { isPublic: true }, { origin })).statusCode;
    expect(await from('https://otro.alexis-cruz.website')).toBe(403);
    expect(await from('http://localhost:4203')).toBe(200);
  });
});

it('leaves no password, token, code nor address in the logs or the database', async () => {
  const lines: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  const secrets: string[] = [PASSWORD];
  try {
    await start({ LOG_LEVEL: 'debug' });
    const token = await invite();
    const client = browser();
    await client.get(`/api/invitations/${token}`);
    await client.post('/api/auth/register', person('ana', { invitation: token }));
    const code = codeIn(await lastEmail(mailbox, 'ana'));
    secrets.push(token, code, ...client.cookies.values());
    const stored = JSON.stringify([
      (await pool.query('SELECT * FROM verification')).rows,
      (await pool.query('SELECT * FROM account')).rows,
      (await pool.query('SELECT * FROM invitation')).rows,
      (await pool.query('SELECT token_hash FROM pending_confirmation')).rows,
    ]);
    for (const secret of [token, PASSWORD, ...client.cookies.values()]) {
      expect(stored).not.toContain(secret);
    }
    expect(stored).not.toContain(`"${code}`);
    await client.post('/api/auth/confirm-email', { code });
    await client.post('/api/auth/forgot-password', { email: emailOf('ana') });
    const link = tokenIn(await lastEmail(mailbox, 'ana', 2));
    secrets.push(link);
    expect(JSON.stringify((await pool.query('SELECT * FROM verification')).rows)).not.toContain(
      link,
    );
  } finally {
    write.mockRestore();
  }
  const logs = lines.join('');
  expect(logs).toContain('/api/invitations/[hidden]');
  for (const secret of [...secrets, emailOf('ana')]) expect(logs).not.toContain(secret);
});

it('tries again when Resend fails, and sends the email once', async () => {
  await start();
  await seedUser(db, 'ana');
  mailbox.state.failure = () => (mailbox.state.attempts < 2 ? 500 : undefined);
  await browser().post('/api/auth/forgot-password', { email: emailOf('ana') });
  await lastEmail(mailbox, 'ana');
  expect(mailbox.state.attempts).toBe(2);
});

it('deletes what expired, and gives the place back', async () => {
  await start({ MAX_GUESTS: '1' });
  const token = await invite();
  await browser().post('/api/auth/register', person('ana', { invitation: token }));
  await seedUser(db, 'admin', { role: 'admin' });
  await browser().signIn('admin');
  await deleteExpired(db);
  expect(await db.$count(appUser)).toBe(2);
  await db
    .update(appUser)
    .set({ createdAt: new Date(Date.now() - 25 * 3_600_000) })
    .where(eq(appUser.username, 'ana'));
  await db.update(session).set({ expiresAt: new Date(0) });
  await deleteExpired(db);
  expect((await db.select({ name: appUser.username }).from(appUser)).map((r) => r.name)).toEqual([
    'admin',
  ]);
  expect(await db.$count(session)).toBe(0);
  // Nobody confirmed it, so its invitation works again.
  expect((await browser().get(`/api/invitations/${token}`)).json()).toEqual({ status: 'ok' });
});
