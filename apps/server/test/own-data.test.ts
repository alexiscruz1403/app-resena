import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { Accounts } from '../src/modules/auth/accounts.js';
import { AccountDeletion } from '../src/modules/auth/deletion.js';
import { Photos } from '../src/modules/profiles/photos.js';
import { clearAccounts, Client, emailOf, PASSWORD, seedUser } from './accounts-data.js';
import { clearCatalog } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let app: Awaited<ReturnType<typeof buildApp>>;
let files: string;
let ana: Client;
const ids: Record<string, string> = {};

const LIST = 'deleted-accounts.txt';

/** Ana with one of everything, and Lola with things that are only hers. */
async function seedActivity() {
  for (const name of ['ana', 'lola', 'admin']) {
    ids[name] = await seedUser(db, name, { role: name === 'admin' ? 'admin' : 'user' });
  }
  const [a, l] = [ids['ana']!, ids['lola']!];
  await db.update(t.appUser).set({ isPublic: true }).where(eq(t.appUser.id, l));
  const [release] = await db
    .insert(t.releaseGroup)
    .values({ title: 'Disco propio', kind: 'album', trackCount: 1 })
    .returning();
  const [unnamed] = await db
    .insert(t.releaseGroup)
    .values({ title: null, kind: 'album', trackCount: 1 })
    .returning();
  const published = { publishedAt: new Date(), score: 8 };
  const [own, other] = await db
    .insert(t.review)
    .values([
      { userId: a, releaseGroupId: release!.id, body: 'Texto de Ana', ...published },
      { userId: l, releaseGroupId: release!.id, body: 'Texto de Lola', ...published },
      { userId: a, releaseGroupId: unnamed!.id, body: 'Sin nombre', ...published },
    ])
    .returning();
  await db.insert(t.reviewComment).values([
    { reviewId: other!.id, userId: a, body: 'Comentario de Ana' },
    { reviewId: own!.id, userId: l, body: 'Comentario de Lola' },
  ]);
  await db.insert(t.reviewLike).values({ reviewId: other!.id, userId: a });
  await db.insert(t.userFollow).values([
    { followerId: a, followedId: l, status: 'accepted', acceptedAt: new Date() },
    { followerId: l, followedId: a, status: 'pending' },
  ]);
  await db.insert(t.userBlock).values({ blockerId: a, blockedId: ids['admin']! });
  await db.insert(t.contentReport).values([
    { reporterId: a, reviewId: other!.id, reason: 'spam', details: 'Denuncia de Ana' },
    { reporterId: l, profileId: a, reason: 'spam', details: 'Denuncia sobre Ana' },
  ]);
  await db.insert(t.searchHistory).values({ userId: a, query: 'búsqueda de Ana' });
  await db.insert(t.recommendation).values({ userId: a, items: [] });
  await db.insert(t.syncOp).values({
    opId: randomUUID(),
    userId: a,
    result: { reviewId: null, version: 1 },
  });
  await db.insert(t.verification).values({
    identifier: 'reset-password:x',
    value: a,
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(t.invitation).values({
    tokenHash: 'x',
    usedBy: a,
    usedAt: new Date(),
    note: 'Para Ana',
    expiresAt: new Date(),
  });
}

beforeEach(async () => {
  await redis.flushdb();
  await clearAccounts(pool);
  await clearCatalog(pool);
  files = await mkdtemp(join(tmpdir(), 'vynlist-'));
  app = await buildApp(testEnv({ FILES_DIR: files }));
  await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
  await seedActivity();
  ana = await new Client(() => app).signIn('ana');
  const photo = await sharp({ create: { width: 9, height: 9, channels: 3, background: '#48118a' } })
    .png()
    .toBuffer();
  const uploaded = await ana.request('PUT', '/api/me/photo', photo, {
    'content-type': 'image/png',
  });
  expect(uploaded.statusCode).toBe(200);
});
afterEach(async () => {
  await app.close();
  await rm(files, { recursive: true, force: true });
});
afterAll(async () => {
  await clearAccounts(pool);
  await clearCatalog(pool);
  redis.disconnect();
  await pool.end();
});

it('gives a copy of everything that is of a person, and nothing of the others', async () => {
  const response = await ana.get('/api/me/data');
  expect(response.statusCode).toBe(200);
  expect(response.headers['content-disposition']).toBe('attachment; filename="vynlist-ana.json"');
  expect(response.headers['cache-control']).toBe('no-store');
  const data = response.json();
  expect(data).toMatchObject({
    cuenta: { usuario: 'ana', email: emailOf('ana'), perfil_publico: false, rol: 'invitado' },
    comentarios: [{ texto: 'Comentario de Ana', resena_de: 'lola', sobre: 'Disco propio' }],
    me_gusta: [{ resena_de: 'lola', sobre: 'Disco propio' }],
    siguiendo: [{ usuario: 'lola', solicitud_pendiente: false }],
    seguidores: [{ usuario: 'lola', solicitud_pendiente: true }],
    bloqueos: [{ usuario: 'admin' }],
    denuncias_hechas: [{ sobre: 'reseña', motivo: 'spam', detalle: 'Denuncia de Ana' }],
    busquedas: [{ texto: 'búsqueda de Ana' }],
  });
  expect(data.cuenta.foto).toMatch(/^data:image\/webp;base64,/);
  expect(data.sesiones).toHaveLength(1);
  const named = data.resenas.find((r: { titulo: string | null }) => r.titulo);
  expect(named).toMatchObject({ tipo: 'disco', titulo: 'Disco propio', puntaje: 8 });
  expect(named.pagina).toMatch(/^http:\/\/localhost:4203\/release\/[\w-]+$/);
  expect(data.resenas.find((r: { texto: string }) => r.texto === 'Sin nombre').titulo).toBeNull();
  for (const secret of ['de Lola', 'sobre Ana', 'Para Ana', 'password', emailOf('lola')]) {
    expect(response.body).not.toContain(secret);
  }

  // She can no longer see that review, so its author is not in the copy.
  await db.update(t.appUser).set({ isPublic: false }).where(eq(t.appUser.username, 'lola'));
  await db.delete(t.userFollow);
  expect((await ana.get('/api/me/data')).json().me_gusta).toMatchObject([{ resena_de: null }]);
});

it('stops asking for too many copies', async () => {
  for (let n = 0; n < 5; n++) expect((await ana.get('/api/me/data')).statusCode).toBe(200);
  expect((await ana.get('/api/me/data')).statusCode).toBe(429);
});

const remove = (client: Client, password = PASSWORD) =>
  client.request('DELETE', '/api/me', { password });

/** Every column of every table where an id can be. */
async function placesWith(id: string): Promise<string[]> {
  const { rows: columns } = await pool.query<{ table_name: string; column_name: string }>(`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type IN ('uuid', 'text', 'jsonb')`);
  const found: string[] = [];
  for (const { table_name, column_name } of columns) {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM "${table_name}" WHERE "${column_name}"::text LIKE '%' || $1 || '%'`,
      [id],
    );
    if (rowCount) found.push(`${table_name}.${column_name}`);
  }
  return found;
}

it('deletes the account with everything, its photo included', async () => {
  const wrong = await remove(ana, 'otra-clave-distinta');
  expect([wrong.statusCode, wrong.json().details?.[0]?.field]).toEqual([400, 'password']);
  expect(await readdir(join(files, 'photos'))).toHaveLength(1);
  const accounts = new Accounts(db, 5);
  const { free } = await accounts.places();

  expect((await remove(ana)).statusCode).toBe(204);
  expect(await placesWith(ids['ana']!)).toEqual([]);
  expect((await pool.query('SELECT note FROM invitation')).rows).toEqual([{ note: null }]);
  expect(await readdir(join(files, 'photos'))).toEqual([]);
  expect((await accounts.places()).free).toBe(free + 1);
  expect((await ana.get('/api/me')).statusCode).toBe(401);
  // What Lola wrote about others stays, and the report Ana made does not say who she was.
  expect(await db.select().from(t.review)).toHaveLength(1);
  const [report] = await db.select().from(t.contentReport);
  expect(report).toMatchObject({ reporterId: null, details: 'Denuncia de Ana' });
  expect(await readFile(join(files, LIST), 'utf8')).toMatch(new RegExp(`^${ids['ana']} \\S+\\n$`));
});

it('works before accepting new terms', async () => {
  await db.update(t.appUser).set({ termsVersion: '0' }).where(eq(t.appUser.username, 'ana'));
  expect((await ana.get('/api/me/notices')).statusCode).toBe(403);
  expect((await ana.get('/api/me/data')).statusCode).toBe(200);
  expect((await remove(ana)).statusCode).toBe(204);
});

it('does not delete the administrator, not even with the password', async () => {
  const admin = await new Client(() => app).signIn('admin');
  const response = await remove(admin);
  expect([response.statusCode, response.json().error]).toEqual([403, 'admin_account']);
  expect((await admin.get('/api/me/data')).statusCode).toBe(200);
});

it('does not give endless guesses of the password', async () => {
  for (let n = 0; n < 5; n++) expect((await remove(ana, 'equivocada')).statusCode).toBe(400);
  expect((await remove(ana)).statusCode).toBe(429);
});

it('deletes again whoever came back with a restored backup', async () => {
  const old = `${randomUUID()} 2020-01-01T00:00:00.000Z\n`;
  await writeFile(join(files, LIST), old);
  expect((await remove(ana)).statusCode).toBe(204);
  // No backup is that old any more.
  expect(await readFile(join(files, LIST), 'utf8')).not.toContain(old);

  await seedUser(db, 'ana', { id: ids['ana']! });
  const deletion = new AccountDeletion({
    db,
    accounts: new Accounts(db, 5),
    photos: new Photos(files),
    filesDir: files,
    log: app.log,
  });
  expect(await deletion.repeat()).toBe(1);
  expect(await deletion.repeat()).toBe(0);
  const left = await db.select({ username: t.appUser.username }).from(t.appUser);
  expect(left.map(({ username }) => username).sort()).toEqual(['admin', 'lola']);
});
