import type pg from 'pg';
import { id } from '../../../e2e/fakes/spotify.js';
import type { Db } from '../src/db/client.js';
import * as t from '../src/db/schema.js';

/** Only for the test database. */
export async function clearCatalog(pool: pg.Pool): Promise<void> {
  await pool.query(
    'TRUNCATE review, artist, recording, release_group, track, external_ref, artist_credit, genre, resource_genre CASCADE',
  );
  const { rows } = await pool.query(`SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`);
  if (rows[0].exists) await pool.query('DELETE FROM pgboss.job');
}

/** A record of `costa` as the worker leaves it. */
export async function seedRelease(
  db: Db,
  data: {
    spotifyId: string;
    kind?: 'album' | 'ep';
    year?: number;
    genres?: string[];
  },
): Promise<void> {
  const [release] = await db
    .insert(t.releaseGroup)
    .values({
      title: 'Título propio',
      kind: data.kind ?? 'album',
      year: data.year ?? 2001,
      trackCount: 1,
    })
    .returning();
  const [artist] = await db.insert(t.artist).values({ name: 'Artista propio' }).returning();
  const [song] = await db.insert(t.recording).values({ title: 'Canción propia' }).returning();
  const releaseGroupId = release!.id;
  await db.insert(t.track).values({
    releaseGroupId,
    disc: 1,
    position: 1,
    recordingId: song!.id,
  });
  await db.insert(t.artistCredit).values({ artistId: artist!.id, releaseGroupId, position: 0 });
  await db.insert(t.externalRef).values([
    { provider: 'spotify', kind: 'release_group', externalId: data.spotifyId, releaseGroupId },
    { provider: 'spotify', kind: 'artist', externalId: id('costa'), artistId: artist!.id },
  ]);
  for (const [position, name] of (data.genres ?? []).entries()) {
    const [genre] = await db.insert(t.genre).values({ name }).returning();
    await db.insert(t.resourceGenre).values({ genreId: genre!.id, releaseGroupId, position });
  }
}
