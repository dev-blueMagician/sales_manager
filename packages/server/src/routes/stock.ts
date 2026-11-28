/** Stock: looking items up, on hand, the ledger, opening stock, damaged goods and stock counts (FR-G4 to FR-G10). */
import { Router, type Request } from 'express';
import {
  can,
  damageDecisionSchema,
  damageReportSchema,
  movementQuerySchema,
  photoUploadSchema,
  postStockCountSchema,
  stockAdjustmentSchema,
  stockCountLinesSchema,
  stockCountSchema,
  stockQuerySchema,
  variantSearchSchema,
  type DamageStatus,
  type DataTopic,
} from '@sm/shared';
import { z } from 'zod';
import { idParam, notFound, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import { listLocations, listMovements, searchVariants, stockList } from '../services/stock';
import {
  cancelCount,
  createAdjustment,
  decideDamage,
  getCount,
  listAdjustments,
  listCounts,
  listDamage,
  postCount,
  reportDamage,
  saveCountLines,
  setDamagePhoto,
  startCount,
} from '../services/stockDocs';

const seesCosts = (req: Request) => can(req.ctx.user!.role, 'costs.view');
const damageQuery = z.object({ status: z.enum(['open', 'written_off', 'returned', 'for_sale', 'repaired', 'all']).default('all') });

export function stockRoutes(deps: AppDeps): Router {
  const { db, clock, events, images } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });

  router.get('/locations', guard(), (_req, res) => {
    res.json(listLocations(db));
  });

  /** Finding an item by scanning or typing, on any form. */
  router.get('/variants/search', guard('products.view'), (req, res) => {
    const { q, limit } = parseInput(variantSearchSchema, req.query);
    res.json(searchVariants(db, q, limit, seesCosts(req)));
  });

  router.get('/stock', guard('products.view'), (req, res) => {
    res.json(stockList(db, parseInput(stockQuerySchema, req.query), seesCosts(req)));
  });

  router.get('/stock/movements', guard('costs.view'), (req, res) => {
    res.json(listMovements(db, parseInput(movementQuerySchema, req.query)));
  });

  // ---- Opening stock and adjustments ----

  router.get('/stock/adjustments', guard('stock.adjust'), (_req, res) => {
    res.json(listAdjustments(db));
  });

  router.post('/stock/adjustments', guard('stock.adjust'), (req, res) => {
    const input = parseInput(stockAdjustmentSchema, req.body);
    const id = db.transaction(() => {
      const newId = createAdjustment(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), `stock.${input.kind}`, { entity: 'adjustment', entityId: newId, details: { date: input.date, lines: input.lines.length } });
      return newId;
    })();
    changed('stock', 'products');
    res.status(201).json({ id });
  });

  // ---- Damaged goods (FR-G8) ----

  router.get('/damage-reports', guard('damaged.report'), (req, res) => {
    const { status } = parseInput(damageQuery, req.query);
    res.json(listDamage(db, status as DamageStatus | 'all', seesCosts(req)));
  });

  router.get('/damage-reports/:id', guard('damaged.report'), (req, res) => {
    const [report] = listDamage(db, 'all', seesCosts(req), idParam(req.params.id));
    if (!report) throw notFound('That damage report');
    res.json(report);
  });

  router.post('/damage-reports', guard('damaged.report'), (req, res) => {
    const input = parseInput(damageReportSchema, req.body);
    const id = db.transaction(() => {
      const newId = reportDamage(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'damage.reported', { entity: 'damage', entityId: newId, details: { ...input } });
      return newId;
    })();
    changed('damage', 'stock', 'products');
    res.status(201).json({ id });
  });

  router.post('/damage-reports/:id/photo', guard('damaged.report'), (req, res) => {
    const id = idParam(req.params.id);
    setDamagePhoto(db, images, id, parseInput(photoUploadSchema, req.body));
    changed('damage');
    res.json({ ok: true });
  });

  router.post('/damage-reports/:id/decision', guard('damaged.decide'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(damageDecisionSchema, req.body);
    db.transaction(() => {
      const status = decideDamage(db, clock, actorOf(req), id, input);
      writeAudit(db, clock, actorOf(req), 'damage.decided', { entity: 'damage', entityId: id, details: { status, salePrice: input.salePrice, note: input.note } });
    })();
    changed('damage', 'stock', 'products', 'consignment');
    res.json({ ok: true });
  });

  // ---- Stock counts (FR-G9) ----

  router.get('/stock-counts', guard('stock.adjust'), (_req, res) => {
    res.json(listCounts(db));
  });

  router.get('/stock-counts/:id', guard('stock.adjust'), (req, res) => {
    res.json(getCount(db, idParam(req.params.id)));
  });

  router.post('/stock-counts', guard('stock.adjust'), (req, res) => {
    const input = parseInput(stockCountSchema, req.body);
    const id = db.transaction(() => {
      const newId = startCount(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'count.started', { entity: 'stock_count', entityId: newId, details: { ...input } });
      return newId;
    })();
    changed('stock-counts');
    res.status(201).json({ id });
  });

  router.put('/stock-counts/:id/lines', guard('stock.adjust'), (req, res) => {
    const id = idParam(req.params.id);
    saveCountLines(db, id, parseInput(stockCountLinesSchema, req.body).lines);
    changed('stock-counts');
    res.json({ ok: true });
  });

  router.post('/stock-counts/:id/post', guard('stock.adjust'), (req, res) => {
    const id = idParam(req.params.id);
    const { zeroUncounted } = parseInput(postStockCountSchema, req.body);
    const result = db.transaction(() => {
      const totals = postCount(db, clock, actorOf(req), id, zeroUncounted);
      writeAudit(db, clock, actorOf(req), 'count.posted', { entity: 'stock_count', entityId: id, details: { zeroUncounted, ...totals } });
      return totals;
    })();
    changed('stock-counts', 'stock', 'products');
    res.json(result);
  });

  router.post('/stock-counts/:id/cancel', guard('stock.adjust'), (req, res) => {
    const id = idParam(req.params.id);
    db.transaction(() => {
      cancelCount(db, id);
      writeAudit(db, clock, actorOf(req), 'count.cancelled', { entity: 'stock_count', entityId: id });
    })();
    changed('stock-counts');
    res.json({ ok: true });
  });

  return router;
}
