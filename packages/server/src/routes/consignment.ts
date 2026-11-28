/** Consignment in (section 9.4) and what e-shops owe us (section 9.3): the Admin's documents, accounts and statements. */
import { Router } from 'express';
import {
  consignmentReceiptSchema,
  consignmentTermsSchema,
  consignorPayoutSchema,
  consignorReturnSchema,
  documentQuerySchema,
  eshopSettlementQuerySchema,
  eshopSettlementSchema,
  partnerStatementQuerySchema,
  reverseSchema,
  type DataTopic,
} from '@sm/shared';
import { localDate } from '../clock';
import { idParam, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import {
  consignmentAgeing,
  consignorAccount,
  consignorBalances,
  consignorStatement,
  createConsignmentReceipt,
  createConsignorPayout,
  createConsignorReturn,
  getConsignmentReceipt,
  getConsignorPayout,
  getConsignorReturn,
  listConsignmentReceipts,
  listConsignorPayouts,
  listConsignorReturns,
  reverseConsignmentReceipt,
  reverseConsignorPayout,
  reverseConsignorReturn,
  setConsignmentTerms,
} from '../services/consignment';
import {
  createEshopSettlement,
  eshopAccount,
  eshopBalances,
  eshopStatement,
  getEshopSettlement,
  listEshopSettlements,
  reverseEshopSettlement,
} from '../services/eshopAccounts';
import { getSalesSettings } from '../services/settings';

export function consignmentRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });
  const today = () => localDate(clock.now());
  const manage = guard('consignment.manage');
  const settle = guard('eshops.settlements');

  // ---- Receipts (FR-N1) ----

  router.get('/consignment-receipts', manage, (req, res) => {
    res.json(listConsignmentReceipts(db, parseInput(documentQuerySchema, req.query)));
  });

  router.get('/consignment-receipts/:id', manage, (req, res) => {
    res.json(getConsignmentReceipt(db, idParam(req.params.id)));
  });

  router.post('/consignment-receipts', manage, (req, res) => {
    const input = parseInput(consignmentReceiptSchema, req.body);
    const id = db.transaction(() => {
      const newId = createConsignmentReceipt(db, clock, actorOf(req), input);
      const receipt = getConsignmentReceipt(db, newId);
      writeAudit(db, clock, actorOf(req), 'consignment.received', {
        entity: 'consignment_receipt',
        entityId: newId,
        details: { number: receipt.number, consignor: receipt.consignorName, items: receipt.items },
      });
      return newId;
    })();
    changed('consignment', 'stock', 'products');
    res.status(201).json({ id });
  });

  router.post('/consignment-receipts/:id/reverse', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reverseConsignmentReceipt(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'consignment.reversed', { entity: 'consignment_receipt', entityId: id, details: { number, reason } });
    })();
    changed('consignment', 'stock', 'products');
    res.json({ ok: true });
  });

  router.put('/products/:id/consignment-terms', manage, (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(consignmentTermsSchema, req.body);
    db.transaction(() => {
      setConsignmentTerms(db, clock, id, input);
      writeAudit(db, clock, actorOf(req), 'product.consignment_terms', { entity: 'product', entityId: id, details: { rule: input.rule, minPrice: input.minPrice } });
    })();
    changed('products', 'consignment');
    res.json({ ok: true });
  });

  // ---- Giving goods back (FR-N5) ----

  router.get('/consignor-returns', manage, (req, res) => {
    res.json(listConsignorReturns(db, parseInput(documentQuerySchema, req.query)));
  });

  router.get('/consignor-returns/:id', manage, (req, res) => {
    res.json(getConsignorReturn(db, idParam(req.params.id)));
  });

  router.post('/consignor-returns', manage, (req, res) => {
    const input = parseInput(consignorReturnSchema, req.body);
    const id = db.transaction(() => {
      const newId = createConsignorReturn(db, clock, actorOf(req), input);
      const given = getConsignorReturn(db, newId);
      writeAudit(db, clock, actorOf(req), 'consignor_return.created', {
        entity: 'consignor_return',
        entityId: newId,
        details: { number: given.number, consignor: given.consignorName, items: given.items },
      });
      return newId;
    })();
    changed('consignment', 'stock', 'products');
    res.status(201).json({ id });
  });

  router.post('/consignor-returns/:id/reverse', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reverseConsignorReturn(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'consignor_return.reversed', { entity: 'consignor_return', entityId: id, details: { number, reason } });
    })();
    changed('consignment', 'stock', 'products');
    res.json({ ok: true });
  });

  // ---- What we owe, and payouts (FR-N3, FR-N4) ----

  router.get('/consignor-balances', manage, (_req, res) => {
    res.json(consignorBalances(db));
  });

  router.get('/consignors/:id/account', manage, (req, res) => {
    res.json(consignorAccount(db, idParam(req.params.id)));
  });

  router.get('/consignors/:id/statement', manage, (req, res) => {
    const { from, to } = parseInput(partnerStatementQuerySchema, req.query);
    res.json(consignorStatement(db, idParam(req.params.id), from ?? null, to ?? null));
  });

  router.get('/consignment-ageing', manage, (_req, res) => {
    res.json(consignmentAgeing(db, today(), getSalesSettings(db).consignmentAgeDays));
  });

  router.get('/consignor-payouts', manage, (req, res) => {
    res.json(listConsignorPayouts(db, parseInput(documentQuerySchema, req.query)));
  });

  router.get('/consignor-payouts/:id', manage, (req, res) => {
    res.json(getConsignorPayout(db, idParam(req.params.id)));
  });

  router.post('/consignor-payouts', manage, (req, res) => {
    const input = parseInput(consignorPayoutSchema, req.body);
    const id = db.transaction(() => {
      const newId = createConsignorPayout(db, clock, actorOf(req), input);
      const payout = getConsignorPayout(db, newId);
      writeAudit(db, clock, actorOf(req), 'consignor.paid', {
        entity: 'consignor_payout',
        entityId: newId,
        details: { number: payout.number, consignor: payout.consignorName, amount: payout.amount, entries: payout.entries },
      });
      return newId;
    })();
    changed('consignment', 'money-accounts');
    res.status(201).json({ id });
  });

  router.post('/consignor-payouts/:id/reverse', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reverseConsignorPayout(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'consignor_payout.reversed', { entity: 'consignor_payout', entityId: id, details: { number, reason } });
    })();
    changed('consignment', 'money-accounts');
    res.json({ ok: true });
  });

  // ---- What e-shops owe, and their settlements (FR-E6, FR-E7) ----

  router.get('/eshop-balances', settle, (_req, res) => {
    res.json(eshopBalances(db));
  });

  router.get('/eshops/:id/account', settle, (req, res) => {
    res.json(eshopAccount(db, idParam(req.params.id)));
  });

  router.get('/eshops/:id/statement', settle, (req, res) => {
    const { from, to } = parseInput(partnerStatementQuerySchema, req.query);
    res.json(eshopStatement(db, idParam(req.params.id), from ?? null, to ?? null));
  });

  router.get('/eshop-settlements', settle, (req, res) => {
    res.json(listEshopSettlements(db, parseInput(eshopSettlementQuerySchema, req.query)));
  });

  router.post('/eshop-settlements', settle, (req, res) => {
    const input = parseInput(eshopSettlementSchema, req.body);
    const id = db.transaction(() => {
      const newId = createEshopSettlement(db, clock, actorOf(req), input);
      const settlement = getEshopSettlement(db, newId);
      writeAudit(db, clock, actorOf(req), 'eshop.settled', {
        entity: 'eshop_settlement',
        entityId: newId,
        details: { number: settlement.number, eshop: settlement.eshopName, currency: settlement.currencyCode, amount: settlement.amount, difference: settlement.difference },
      });
      return newId;
    })();
    changed('eshop-accounts', 'money-accounts');
    res.status(201).json({ id });
  });

  router.post('/eshop-settlements/:id/reverse', settle, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reverseEshopSettlement(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'eshop_settlement.reversed', { entity: 'eshop_settlement', entityId: id, details: { number, reason } });
    })();
    changed('eshop-accounts', 'money-accounts');
    res.json({ ok: true });
  });

  return router;
}
