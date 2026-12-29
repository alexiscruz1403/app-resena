import { type AdminReleaseDetail, releaseSchema } from '@vynlist/shared';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSpotify, id } from '../../../e2e/fakes/spotify.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import { clearAccounts, Client, seedUser } from './accounts-data.js';
import { clearCatalog, seedRelease } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let fake: Awaited<ReturnType<typeof createFakeSpotify>>;
let app: Awaited<ReturnType<typeof buildApp>>;
let admin: Client;

beforeEach(async () => {
  await redis.flushdb();
  await clearAccounts(pool);
  await clearCatalog(pool);
  fake = await createFakeSpotify();
  app = await buildApp(
    testEnv({
      CATALOG_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
      SPOTIFY_API_URL: `${fake.url}/v1`,
      SPOTIFY_ACCOUNTS_URL: fake.url,
      MAX_GUESTS: '2',
    }),
  );
  await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
  await seedUser(db, 'admin', { role: 'admin' });
  admin = await new Client(() => app).signIn('admin');
});
afterEach(async () => {
  await app.close();
  await fake.close();
});
afterAll(async () => {
  await clearAccounts(pool);
  await clearCatalog(pool);
  redis.disconnect();
  await pool.end();
});

it('is closed for everyone else', async () => {
  await seedUser(db, 'ana');
  const ana = await new Client(() => app).signIn('ana');
  for (const path of ['platform/registration', 'resources/releases']) {
    expect((await ana.get(`/api/admin/${path}`)).statusCode).toBe(403);
  }
  expect((await ana.post('/api/admin/platform/invitations', {})).statusCode).toBe(403);
});

describe('invitations', () => {
  const path = '/api/admin/platform';

  it('hold a place until they are cancelled', async () => {
    const created = await admin.post(`${path}/invitations`, { note: 'Para Lu' });
    expect(created.statusCode).toBe(201);
    expect(created.json().url).toMatch(/^http:\/\/localhost:4203\/invite#[\w-]{32}$/);
    await admin.post(`${path}/invitations`, {});
    const full = await admin.post(`${path}/invitations`, {});
    expect([full.statusCode, full.json().error]).toEqual([409, 'no_places']);

    const status = (await admin.get(`${path}/registration`)).json();
    expect(status).toMatchObject({ open: false, maxGuests: 2, guests: 0, free: 0 });
    const lu = status.invitations.find((i: { note: string }) => i.note === 'Para Lu');
    expect((await admin.request('DELETE', `${path}/invitations/${lu.id}`)).statusCode).toBe(204);
    expect((await admin.get(`${path}/registration`)).json().free).toBe(1);
    const token = created.json().url.split('#')[1];
    expect((await admin.get(`/api/invitations/${token}`)).json()).toEqual({ status: 'revoked' });
  });

  it('are not needed while the registration is open', async () => {
    const open = await admin.request('PUT', `${path}/registration`, { open: true });
    expect(open.json().open).toBe(true);
    expect((await admin.get('/api/registration')).json()).toEqual({ open: true, full: false });
  });
});

describe('resources', () => {
  const path = '/api/admin/resources';
  const create = async (extra: object = {}) =>
    (
      await admin.post(`${path}/releases`, {
        title: 'Demo de garage',
        artist: 'Los Vecinos',
        kind: 'ep',
        year: 1998,
        genres: ['Punk'],
        tracks: ['Uno', 'Dos'],
        ...extra,
      })
    ).json() as AdminReleaseDetail;

  it('adds a record that everyone finds, without a player', async () => {
    const created = await create();
    expect(created).toMatchObject({ artist: 'Los Vecinos', genres: ['punk'] });
    expect(created.publicId).toBe(created.id);

    const search = (await admin.get('/api/search?q=demo%20de%20garage')).json();
    expect(search).toMatchObject({ spotify: 'ok', releases: [{ id: created.id }] });
    const release = releaseSchema.parse(
      (await admin.get(`/api/resources/release/${created.id}`)).json(),
    );
    expect(release).toMatchObject({ spotify: 'none', player: null, year: 1998 });
    expect(release.tracks.map((track) => track.title)).toEqual(['Uno', 'Dos']);

    const artist = release.artists[0]!.id;
    expect((await admin.get(`/api/resources/artist/${artist}`)).json()).toMatchObject({
      name: 'Los Vecinos',
      spotify: 'none',
    });
    expect((await admin.get(`/api/artists/${artist}/releases`)).json()).toMatchObject({ total: 1 });
    expect((await admin.get(`/api/resources/release/${crypto.randomUUID()}`)).statusCode).toBe(404);
  });

  it('shows it next to the records Spotify has of the same artist', async () => {
    await seedRelease(db, { spotifyId: id('marea') });
    const created = await create({ artist: 'artista propio' });
    const releases = (await admin.get(`/api/artists/${id('costa')}/releases`)).json();
    expect(releases.total).toBe(26);
    expect(releases.counts.ep).toBe(1);
    const release = (await admin.get(`/api/resources/release/${created.id}`)).json();
    expect(release.artists).toEqual([{ id: id('costa'), name: 'Artista propio' }]);
  });

  it('corrects what a record says', async () => {
    await seedRelease(db, { spotifyId: id('marea'), genres: ['rock'] });
    const [found] = (await admin.get(`${path}/releases?q=propio`)).json().releases;
    expect(found).toMatchObject({ publicId: id('marea'), genres: ['rock'] });
    const edited = await admin.request('PATCH', `${path}/releases/${found.id}`, {
      kind: 'ep',
      year: 1987,
      genres: ['jazz', 'soul'],
    });
    expect(edited.json()).toMatchObject({ title: 'Título propio', kind: 'ep', year: 1987 });
    expect((await admin.get(`/api/resources/release/${id('marea')}`)).json()).toMatchObject({
      kind: 'ep',
      year: 1987,
      genres: ['jazz', 'soul'],
    });
    const none = `${path}/releases/${crypto.randomUUID()}`;
    expect((await admin.request('PATCH', none, { genres: ['x'] })).statusCode).toBe(404);
  });

  it('joins two rows of the same song', async () => {
    const [one, two] = [await create(), await create({ title: 'Grandes éxitos' })];
    const keep = one.tracks[0]!.recordingId;
    const remove = two.tracks[0]!.recordingId;
    const { recordings } = (await admin.get(`${path}/recordings?q=uno&except=${keep}`)).json();
    expect(recordings).toEqual([
      { id: remove, title: 'Uno', artist: 'Los Vecinos', releases: ['Grandes éxitos'] },
    ]);
    const merge = () => admin.post(`${path}/recordings/merge`, { keep, remove });
    expect((await merge()).statusCode).toBe(204);
    const after = (await admin.get(`${path}/releases/${two.id}`)).json();
    expect(after.tracks[0]).toMatchObject({ recordingId: keep, title: 'Uno', releases: 2 });
    expect((await merge()).statusCode).toBe(404);
  });
});
