/** Small helpers shared by the master-data services. */
import { isoUtc, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict } from '../errors';
import type { Actor } from './audit';

/** The created_at, created_by and created_device values of a new row (FR-A9). */
export function made(clock: Clock, actor: Actor): [string, number | null, number | null] {
  return [isoUtc(clock.now()), actor.userId, actor.deviceId];
}

function sqliteCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
}

export const isUniqueError = (error: unknown) => sqliteCode(error) === 'SQLITE_CONSTRAINT_UNIQUE' || sqliteCode(error) === 'SQLITE_CONSTRAINT_PRIMARYKEY';
export const isForeignKeyError = (error: unknown) => sqliteCode(error) === 'SQLITE_CONSTRAINT_FOREIGNKEY';

/** Runs `write`, turning a duplicate into a 409 with `message`. */
export function unique<T>(message: string, write: () => T): T {
  try {
    return write();
  } catch (error) {
    if (isUniqueError(error)) throw conflict(message);
    throw error;
  }
}

/**
 * Deletes with `remove` if nothing refers to the record; otherwise refuses with `message`, because records that have
 * been used are deactivated, not deleted (FR-B4). The foreign keys decide what counts as used, so later phases that
 * add references need no change here.
 */
export function removeUnused(db: Db, message: string, remove: () => void): void {
  try {
    db.transaction(remove)();
  } catch (error) {
    if (isForeignKeyError(error)) throw conflict(message);
    throw error;
  }
}

/** True if the row could be deleted now, without deleting it. */
export function isUnused(db: Db, remove: () => void): boolean {
  const savepoint = db.transaction(() => {
    remove();
    throw new RollBack();
  });
  try {
    savepoint();
  } catch (error) {
    if (error instanceof RollBack) return true;
    if (isForeignKeyError(error)) return false;
    throw error;
  }
  return true;
}

class RollBack extends Error {}

/** Saves a new order: each id gets its place in `ids`. Ids not in `table` are ignored. */
export function reorder(db: Db, table: string, ids: readonly number[], where = '1 = 1', params: unknown[] = []): void {
  const update = db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ? AND ${where}`);
  db.transaction(() => ids.forEach((id, index) => update.run(index + 1, id, ...params)))();
}

/** The next place at the end of a list. */
export function nextSortOrder(db: Db, table: string, where = '1 = 1', params: unknown[] = []): number {
  const row = db.prepare(`SELECT ifnull(max(sort_order), 0) + 1 AS next FROM ${table} WHERE ${where}`).get(...params) as { next: number };
  return row.next;
}

export const bool = (value: number) => value === 1;
export const flag = (value: boolean) => (value ? 1 : 0);

export function parseTags(text: string): string[] {
  try {
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : [];
  } catch {
    return [];
  }
}

/** Escapes % and _ for LIKE ... ESCAPE '\'. */
export function likeText(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** The next document number in a series, such as P-2026-000123 (one series per prefix and year). */
export function nextNumber(db: Db, prefix: string, date: string): string {
  const year = Number(date.slice(0, 4));
  const row = db
    .prepare(
      `INSERT INTO doc_counters (prefix, year, last) VALUES (?, ?, 1)
       ON CONFLICT (prefix, year) DO UPDATE SET last = last + 1 RETURNING last`,
    )
    .get(prefix, year) as { last: number };
  return `${prefix}-${year}-${String(row.last).padStart(6, '0')}`;
}

/** A date some days after another, both YYYY-MM-DD. */
export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
