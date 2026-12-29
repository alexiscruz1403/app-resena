import { eq, or, type SQL } from 'drizzle-orm';
import { appUser } from '../../db/schema.js';

/**
 * Who sees the whole profile and the reviews of `app_user` (SPEC 10.2). Every query with content
 * of another person uses this one. Followers, blocks and hidden profiles are added here in stage 4.
 */
export const canSee = (viewerId: string): SQL =>
  or(eq(appUser.id, viewerId), eq(appUser.isPublic, true))!;
