import type { TipoDisco } from '@vynlist/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { BaseLogger } from 'pino';
import type { Db } from '../db/client.js';
import {
  artist,
  artistCredit,
  externalRef,
  genre,
  recording,
  releaseGroup,
  resourceGenre,
  track,
} from '../db/schema.js';
import type { Cache } from '../lib/cache.js';
import type { DiscoConocido } from '../modules/catalog/discografia.js';
import { clavesMusicBrainz, DURACION_MUSICBRAINZ } from '../modules/catalog/service.js';
import type { MusicBrainz } from './musicbrainz.js';
import type { TrabajoCompletar } from './queue.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type TrabajoDisco = Extract<TrabajoCompletar, { tipo: 'disco' }>;

const GENEROS = 3;
const PISTAS_POR_ISRC = 3;
const POR_PAGINA = 100;
const PAGINAS_DISCOGRAFIA = 10;

interface CreditoMb {
  artist: { id: string; name: string };
}
interface GeneroMb {
  name: string;
  count: number;
}
interface GrabacionMb {
  id: string;
  title: string;
  length: number | null;
  isrcs?: string[];
}
interface PistaMb {
  title: string;
  recording: GrabacionMb;
  'artist-credit'?: CreditoMb[];
}
interface EdicionMb {
  id: string;
  barcode?: string | null;
  'track-count'?: number;
  media?: { 'track-count': number; tracks?: PistaMb[] }[];
  'release-group'?: { id: string };
}
interface DiscoMb {
  id: string;
  title: string;
  'primary-type'?: string | null;
  'first-release-date'?: string;
  'artist-credit'?: CreditoMb[];
  genres?: GeneroMb[];
}

const TIPOS: Record<string, TipoDisco> = { Album: 'album', EP: 'ep', Single: 'single' };
const tipoDe = (disco: DiscoMb): TipoDisco => TIPOS[disco['primary-type'] ?? ''] ?? 'other';

function anioDe(disco: DiscoMb): number | null {
  const anio = Number(disco['first-release-date']?.slice(0, 4));
  return anio > 0 ? anio : null;
}

const sinCeros = (codigo: string) => codigo.replace(/^0+/, '');
const cantidadDe = (edicion: EdicionMb) =>
  edicion['track-count'] ??
  (edicion.media ?? []).reduce((total, medio) => total + medio['track-count'], 0);

/** Fills in what MusicBrainz knows of a resource someone opened. Safe to run again. */
export class Completador {
  readonly #db: Db;
  readonly #mb: Pick<MusicBrainz, 'pedir'>;
  readonly #cache: Cache;
  readonly #log: Pick<BaseLogger, 'info'>;

  constructor(partes: {
    db: Db;
    mb: Pick<MusicBrainz, 'pedir'>;
    cache: Cache;
    log: Pick<BaseLogger, 'info'>;
  }) {
    this.#db = partes.db;
    this.#mb = partes.mb;
    this.#cache = partes.cache;
    this.#log = partes.log;
  }

  async completar(trabajo: TrabajoCompletar): Promise<void> {
    const encontrado =
      trabajo.tipo === 'disco' ? await this.#disco(trabajo) : await this.#artista(trabajo.id);
    if (!encontrado) {
      const clave = clavesMusicBrainz.sinCoincidencia(trabajo.tipo, trabajo.id);
      await this.#cache.guardar(clave, true, DURACION_MUSICBRAINZ);
    }
    this.#log.info({ tipo: trabajo.tipo, id: trabajo.id, encontrado }, 'resource checked');
  }

  async #disco(trabajo: TrabajoDisco): Promise<boolean> {
    if (trabajo.pistas.length === 0) return false;
    if (await this.#registrado(trabajo.id)) return true;
    const idEdicion = await this.#buscarEdicion(trabajo);
    if (!idEdicion) return false;
    const edicion = await this.#mb.pedir<EdicionMb>(`/release/${idEdicion}`, {
      inc: 'recordings artist-credits isrcs release-groups',
    });
    const idGrupo = edicion?.['release-group']?.id;
    const grupo =
      idGrupo &&
      (await this.#mb.pedir<DiscoMb>(`/release-group/${idGrupo}`, {
        inc: 'artist-credits genres',
      }));
    if (!edicion || !grupo) return false;
    await this.#db.transaction((tx) => this.#guardarDisco(tx, trabajo, edicion, grupo));
    return true;
  }

  /** By the link to Spotify, then by the barcode, and last by the songs. */
  async #buscarEdicion({ id, upc, pistas }: TrabajoDisco): Promise<string | undefined> {
    const enlace = await this.#mb.pedir<{ relations?: { release?: { id: string } }[] }>('/url', {
      resource: `https://open.spotify.com/album/${id}`,
      inc: 'release-rels',
    });
    const enlazada = enlace?.relations?.find((relacion) => relacion.release)?.release?.id;
    if (enlazada) return enlazada;

    if (upc && /^\d+$/.test(upc)) {
      const codigo = sinCeros(upc);
      const respuesta = await this.#mb.pedir<{ releases?: EdicionMb[] }>('/release', {
        query: `barcode:(${codigo} OR 0${codigo} OR 00${codigo})`,
        limit: 10,
      });
      const iguales = (respuesta?.releases ?? []).filter(
        (edicion) => sinCeros(edicion.barcode ?? '') === codigo,
      );
      const mejor = iguales.find((edicion) => cantidadDe(edicion) === pistas.length) ?? iguales[0];
      if (mejor) return mejor.id;
    }

    // The same songs and the same amount: a compilation that has one of them does not count.
    const isrc = [...new Set(pistas.flatMap((pista) => pista.isrc ?? []))].slice(
      0,
      PISTAS_POR_ISRC,
    );
    let candidatas: string[] | undefined;
    for (const codigo of isrc) {
      const respuesta = await this.#mb.pedir<{ recordings?: { releases?: EdicionMb[] }[] }>(
        `/isrc/${codigo}`,
        { inc: 'releases media' },
      );
      const conEsta = new Set(
        (respuesta?.recordings ?? [])
          .flatMap((grabacion) => grabacion.releases ?? [])
          .filter((edicion) => cantidadDe(edicion) === pistas.length)
          .map((edicion) => edicion.id),
      );
      candidatas = candidatas ? candidatas.filter((id) => conEsta.has(id)) : [...conEsta];
      if (candidatas.length === 0) return undefined;
    }
    return candidatas?.[0];
  }

  async #guardarDisco(tx: Tx, trabajo: TrabajoDisco, edicion: EdicionMb, grupo: DiscoMb) {
    const [fila] = await tx
      .insert(releaseGroup)
      .values({
        mbid: grupo.id,
        title: grupo.title,
        kind: tipoDe(grupo),
        year: anioDe(grupo),
        trackCount: trabajo.pistas.length,
      })
      .returning({ id: releaseGroup.id });
    const releaseGroupId = fila!.id;
    await tx.insert(externalRef).values({
      provider: 'spotify',
      kind: 'release_group',
      externalId: trabajo.id,
      releaseGroupId,
    });

    const creditos = await this.#creditos(tx, grupo['artist-credit'] ?? [], { releaseGroupId });
    // With several artists the order can change between the two, so none is linked by guessing.
    const [unico] = trabajo.artistas;
    if (unico && trabajo.artistas.length === 1 && creditos.length === 1) {
      await tx
        .insert(externalRef)
        .values({
          provider: 'spotify',
          kind: 'artist',
          externalId: unico,
          artistId: creditos[0]!,
        })
        .onConflictDoNothing();
    }
    await this.#generos(tx, grupo.genres, { releaseGroupId });

    const pistasMb = (edicion.media ?? []).flatMap((medio) => medio.tracks ?? []);
    const porIsrc = new Map(
      pistasMb.flatMap((pista) =>
        (pista.recording.isrcs ?? []).map((isrc) => [isrc, pista] as const),
      ),
    );
    const mismaCantidad = pistasMb.length === trabajo.pistas.length;
    for (const [n, pista] of trabajo.pistas.entries()) {
      const mb =
        (pista.isrc ? porIsrc.get(pista.isrc) : undefined) ??
        (mismaCantidad ? pistasMb[n] : undefined);
      const recordingId = await this.#grabacion(tx, pista, mb);
      await tx
        .insert(track)
        .values({ releaseGroupId, disc: pista.disco, position: pista.numero, recordingId });
    }
  }

  /** The score will belong to the recording, so the same one must never be in two rows. */
  async #grabacion(
    tx: Tx,
    pista: TrabajoDisco['pistas'][number],
    mb: PistaMb | undefined,
  ): Promise<string> {
    const [porRef] = await tx
      .select({ id: externalRef.recordingId })
      .from(externalRef)
      .where(
        and(
          eq(externalRef.provider, 'spotify'),
          eq(externalRef.kind, 'recording'),
          eq(externalRef.externalId, pista.id),
        ),
      );
    const [porMbid] = mb
      ? await tx.select().from(recording).where(eq(recording.mbid, mb.recording.id))
      : [];
    const [porIsrc] = pista.isrc
      ? await tx.select().from(recording).where(eq(recording.isrc, pista.isrc))
      : [];

    // Two rows are the same recording only if neither says it is another one in MusicBrainz.
    if (porMbid && porIsrc && porMbid.id !== porIsrc.id && porIsrc.mbid === null) {
      await this.#unir(tx, porIsrc.id, porMbid.id);
      if (porRef?.id === porIsrc.id) porRef.id = porMbid.id;
      if (porMbid.isrc === null) {
        await tx.update(recording).set({ isrc: pista.isrc }).where(eq(recording.id, porMbid.id));
      }
    }

    let id = porMbid?.id ?? porIsrc?.id ?? porRef?.id;
    if (!id) {
      const [nueva] = await tx
        .insert(recording)
        .values({
          isrc: pista.isrc,
          mbid: mb?.recording.id ?? null,
          // Without an ISRC or a match nothing identifies it, and Spotify's title cannot be kept.
          title: mb?.recording.title ?? (pista.isrc ? null : ''),
          durationMs: mb?.recording.length ?? null,
        })
        .returning({ id: recording.id });
      id = nueva!.id;
    } else if (mb) {
      await tx
        .update(recording)
        .set({
          mbid: sql`coalesce(${recording.mbid}, ${mb.recording.id}::uuid)`,
          title: mb.recording.title,
          durationMs: mb.recording.length ?? sql`${recording.durationMs}`,
        })
        .where(
          and(
            eq(recording.id, id),
            sql`(${recording.mbid} IS NULL OR ${recording.mbid} = ${mb.recording.id}::uuid)`,
          ),
        );
    }
    if (mb) {
      const [conCredito] = await tx
        .select({ id: artistCredit.id })
        .from(artistCredit)
        .where(eq(artistCredit.recordingId, id))
        .limit(1);
      if (!conCredito) await this.#creditos(tx, mb['artist-credit'] ?? [], { recordingId: id });
    }
    await tx
      .insert(externalRef)
      .values({ provider: 'spotify', kind: 'recording', externalId: pista.id, recordingId: id })
      .onConflictDoNothing();
    return id;
  }

  async #unir(tx: Tx, desde: string, hacia: string): Promise<void> {
    await tx.update(track).set({ recordingId: hacia }).where(eq(track.recordingId, desde));
    await tx
      .update(externalRef)
      .set({ recordingId: hacia })
      .where(eq(externalRef.recordingId, desde));
    // Its credits go with it: the other row has its own.
    await tx.delete(recording).where(eq(recording.id, desde));
  }

  async #creditos(
    tx: Tx,
    creditos: CreditoMb[],
    destino: { recordingId: string } | { releaseGroupId: string },
  ): Promise<string[]> {
    const ids: string[] = [];
    for (const [position, credito] of creditos.entries()) {
      const artistId = await this.#guardarArtista(tx, credito.artist);
      await tx.insert(artistCredit).values({ artistId, position, ...destino });
      ids.push(artistId);
    }
    return ids;
  }

  async #guardarArtista(tx: Tx, { id: mbid, name }: { id: string; name: string }) {
    const [fila] = await tx
      .insert(artist)
      .values({ mbid, name })
      .onConflictDoUpdate({ target: artist.mbid, set: { name } })
      .returning({ id: artist.id });
    return fila!.id;
  }

  async #generos(
    tx: Tx,
    generos: GeneroMb[] | undefined,
    destino: { artistId: string } | { releaseGroupId: string },
  ): Promise<void> {
    const elegidos = [...(generos ?? [])]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, GENEROS);
    for (const [position, { name }] of elegidos.entries()) {
      const [fila] = await tx
        .insert(genre)
        .values({ name })
        .onConflictDoUpdate({ target: genre.name, set: { name } })
        .returning({ id: genre.id });
      await tx
        .insert(resourceGenre)
        .values({ genreId: fila!.id, position, ...destino })
        .onConflictDoNothing();
    }
  }

  async #artista(id: string): Promise<boolean> {
    const mbid = (await this.#mbidRegistrado(id)) ?? (await this.#mbidPorEnlace(id));
    if (!mbid) return false;
    const datos = await this.#mb.pedir<{ id: string; name: string; genres?: GeneroMb[] }>(
      `/artist/${mbid}`,
      { inc: 'genres' },
    );
    if (!datos) return false;

    const discos: DiscoConocido[] = [];
    for (let pagina = 0; pagina < PAGINAS_DISCOGRAFIA; pagina++) {
      const respuesta = await this.#mb.pedir<{
        'release-groups': DiscoMb[];
        'release-group-count': number;
      }>('/release-group', { artist: mbid, limit: POR_PAGINA, offset: pagina * POR_PAGINA });
      const grupos = respuesta?.['release-groups'] ?? [];
      discos.push(
        ...grupos.map((grupo) => ({
          titulo: grupo.title,
          tipo: tipoDe(grupo),
          anio: anioDe(grupo),
        })),
      );
      if (discos.length >= (respuesta?.['release-group-count'] ?? 0) || !grupos.length) break;
    }

    await this.#db.transaction(async (tx) => {
      const artistId = await this.#guardarArtista(tx, { id: mbid, name: datos.name });
      await tx
        .insert(externalRef)
        .values({ provider: 'spotify', kind: 'artist', externalId: id, artistId })
        .onConflictDoNothing();
      await this.#generos(tx, datos.genres, { artistId });
    });
    await this.#cache.guardar(clavesMusicBrainz.discos(id), discos, DURACION_MUSICBRAINZ);
    return true;
  }

  async #mbidRegistrado(id: string): Promise<string | undefined> {
    const [fila] = await this.#db
      .select({ mbid: artist.mbid })
      .from(externalRef)
      .innerJoin(artist, eq(artist.id, externalRef.artistId))
      .where(and(eq(externalRef.provider, 'spotify'), eq(externalRef.externalId, id)));
    return fila?.mbid ?? undefined;
  }

  async #mbidPorEnlace(id: string): Promise<string | undefined> {
    const enlace = await this.#mb.pedir<{ relations?: { artist?: { id: string } }[] }>('/url', {
      resource: `https://open.spotify.com/artist/${id}`,
      inc: 'artist-rels',
    });
    return enlace?.relations?.find((relacion) => relacion.artist)?.artist?.id;
  }

  async #registrado(id: string): Promise<boolean> {
    const [fila] = await this.#db
      .select({ id: externalRef.externalId })
      .from(externalRef)
      .where(
        and(
          eq(externalRef.provider, 'spotify'),
          eq(externalRef.kind, 'release_group'),
          eq(externalRef.externalId, id),
        ),
      );
    return fila !== undefined;
  }
}
