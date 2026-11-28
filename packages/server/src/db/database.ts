import Database from 'better-sqlite3';
import { migrations } from './migrations';

export type Db = Database.Database;

export class DatabaseVersionError extends Error {
  override name = 'DatabaseVersionError';
}

/** Opens (or creates) the database and brings it up to date. Pass ':memory:' for tests. */
export function openDatabase(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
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
    db.transaction(() => {
      db.exec(migrations[index] ?? '');
      db.pragma(`user_version = ${index + 1}`);
    })();
  }
}
