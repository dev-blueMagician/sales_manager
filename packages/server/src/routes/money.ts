/** Currencies and exchange rates, payment methods and money accounts (FR-C1 to FR-C3, FR-C6). */
import { Router, type Request } from 'express';
import {
  can,
  createMoneyAccountSchema,
  createPaymentMethodSchema,
  currencySchema,
  orderSchema,
  rateSchema,
  updateCurrencySchema,
  updateMoneyAccountSchema,
  updatePaymentMethodSchema,
  type DataTopic,
} from '@sm/shared';
import { localDate } from '../clock';
import { idParam, notFound, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import {
  addCurrency,
  createMoneyAccount,
  createPaymentMethod,
  deleteCurrency,
  deleteMoneyAccount,
  deletePaymentMethod,
  getCurrency,
  listCurrencies,
  listMoneyAccounts,
  listPaymentMethods,
  listRates,
  reorderPaymentMethods,
  setRate,
  updateCurrency,
  updateMoneyAccount,
  updatePaymentMethod,
} from '../services/money';

function currencyParam(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value)) throw notFound('That currency');
  return value.toUpperCase();
}

export function moneyRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });
  const audited = (req: Request, action: string, entity: string, entityId: string | number, details: Record<string, unknown>, change: () => void) =>
    db.transaction(() => {
      change();
      writeAudit(db, clock, actorOf(req), action, { entity, entityId, details });
    })();

  // ---- Currencies and rates ----

  /** Everyone needs the currencies and today's rates, to take payments. */
  router.get('/currencies', guard(), (_req, res) => {
    res.json(listCurrencies(db, localDate(clock.now())));
  });

  router.post('/currencies', guard('settings.manage'), (req, res) => {
    const input = parseInput(currencySchema, req.body);
    audited(req, 'currency.added', 'currency', input.code, { ...input }, () => addCurrency(db, clock, actorOf(req), input));
    changed('currencies', 'money-accounts');
    res.status(201).json({ code: input.code });
  });

  router.patch('/currencies/:code', guard('settings.manage'), (req, res) => {
    const code = currencyParam(req.params.code);
    const input = parseInput(updateCurrencySchema, req.body);
    audited(req, 'currency.changed', 'currency', code, { ...input }, () => updateCurrency(db, code, input));
    changed('currencies', 'money-accounts', 'payment-methods');
    res.json({ ok: true });
  });

  router.delete('/currencies/:code', guard('settings.manage'), (req, res) => {
    const code = currencyParam(req.params.code);
    audited(req, 'currency.removed', 'currency', code, {}, () => deleteCurrency(db, code));
    changed('currencies', 'money-accounts');
    res.json({ ok: true });
  });

  router.get('/currencies/:code/rates', guard('settings.manage'), (req, res) => {
    const code = currencyParam(req.params.code);
    if (!getCurrency(db, code)) throw notFound('That currency');
    res.json(listRates(db, code));
  });

  router.put('/currencies/:code/rates', guard('settings.manage'), (req, res) => {
    const code = currencyParam(req.params.code);
    const { date, rate } = parseInput(rateSchema, req.body);
    db.transaction(() => {
      const replaced = setRate(db, clock, actorOf(req), code, date, rate);
      writeAudit(db, clock, actorOf(req), 'rate.set', { entity: 'currency', entityId: code, details: { date, rate, replaced } });
    })();
    changed('currencies');
    res.json({ ok: true });
  });

  // ---- Payment methods ----

  router.get('/payment-methods', guard(), (req, res) => {
    res.json(listPaymentMethods(db, can(req.ctx.user!.role, 'settings.manage')));
  });

  router.post('/payment-methods', guard('settings.manage'), (req, res) => {
    const input = parseInput(createPaymentMethodSchema, req.body);
    let id = 0;
    db.transaction(() => {
      id = createPaymentMethod(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'payment_method.added', { entity: 'payment_method', entityId: id, details: { ...input } });
    })();
    changed('payment-methods', 'money-accounts');
    res.status(201).json({ id });
  });

  // The order route comes before /:id, so "order" is never read as an id.
  router.put('/payment-methods/order', guard('settings.manage'), (req, res) => {
    const { ids } = parseInput(orderSchema, req.body);
    audited(req, 'payment_method.reordered', 'payment_method', '-', { ids }, () => reorderPaymentMethods(db, ids));
    changed('payment-methods');
    res.json({ ok: true });
  });

  router.patch('/payment-methods/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(updatePaymentMethodSchema, req.body);
    audited(req, 'payment_method.changed', 'payment_method', id, { ...input }, () => updatePaymentMethod(db, id, input));
    changed('payment-methods', 'money-accounts');
    res.json({ ok: true });
  });

  router.delete('/payment-methods/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    db.transaction(() => {
      const method = deletePaymentMethod(db, id);
      writeAudit(db, clock, actorOf(req), 'payment_method.removed', { entity: 'payment_method', entityId: id, details: { name: method.name } });
    })();
    changed('payment-methods', 'money-accounts');
    res.json({ ok: true });
  });

  // ---- Money accounts ----

  router.get('/money-accounts', guard('settings.manage'), (_req, res) => {
    res.json(listMoneyAccounts(db));
  });

  router.post('/money-accounts', guard('settings.manage'), (req, res) => {
    const input = parseInput(createMoneyAccountSchema, req.body);
    let id = 0;
    db.transaction(() => {
      id = createMoneyAccount(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'money_account.added', { entity: 'money_account', entityId: id, details: { ...input } });
    })();
    changed('money-accounts');
    res.status(201).json({ id });
  });

  router.patch('/money-accounts/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(updateMoneyAccountSchema, req.body);
    db.transaction(() => {
      const before = updateMoneyAccount(db, id, input);
      writeAudit(db, clock, actorOf(req), 'money_account.changed', {
        entity: 'money_account',
        entityId: id,
        details: { name: before.name, before: { openingBalance: before.opening_balance, openingDate: before.opening_date }, after: input },
      });
    })();
    changed('money-accounts', 'payment-methods');
    res.json({ ok: true });
  });

  router.delete('/money-accounts/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    audited(req, 'money_account.removed', 'money_account', id, {}, () => deleteMoneyAccount(db, id));
    changed('money-accounts');
    res.json({ ok: true });
  });

  return router;
}
