import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import {
  artist,
  artistCredit,
  externalRef,
  recording,
  releaseGroup,
  track,
} from '../../db/schema.js';
import { lockCatalog, type Tx } from './recordings.js';

export interface ReleaseIdentifiers {
  id: string;
  artists: string[];
  tracks: { id: string; disc: number; position: number; isrc: string | null }[];
}

const spotify = (kind: 'recording' | 'release_group' | 'artist', ...ids: string[]) =>
  and(
    eq(externalRef.provider, 'spotify'),
    eq(externalRef.kind, kind),
    inArray(externalRef.externalId, ids),
  );

/**
 * A resource can be reviewed before MusicBrainz knows it, or without it ever knowing it (SPEC 6.4).
 * Only identifiers are stored: the title stays empty, and the kind is `other` until there is one.
 */
export async function registerRelease(db: Db, release: ReleaseIdentifiers): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCatalog(tx);
    const [known] = await tx
      .select({ id: externalRef.externalId })
      .from(externalRef)
      .where(spotify('release_group', release.id));
    if (known) return;
    const [row] = await tx
      .insert(releaseGroup)
      .values({ kind: 'other', trackCount: release.tracks.length })
      .returning({ id: releaseGroup.id });
    const releaseGroupId = row!.id;
    await tx.insert(externalRef).values({
      provider: 'spotify',
      kind: 'release_group',
      externalId: release.id,
      releaseGroupId,
    });
    for (const [position, id] of [...new Set(release.artists)].entries()) {
      const artistId = await registerArtistIn(tx, id);
      await tx.insert(artistCredit).values({ artistId, releaseGroupId, position });
    }
    for (const { id, disc, position, isrc } of release.tracks) {
      const recordingId = await registerRecording(tx, id, isrc);
      await tx
        .insert(track)
        .values({ releaseGroupId, disc, position, recordingId })
        .onConflictDoNothing();
    }
  });
}

export async function registerArtist(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCatalog(tx);
    await registerArtistIn(tx, id);
  });
}

async function registerArtistIn(tx: Tx, externalId: string): Promise<string> {
  const [known] = await tx
    .select({ id: externalRef.artistId })
    .from(externalRef)
    .where(spotify('artist', externalId));
  if (known?.id) return known.id;
  const [row] = await tx.insert(artist).values({}).returning({ id: artist.id });
  const artistId = row!.id;
  await tx
    .insert(externalRef)
    .values({ provider: 'spotify', kind: 'artist', externalId, artistId });
  return artistId;
}

async function registerRecording(tx: Tx, externalId: string, isrc: string | null) {
  const [known] = await tx
    .select({ id: externalRef.recordingId })
    .from(externalRef)
    .where(spotify('recording', externalId));
  if (known?.id) return known.id;
  const [same] = isrc
    ? await tx.select({ id: recording.id }).from(recording).where(eq(recording.isrc, isrc))
    : [];
  let recordingId = same?.id;
  if (!recordingId) {
    const [row] = await tx
      .insert(recording)
      // Something has to identify it, and Spotify's title cannot be kept.
      .values({ isrc, title: isrc ? null : '' })
      .returning({ id: recording.id });
    recordingId = row!.id;
  }
  await tx
    .insert(externalRef)
    .values({ provider: 'spotify', kind: 'recording', externalId, recordingId });
  return recordingId;
}
