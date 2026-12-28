import type pg from 'pg';
import { id } from '../../../e2e/fakes/spotify.js';
import type { Db } from '../src/db/client.js';
import * as t from '../src/db/schema.js';

/** Only for the test database. */
export async function limpiarCatalogo(pool: pg.Pool): Promise<void> {
  await pool.query(
    'TRUNCATE artist, recording, release_group, track, external_ref, artist_credit, genre, resource_genre',
  );
  const { rows } = await pool.query(`SELECT to_regclass('pgboss.job') IS NOT NULL AS hay`);
  if (rows[0].hay) await pool.query('DELETE FROM pgboss.job');
}

/** A record of `costa` as the worker leaves it. */
export async function sembrarDisco(
  db: Db,
  datos: {
    idSpotify: string;
    kind?: 'album' | 'ep';
    year?: number;
    generos?: string[];
  },
): Promise<void> {
  const [disco] = await db
    .insert(t.releaseGroup)
    .values({
      title: 'Título propio',
      kind: datos.kind ?? 'album',
      year: datos.year ?? 2001,
      trackCount: 1,
    })
    .returning();
  const [artista] = await db.insert(t.artist).values({ name: 'Artista propio' }).returning();
  const [cancion] = await db.insert(t.recording).values({ title: 'Canción propia' }).returning();
  const releaseGroupId = disco!.id;
  await db.insert(t.track).values({
    releaseGroupId,
    disc: 1,
    position: 1,
    recordingId: cancion!.id,
  });
  await db.insert(t.artistCredit).values({ artistId: artista!.id, releaseGroupId, position: 0 });
  await db.insert(t.externalRef).values([
    { provider: 'spotify', kind: 'release_group', externalId: datos.idSpotify, releaseGroupId },
    { provider: 'spotify', kind: 'artist', externalId: id('costa'), artistId: artista!.id },
  ]);
  for (const [position, name] of (datos.generos ?? []).entries()) {
    const [genero] = await db.insert(t.genre).values({ name }).returning();
    await db.insert(t.resourceGenre).values({ genreId: genero!.id, releaseGroupId, position });
  }
}
