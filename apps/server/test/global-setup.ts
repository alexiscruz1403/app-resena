import { runMigrations } from '../src/db/migrate.js';
import { databaseUrl } from './helpers.js';

export default async function setup(): Promise<void> {
  await runMigrations(databaseUrl);
}
