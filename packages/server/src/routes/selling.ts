/** Selling: sales, voids, deliveries and couriers' cash, returns and exchanges, approvals, the day close (Phase 4). */
import { Router, type Request } from 'express';
import {
  approvalDecisionSchema,
  approvalPinSchema,
  approvalRequestSchema,
  can,
  dayCloseSchema,
  deliveryUpdateSchema,
  exchangeInputSchema,
  handoverSchema,
  returnInputSchema,
  saleInputSchema,
  saleQuerySchema,
  salesSettingsSchema,
  voidSaleSchema,
  type DataTopic,
  type ReceiptStore,
} from '@sm/shared';
import { z } from 'zod';
import { idParam, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { approveByPin, decideApproval, getApproval, pendingApprovals, requestApproval } from '../services/approvals';
import { writeAudit } from '../services/audit';
import { closeDay, dayCloseDraft, listDayCloses, myDay } from '../services/dayClose';
import { courierBalances, listDeliveries, recordHandover, updateDelivery } from '../services/deliveries';
import { homeCurrency } from '../services/money';
import { createExchange, createReturn, getReturn, listReturns } from '../services/returns';
import { createSale, findSales, getSale, listSales, voidSale, type Seller } from '../services/sales';
import { getSalesSettings, getStoreSettings, setSalesSettings } from '../services/settings';

const seller = (req: Request): Seller => ({ actor: actorOf(req), role: req.ctx.user!.role, userId: req.ctx.user!.id });
const admin = (req: Request) => can(req.ctx.user!.role, 'costs.view');
const deliveryQuery = z.object({ status: z.enum(['waiting', 'out', 'delivered', 'failed', 'cancelled', 'open', 'all']).default('open') });
const findQuery = z.object({ q: z.string().trim().min(1).max(60) });

export function sellingRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });
  const adminIds = () => new Set((db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all() as Array<{ id: number }>).map((row) => row.id));

  // ---- Sales (FR-S1 to FR-S9) ----

  router.get('/sales', guard('sales.create'), (req, res) => {
    res.json(listSales(db, clock, parseInput(saleQuerySchema, req.query), { userId: req.ctx.user!.id, seesAll: can(req.ctx.user!.role, 'sales.viewAll') }));
  });

  /** Finding a sale for a return: by number, the customer's phone, or an item's barcode (FR-S13). */
  router.get('/sales/find', guard('returns.create'), (req, res) => {
    res.json(findSales(db, parseInput(findQuery, req.query).q));
  });

  router.get('/sales/:id', guard('sales.create'), (req, res) => {
    res.json(getSale(db, clock, idParam(req.params.id), admin(req)));
  });

  router.get('/sales/:id/receipt', guard('sales.create'), (req, res) => {
    const store = getStoreSettings(db);
    const sales = getSalesSettings(db);
    const receiptStore: ReceiptStore = {
      name: store.storeName,
      address: sales.storeAddress,
      phone: sales.storePhone,
      footer: sales.receiptFooter,
      returnPolicy: sales.returnPolicy,
      paper: sales.receiptPaper,
      currency: homeCurrency(db)!,
    };
    res.json({ sale: getSale(db, clock, idParam(req.params.id), false), store: receiptStore });
  });

  router.post('/sales', guard('sales.create'), (req, res) => {
    const input = parseInput(saleInputSchema, req.body);
    const id = db.transaction(() => {
      const created = createSale(db, clock, seller(req), input).id;
      const sale = getSale(db, clock, created, true);
      writeAudit(db, clock, actorOf(req), 'sale.created', {
        entity: 'sale',
        entityId: created,
        details: { number: sale.number, total: sale.total, discount: sale.discount, channel: sale.channel, approvals: input.approvalIds, oversell: input.oversellReason },
      });
      return created;
    })();
    changed('sales', 'stock', 'products', 'money-accounts', 'deliveries', 'customers', 'consignment', 'eshop-accounts');
    res.status(201).json({ id });
  });

  router.post('/sales/:id/void', guard('sales.create'), (req, res) => {
    const id = idParam(req.params.id);
    const { reason, approvalId } = parseInput(voidSaleSchema, req.body);
    db.transaction(() => {
      const number = voidSale(db, clock, seller(req), id, reason, approvalId);
      writeAudit(db, clock, actorOf(req), 'sale.voided', { entity: 'sale', entityId: id, details: { number, reason, approvalId } });
    })();
    changed('sales', 'stock', 'products', 'money-accounts', 'deliveries', 'consignment', 'eshop-accounts');
    res.json({ ok: true });
  });

  // ---- Deliveries and couriers' cash (FR-S10 to FR-S12) ----

  router.get('/deliveries', guard('deliveries.manage'), (req, res) => {
    res.json(listDeliveries(db, clock, parseInput(deliveryQuery, req.query).status));
  });

  router.patch('/deliveries/:id', guard('deliveries.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(deliveryUpdateSchema, req.body);
    db.transaction(() => {
      const moved = updateDelivery(db, clock, actorOf(req), id, input);
      writeAudit(db, clock, actorOf(req), 'delivery.changed', { entity: 'delivery', entityId: id, details: { ...moved, courierId: input.courierId, reason: input.reason } });
    })();
    changed('deliveries', 'sales', 'stock', 'products', 'money-accounts', 'consignment', 'eshop-accounts');
    res.json({ ok: true });
  });

  router.get('/courier-balances', guard('deliveries.manage'), (_req, res) => {
    res.json(courierBalances(db));
  });

  router.post('/courier-handovers', guard('deliveries.manage'), (req, res) => {
    const input = parseInput(handoverSchema, req.body);
    const id = db.transaction(() => {
      const newId = recordHandover(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'courier.handover', { entity: 'courier', entityId: input.courierId, details: { ...input } });
      return newId;
    })();
    changed('deliveries', 'money-accounts');
    res.status(201).json({ id });
  });

  // ---- Returns and exchanges (FR-S13 to FR-S17) ----

  router.get('/returns', guard('returns.create'), (req, res) => {
    res.json(listReturns(db, clock, { userId: req.ctx.user!.id, seesAll: can(req.ctx.user!.role, 'sales.viewAll') }));
  });

  router.get('/returns/:id', guard('returns.create'), (req, res) => {
    res.json(getReturn(db, idParam(req.params.id)));
  });

  router.post('/returns', guard('returns.create'), (req, res) => {
    const input = parseInput(returnInputSchema, req.body);
    const id = db.transaction(() => {
      const created = createReturn(db, clock, seller(req), input, 'refund');
      const record = getReturn(db, created.id);
      writeAudit(db, clock, actorOf(req), 'return.created', { entity: 'return', entityId: created.id, details: { number: record.number, sale: record.saleNumber, credit: record.credit, refunded: record.refunded } });
      return created.id;
    })();
    changed('returns', 'sales', 'stock', 'products', 'money-accounts', 'damage', 'consignment', 'eshop-accounts');
    res.status(201).json({ id });
  });

  router.post('/exchanges', guard('sales.create'), (req, res) => {
    const input = parseInput(exchangeInputSchema, req.body);
    const ids = db.transaction(() => {
      const created = createExchange(db, clock, seller(req), input);
      const record = getReturn(db, created.returnId);
      writeAudit(db, clock, actorOf(req), 'exchange.created', {
        entity: 'return',
        entityId: created.returnId,
        details: { return: record.number, sale: record.exchangeSaleNumber, credit: record.credit, refunded: record.refunded },
      });
      return created;
    })();
    changed('returns', 'sales', 'stock', 'products', 'money-accounts', 'damage', 'customers', 'consignment', 'eshop-accounts');
    res.status(201).json(ids);
  });

  // ---- Approvals (FR-A4) ----

  /** "Admin is here": the Admin's PIN, typed on this screen. */
  router.post('/approvals/pin', guard(), async (req, res) => {
    const input = parseInput(approvalPinSchema, req.body);
    try {
      const { id, adminId } = await approveByPin(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'approval.by_pin', { entity: 'approval', entityId: id, details: { kind: input.kind, value: input.value, summary: input.summary, adminId } });
      res.status(201).json({ id });
    } catch (error) {
      writeAudit(db, clock, actorOf(req), 'approval.pin_failed', { details: { kind: input.kind } });
      throw error;
    }
  });

  /** "Ask the Admin": the request appears at once on the Admin's PC. */
  router.post('/approvals', guard(), (req, res) => {
    const input = parseInput(approvalRequestSchema, req.body);
    const id = requestApproval(db, clock, actorOf(req), input);
    writeAudit(db, clock, actorOf(req), 'approval.requested', { entity: 'approval', entityId: id, details: { kind: input.kind, value: input.value, summary: input.summary } });
    const admins = adminIds();
    events.broadcast({ type: 'approval.requested', id, summary: input.summary, requestedBy: req.ctx.user!.display_name }, (client) => admins.has(client.userId));
    res.status(201).json({ id });
  });

  router.get('/approvals/pending', guard('approvals.decide'), (_req, res) => {
    res.json(pendingApprovals(db, clock));
  });

  router.get('/approvals/:id', guard(), (req, res) => {
    res.json(getApproval(db, idParam(req.params.id), req.ctx.user!.id, can(req.ctx.user!.role, 'approvals.decide')));
  });

  router.post('/approvals/:id/decide', guard('approvals.decide'), (req, res) => {
    const id = idParam(req.params.id);
    const { approve, note } = parseInput(approvalDecisionSchema, req.body);
    const { requestedBy } = db.transaction(() => {
      const result = decideApproval(db, clock, actorOf(req), id, approve, note);
      writeAudit(db, clock, actorOf(req), approve ? 'approval.approved' : 'approval.declined', { entity: 'approval', entityId: id, details: { note } });
      return result;
    })();
    const admins = adminIds();
    events.broadcast({ type: 'approval.decided', id, approved: approve }, (client) => client.userId === requestedBy || admins.has(client.userId));
    res.json({ ok: true });
  });

  // ---- The day close (FR-C7) and the User's day ----

  router.get('/day-close', guard('dayClose.do'), (_req, res) => {
    res.json(dayCloseDraft(db, clock));
  });

  router.post('/day-close', guard('dayClose.do'), (req, res) => {
    const input = parseInput(dayCloseSchema, req.body);
    const closed = db.transaction(() => {
      const result = closeDay(db, clock, seller(req), input);
      writeAudit(db, clock, actorOf(req), 'day.closed', { entity: 'day_close', entityId: result.id, details: { date: result.date, counts: result.counts, note: input.note } });
      return result;
    })();
    changed('day-close', 'money-accounts');
    res.status(201).json(closed);
  });

  router.get('/day-closes', guard('reports.view'), (_req, res) => {
    res.json(listDayCloses(db));
  });

  router.get('/my-day', guard(), (req, res) => {
    res.json(myDay(db, clock, req.ctx.user!.id));
  });

  // ---- Settings for selling (section 12) ----

  /** Everyone reads them: the sale screen shows the User's limits. */
  router.get('/settings/sales', guard(), (_req, res) => {
    res.json(getSalesSettings(db));
  });

  router.put('/settings/sales', guard('settings.manage'), (req, res) => {
    const input = parseInput(salesSettingsSchema, req.body);
    const before = getSalesSettings(db);
    db.transaction(() => {
      setSalesSettings(db, input);
      writeAudit(db, clock, actorOf(req), 'settings.sales_changed', { details: { before, after: input } });
    })();
    events.broadcast({ type: 'settings.changed' });
    res.json(input);
  });

  return router;
}
