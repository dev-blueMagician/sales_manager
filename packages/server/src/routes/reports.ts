/** Reports and the Admin's dashboard (section 11), and the size advisor for the sale screen (FR-K4). */
import { Router } from 'express';
import { REPORT_KEYS, reportQuerySchema, sizeAdviceQuerySchema, type ReportKey } from '@sm/shared';
import { ApiError, parseInput } from '../errors';
import { guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { dashboard, sizeAdvice } from '../services/dashboard';
import { runReport } from '../services/reports';

export function reportRoutes(deps: AppDeps): Router {
  const { db, clock } = deps;
  const router = Router();

  router.get('/dashboard', guard('reports.view'), (_req, res) => {
    res.json({ ...dashboard(db, clock), backups: deps.backups?.status() ?? null });
  });

  router.get('/reports/:key', guard('reports.view'), (req, res) => {
    const key = String(req.params.key);
    if (!(REPORT_KEYS as readonly string[]).includes(key)) throw new ApiError(404, 'NOT_FOUND', 'There is no such report.');
    res.json(runReport(db, clock, key as ReportKey, parseInput(reportQuerySchema, req.query)));
  });

  router.get('/size-advice', guard('sales.create'), (req, res) => {
    res.json(sizeAdvice(db, parseInput(sizeAdviceQuerySchema, req.query)));
  });

  return router;
}
