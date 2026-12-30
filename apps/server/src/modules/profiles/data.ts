import { type SQL, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { publicId } from '../reviews/service.js';
import { visibleReview } from '../reviews/reader.js';
import type { Photos } from './photos.js';

const KIND = sql`CASE WHEN r.recording_id IS NOT NULL THEN 'canción'
  WHEN r.release_group_id IS NOT NULL THEN 'disco' ELSE 'artista' END`;
/** Only what MusicBrainz or a manual entry says. The rest is in Spotify, and cannot be copied. */
const TITLE = sql`coalesce(
  (SELECT nullif(c.title, '') FROM recording c WHERE c.id = r.recording_id),
  (SELECT g.title FROM release_group g WHERE g.id = r.release_group_id),
  (SELECT a.name FROM artist a WHERE a.id = r.artist_id)
)`;
const ARTIST = sql`(
  SELECT string_agg(a.name, ', ' ORDER BY c.position)
  FROM artist_credit c JOIN artist a ON a.id = c.artist_id
  WHERE c.recording_id = r.recording_id OR c.release_group_id = r.release_group_id
)`;
const pageOf = (url: string) => sql`${url}::text || CASE
  WHEN r.artist_id IS NOT NULL THEN '/artist/' || ${publicId('artist', sql`r.artist_id`)}
  ELSE '/release/' || ${publicId('release', sql`coalesce(r.release_group_id, r.via_release_group_id)`)}
END`;

/**
 * A copy of everything that is of a person (PER-7). The names are in Spanish because they are for
 * whoever asked for it. It does not have the reports about that person: they are asked for by email,
 * and never say who made them (docs/LEGAL.md, 3).
 */
export async function ownData(db: Db, photos: Photos, id: string, publicUrl: string) {
  const list = async (query: SQL) => (await db.execute(query)).rows;
  const url = publicUrl.replace(/\/$/, '');
  const [account] = await list(sql`
    SELECT username AS usuario, name AS nombre, email, email_verified AS email_confirmado,
      bio AS descripcion, is_public AS perfil_publico,
      CASE role WHEN 'admin' THEN 'administración' ELSE 'invitado' END AS rol,
      created_at AS alta, terms_version AS version_de_terminos_aceptada,
      terms_accepted_at AS terminos_aceptados, hidden_reason AS motivo_si_el_perfil_esta_oculto,
      avatar_url AS foto
    FROM app_user WHERE id = ${id}`);
  if (!account) return null;
  // Someone else's review that this person can no longer see does not say whose it was.
  const author = sql`(SELECT app_user.username FROM review
    JOIN app_user ON app_user.id = review.user_id
    WHERE review.id = r.id AND ${visibleReview(id)})`;

  const photo = account['foto'] ? await photos.read(String(account['foto'])) : null;
  return {
    generado: new Date().toISOString(),
    aclaracion:
      'Los títulos salen de MusicBrainz o de una carga a mano. Si falta uno, abrí su página: solo lo sabe Spotify, que no permite copiarlo. Las fechas están en hora universal (UTC).',
    cuenta: {
      ...account,
      foto: photo && `data:image/webp;base64,${photo.toString('base64')}`,
    },
    sesiones: await list(sql`
      SELECT created_at AS desde, expires_at AS vence, user_agent AS navegador,
        nullif(ip_address, '') AS direccion_ip
      FROM session WHERE user_id = ${id} ORDER BY created_at DESC`),
    resenas: await list(sql`
      SELECT ${KIND} AS tipo, ${TITLE} AS titulo, ${ARTIST} AS artista, r.score::float8 AS puntaje,
        r.body AS texto, r.created_at AS creada, r.updated_at AS modificada,
        r.published_at AS publicada, r.hidden_reason AS motivo_si_esta_oculta,
        ${pageOf(url)} AS pagina
      FROM review r WHERE r.user_id = ${id} AND r.deleted_at IS NULL
      ORDER BY r.created_at DESC, r.id`),
    comentarios: await list(sql`
      SELECT c.body AS texto, ${author} AS resena_de, ${TITLE} AS sobre, c.created_at AS creado,
        c.edited_at AS editado, c.hidden_reason AS motivo_si_esta_oculto
      FROM review_comment c JOIN review r ON r.id = c.review_id
      WHERE c.user_id = ${id} ORDER BY c.created_at DESC, c.id`),
    me_gusta: await list(sql`
      SELECT ${author} AS resena_de, ${TITLE} AS sobre, l.created_at AS fecha
      FROM review_like l JOIN review r ON r.id = l.review_id
      WHERE l.user_id = ${id} ORDER BY l.created_at DESC`),
    siguiendo: await list(sql`
      SELECT u.username AS usuario, f.status = 'pending' AS solicitud_pendiente,
        coalesce(f.accepted_at, f.created_at) AS desde
      FROM user_follow f JOIN app_user u ON u.id = f.followed_id
      WHERE f.follower_id = ${id} ORDER BY u.username`),
    seguidores: await list(sql`
      SELECT u.username AS usuario, f.status = 'pending' AS solicitud_pendiente,
        coalesce(f.accepted_at, f.created_at) AS desde
      FROM user_follow f JOIN app_user u ON u.id = f.follower_id
      WHERE f.followed_id = ${id} ORDER BY u.username`),
    bloqueos: await list(sql`
      SELECT u.username AS usuario, b.created_at AS desde
      FROM user_block b JOIN app_user u ON u.id = b.blocked_id
      WHERE b.blocker_id = ${id} ORDER BY u.username`),
    denuncias_hechas: await list(sql`
      SELECT CASE WHEN review_id IS NOT NULL THEN 'reseña'
          WHEN comment_id IS NOT NULL THEN 'comentario' ELSE 'perfil' END AS sobre,
        reason AS motivo, details AS detalle, created_at AS fecha
      FROM content_report WHERE reporter_id = ${id} ORDER BY created_at DESC`),
    busquedas: await list(sql`
      SELECT query AS texto, filters AS filtros, created_at AS fecha
      FROM search_history WHERE user_id = ${id} ORDER BY created_at DESC`),
    recomendaciones: await list(sql`
      SELECT items AS lista, generated_at AS calculadas FROM recommendation WHERE user_id = ${id}`),
  };
}
