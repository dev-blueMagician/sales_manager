/** Expenses (section 10), money moved between accounts or by the owner, account histories, and what Users may do. */
import { Router } from 'express';
import {
  accountHistoryQuerySchema,
  expenseQuerySchema,
  expenseSchema,
  moneyMovementSchema,
  photoUploadSchema,
  reverseSchema,
  userPermissionsSchema,
  type DataTopic,
} from '@sm/shared';
import { ApiError, idParam, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import {
  accountHistory,
  createExpense,
  createMoneyMovement,
  getExpense,
  getMoneyMovement,
  listExpenses,
  listMoneyMovements,
  reverseMoneyMovement,
  setExpensePhoto,
  voidExpense,
} from '../services/expenses';
import { getUserPermissions, setUserPermissions } from '../services/settings';

export function expenseRoutes(deps: AppDeps): Router {
  const { db, clock, events, images } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });
  const manage = guard('money.manage');

  // ---- Expenses (FR-X1, FR-X2) ----

  router.get('/expenses', guard('expenses.create'), (req, res) => {
    res.json(listExpenses(db, clock, parseInput(expenseQuerySchema, req.query), { userId: req.ctx.user!.id, seesAll: req.ctx.user!.role === 'admin' }));
  });

  router.get('/expenses/:id', guard('expenses.create'), (req, res) => {
    const expense = getExpense(db, idParam(req.params.id));
    if (req.ctx.user!.role !== 'admin' && expense.createdById !== req.ctx.user!.id) throw new ApiError(403, 'FORBIDDEN', "You don't have permission to do that.");
    res.json(expense);
  });

  router.post('/expenses', guard('expenses.create'), (req, res) => {
    const input = parseInput(expenseSchema, req.body);
    const id = db.transaction(() => {
      const newId = createExpense(db, clock, actorOf(req), req.ctx.user!.role, input);
      const expense = getExpense(db, newId);
      writeAudit(db, clock, actorOf(req), 'expense.created', {
        entity: 'expense',
        entityId: newId,
        details: { number: expense.number, category: expense.categoryName, currency: expense.currencyCode, amount: expense.amount },
      });
      return newId;
    })();
    changed('expenses', 'money-accounts');
    res.status(201).json({ id });
  });

  router.post('/expenses/:id/photo', guard('expenses.create'), (req, res) => {
    const id = idParam(req.params.id);
    if (req.ctx.user!.role !== 'admin' && getExpense(db, id).createdById !== req.ctx.user!.id) throw new ApiError(403, 'FORBIDDEN', "You don't have permission to do that.");
    setExpensePhoto(db, images, id, parseInput(photoUploadSchema, req.body));
    changed('expenses');
    res.json({ ok: true });
  });

  router.post('/expenses/:id/void', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = voidExpense(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'expense.voided', { entity: 'expense', entityId: id, details: { number, reason } });
    })();
    changed('expenses', 'money-accounts');
    res.json({ ok: true });
  });

  // ---- Transfers and the owner's money (FR-C6, FR-X3) ----

  router.get('/money-movements', manage, (req, res) => {
    const query = parseInput(expenseQuerySchema, req.query);
    res.json(listMoneyMovements(db, query));
  });

  router.post('/money-movements', manage, (req, res) => {
    const input = parseInput(moneyMovementSchema, req.body);
    const id = db.transaction(() => {
      const newId = createMoneyMovement(db, clock, actorOf(req), input);
      const movement = getMoneyMovement(db, newId);
      writeAudit(db, clock, actorOf(req), `money.${movement.kind}`, {
        entity: 'money_movement',
        entityId: newId,
        details: { number: movement.number, from: movement.fromAccountName, fromAmount: movement.fromAmount, to: movement.toAccountName, toAmount: movement.toAmount },
      });
      return newId;
    })();
    changed('money-accounts');
    res.status(201).json({ id });
  });

  router.post('/money-movements/:id/reverse', manage, (req, res) => {
    const id = idParam(req.params.id);
    const { reason } = parseInput(reverseSchema, req.body);
    db.transaction(() => {
      const number = reverseMoneyMovement(db, clock, actorOf(req), id, reason);
      writeAudit(db, clock, actorOf(req), 'money.reversed', { entity: 'money_movement', entityId: id, details: { number, reason } });
    })();
    changed('money-accounts');
    res.json({ ok: true });
  });

  router.get('/money-accounts/:id/history', manage, (req, res) => {
    const { from, to } = parseInput(accountHistoryQuerySchema, req.query);
    res.json(accountHistory(db, idParam(req.params.id), from ?? null, to ?? null));
  });

  // ---- What Users may do (FR-A3) ----

  router.get('/settings/permissions', guard('settings.manage'), (_req, res) => {
    res.json(getUserPermissions(db));
  });

  router.put('/settings/permissions', guard('settings.manage'), (req, res) => {
    const input = parseInput(userPermissionsSchema, req.body);
    db.transaction(() => {
      setUserPermissions(db, input);
      writeAudit(db, clock, actorOf(req), 'settings.permissions_changed', { details: input });
    })();
    res.json({ ok: true });
  });

  return router;
}
