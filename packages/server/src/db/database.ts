import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { isPackaged } from '../config';
import { migrations } from './migrations';

export type Db = Database.Database;

export class DatabaseVersionError extends Error {
  override name = 'DatabaseVersionError';
}

/**
 * Opens an SQLite file. Packaged, the SQLite module is the better_sqlite3.node beside SalesManager.exe; from the
 * repository, better-sqlite3 finds its own.
 */
export function openSqlite(file: string, options: Database.Options = {}): Db {
  return new Database(file, isPackaged() ? { ...options, nativeBinding: join(dirname(process.execPath), 'better_sqlite3.node') } : options);
}

/** Opens (or creates) the database and brings it up to date, unless told not to. Pass ':memory:' for tests. */
export function openDatabase(file: string, options: { migrate?: boolean } = {}): Db {
  const db = openSqlite(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (options.migrate !== false) migrate(db);
  return db;
}

export function schemaVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number;
}

/** Runs every migration not yet applied, each in its own transaction. */
export function migrate(db: Db): void {
  const current = schemaVersion(db);
  if (current > migrations.length) {
    throw new DatabaseVersionError('This database was made by a newer version of Sales Manager. Install that version.');
  }
  for (let index = current; index < migrations.length; index += 1) {
    const migration = migrations[index];
    db.transaction(() => {
      if (typeof migration === 'function') migration(db);
      else db.exec(migration ?? '');
      db.pragma(`user_version = ${index + 1}`);
    })();
  }
}
