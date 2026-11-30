import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';

// drizzle() returns the DB plus $client (the raw better-sqlite3 handle); the base type alone lacks $client.
export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** server/data/: local runtime state (SQLite DB, cached Ethereal credentials). Gitignored. */
export const DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));
export const DEFAULT_DB_PATH = fileURLToPath(new URL('../../data/app.db', import.meta.url));
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Opens the SQLite DB (":memory:" for tests) with WAL and foreign keys on. */
export function openDb(path: string = process.env.DATABASE_PATH ?? DEFAULT_DB_PATH): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON'); // SQLite has FKs off by default; cascades depend on this.
  return drizzle(sqlite, { schema });
}

export function runMigrations(db: Db): void {
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
