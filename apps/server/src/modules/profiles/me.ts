import { type Me, TERMS_VERSION } from '@vinlist/shared';
import type { appUser } from '../../db/schema.js';

export const photoUrl = (name: string | null | undefined) => (name ? `/api/photos/${name}` : null);

export type Row = Pick<
  typeof appUser.$inferSelect,
  'username' | 'name' | 'email' | 'isPublic' | 'role' | 'termsVersion'
> & { bio?: string | null; image?: string | null };

/** What a person knows about their own account. */
export const toMe = (user: Row): Me => ({
  username: user.username,
  name: user.name,
  bio: user.bio ?? null,
  photo: photoUrl(user.image),
  email: user.email,
  isPublic: user.isPublic,
  role: user.role,
  termsAccepted: user.termsVersion === TERMS_VERSION,
});
