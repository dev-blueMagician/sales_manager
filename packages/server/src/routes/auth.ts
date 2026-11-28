/** Sign in and out, the lock screen and the vendor password reset (FR-A5, FR-A6, FR-A7). */
import { Router, type Request, type Response } from 'express';
import { checkResetCode, newResetRequest } from '@sm/licence';
import { groupCode, signInSchema, unlockSchema, vendorResetSchema } from '@sm/shared';
import { ApiError, invalid, parseInput } from '../errors';
import { actorOf, cookieOptions, guard, SESSION_COOKIE } from '../http/context';
import type { AppDeps } from '../http/deps';
import { NO_ACTOR, writeAudit } from '../services/audit';
import { verifyAgainstDummy } from '../services/passwords';
import { createSession, endSession, endUserSessions, touchSession, unlockSession, lockSession } from '../services/sessions';
import { checkPassword, findUserByUsername, passwordIsUsername, setPassword } from '../services/users';

const RESET_REQUEST_VALID_MS = 7 * 24 * 60 * 60 * 1000;

const invalidCredentials = () => new ApiError(401, 'INVALID_CREDENTIALS', 'The username or password is wrong.');

export function authRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const publicKey = deps.licence.publicKey;
  const router = Router();

  router.post('/auth/sign-in', async (req: Request, res: Response) => {
    const { username, password } = parseInput(signInSchema, req.body);
    const user = findUserByUsername(db, username);
    if (!user || user.active !== 1) {
      await verifyAgainstDummy(password);
      writeAudit(db, clock, actorOf(req), 'auth.sign_in_failed', { details: { username } });
      throw invalidCredentials();
    }
    if (!(await checkPassword(db, clock, user, password))) {
      writeAudit(db, clock, { ...actorOf(req), userId: user.id }, 'auth.sign_in_failed', { details: { username: user.username } });
      throw invalidCredentials();
    }
    const device = req.ctx.device;
    if (!device && user.role !== 'admin') {
      throw new ApiError(403, 'DEVICE_NOT_REGISTERED', 'This device is not registered. Ask the Admin to sign in here once and register it.');
    }
    const token = createSession(db, clock.now(), user.id, device?.id ?? null, req.ctx.deviceTokenHash);
    res.cookie(SESSION_COOKIE, token, cookieOptions(req));
    writeAudit(db, clock, { userId: user.id, deviceId: device?.id ?? null }, 'auth.signed_in');
    res.json({ ok: true });
  });

  router.post('/auth/sign-out', (req, res) => {
    const { session } = req.ctx;
    if (session) {
      endSession(db, session.id, clock.now());
      events.endSessions([session.id], 'signed_out');
      writeAudit(db, clock, actorOf(req), 'auth.signed_out');
    }
    res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    res.json({ ok: true });
  });

  router.post('/auth/activity', guard(undefined, { allowUnregistered: true, allowPasswordChange: true }), (req, res) => {
    touchSession(db, req.ctx.session!.id, clock.now());
    res.json({ ok: true });
  });

  router.post('/auth/lock', guard(undefined, { allowLocked: true, allowUnregistered: true, allowPasswordChange: true }), (req, res) => {
    const session = req.ctx.session!;
    if (session.locked === 0) {
      lockSession(db, session.id);
      writeAudit(db, clock, actorOf(req), 'auth.locked');
    }
    res.json({ ok: true });
  });

  router.post('/auth/unlock', guard(undefined, { allowLocked: true, allowUnregistered: true, allowPasswordChange: true }), async (req, res) => {
    const { password } = parseInput(unlockSchema, req.body);
    const user = req.ctx.user!;
    if (!(await checkPassword(db, clock, user, password))) {
      writeAudit(db, clock, actorOf(req), 'auth.unlock_failed');
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'The password is wrong.');
    }
    unlockSession(db, req.ctx.session!.id, clock.now());
    writeAudit(db, clock, actorOf(req), 'auth.unlocked');
    res.json({ ok: true });
  });

  router.post('/auth/reset-request', (req, res) => {
    const machineCode = deps.licence.info.machineCode;
    if (!machineCode) throw invalid("Windows didn't report this PC's machine ID.");
    const request = newResetRequest(machineCode);
    const now = clock.now();
    db.transaction(() => {
      db.prepare('UPDATE reset_requests SET superseded_at = ? WHERE used_at IS NULL AND superseded_at IS NULL').run(now);
      db.prepare('INSERT INTO reset_requests (request, created_at) VALUES (?, ?)').run(request, now);
      writeAudit(db, clock, actorOf(req), 'auth.reset_requested');
    })();
    res.json({ request: groupCode(request, 5) });
  });

  router.post('/auth/reset', async (req, res) => {
    const input = parseInput(vendorResetSchema, req.body);
    const now = clock.now();
    const pending = db
      .prepare('SELECT * FROM reset_requests WHERE used_at IS NULL AND superseded_at IS NULL AND created_at > ? ORDER BY id DESC LIMIT 1')
      .get(now - RESET_REQUEST_VALID_MS) as { id: number; request: string } | undefined;
    if (!pending) throw invalid('There is no open reset request. Start again with "Forgot password".');
    if (!publicKey || !checkResetCode(publicKey, pending.request, input.code)) {
      writeAudit(db, clock, actorOf(req), 'auth.reset_failed');
      throw invalid("This reset code doesn't match the latest request from this PC.", { fields: { code: 'Not valid' } });
    }
    const user = findUserByUsername(db, input.username);
    if (!user || user.role !== 'admin' || user.active !== 1) {
      throw invalid('A vendor reset code can only reset an active Admin account.', { fields: { username: 'Not an Admin' } });
    }
    if (passwordIsUsername(user, input.newPassword)) {
      throw invalid("The password can't be the username.", { fields: { newPassword: "Can't be the username" } });
    }
    await setPassword(db, user.id, input.newPassword, false);
    db.prepare('UPDATE reset_requests SET used_at = ? WHERE id = ?').run(now, pending.id);
    const ended = endUserSessions(db, user.id, now);
    events.endSessions(ended, 'password_changed');
    writeAudit(db, clock, { ...NO_ACTOR, userId: user.id, deviceId: req.ctx.device?.id ?? null }, 'auth.password_reset_by_vendor');
    res.json({ ok: true });
  });

  return router;
}
