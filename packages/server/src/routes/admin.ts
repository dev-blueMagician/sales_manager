/** Devices, the audit log and store settings (FR-L4, FR-A8, section 12). */
import { hostname, networkInterfaces } from 'node:os';
import { Router } from 'express';
import { isPrivateAddress } from '../http/security';
import { auditQuerySchema, deviceNameSchema, storeSettingsSchema } from '@sm/shared';
import { conflict, forbidden, idParam, notFound, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { listAudit, writeAudit } from '../services/audit';
import { getDevice, listDevices, registerDevice, removeDevice, renameDevice } from '../services/devices';
import { attachSessionToDevice, endDeviceSessions } from '../services/sessions';
import { getStoreSettings, setStoreSettings } from '../services/settings';

export function adminRoutes(deps: AppDeps): Router {
  const { db, clock, events, licence } = deps;
  const router = Router();

  // ---- Devices ----

  router.get('/devices', guard('devices.manage'), (req, res) => {
    const port = req.socket.localPort ?? 5180;
    const scheme = req.secure ? 'https' : 'http';
    const lan = Object.values(networkInterfaces())
      .flat()
      .filter((net) => net !== undefined && net.family === 'IPv4' && !net.internal && isPrivateAddress(net.address))
      .map((net) => `${scheme}://${net!.address}:${port}`);
    res.json({ ...listDevices(db, licence.seats, req.ctx.device?.id ?? null), addresses: [`${scheme}://${hostname()}:${port}`, ...lan] });
  });

  /** An Admin signed in on a new device registers it, using a seat. */
  router.post('/devices/register', guard('devices.manage', { allowUnregistered: true }), (req, res) => {
    const { name } = parseInput(deviceNameSchema, req.body);
    if (req.ctx.device) throw conflict('This device is already registered.');
    const device = db.transaction(() => {
      const created = registerDevice(db, clock, req.ctx.deviceTokenHash, name, req.ctx.user!.id, licence.seats);
      attachSessionToDevice(db, req.ctx.session!.id, created.id);
      writeAudit(db, clock, { userId: req.ctx.user!.id, deviceId: created.id }, 'device.registered', {
        entity: 'device',
        entityId: created.id,
        details: { name },
      });
      return created;
    })();
    events.broadcast({ type: 'devices.changed' });
    res.status(201).json({ id: device.id, name: device.name });
  });

  router.patch('/devices/:id', guard('devices.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const { name } = parseInput(deviceNameSchema, req.body);
    const device = getDevice(db, id);
    if (!device || device.removed_at) throw notFound('That device');
    renameDevice(db, id, name);
    writeAudit(db, clock, actorOf(req), 'device.renamed', { entity: 'device', entityId: id, details: { from: device.name, to: name } });
    events.broadcast({ type: 'devices.changed' });
    res.json({ ok: true });
  });

  router.delete('/devices/:id', guard('devices.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const device = getDevice(db, id);
    if (!device || device.removed_at) throw notFound('That device');
    if (id === req.ctx.device?.id) throw forbidden("You can't remove the device you are using.");
    const ended = db.transaction(() => {
      removeDevice(db, clock, id, req.ctx.user!.id);
      writeAudit(db, clock, actorOf(req), 'device.removed', { entity: 'device', entityId: id, details: { name: device.name } });
      return endDeviceSessions(db, id, clock.now());
    })();
    events.endSessions(ended, 'device_removed');
    events.broadcast({ type: 'devices.changed' });
    res.json({ ok: true });
  });

  // ---- Audit log ----

  router.get('/audit', guard('audit.view'), (req, res) => {
    res.json(listAudit(db, parseInput(auditQuerySchema, req.query)));
  });

  // ---- Store settings ----

  router.get('/settings/store', guard('settings.manage'), (_req, res) => {
    res.json(getStoreSettings(db));
  });

  router.put('/settings/store', guard('settings.manage'), (req, res) => {
    const input = parseInput(storeSettingsSchema, req.body);
    const before = getStoreSettings(db);
    db.transaction(() => {
      setStoreSettings(db, input);
      writeAudit(db, clock, actorOf(req), 'settings.store_changed', { details: { before, after: input } });
    })();
    events.broadcast({ type: 'settings.changed' });
    res.json(input);
  });

  // ---- Live updates ----

  router.get('/events', guard(undefined, { allowLocked: true, allowUnregistered: true, allowPasswordChange: true }), (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 5000\n\n');
    const remove = events.add(res, req.ctx.session!.id, req.ctx.user!.id);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(heartbeat);
      remove();
    });
  });

  return router;
}
