/** The training copy (FR-B5), for the Admin of the real store. */
import { Router } from 'express';
import { ApiError } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';

export function trainingRoutes(deps: AppDeps): Router {
  const { db, clock } = deps;
  const router = Router();
  const service = () => {
    if (!deps.trainingCopy) throw new ApiError(404, 'NOT_FOUND', 'The training copy is made from the real store.');
    return deps.trainingCopy;
  };

  router.get('/training', guard('settings.manage'), (_req, res) => {
    res.json(service().status());
  });

  /** Makes the training copy, or makes it again from the start; it takes a little while. */
  router.post('/training', guard('settings.manage'), async (req, res) => {
    const status = await service().make();
    writeAudit(db, clock, actorOf(req), 'training.made');
    res.json(status);
  });

  router.delete('/training', guard('settings.manage'), async (req, res) => {
    const status = await service().remove();
    writeAudit(db, clock, actorOf(req), 'training.removed');
    res.json(status);
  });

  return router;
}
