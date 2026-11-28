/**
 * Devices and seats (FR-L4). Every browser has a device cookie. The main PC's own browsers are registered
 * automatically and together use one seat; any other device is registered by an Admin, and one seat is always kept for
 * the main PC.
 */
import type { DeviceSummary, DevicesResponse } from '@sm/shared';
import { isoUtc, type Clock } from '../clock';
import type { Db } from '../db/database';
import { ApiError } from '../errors';

export interface DeviceRow {
  id: number;
  token_hash: string | null;
  name: string;
  is_main: 0 | 1;
  registered_at: string;
  registered_by: number | null;
  last_seen_at: string | null;
  removed_at: string | null;
  removed_by: number | null;
}

const SEEN_EVERY_MS = 60_000;

export function findDevice(db: Db, tokenHash: string): DeviceRow | undefined {
  return db.prepare('SELECT * FROM devices WHERE token_hash = ? AND removed_at IS NULL').get(tokenHash) as DeviceRow | undefined;
}

export function getDevice(db: Db, id: number): DeviceRow | undefined {
  return db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow | undefined;
}

function counts(db: Db): { main: number; others: number } {
  const row = db
    .prepare(
      `SELECT coalesce(sum(is_main), 0) AS main, coalesce(sum(1 - is_main), 0) AS others
       FROM devices WHERE removed_at IS NULL`,
    )
    .get() as { main: number; others: number };
  return row;
}

/** Seats in use: one for the main PC, however many of its browsers are registered, plus one per other device. */
export function seatsUsed(db: Db): number {
  const { main, others } = counts(db);
  return (main > 0 ? 1 : 0) + others;
}

/** Registers a browser on the main PC itself. Always allowed: the main PC's seat is kept for it. */
export function registerMainDevice(db: Db, clock: Clock, tokenHash: string): DeviceRow {
  const result = db
    .prepare('INSERT INTO devices (token_hash, name, is_main, registered_at) VALUES (?, ?, 1, ?)')
    .run(tokenHash, 'Main PC', isoUtc(clock.now()));
  return getDevice(db, Number(result.lastInsertRowid)) as DeviceRow;
}

/** Registers another device, if a seat is free. */
export function registerDevice(db: Db, clock: Clock, tokenHash: string, name: string, userId: number, seats: number): DeviceRow {
  if (findDevice(db, tokenHash)) throw new ApiError(409, 'CONFLICT', 'This device is already registered.');
  const { others } = counts(db);
  if (others >= seats - 1) {
    throw new ApiError(409, 'SEATS_FULL', `All ${seats} seats of the licence are in use. Remove a device in Settings, or ask the vendor for more seats.`);
  }
  const result = db
    .prepare('INSERT INTO devices (token_hash, name, is_main, registered_at, registered_by) VALUES (?, ?, 0, ?, ?)')
    .run(tokenHash, name, isoUtc(clock.now()), userId);
  return getDevice(db, Number(result.lastInsertRowid)) as DeviceRow;
}

export function renameDevice(db: Db, id: number, name: string): void {
  db.prepare('UPDATE devices SET name = ? WHERE id = ? AND removed_at IS NULL').run(name, id);
}

/** Removes a device and frees its seat. Its cookie no longer counts, so that browser must be registered again. */
export function removeDevice(db: Db, clock: Clock, id: number, userId: number): void {
  db.prepare('UPDATE devices SET removed_at = ?, removed_by = ?, token_hash = NULL WHERE id = ? AND removed_at IS NULL').run(
    isoUtc(clock.now()),
    userId,
    id,
  );
}

/** Records when a device was last seen, at most once a minute. */
export function touchDevice(db: Db, clock: Clock, device: DeviceRow): void {
  const now = clock.now();
  if (device.last_seen_at && now - Date.parse(device.last_seen_at) < SEEN_EVERY_MS) return;
  db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(isoUtc(now), device.id);
}

export function listDevices(db: Db, seats: number, currentId: number | null): Omit<DevicesResponse, 'addresses'> {
  const rows = db.prepare('SELECT * FROM devices WHERE removed_at IS NULL ORDER BY is_main DESC, registered_at').all() as DeviceRow[];
  const devices: DeviceSummary[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    isMain: row.is_main === 1,
    registeredAt: row.registered_at,
    lastSeenAt: row.last_seen_at,
    isCurrent: row.id === currentId,
  }));
  return { seats, used: seatsUsed(db), devices };
}
