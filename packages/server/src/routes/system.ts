/** Status, licence activation and first run (FR-L2, FR-A1). */
import { Router } from 'express';
import { activateSchema, firstRunSchema, type StatusResponse } from '@sm/shared';
import { isoUtc } from '../clock';
import { DEFAULT_PAYMENT_METHODS } from '../db/migrations';
import { ApiError, forbidden, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { NO_ACTOR, writeAudit } from '../services/audit';
import { hashSecret } from '../services/passwords';
import { homeCurrency } from '../services/money';
import { getStoreSettings, setSetting } from '../services/settings';
import { countUsers, insertUser, toSessionUser } from '../services/users';

export function systemRoutes(deps: AppDeps): Router {
  const { db, clock, licence } = deps;
  const router = Router();

  router.get('/status', (req, res) => {
    const { session, user, device } = req.ctx;
    const settings = getStoreSettings(db);
    const body: StatusResponse = {
      licence: licence.info,
      firstRunNeeded: licence.licensed && countUsers(db) === 0,
      storeName: licence.licensed ? settings.storeName || null : null,
      isMainPc: req.ctx.isLoopback,
      device: { registered: device !== null, id: device?.id ?? null, name: device?.name ?? null },
      session:
        session && user
          ? { user: toSessionUser(user), locked: session.locked === 1, mustChangePassword: user.must_change_password === 1, permissions: req.ctx.permissions }
          : null,
      idleLockMinutes: settings.idleLockMinutes,
      homeCurrency: licence.licensed ? homeCurrency(db) : null,
      training: deps.training === true,
    };
    res.json(body);
  });

  router.get('/licence', (_req, res) => {
    res.json(licence.info);
  });

  router.post('/licence/activate', (req, res, next) => {
    // Replacing a working key needs the Admin; without one, anyone on the store network may activate.
    if (licence.licensed) return guard('settings.manage')(req, res, next);
    next();
  });
  router.post('/licence/activate', (req, res) => {
    const { key } = parseInput(activateSchema, req.body);
    const info = licence.activate(key);
    writeAudit(db, clock, actorOf(req), 'licence.activated', {
      details: { machineCode: info.machineCode, seats: info.seats, customer: info.customer, expires: info.expires },
    });
    res.json(info);
  });

  router.post('/setup', async (req, res) => {
    if (countUsers(db) > 0) throw forbidden('Sales Manager is already set up.');
    if (!req.ctx.isLoopback) throw new ApiError(403, 'MAIN_PC_ONLY', 'The first setup must be done on the main PC.');
    const input = parseInput(firstRunSchema, req.body);
    const passwordHash = await hashSecret(input.admin.password);
    db.transaction(() => {
      if (countUsers(db) > 0) throw forbidden('Sales Manager is already set up.');
      const { code, name, symbol, decimals } = input.homeCurrency;
      db.prepare('INSERT INTO currencies (code, name, symbol, decimals, is_home, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
        code,
        name,
        symbol,
        decimals,
        isoUtc(clock.now()),
      );
      db.exec(DEFAULT_PAYMENT_METHODS);
      setSetting(db, 'store_name', input.storeName);
      const adminId = insertUser(
        db,
        clock,
        { username: input.admin.username, displayName: input.admin.displayName, role: 'admin', passwordHash, mustChangePassword: false },
        null,
      );
      writeAudit(db, clock, { ...NO_ACTOR, userId: adminId, deviceId: req.ctx.device?.id ?? null }, 'setup.completed', {
        details: { storeName: input.storeName, homeCurrency: code, admin: input.admin.username },
      });
    })();
    res.status(201).json({ ok: true });
  });

  return router;
}
