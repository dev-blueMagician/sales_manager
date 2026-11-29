/** Backups and restore (section 13), for the Admin. */
import { Router } from 'express';
import { backupDriveSchema, backupInspectSchema, backupRestoreSchema, type BackupsResponse } from '@sm/shared';
import { ApiError, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { checkPassword } from '../services/users';

export function backupRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();
  const service = () => {
    if (!deps.backups) throw new ApiError(404, 'NOT_FOUND', 'Backups are not set up on this server.');
    return deps.backups;
  };

  router.get('/backups', guard('backup.manage'), (_req, res) => {
    const backups = service();
    const body: BackupsResponse = { status: backups.status(), files: backups.files(), driveFiles: backups.driveFiles(), folder: backups.folder };
    res.json(body);
  });

  router.post('/backups', guard('backup.manage'), async (req, res) => {
    const file = await service().backUp('manual', actorOf(req));
    await service().copyToDrive().catch(() => undefined);
    res.status(201).json(file);
  });

  router.post('/backups/copy', guard('backup.manage'), async (_req, res) => {
    const copied = await service().copyToDrive();
    res.json({ copied, status: service().status() });
  });

  router.get('/backups/drives', guard('backup.manage'), async (_req, res) => {
    res.json(await service().listDrives());
  });

  router.put('/backups/drive', guard('backup.manage'), async (req, res) => {
    const { root } = parseInput(backupDriveSchema, req.body);
    res.json(await service().chooseDrive(root, actorOf(req)));
  });

  router.delete('/backups/drive', guard('backup.manage'), (req, res) => {
    res.json(service().forgetDrive(actorOf(req)));
  });

  /** Checks a backup in the data folder or on the drive, before it is restored. */
  router.post('/backups/inspect', guard('backup.manage'), async (req, res) => {
    const input = parseInput(backupInspectSchema, req.body);
    res.json(await service().inspectFile(input.name, input.onDrive));
  });

  /** Checks a backup file sent from the browser, as the request's body. */
  router.post('/backups/upload', guard('backup.manage'), async (req, res) => {
    const name = typeof req.query.name === 'string' && req.query.name.trim() ? req.query.name.trim().slice(0, 200) : 'backup.smbak';
    res.json(await service().inspectUpload(req, name));
  });

  /** Restores a checked backup (FR-B3), after the Admin gives their password again. Everyone signs in again. */
  router.post('/backups/restore', guard('backup.manage'), async (req, res) => {
    const input = parseInput(backupRestoreSchema, req.body);
    if (!(await checkPassword(db, clock, req.ctx.user!, input.password))) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'The password is wrong.', { fields: { password: 'Wrong password' } });
    }
    const restored = await service().restore(input.token, actorOf(req));
    res.json(restored);
    events.endAll('restored');
  });

  return router;
}
