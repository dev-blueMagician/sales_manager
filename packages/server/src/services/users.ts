/** Accounts, sign-in lockout (FR-A2, FR-A5). */
import { readPreferences, type Preferences, type Role, type SessionUser, type UserSummary } from '@sm/shared';
import { isoUtc, type Clock } from '../clock';
import type { Db } from '../db/database';
import { ApiError, conflict } from '../errors';
import { hashSecret, verifySecret } from './passwords';

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  pin_hash: string | null;
  must_change_password: 0 | 1;
  active: 0 | 1;
  failed_count: number;
  locked_until: number;
  created_at: string;
  created_by: number | null;
  /** JSON: their language and appearance. */
  preferences: string;
}

export const LOCKOUT = {
  freeTries: 5,
  firstWaitMs: 30_000,
  maxWaitMs: 15 * 60_000,
} as const;

/** How long the account waits after `failures` wrong passwords in a row: none for the first 4, then 30 s, doubling. */
export function waitAfterFailures(failures: number): number {
  if (failures < LOCKOUT.freeTries) return 0;
  return Math.min(LOCKOUT.firstWaitMs * 2 ** (failures - LOCKOUT.freeTries), LOCKOUT.maxWaitMs);
}

export function getUser(db: Db, id: number): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

export function findUserByUsername(db: Db, username: string): UserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim()) as UserRow | undefined;
}

export function countUsers(db: Db): number {
  return (db.prepare('SELECT count(*) AS n FROM users').get() as { n: number }).n;
}

export function countActiveAdmins(db: Db): number {
  return (db.prepare("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1").get() as { n: number }).n;
}

export function toSessionUser(row: UserRow): SessionUser {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role, preferences: preferencesOf(row) };
}

function preferencesOf(row: UserRow): Preferences | null {
  let stored: unknown;
  try {
    stored = JSON.parse(row.preferences ?? '{}');
  } catch {
    return null;
  }
  return typeof stored === 'object' && stored !== null && Object.keys(stored).length > 0 ? readPreferences(stored) : null;
}

/** Saves a user's language and appearance. */
export function setPreferences(db: Db, userId: number, preferences: Preferences): void {
  db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(JSON.stringify(preferences), userId);
}

export function toUserSummary(row: UserRow): UserSummary {
  return {
    ...toSessionUser(row),
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
    hasPin: row.pin_hash !== null,
    createdAt: row.created_at,
  };
}

export function listUsers(db: Db): UserSummary[] {
  const rows = db.prepare('SELECT * FROM users ORDER BY active DESC, role, username').all() as UserRow[];
  return rows.map(toUserSummary);
}

/** Inserts an account whose password is already hashed. Call inside the caller's transaction if there is one. */
export function insertUser(
  db: Db,
  clock: Clock,
  input: { username: string; displayName: string; role: Role; passwordHash: string; mustChangePassword: boolean },
  createdBy: number | null,
): number {
  if (findUserByUsername(db, input.username)) throw conflict('That username is already taken.');
  const result = db
    .prepare(
      `INSERT INTO users (username, display_name, role, password_hash, must_change_password, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(input.username, input.displayName, input.role, input.passwordHash, input.mustChangePassword ? 1 : 0, isoUtc(clock.now()), createdBy);
  return Number(result.lastInsertRowid);
}

/** Refuses with 429 while the account is waiting after too many wrong passwords. */
export function assertNotLockedOut(user: UserRow, now: number): void {
  if (user.locked_until > now) {
    const seconds = Math.ceil((user.locked_until - now) / 1000);
    throw new ApiError(429, 'TOO_MANY_ATTEMPTS', `Too many wrong passwords. Try again in ${seconds} seconds.`, {
      retryAfterSeconds: seconds,
    });
  }
}

/** Checks a password, counting wrong ones towards the lockout (the count survives a restart). */
export async function checkPassword(db: Db, clock: Clock, user: UserRow, password: string): Promise<boolean> {
  assertNotLockedOut(user, clock.now());
  const ok = await verifySecret(password, user.password_hash);
  const now = clock.now();
  if (ok) {
    db.prepare('UPDATE users SET failed_count = 0, locked_until = 0 WHERE id = ?').run(user.id);
  } else {
    const failures = user.failed_count + 1;
    const wait = waitAfterFailures(failures);
    db.prepare('UPDATE users SET failed_count = ?, locked_until = ? WHERE id = ?').run(failures, wait ? now + wait : 0, user.id);
  }
  return ok;
}

export async function setPassword(db: Db, userId: number, password: string, mustChange: boolean): Promise<void> {
  const hash = await hashSecret(password);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = ?, failed_count = 0, locked_until = 0 WHERE id = ?').run(
    hash,
    mustChange ? 1 : 0,
    userId,
  );
}

export async function setPin(db: Db, userId: number, pin: string): Promise<void> {
  db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(await hashSecret(pin), userId);
}

export function passwordIsUsername(user: { username: string }, password: string): boolean {
  return password.trim().toLowerCase() === user.username.trim().toLowerCase();
}
