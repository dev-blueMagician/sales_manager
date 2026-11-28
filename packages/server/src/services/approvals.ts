/**
 * Approvals (FR-A4). A User who needs one gets it either from the Admin's PIN typed on the User's screen, or by asking:
 * the request appears on the Admin's PC, and the Admin approves or declines it. An approval is for one thing (a
 * discount up to a size, a void of one sale, ...), is used once, and expires after an hour.
 */
import type { ApprovalKind, ApprovalRequest, approvalRequestSchema } from '@sm/shared';
import type { z } from 'zod';
import { isoUtc, type Clock } from '../clock';
import type { Db } from '../db/database';
import { ApiError, conflict, notFound } from '../errors';
import type { Actor } from './audit';
import { verifySecret } from './passwords';

const VALID_FOR_MS = 60 * 60 * 1000;
const PIN_TRIES = 5;
const PIN_WINDOW_MS = 10 * 60 * 1000;

/** Wrong PINs per database and User, so a PIN can't be guessed by trying them all. */
const pinFailuresByDb = new WeakMap<Db, Map<number, number[]>>();

type RequestInput = z.infer<typeof approvalRequestSchema>;

function insert(db: Db, clock: Clock, actor: Actor, input: RequestInput, status: 'pending' | 'approved', decidedBy: number | null): number {
  const now = isoUtc(clock.now());
  return Number(
    db
      .prepare(
        `INSERT INTO approvals (kind, subject_id, value, summary, status, via, requested_by, requested_device, decided_by, decided_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.kind, input.subjectId, input.value, input.summary, status, status === 'approved' ? 'pin' : 'request', actor.userId, actor.deviceId, decidedBy, decidedBy ? now : null, now)
      .lastInsertRowid,
  );
}

/** "Admin is here": the Admin types their PIN on the User's screen. Returns the approval and the Admin. */
export async function approveByPin(db: Db, clock: Clock, actor: Actor, input: RequestInput & { pin: string }): Promise<{ id: number; adminId: number }> {
  const now = clock.now();
  const pinFailures = pinFailuresByDb.get(db) ?? new Map<number, number[]>();
  pinFailuresByDb.set(db, pinFailures);
  const recent = (pinFailures.get(actor.userId!) ?? []).filter((at) => now - at < PIN_WINDOW_MS);
  if (recent.length >= PIN_TRIES) throw new ApiError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong PINs. Ask the Admin from their PC instead, or wait a few minutes.');
  const admins = db.prepare("SELECT id, pin_hash FROM users WHERE role = 'admin' AND active = 1 AND pin_hash IS NOT NULL").all() as Array<{ id: number; pin_hash: string }>;
  for (const admin of admins) {
    if (await verifySecret(input.pin, admin.pin_hash)) {
      pinFailures.delete(actor.userId!);
      return { id: insert(db, clock, actor, input, 'approved', admin.id), adminId: admin.id };
    }
  }
  pinFailures.set(actor.userId!, [...recent, now]);
  throw new ApiError(401, 'WRONG_PIN', admins.length ? 'That PIN is wrong.' : 'No Admin has set a PIN yet. Ask the Admin from their PC instead.', { fields: { pin: 'Wrong PIN' } });
}

/** "Ask the Admin": a request the Admin sees at once on their PC. */
export function requestApproval(db: Db, clock: Clock, actor: Actor, input: RequestInput): number {
  return insert(db, clock, actor, input, 'pending', null);
}

export function decideApproval(db: Db, clock: Clock, actor: Actor, id: number, approve: boolean, note: string | null): { requestedBy: number } {
  const row = db.prepare('SELECT status, requested_by FROM approvals WHERE id = ?').get(id) as { status: string; requested_by: number } | undefined;
  if (!row) throw notFound('That request');
  if (row.status !== 'pending') throw conflict('This request has already been answered.');
  db.prepare('UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?').run(approve ? 'approved' : 'declined', actor.userId, isoUtc(clock.now()), note, id);
  return { requestedBy: row.requested_by };
}

const SELECT = `
  SELECT a.*, r.display_name AS requested_name, d.name AS device_name, x.display_name AS decided_name
  FROM approvals a JOIN users r ON r.id = a.requested_by LEFT JOIN devices d ON d.id = a.requested_device LEFT JOIN users x ON x.id = a.decided_by`;

function toRequest(row: {
  id: number;
  kind: ApprovalKind;
  subject_id: number | null;
  value: number;
  summary: string;
  status: ApprovalRequest['status'];
  requested_name: string;
  device_name: string | null;
  created_at: string;
  decided_name: string | null;
  note: string | null;
}): ApprovalRequest {
  return {
    id: row.id,
    kind: row.kind,
    subjectId: row.subject_id,
    value: row.value,
    summary: row.summary,
    status: row.status,
    requestedBy: row.requested_name,
    deviceName: row.device_name,
    createdAt: row.created_at,
    decidedBy: row.decided_name,
    note: row.note,
  };
}

/** Requests still waiting, from the last hour. */
export function pendingApprovals(db: Db, clock: Clock): ApprovalRequest[] {
  const since = isoUtc(clock.now() - VALID_FOR_MS);
  return (db.prepare(`${SELECT} WHERE a.status = 'pending' AND a.created_at >= ? ORDER BY a.id`).all(since) as Parameters<typeof toRequest>[0][]).map(toRequest);
}

export function getApproval(db: Db, id: number, userId: number, admin: boolean): ApprovalRequest {
  const row = db.prepare(`${SELECT} WHERE a.id = ?`).get(id) as (Parameters<typeof toRequest>[0] & { requested_by: number }) | undefined;
  if (!row || (!admin && row.requested_by !== userId)) throw notFound('That request');
  return toRequest(row);
}

/** Thrown when an action needs the Admin; the browser offers the PIN or a request (FR-A4). */
export function approvalRequired(kind: ApprovalKind, value: number, message: string, subjectId: number | null = null): ApiError {
  return new ApiError(403, 'APPROVAL_REQUIRED', message, { kind, value, subjectId });
}

/**
 * Uses one of the approvals given with a request, if it covers what is needed: the right kind and subject, a value
 * at least as large, for this User, unused and less than an hour old. Throws APPROVAL_REQUIRED otherwise.
 */
export function useApproval(
  db: Db,
  clock: Clock,
  ids: readonly number[],
  userId: number,
  need: { kind: ApprovalKind; value: number; subjectId?: number | null; message: string },
): number {
  const since = isoUtc(clock.now() - VALID_FOR_MS);
  for (const id of ids) {
    const row = db
      .prepare("SELECT kind, subject_id, value FROM approvals WHERE id = ? AND status = 'approved' AND used_at IS NULL AND requested_by = ? AND created_at >= ?")
      .get(id, userId, since) as { kind: ApprovalKind; subject_id: number | null; value: number } | undefined;
    if (!row || row.kind !== need.kind || row.value < need.value) continue;
    if (need.subjectId !== undefined && row.subject_id !== need.subjectId) continue;
    db.prepare('UPDATE approvals SET used_at = ? WHERE id = ?').run(isoUtc(clock.now()), id);
    return id;
  }
  throw approvalRequired(need.kind, need.value, need.message, need.subjectId ?? null);
}
