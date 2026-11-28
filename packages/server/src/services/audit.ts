/** The audit log (FR-A8): who did what, when, and on which device. It never holds passwords, PINs or keys. */
import type { AuditEntry, AuditQuery } from '@sm/shared';
import { endOfLocalDate, isoUtc, startOfLocalDate, type Clock } from '../clock';
import type { Db } from '../db/database';

export interface Actor {
  userId: number | null;
  deviceId: number | null;
}

export const NO_ACTOR: Actor = { userId: null, deviceId: null };

export function writeAudit(
  db: Db,
  clock: Clock,
  actor: Actor,
  action: string,
  options: { entity?: string; entityId?: string | number; details?: Record<string, unknown> } = {},
): void {
  db.prepare(
    `INSERT INTO audit_log (at, user_id, device_id, action, entity, entity_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    isoUtc(clock.now()),
    actor.userId,
    actor.deviceId,
    action,
    options.entity ?? null,
    options.entityId === undefined ? null : String(options.entityId),
    JSON.stringify(options.details ?? {}),
  );
}

interface AuditRow {
  id: number;
  at: string;
  user_id: number | null;
  username: string | null;
  device_name: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  details: string;
}

export function listAudit(db: Db, query: AuditQuery): { total: number; entries: AuditEntry[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.from) {
    where.push('a.at >= ?');
    params.push(startOfLocalDate(query.from));
  }
  if (query.to) {
    where.push('a.at < ?');
    params.push(endOfLocalDate(query.to));
  }
  if (query.action) {
    where.push("a.action LIKE ? ESCAPE '\\'");
    params.push(`${escapeLike(query.action)}%`);
  }
  if (query.userId) {
    where.push('a.user_id = ?');
    params.push(query.userId);
  }
  if (query.text) {
    where.push("(a.details LIKE ? ESCAPE '\\' OR a.entity_id LIKE ? ESCAPE '\\' OR a.action LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(query.text)}%`;
    params.push(like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM audit_log a ${clause}`).get(...params) as { n: number }).n;
  const rows = db
    .prepare(
      `SELECT a.id, a.at, a.user_id, u.username, d.name AS device_name, a.action, a.entity, a.entity_id, a.details
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN devices d ON d.id = a.device_id
       ${clause}
       ORDER BY a.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as AuditRow[];
  return {
    total,
    entries: rows.map((row) => ({
      id: row.id,
      at: row.at,
      userId: row.user_id,
      username: row.username,
      deviceName: row.device_name,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      details: JSON.parse(row.details) as Record<string, unknown>,
    })),
  };
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}
