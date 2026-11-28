/**
 * Sign-in sessions (FR-A5, FR-A6). The browser holds a random token in an HTTP-only cookie; the database holds only
 * its SHA-256 hash. A session is tied to the device cookie it was made with, ends after 12 hours, and locks after the
 * idle time.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/database';

export const SESSION_MAX_MS = 12 * 60 * 60 * 1000;

export interface SessionRow {
  id: string;
  user_id: number;
  device_id: number | null;
  device_token_hash: string;
  created_at: number;
  last_active_at: number;
  expires_at: number;
  locked: 0 | 1;
  ended_at: number | null;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(db: Db, now: number, userId: number, deviceId: number | null, deviceTokenHash: string): string {
  const token = newToken();
  db.prepare(
    `INSERT INTO sessions (id, user_id, device_id, device_token_hash, created_at, last_active_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(hashToken(token), userId, deviceId, deviceTokenHash, now, now, now + SESSION_MAX_MS);
  return token;
}

/** The open session for a cookie token, if it hasn't ended or expired. */
export function findSession(db: Db, token: string, now: number): SessionRow | undefined {
  return db
    .prepare('SELECT * FROM sessions WHERE id = ? AND ended_at IS NULL AND expires_at > ?')
    .get(hashToken(token), now) as SessionRow | undefined;
}

export function endSession(db: Db, sessionId: string, now: number): void {
  db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(now, sessionId);
}

/** Ends a user's open sessions, except `keep`; returns the ids ended. */
export function endUserSessions(db: Db, userId: number, now: number, keep?: string): string[] {
  const ids = (
    db.prepare('SELECT id FROM sessions WHERE user_id = ? AND ended_at IS NULL AND id IS NOT ?').all(userId, keep ?? null) as {
      id: string;
    }[]
  ).map((row) => row.id);
  for (const id of ids) endSession(db, id, now);
  return ids;
}

export function endDeviceSessions(db: Db, deviceId: number, now: number): string[] {
  const ids = (db.prepare('SELECT id FROM sessions WHERE device_id = ? AND ended_at IS NULL').all(deviceId) as { id: string }[]).map(
    (row) => row.id,
  );
  for (const id of ids) endSession(db, id, now);
  return ids;
}

export function touchSession(db: Db, sessionId: string, now: number): void {
  db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ? AND locked = 0').run(now, sessionId);
}

export function lockSession(db: Db, sessionId: string): void {
  db.prepare('UPDATE sessions SET locked = 1 WHERE id = ?').run(sessionId);
}

export function unlockSession(db: Db, sessionId: string, now: number): void {
  db.prepare('UPDATE sessions SET locked = 0, last_active_at = ? WHERE id = ?').run(now, sessionId);
}

export function attachSessionToDevice(db: Db, sessionId: string, deviceId: number): void {
  db.prepare('UPDATE sessions SET device_id = ? WHERE id = ?').run(deviceId, sessionId);
}
