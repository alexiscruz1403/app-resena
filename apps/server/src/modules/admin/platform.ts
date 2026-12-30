import type { AdminAccounts, Platform } from '@vynlist/shared';
import { asc, desc, eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { Db } from '../../db/client.js';
import { appUser } from '../../db/schema.js';
import { AppError } from '../../lib/app-error.js';
import { PROVIDERS, type Services } from '../../lib/services.js';
import { cardColumns, toCard } from '../social/service.js';
import { logAction } from './actions.js';
import { failedJobs, readSignals, type Signal } from './signals.js';

/** Everything of Spotify starts like this, and nothing else does. */
const SPOTIFY_KEYS = 'spotify:*';

type Service = Platform['services'][number];

/** What the administrator sees of how the app is running (ADM-8 to ADM-10). */
export class PlatformState {
  readonly #db: Db;
  readonly #redis: Redis;
  readonly #services: Services;

  constructor(db: Db, redis: Redis, services: Services) {
    this.#db = db;
    this.#redis = redis;
    this.#services = services;
  }

  async read(): Promise<Platform> {
    const [signals, failed, cache, providers] = await Promise.all([
      readSignals(this.#db),
      failedJobs(this.#db),
      this.#redis.ping().then(
        () => true,
        () => false,
      ),
      Promise.all(
        PROVIDERS.map(async (service): Promise<Service> => {
          const last = await this.#services.last(service);
          if (!last) return { service, state: 'unknown', at: null, status: null };
          return {
            service,
            state: last.ok ? 'ok' : 'failing',
            at: last.at,
            status: last.ok ? null : last.status,
          };
        }),
      ),
    ]);
    const fromSignal = (service: 'worker' | 'backup', { at, late }: Signal): Service => ({
      service,
      state: at ? (late ? 'failing' : 'ok') : 'unknown',
      at: at?.toISOString() ?? null,
      status: null,
    });
    return {
      services: [
        // Reading the rest already needed it.
        { service: 'database', state: 'ok', at: null, status: null },
        { service: 'cache', state: cache ? 'ok' : 'failing', at: null, status: null },
        fromSignal('worker', signals.worker),
        ...providers,
        fromSignal('backup', signals.backup),
      ],
      failedJobs: failed,
    };
  }

  async accounts(): Promise<AdminAccounts> {
    const rows = await this.#db
      .select({
        ...cardColumns,
        role: appUser.role,
        confirmed: appUser.emailVerified,
        createdAt: appUser.createdAt,
      })
      .from(appUser)
      .orderBy(desc(eq(appUser.role, 'admin')), asc(appUser.createdAt), asc(appUser.id));
    return {
      accounts: rows.map((row) => ({
        ...toCard(row),
        role: row.role,
        confirmed: row.confirmed,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  /** The rest of Redis stays: the limits, and what came from MusicBrainz. */
  async emptySpotify(adminId: string): Promise<number> {
    let deleted = 0;
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.#redis.scan(cursor, 'MATCH', SPOTIFY_KEYS, 'COUNT', 500);
        if (keys.length > 0) deleted += await this.#redis.unlink(...keys);
        cursor = next;
      } while (cursor !== '0');
    } catch {
      throw new AppError(503, 'cache_down', 'Redis no responde. Probá de nuevo en un rato.');
    }
    await this.#db.transaction((tx) => logAction(tx, adminId, 'cache_emptied'));
    return deleted;
  }
}
