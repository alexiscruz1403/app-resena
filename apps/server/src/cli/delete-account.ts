import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import { createDb } from '../db/client.js';
import { appUser } from '../db/schema.js';
import { loadEnv } from '../env.js';
import { Accounts } from '../modules/auth/accounts.js';
import { AccountDeletion } from '../modules/auth/deletion.js';
import { Photos } from '../modules/profiles/photos.js';

/*
 * Deletes an account, also the one of the administrator:
 *   docker compose exec api node dist/cli/delete-account.js @someone
 * After restoring a backup, deletes again the ones that were deleted since then:
 *   docker compose exec api node dist/cli/delete-account.js --repeat
 */
const target = process.argv[2] ?? '';
const username = /^@([a-z0-9_]{3,20})$/.exec(target)?.[1];
if (!username && target !== '--repeat') {
  console.error('Usage: delete-account.js @username | --repeat');
  process.exit(2);
}

const env = loadEnv();
const { pool, db } = createDb(env.DATABASE_URL, 1);
try {
  const deletion = new AccountDeletion({
    db,
    accounts: new Accounts(db, env.MAX_GUESTS),
    photos: new Photos(env.FILES_DIR),
    filesDir: env.FILES_DIR,
    log: pino({ level: env.LOG_LEVEL }),
  });
  if (username) {
    const [user] = await db
      .select({ id: appUser.id })
      .from(appUser)
      .where(eq(appUser.username, username));
    if (user && (await deletion.remove(user.id))) {
      console.log(`Deleted @${username}.`);
    } else {
      console.error(`There is no @${username}.`);
      process.exitCode = 1;
    }
  } else {
    console.log(`Accounts deleted again: ${await deletion.repeat()}`);
  }
} finally {
  await pool.end();
}
