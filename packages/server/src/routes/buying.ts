/** Purchases, payments to suppliers, returns to suppliers, and what we owe (section 7). */
import { Router } from 'express';
import {
  allocationSchema,
  documentQuerySchema,
  purchaseSchema,
  reverseSchema,
  statementQuerySchema,
  supplierPaymentSchema,
  supplierReturnSchema,
  type DataTopic,
} from '@sm/shared';
import { localDate } from '../clock';
import { idParam, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import {
  addAllocation,
  createSupplierPayment,
  createSupplierReturn,
  getPurchase,
  getSupplierPayment,
  getSupplierReturn,
  listPurchases,
  listSupplierPayments,
  listSupplierReturns,
  payablesDue,
  postPurchase,
  removeAllocation,
  reversePurchase,
  reverseSupplierPayment,
  reverseSupplierReturn,
  supplierAccount,
  supplierBalances,
  supplierStatement,
} from '../services/buying';

export function buyingRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });
  const today = () => localDate(clock.now());
  const manage = guard('purchases.manage');

  // ---- Purchases ----

  router.get('/purchases', manage, (req, res) => {
    res.json(listPurchases(db, parseInput(documentQuerySchema, req.query)));
  });

  router.get('/purchases/:id', manage, (req, res) => {
    res.json(getPurchase(db, idParam(req.params.id)));
  });

  router.post('/purchases', manage, (req, res) => {
    const input = parseInput(purchaseSchema, req.body);
    const id = db.transaction(() => {
      const newId = postPurchase(db, clock, actorOf(req), input);
      const purchase = getPurchase(db, newId);
      writeAudit(db, clock, actorOf(req), 'purchase.posted', {
        entity: 'purchase',
        entityId: newId,
        details: { number: purchase.number, supplier: purchase.supplierName, currency: purchase.currencyCode, total: purchase.total, paidNow: input.payments.map((part) => ({ accountId: part.accountId, amount: part.amount })) },
      });
      return newId;
    })();
    changed('purchases', 'payables', 'stock', 'products', 'money-accounts');
    res.status(201).json({ id });
  });

  router.post('/purchases/:id/reverse', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reversePurchase(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'purchase.reversed', { entity: 'purchase', entityId: id, details: { number, reason } });
    })();
    changed('purchases', 'payables', 'stock', 'products');
    res.json({ ok: true });
  });

  // ---- Payments to suppliers ----

  router.get('/supplier-payments', manage, (req, res) => {
    res.json(listSupplierPayments(db, parseInput(documentQuerySchema, req.query)));
  });

  router.get('/supplier-payments/:id', manage, (req, res) => {
    res.json(getSupplierPayment(db, idParam(req.params.id)));
  });

  router.post('/supplier-payments', manage, (req, res) => {
    const input = parseInput(supplierPaymentSchema, req.body);
    const id = db.transaction(() => {
      const newId = createSupplierPayment(db, clock, actorOf(req), input);
      const payment = getSupplierPayment(db, newId);
      writeAudit(db, clock, actorOf(req), 'supplier_payment.made', {
        entity: 'supplier_payment',
        entityId: newId,
        details: { number: payment.number, supplier: payment.supplierName, currency: payment.currencyCode, amount: payment.amount, account: payment.accountName },
      });
      return newId;
    })();
    changed('payables', 'purchases', 'money-accounts');
    res.status(201).json({ id });
  });

  router.post('/supplier-payments/:id/reverse', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reverseSupplierPayment(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'supplier_payment.reversed', { entity: 'supplier_payment', entityId: id, details: { number, reason } });
    })();
    changed('payables', 'purchases', 'money-accounts');
    res.json({ ok: true });
  });

  router.post('/supplier-allocations', manage, (req, res) => {
    const input = parseInput(allocationSchema, req.body);
    db.transaction(() => {
      addAllocation(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'allocation.added', { entity: 'purchase', entityId: input.purchaseId, details: { ...input } });
    })();
    changed('payables', 'purchases');
    res.status(201).json({ ok: true });
  });

  router.delete('/supplier-allocations/:id', manage, (req, res) => {
    const id = idParam(req.params.id);
    db.transaction(() => {
      const allocation = removeAllocation(db, id);
      writeAudit(db, clock, actorOf(req), 'allocation.removed', {
        entity: 'purchase',
        entityId: allocation.purchaseId,
        details: { purchase: allocation.purchaseNumber, from: allocation.docNumber, amount: allocation.amount },
      });
    })();
    changed('payables', 'purchases');
    res.json({ ok: true });
  });

  // ---- Returns to suppliers ----

  router.get('/supplier-returns', manage, (req, res) => {
    res.json(listSupplierReturns(db, parseInput(documentQuerySchema, req.query)));
  });

  router.get('/supplier-returns/:id', manage, (req, res) => {
    res.json(getSupplierReturn(db, idParam(req.params.id)));
  });

  router.post('/supplier-returns', manage, (req, res) => {
    const input = parseInput(supplierReturnSchema, req.body);
    const id = db.transaction(() => {
      const newId = createSupplierReturn(db, clock, actorOf(req), input);
      const record = getSupplierReturn(db, newId);
      writeAudit(db, clock, actorOf(req), 'supplier_return.made', {
        entity: 'supplier_return',
        entityId: newId,
        details: { number: record.number, supplier: record.supplierName, amount: record.amount, settlement: input.settlement },
      });
      return newId;
    })();
    changed('payables', 'purchases', 'stock', 'products', 'money-accounts', 'damage');
    res.status(201).json({ id });
  });

  router.post('/supplier-returns/:id/reverse', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reverseSupplierReturn(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'supplier_return.reversed', { entity: 'supplier_return', entityId: id, details: { number, reason } });
    })();
    changed('payables', 'purchases', 'stock', 'products', 'money-accounts', 'damage');
    res.json({ ok: true });
  });

  // ---- What we owe ----

  router.get('/payables', manage, (_req, res) => {
    res.json(supplierBalances(db, today()));
  });

  router.get('/payables/due', manage, (_req, res) => {
    res.json(payablesDue(db, today()));
  });

  router.get('/suppliers/:id/account', manage, (req, res) => {
    res.json(supplierAccount(db, idParam(req.params.id), today()));
  });

  router.get('/suppliers/:id/statement', manage, (req, res) => {
    const { currency, from, to } = parseInput(statementQuerySchema, req.query);
    res.json(supplierStatement(db, idParam(req.params.id), currency, from ?? null, to ?? null));
  });

  return router;
}
