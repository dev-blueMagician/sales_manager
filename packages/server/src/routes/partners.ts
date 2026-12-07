/** Suppliers and consignors, couriers and e-shops (FR-P1, section 9.2, FR-E1, FR-E2). */
import { Router } from 'express';
import { can, categoryCommissionsSchema, courierSchema, eshopSchema, supplierSchema, type DataTopic } from '@sm/shared';
import { z } from 'zod';
import { idParam, notFound, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import { eshopListings } from '../services/eshopListings';
import {
  createCourier,
  createEshop,
  createSupplier,
  getEshop,
  getSupplier,
  listCouriers,
  listEshops,
  listSuppliers,
  setCategoryCommissions,
  updateCourier,
  updateEshop,
  updateSupplier,
} from '../services/partners';

const supplierQuery = z.object({
  search: z.string().trim().max(60).optional(),
  role: z.enum(['sells', 'consigns']).optional(),
});

/** A month for the e-shop goods page, YYYY-MM. */
const listingMonthSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() });

export function partnerRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });

  // ---- Suppliers ----

  router.get('/suppliers', guard('suppliers.manage'), (req, res) => {
    res.json(listSuppliers(db, parseInput(supplierQuery, req.query)));
  });

  router.get('/suppliers/:id', guard('suppliers.manage'), (req, res) => {
    const supplier = getSupplier(db, idParam(req.params.id));
    if (!supplier) throw notFound('That supplier');
    res.json(supplier);
  });

  router.post('/suppliers', guard('suppliers.manage'), (req, res) => {
    const input = parseInput(supplierSchema, req.body);
    const id = db.transaction(() => {
      const newId = createSupplier(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'supplier.added', { entity: 'supplier', entityId: newId, details: { ...input } });
      return newId;
    })();
    changed('suppliers');
    res.status(201).json({ id });
  });

  router.put('/suppliers/:id', guard('suppliers.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(supplierSchema, req.body);
    db.transaction(() => {
      const before = updateSupplier(db, id, input);
      writeAudit(db, clock, actorOf(req), 'supplier.changed', { entity: 'supplier', entityId: id, details: { before, after: input } });
    })();
    changed('suppliers', 'products');
    res.json({ ok: true });
  });

  // ---- Couriers ----

  /** Everyone picks couriers for deliveries; the Admin keeps the list. */
  router.get('/couriers', guard(), (_req, res) => {
    res.json(listCouriers(db));
  });

  router.post('/couriers', guard('couriers.manage'), (req, res) => {
    const input = parseInput(courierSchema, req.body);
    const id = db.transaction(() => {
      const newId = createCourier(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'courier.added', { entity: 'courier', entityId: newId, details: { ...input } });
      return newId;
    })();
    changed('couriers');
    res.status(201).json({ id });
  });

  router.put('/couriers/:id', guard('couriers.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(courierSchema, req.body);
    db.transaction(() => {
      const before = updateCourier(db, id, input);
      writeAudit(db, clock, actorOf(req), 'courier.changed', { entity: 'courier', entityId: id, details: { before, after: input } });
    })();
    changed('couriers');
    res.json({ ok: true });
  });

  // ---- E-shops ----

  /** The clerk gets the names, to enter orders; the terms are the Admin's. */
  router.get('/eshops', guard(), (req, res) => {
    res.json(listEshops(db, can(req.ctx.user!.role, 'eshops.manage')));
  });

  router.get('/eshops/:id', guard('eshops.manage'), (req, res) => {
    const eshop = getEshop(db, idParam(req.params.id));
    if (!eshop) throw notFound('That e-shop');
    res.json(eshop);
  });

  router.post('/eshops', guard('eshops.manage'), (req, res) => {
    const input = parseInput(eshopSchema, req.body);
    const id = db.transaction(() => {
      const newId = createEshop(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'eshop.added', { entity: 'eshop', entityId: newId, details: { ...input } });
      return newId;
    })();
    changed('eshops');
    res.status(201).json({ id });
  });

  router.put('/eshops/:id', guard('eshops.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(eshopSchema, req.body);
    db.transaction(() => {
      const before = updateEshop(db, id, input);
      const { categoryRules: _rules, ...terms } = before;
      writeAudit(db, clock, actorOf(req), 'eshop.changed', { entity: 'eshop', entityId: id, details: { before: terms, after: input } });
    })();
    changed('eshops', 'products');
    res.json({ ok: true });
  });

  /** The goods listed on an e-shop, with their stock and sales (goods management on e-shops). */
  router.get('/eshops/:id/listings', guard('eshops.manage'), (req, res) => {
    const { month } = parseInput(listingMonthSchema, req.query);
    res.json(eshopListings(db, clock, idParam(req.params.id), month));
  });

  /** The e-shop's prices, by product, for the sale screen: products listed there with a price of their own. */
  router.get('/eshops/:id/prices', guard('eshops.orders'), (req, res) => {
    const rows = db.prepare('SELECT product_id, price FROM eshop_listings WHERE eshop_id = ? AND listed = 1 AND price IS NOT NULL').all(idParam(req.params.id)) as Array<{ product_id: number; price: number }>;
    res.json(Object.fromEntries(rows.map((row) => [row.product_id, row.price])));
  });

  router.put('/eshops/:id/category-commissions', guard('eshops.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(categoryCommissionsSchema, req.body);
    db.transaction(() => {
      setCategoryCommissions(db, id, input);
      writeAudit(db, clock, actorOf(req), 'eshop.category_commissions_changed', { entity: 'eshop', entityId: id, details: { rules: input.rules } });
    })();
    changed('eshops', 'products');
    res.json({ ok: true });
  });

  return router;
}
