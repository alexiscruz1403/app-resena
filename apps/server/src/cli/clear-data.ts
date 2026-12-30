import { Redis } from 'ioredis';
import { pino } from 'pino';
import { createDb } from '../db/client.js';
import { loadEnv } from '../env.js';
import { Accounts } from '../modules/auth/accounts.js';
import { Clearing, type Rows } from '../modules/auth/clearing.js';
import { AccountDeletion } from '../modules/auth/deletion.js';
import { Photos } from '../modules/profiles/photos.js';

/*
 * Removes the test data, of everyone or of one person. Without --yes it only says what it would do:
 *   docker compose exec api node dist/cli/clear-data.js --all --yes
 *   docker compose exec api node dist/cli/clear-data.js someone@example.com --yes
 * The account of the administrator always stays: only what they did is removed.
 */
const args = process.argv.slice(2);
const confirmed = args.includes('--yes');
const [target = '', ...extra] = args.filter((arg) => arg !== '--yes');
const all = target === '--all';
if (extra.length > 0 || (!all && !/^[^\s@-][^\s@]*@[^\s@]+$/.test(target))) {
  console.error('Usage: clear-data.js --all | <email> [--yes]');
  process.exit(2);
}

const env = loadEnv();
const { pool, db } = createDb(env.DATABASE_URL, 1);

/** Only a cache. What it remembers of the old catalog would leave the new one incomplete. */
async function clearCache(): Promise<void> {
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 2_000 });
  // The command fails too, and that is what is reported.
  redis.on('error', () => {});
  try {
    await redis.flushdb();
  } catch {
    console.error('The data is gone, but Redis did not answer: run this again to empty it.');
    process.exitCode = 1;
  } finally {
    redis.disconnect();
  }
}

function show(title: string, rows: Rows): void {
  const { hostname, pathname } = new URL(env.DATABASE_URL);
  console.log(`Database: ${pathname.slice(1)} on ${hostname}`);
  console.log(title);
  const entries = Object.entries(rows);
  for (const [table, n] of entries) console.log(`  ${table}: ${n}`);
  if (entries.length === 0) console.log('  nothing');
}

try {
  const accounts = new Accounts(db, env.MAX_GUESTS);
  const deletion = new AccountDeletion({
    db,
    accounts,
    photos: new Photos(env.FILES_DIR),
    filesDir: env.FILES_DIR,
    log: pino({ level: env.LOG_LEVEL }),
  });
  const clearing = new Clearing(db, accounts, deletion);
  const user = all ? undefined : await clearing.find(target);
  if (!all && !user) {
    console.error('There is no account with that email.');
    process.exitCode = 1;
  } else {
    if (user) {
      const keeps = user.role === 'admin' ? 'the account stays' : 'with the account';
      show(`Activity of @${user.username}, ${keeps}:`, await clearing.countPerson(user.id));
    } else {
      show('Everything but the administrator:', await clearing.countEverything());
    }
    if (!confirmed) {
      console.log('Nothing was deleted. Add --yes to delete it. It can not be undone.');
    } else {
      if (user) await clearing.person(user);
      else await clearing.everything();
      if (all) await clearCache();
      console.log('Deleted.');
    }
  }
} finally {
  await pool.end();
}
