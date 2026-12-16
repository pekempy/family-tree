import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';
import { ensureDataDirs, paths } from '../config.js';

export type Db = BetterSQLite3Database<typeof schema>;
export { schema };

export interface DbHandle {
  db: Db;
  sqlite: Database.Database;
}

const here = path.dirname(fileURLToPath(import.meta.url));

/** Dev (tsx): server/db/migrations. Prod bundle: dist/server/migrations (copied by the build / Dockerfile). */
function migrationsFolder(): string {
  return process.env.MIGRATIONS_DIR ?? path.join(here, 'migrations');
}

/** Opens (and migrates) a database. Pass ':memory:' in tests. */
export function openDatabase(file: string = paths.db()): DbHandle {
  if (file !== ':memory:') ensureDataDirs();
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('synchronous = NORMAL');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: migrationsFolder() });
  return { db, sqlite };
}
