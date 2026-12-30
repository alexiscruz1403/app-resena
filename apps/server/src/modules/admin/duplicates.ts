import type { Duplicate, Duplicates } from '@vinlist/shared';
import { normalize } from '@vinlist/shared';
import { eq, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { distinctRecording, recording } from '../../db/schema.js';
import { notFound } from '../../lib/app-error.js';
import { uuids } from '../reviews/recalculate.js';
import { logAction } from './actions.js';

const SHOWN = 10;
/** Between two masters of the same song. */
const SAME_LENGTH_MS = 3_000;

interface Row extends Record<string, unknown> {
  id: string;
  title: string;
  durationMs: number | null;
  isrc: boolean;
  mbid: boolean;
  artistId: string;
  records: string[];
}
type Pair = [keep: Row, remove: Row];

const pairKey = (one: string, other: string) => (one < other ? [one, other] : [other, one]).join();
const known = (row: Row) => (row.mbid ? 4 : 0) + (row.isrc ? 2 : 0) + (row.durationMs ? 1 : 0);

/** Songs that nothing identifies as the same one, but look like it (SPEC 6.4). */
export class DuplicateFinder {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  async find(): Promise<Duplicates> {
    const pairs = await this.#pairs();
    const shown = pairs.slice(0, SHOWN);
    if (shown.length === 0) return { total: 0, duplicates: [] };
    const details = await this.#details(shown.flat().map(({ id }) => id));
    return {
      total: pairs.length,
      duplicates: shown.map(([keep, remove]) => ({
        keep: details.get(keep.id)!,
        remove: details.get(remove.id)!,
      })),
    };
  }

  /** So the pair is not proposed again. */
  async distinct(adminId: string, one: string, other: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      const found = await tx
        .select({ id: recording.id })
        .from(recording)
        .where(or(eq(recording.id, one), eq(recording.id, other)))
        .for('key share');
      if (found.length !== 2) throw notFound('Una de las dos canciones ya no está.');
      const saved = await tx
        .insert(distinctRecording)
        .values({
          firstId: sql`least(${one}::uuid, ${other}::uuid)`,
          secondId: sql`greatest(${one}::uuid, ${other}::uuid)`,
        })
        .onConflictDoNothing()
        .returning({ id: distinctRecording.firstId });
      if (saved.length) await logAction(tx, adminId, 'recordings_distinct', { recordingId: one });
    });
  }

  async #pairs(): Promise<Pair[]> {
    const [{ rows }, distinct] = await Promise.all([
      this.#db.execute<Row>(sql`
        WITH credited AS (
          SELECT recording_id, artist_id FROM artist_credit WHERE recording_id IS NOT NULL
          UNION
          -- A song without artists of its own has the ones of its record.
          SELECT t.recording_id, c.artist_id
          FROM track t JOIN artist_credit c ON c.release_group_id = t.release_group_id
          WHERE NOT EXISTS (SELECT 1 FROM artist_credit o WHERE o.recording_id = t.recording_id)
        )
        SELECT r.id, r.title, r.duration_ms AS "durationMs", r.isrc IS NOT NULL AS isrc,
          r.mbid IS NOT NULL AS mbid, c.artist_id AS "artistId",
          ARRAY(SELECT DISTINCT t.release_group_id::text FROM track t
            WHERE t.recording_id = r.id) AS records
        FROM recording r JOIN credited c ON c.recording_id = r.id
        WHERE r.title <> ''
        ORDER BY r.title, r.id`),
      this.#db.select().from(distinctRecording),
    ]);
    const discarded = new Set(distinct.map(({ firstId, secondId }) => pairKey(firstId, secondId)));
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const title = normalize(row.title);
      if (!title) continue;
      const key = `${row.artistId}|${title}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const pairs = new Map<string, Pair>();
    for (const group of groups.values()) {
      for (const [n, one] of group.entries()) {
        for (const other of group.slice(n + 1)) {
          const key = pairKey(one.id, other.id);
          // Two artists in common would propose it twice.
          if (pairs.has(key) || discarded.has(key) || !alike(one, other)) continue;
          pairs.set(key, known(one) >= known(other) ? [one, other] : [other, one]);
        }
      }
    }
    return [...pairs.values()];
  }

  async #details(ids: string[]): Promise<Map<string, Duplicate['keep']>> {
    const { rows } = await this.#db.execute<Duplicate['keep'] & Record<string, unknown>>(sql`
      SELECT r.id, r.title, r.duration_ms AS "durationMs",
        coalesce(
          (SELECT string_agg(a.name, ', ' ORDER BY c.position)
            FROM artist_credit c JOIN artist a ON a.id = c.artist_id WHERE c.recording_id = r.id),
          (SELECT string_agg(DISTINCT a.name, ', ')
            FROM track t JOIN artist_credit c ON c.release_group_id = t.release_group_id
            JOIN artist a ON a.id = c.artist_id WHERE t.recording_id = r.id),
          '') AS artist,
        ARRAY(SELECT DISTINCT g.title FROM track t JOIN release_group g ON g.id = t.release_group_id
          WHERE t.recording_id = r.id AND g.title IS NOT NULL) AS releases
      FROM recording r WHERE r.id = ANY(${uuids(ids)})`);
    return new Map(rows.map((row) => [row.id, row]));
  }
}

function alike(one: Row, other: Row): boolean {
  // Two codes, or two ids of MusicBrainz, already say they are different.
  if ((one.isrc && other.isrc) || (one.mbid && other.mbid)) return false;
  // Twice in one record are two songs: an interlude, a reprise.
  if (one.records.some((id) => other.records.includes(id))) return false;
  // What was added by hand has no length. The administrator decides.
  if (one.durationMs === null || other.durationMs === null) return true;
  return Math.abs(one.durationMs - other.durationMs) <= SAME_LENGTH_MS;
}
