/** The signed-in person's own account, and the Admin's management of accounts (FR-A2, FR-A4, FR-A7). */
import { Router } from 'express';
import {
  changePasswordSchema,
  createUserSchema,
  preferencesSchema,
  setPinSchema,
  setUserPasswordSchema,
  updateUserSchema,
} from '@sm/shared';
import { ApiError, conflict, forbidden, idParam, invalid, notFound, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import { hashSecret } from '../services/passwords';
import { endUserSessions } from '../services/sessions';
import {
  checkPassword,
  countActiveAdmins,
  getUser,
  insertUser,
  listUsers,
  passwordIsUsername,
  setPassword,
  setPin,
  setPreferences,
  toUserSummary,
} from '../services/users';

const wrongPassword = () =>
  new ApiError(401, 'INVALID_CREDENTIALS', 'The current password is wrong.', { fields: { currentPassword: 'Wrong password' } });

export function accountRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();

  // ---- My account ----

  router.post('/me/password', guard(undefined, { allowUnregistered: true, allowPasswordChange: true }), async (req, res) => {
    const input = parseInput(changePasswordSchema, req.body);
    const user = req.ctx.user!;
    if (!(await checkPassword(db, clock, user, input.currentPassword))) throw wrongPassword();
    if (passwordIsUsername(user, input.newPassword)) {
      throw invalid("The password can't be the username.", { fields: { newPassword: "Can't be the username" } });
    }
    if (input.newPassword === input.currentPassword) {
      throw invalid('Choose a password different from the current one.', { fields: { newPassword: 'Same as the current one' } });
    }
    await setPassword(db, user.id, input.newPassword, false);
    const ended = endUserSessions(db, user.id, clock.now(), req.ctx.session!.id);
    events.endSessions(ended, 'password_changed');
    writeAudit(db, clock, actorOf(req), 'account.password_changed');
    res.json({ ok: true });
  });

  /** My language and appearance; also while a new password is still to be chosen. */
  router.put('/me/preferences', guard(undefined, { allowUnregistered: true, allowPasswordChange: true }), (req, res) => {
    const input = parseInput(preferencesSchema, req.body);
    setPreferences(db, req.ctx.user!.id, input);
    res.json(input);
  });

  router.post('/me/pin', guard('users.manage'), async (req, res) => {
    const input = parseInput(setPinSchema, req.body);
    const user = req.ctx.user!;
    if (!(await checkPassword(db, clock, user, input.currentPassword))) throw wrongPassword();
    await setPin(db, user.id, input.pin);
    writeAudit(db, clock, actorOf(req), 'account.pin_set');
    res.json({ ok: true });
  });

  // ---- Accounts (Admin) ----

  router.get('/users', guard('users.manage'), (_req, res) => {
    res.json(listUsers(db));
  });

  router.post('/users', guard('users.manage'), async (req, res) => {
    const input = parseInput(createUserSchema, req.body);
    const passwordHash = await hashSecret(input.password);
    // A new account chooses its own password at its first sign-in.
    const id = insertUser(
      db,
      clock,
      { username: input.username, displayName: input.displayName, role: input.role, passwordHash, mustChangePassword: true },
      req.ctx.user!.id,
    );
    writeAudit(db, clock, actorOf(req), 'user.created', { entity: 'user', entityId: id, details: { username: input.username, role: input.role } });
    events.broadcast({ type: 'users.changed' });
    res.status(201).json(toUserSummary(getUser(db, id)!));
  });

  router.patch('/users/:id', guard('users.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(updateUserSchema, req.body);
    const user = getUser(db, id);
    if (!user) throw notFound('That account');
    const self = id === req.ctx.user!.id;
    if (self && input.active === false) throw forbidden("You can't deactivate your own account.");
    if (self && input.role && input.role !== user.role) throw forbidden("You can't change your own role.");
    const losesAdmin = user.role === 'admin' && user.active === 1 && (input.active === false || (input.role && input.role !== 'admin'));
    if (losesAdmin && countActiveAdmins(db) <= 1) throw conflict('There must always be at least one active Admin.');

    db.prepare(
      `UPDATE users SET display_name = coalesce(?, display_name), role = coalesce(?, role), active = coalesce(?, active)
       WHERE id = ?`,
    ).run(input.displayName ?? null, input.role ?? null, input.active === undefined ? null : input.active ? 1 : 0, id);
    if (input.active === false || (input.role && input.role !== user.role)) {
      events.endSessions(endUserSessions(db, id, clock.now()), 'user_changed');
    }
    writeAudit(db, clock, actorOf(req), 'user.updated', { entity: 'user', entityId: id, details: { username: user.username, ...input } });
    events.broadcast({ type: 'users.changed' });
    res.json(toUserSummary(getUser(db, id)!));
  });

  router.post('/users/:id/password', guard('users.manage'), async (req, res) => {
    const id = idParam(req.params.id);
    const { password } = parseInput(setUserPasswordSchema, req.body);
    const user = getUser(db, id);
    if (!user) throw notFound('That account');
    if (id === req.ctx.user!.id) throw forbidden('Change your own password under My account.');
    if (passwordIsUsername(user, password)) throw invalid("The password can't be the username.", { fields: { password: "Can't be the username" } });
    // The person chooses their own password at the next sign-in.
    await setPassword(db, id, password, true);
    events.endSessions(endUserSessions(db, id, clock.now()), 'password_changed');
    writeAudit(db, clock, actorOf(req), 'user.password_set', { entity: 'user', entityId: id, details: { username: user.username } });
    events.broadcast({ type: 'users.changed' });
    res.json({ ok: true });
  });

  return router;
}
