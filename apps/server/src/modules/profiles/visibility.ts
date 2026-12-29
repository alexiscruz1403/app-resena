import { type SQL, sql } from 'drizzle-orm';

/*
 * Who sees what (SPEC 10.2). Every query with something of another person uses one of these, so
 * no route has its own rule. They work on the `app_user` of the query.
 */

const person = sql`app_user.id`;

/** Neither of the two blocked the other. For comments, likes and totals. */
export const notBlocked = (viewerId: string, who: SQL = person): SQL => sql`NOT EXISTS (
  SELECT 1 FROM user_block b
  WHERE (b.blocker_id = ${viewerId}::uuid AND b.blocked_id = ${who})
     OR (b.blocker_id = ${who} AND b.blocked_id = ${viewerId}::uuid)
)`;

/** The person can be found, also with a private profile. For lists, search and requests. */
export const canFind = (viewerId: string): SQL => sql`(
  app_user.email_verified AND (
    ${person} = ${viewerId}::uuid
    OR (app_user.hidden_reason IS NULL AND ${notBlocked(viewerId)})
  )
)`;

/** The whole profile and the reviews. */
export const canSee = (viewerId: string): SQL => sql`(
  app_user.email_verified AND (
    ${person} = ${viewerId}::uuid
    OR (
      app_user.hidden_reason IS NULL
      AND (app_user.is_public OR EXISTS (
        SELECT 1 FROM user_follow f
        WHERE f.follower_id = ${viewerId}::uuid AND f.followed_id = ${person}
          AND f.status = 'accepted'
      ))
      AND ${notBlocked(viewerId)}
    )
  )
)`;
