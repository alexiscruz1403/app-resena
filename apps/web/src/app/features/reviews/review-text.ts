import type { OwnRelease, Review, Track } from '@vinlist/shared';
import { KIND_NAME, pluralize } from '../../shared/text';

/** Without a title of ours, it is missing while Spotify does not answer. */
export const titleOf = ({ kind, resource }: Review): string =>
  resource.title ??
  { recording: 'Canción sin título', release: 'Disco sin título', artist: 'Artista sin nombre' }[
    kind
  ];

/** The same song has other numbers in other records. */
export const placeOf = ({ disc, position }: Pick<Track, 'disc' | 'position'>) =>
  `${disc}-${position}`;

/** How much of a record the person rated. */
export function ownProgress({ rated, total }: Pick<OwnRelease, 'rated' | 'total'>): string {
  const songs = pluralize(total, 'canción', 'canciones');
  if (!rated) return 'Sin puntuar';
  return rated === total ? songs : `${rated} de ${songs}, parcial`;
}

/** Where it is rated. */
export function linkOf({ kind, resource }: Review): {
  path: string[];
  query: Record<string, string>;
} {
  if (kind === 'artist') return { path: ['/artist', resource.id], query: {} };
  const path = resource.release ? ['/release', resource.release.id] : ['/search'];
  return { path, query: kind === 'recording' ? { song: resource.id } : {} };
}

/** What was reviewed. Undefined when it is not known. */
export function kindOf({ kind, resource }: Review): string | undefined {
  if (kind === 'recording') return 'Canción';
  if (kind === 'artist') return 'Artista';
  return resource.release?.kind ? KIND_NAME[resource.release.kind] : undefined;
}

/** A record without all its scores is still a partial one. */
export function progressOf({ tracks }: Review): string {
  if (!tracks || tracks.rated === tracks.total) return '';
  const songs = pluralize(tracks.total, 'canción', 'canciones');
  return `Puntuó ${tracks.rated} de ${songs}${tracks.rated ? ', puntaje parcial' : ''}`;
}
