import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import { clearAccounts, Client, seedUser } from './accounts-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let app: Awaited<ReturnType<typeof buildApp>>;
let files: string;
let ana: Client;
let beto: Client;

beforeEach(async () => {
  await redis.flushdb();
  await clearAccounts(pool);
  files = await mkdtemp(join(tmpdir(), 'vynlist-'));
  app = await buildApp(testEnv({ FILES_DIR: files }));
  await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
  await seedUser(db, 'ana', { bio: 'Escucho de todo' });
  await seedUser(db, 'beto');
  ana = await new Client(() => app).signIn('ana');
  beto = await new Client(() => app).signIn('beto');
});
afterEach(async () => {
  await app.close();
  await rm(files, { recursive: true });
});
afterAll(async () => {
  await clearAccounts(pool);
  redis.disconnect();
  await pool.end();
});

const image = (format: 'jpeg' | 'gif' = 'jpeg') =>
  sharp({ create: { width: 900, height: 600, channels: 3, background: '#a03060' } })
    .withExif({ IFD0: { Copyright: 'secreto' }, IFD3: { GPSLatitude: '34/1 36/1 0/1' } })
    .toFormat(format)
    .toBuffer();
const upload = (client: Client, body: Buffer, type = 'image/jpeg') =>
  client.request('PUT', '/api/me/photo', body, { 'content-type': type });

describe('profile', () => {
  it('only shows the photo, the name and the username when it is private', async () => {
    const response = await beto.get('/api/profiles/ana');
    expect(response.json()).toEqual({
      access: 'limited',
      username: 'ana',
      name: 'Nombre de ana',
      photo: null,
      follow: 'none',
      followsMe: false,
    });
    expect((await ana.get('/api/profiles/ana')).json()).toMatchObject({
      access: 'full',
      bio: 'Escucho de todo',
      isMe: true,
    });
  });

  it('shows the rest as soon as it is public', async () => {
    await ana.request('PATCH', '/api/me', { isPublic: true });
    expect((await beto.get('/api/profiles/ana')).json()).toEqual({
      access: 'full',
      username: 'ana',
      name: 'Nombre de ana',
      photo: null,
      bio: 'Escucho de todo',
      isPublic: true,
      isMe: false,
      hidden: false,
      follow: 'none',
      followsMe: false,
      counts: { reviews: 0, followers: 0, following: 0 },
      best: [],
      worst: [],
    });
  });

  it('answers the same for one that does not exist and one without a confirmed email', async () => {
    await seedUser(db, 'nueva', { emailVerified: false });
    const [none, unconfirmed] = [
      await ana.get('/api/profiles/nadie'),
      await ana.get('/api/profiles/nueva'),
    ];
    expect(none.statusCode).toBe(404);
    expect(unconfirmed.json()).toEqual(none.json());
  });

  it('edits the name and the description, and nothing else', async () => {
    const response = await ana.request('PATCH', '/api/me', {
      name: ' Ana María ',
      bio: '',
      role: 'admin',
      username: 'otra',
      email: 'otra@example.com',
    });
    expect(response.json()).toMatchObject({
      name: 'Ana María',
      bio: null,
      role: 'user',
      username: 'ana',
      email: 'ana@example.com',
    });
    const long = await ana.request('PATCH', '/api/me', { bio: 'x'.repeat(161) });
    expect(long.json().details[0].field).toBe('bio');
  });
});

describe('photo', () => {
  it('is cropped, loses its metadata and replaces the one before', async () => {
    const first = (await upload(ana, await image())).json().photo as string;
    const served = await beto.get(first);
    expect(served.headers['content-type']).toBe('image/webp');
    expect(served.headers['cache-control']).toContain('private');
    const metadata = await sharp(served.rawPayload).metadata();
    expect(metadata).toMatchObject({ width: 512, height: 512, format: 'webp' });
    expect(metadata.exif).toBeUndefined();

    const second = (await upload(ana, await image())).json().photo as string;
    expect(second).not.toBe(first);
    expect(await readdir(join(files, 'photos'))).toHaveLength(1);
    expect((await beto.get('/api/profiles/ana')).json().photo).toBe(second);

    expect((await ana.request('DELETE', '/api/me/photo')).json().photo).toBeNull();
    expect((await beto.get(second)).statusCode).toBe(404);
    expect(await readdir(join(files, 'photos'))).toEqual([]);
  });

  it('refuses what is not an image, another format and more than 5 MB', async () => {
    const fake = await upload(ana, Buffer.from('<svg onload="alert(1)"/>'));
    expect([fake.statusCode, fake.json().error]).toEqual([400, 'invalid_photo']);
    expect((await upload(ana, await image('gif'))).statusCode).toBe(400);
    const type = await upload(ana, await image('gif'), 'image/gif');
    expect([type.statusCode, type.json().error]).toEqual([415, 'invalid_photo']);
    const big = await upload(ana, Buffer.alloc(5 * 1024 * 1024 + 1));
    expect([big.statusCode, big.json().error]).toEqual([413, 'photo_too_big']);
    expect((await ana.get('/api/me')).json().photo).toBeNull();
  });
});

describe('recent searches', () => {
  const list = async (client: Client) =>
    (await client.get('/api/searches')).json().searches.map((s: { q: string }) => s.q);

  it('keeps the last ones once, only for their owner, and forgets them', async () => {
    for (let i = 1; i <= 9; i++) await ana.post('/api/searches', { q: `disco ${i}` });
    await ana.post('/api/searches', { q: 'disco 5' });
    const searches = await list(ana);
    expect(searches).toHaveLength(8);
    expect(searches.slice(0, 2)).toEqual(['disco 5', 'disco 9']);
    expect(await list(beto)).toEqual([]);

    const [first] = (await ana.get('/api/searches')).json().searches;
    await beto.request('DELETE', `/api/searches/${first.id}`);
    await beto.request('DELETE', '/api/searches');
    expect(await list(ana)).toHaveLength(8);
    await ana.request('DELETE', `/api/searches/${first.id}`);
    expect(await list(ana)).toHaveLength(7);
    await ana.request('DELETE', '/api/searches');
    expect(await list(ana)).toEqual([]);
  });
});
