/**
 * What the store owes e-shops (section 9.3). E-shops advertise our goods and bring orders; the customer pays the store,
 * and the store pays each e-shop its commission later. The ledger eshop_commission_entries holds, in the home currency,
 * each order's commission and fee, commission given back on goods that came back, failed deliveries and voids, and
 * the store's payments. Payments cover the orders oldest first (FR-E6).
 *
 * eshop_entries and eshop_settlements hold e-shop orders from before 2026-12-06, when e-shops took the customer's
 * money (migration 9); nothing reads or writes them any more.
 */
import {
  toHome,
  type CommissionKind,
  type DocumentQuery,
  type EshopAccount,
  type EshopBalance,
  type EshopEntryKind,
  type EshopOpenOrder,
  type EshopPaymentInput,
  type EshopPaymentSummary,
  type EshopStatement,
  type EshopTerms,
} from '@sm/shared';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { addAccountEntry, documentRate, getCurrency, getMoneyAccount, homeCurrency } from './money';
import { made, nextNumber } from './records';

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

export interface EshopRow {
  id: number;
  name: string;
  currency_code: string;
  commission_kind: CommissionKind;
  commission_value: number;
  order_fee: number;
  commission_on_delivery: number;
  return_keep_bp: number;
  active: number;
}

export function eshopRow(db: Db, id: number): EshopRow | undefined {
  return db
    .prepare('SELECT id, name, currency_code, commission_kind, commission_value, order_fee, commission_on_delivery, return_keep_bp, active FROM eshops WHERE id = ?')
    .get(id) as EshopRow | undefined;
}

export const eshopTerms = (eshop: EshopRow): EshopTerms => ({
  rule: { kind: eshop.commission_kind, value: eshop.commission_value },
  commissionOnDelivery: eshop.commission_on_delivery === 1,
  orderFee: eshop.order_fee,
  returnKeepBasisPoints: eshop.return_keep_bp,
});

/** The only way into the ledger of what the store owes e-shops. */
export function eshopEntry(
  db: Db,
  clock: Clock,
  actor: Actor,
  entry: { eshopId: number; kind: EshopEntryKind; amount: number; kept?: number; saleId?: number | null; returnId?: number; paymentId?: number; date: string },
): void {
  const kept = entry.kept ?? 0;
  if (entry.amount === 0 && kept === 0) return;
  db.prepare(
    `INSERT INTO eshop_commission_entries (eshop_id, kind, amount, kept, sale_id, return_id, payment_id, business_date, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(entry.eshopId, entry.kind, entry.amount, kept, entry.saleId ?? null, entry.returnId ?? null, entry.paymentId ?? null, entry.date, ...made(clock, actor));
}

// ---- Balances and open orders ----

/**
 * Orders whose commission isn't fully paid. What the store owes for each order after its returns is covered by the
 * payments, and by orders that ended up owing the store something, oldest order first (FR-E6).
 */
function openOrders(db: Db, eshopId: number): EshopOpenOrder[] {
  const orders = db
    .prepare(
      `SELECT s.id, s.number, s.eshop_order_no, s.sale_date, s.total,
         (SELECT sum(amount) FROM eshop_commission_entries WHERE sale_id = s.id) AS own
       FROM sales s WHERE s.eshop_id = ? AND EXISTS (SELECT 1 FROM eshop_commission_entries WHERE sale_id = s.id) ORDER BY s.sale_date, s.id`,
    )
    .all(eshopId) as Array<{ id: number; number: string; eshop_order_no: string | null; sale_date: string; total: number; own: number }>;
  let credit = -(db.prepare('SELECT ifnull(sum(amount), 0) AS n FROM eshop_commission_entries WHERE eshop_id = ? AND sale_id IS NULL').get(eshopId) as { n: number }).n;
  credit += orders.filter((order) => order.own < 0).reduce((sum, order) => sum - order.own, 0);
  const open: EshopOpenOrder[] = [];
  for (const order of orders) {
    if (order.own <= 0) continue;
    const paid = Math.max(0, Math.min(order.own, credit));
    credit -= paid;
    if (order.own - paid > 0) {
      open.push({ saleId: order.id, saleNumber: order.number, orderNo: order.eshop_order_no, date: order.sale_date, total: order.total, owed: order.own, left: order.own - paid });
    }
  }
  return open;
}

export function eshopBalances(db: Db, eshopId?: number): EshopBalance[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.name, e.currency_code,
         (SELECT ifnull(sum(amount), 0) FROM eshop_commission_entries WHERE eshop_id = e.id) AS owed,
         (SELECT max(payment_date) FROM eshop_payments WHERE eshop_id = e.id AND reversed_at IS NULL) AS last_payment
       FROM eshops e WHERE (e.active = 1 OR EXISTS (SELECT 1 FROM eshop_commission_entries WHERE eshop_id = e.id)) ${eshopId ? 'AND e.id = ?' : ''} ORDER BY e.name`,
    )
    .all(...(eshopId ? [eshopId] : [])) as Array<{ id: number; name: string; currency_code: string; owed: number; last_payment: string | null }>;
  return rows.map((row) => {
    const open = openOrders(db, row.id);
    return {
      eshopId: row.id,
      eshopName: row.name,
      currencyCode: row.currency_code,
      owed: row.owed,
      openOrders: open.length,
      oldestOpenDate: open[0]?.date ?? null,
      lastPaymentDate: row.last_payment,
    };
  });
}

const PAYMENT_SELECT = `
  SELECT p.*, e.name AS eshop_name, a.name AS account_name
  FROM eshop_payments p JOIN eshops e ON e.id = p.eshop_id LEFT JOIN money_accounts a ON a.id = p.account_id`;

interface PaymentRow {
  id: number;
  number: string;
  eshop_id: number;
  eshop_name: string;
  payment_date: string;
  account_name: string | null;
  currency_code: string;
  amount: number;
  rate: number;
  home_amount: number;
  difference: number;
  difference_reason: string | null;
  reference: string | null;
  note: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
}

const toPayment = (row: PaymentRow): EshopPaymentSummary => ({
  id: row.id,
  number: row.number,
  eshopId: row.eshop_id,
  eshopName: row.eshop_name,
  date: row.payment_date,
  accountName: row.account_name,
  currencyCode: row.currency_code,
  amount: row.amount,
  rate: row.rate,
  homeAmount: row.home_amount,
  difference: row.difference,
  differenceReason: row.difference_reason,
  reference: row.reference,
  note: row.note,
  reversedAt: row.reversed_at,
  reversalReason: row.reversal_reason,
});

export function eshopAccount(db: Db, eshopId: number): EshopAccount {
  const [balance] = eshopBalances(db, eshopId);
  if (!balance) throw notFound('That e-shop');
  const payments = db.prepare(`${PAYMENT_SELECT} WHERE p.eshop_id = ? ORDER BY p.payment_date DESC, p.id DESC LIMIT 100`).all(eshopId) as PaymentRow[];
  return { balance, openOrders: openOrders(db, eshopId), payments: payments.map(toPayment) };
}

export function listEshopPayments(db: Db, query: DocumentQuery & { eshopId?: number }): { total: number; payments: EshopPaymentSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.eshopId) {
    where.push('p.eshop_id = ?');
    params.push(query.eshopId);
  }
  if (query.from) {
    where.push('p.payment_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('p.payment_date <= ?');
    params.push(query.to);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM eshop_payments p ${clause}`).get(...params) as { n: number }).n;
  const rows = db.prepare(`${PAYMENT_SELECT} ${clause} ORDER BY p.payment_date DESC, p.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as PaymentRow[];
  return { total, payments: rows.map(toPayment) };
}

// ---- Paying an e-shop (FR-E6) ----

export function createEshopPayment(db: Db, clock: Clock, actor: Actor, input: EshopPaymentInput): number {
  if (!eshopRow(db, input.eshopId)) throw fieldError('eshopId', 'No such e-shop');
  const home = homeCurrency(db)!;
  let currency = home.code;
  let rate = documentRate(db, home.code, input.date, null);
  let homeAmount = 0;
  if (input.accountId !== null) {
    const account = getMoneyAccount(db, input.accountId);
    if (!account || account.active !== 1) throw fieldError('accountId', 'Not an active account');
    currency = account.currency_code;
    rate = documentRate(db, currency, input.date, input.rate);
    homeAmount = toHome(input.amount, getCurrency(db, currency)!.decimals, rate, home.decimals);
  }
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO eshop_payments (number, eshop_id, payment_date, account_id, currency_code, amount, rate, home_amount, difference, difference_reason,
             reference, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          nextNumber(db, 'EP', input.date),
          input.eshopId,
          input.date,
          input.accountId,
          currency,
          input.amount,
          rate,
          homeAmount,
          input.difference,
          input.difference === 0 ? null : input.differenceReason,
          input.reference,
          input.note,
          ...made(clock, actor),
        ).lastInsertRowid,
    );
    eshopEntry(db, clock, actor, { eshopId: input.eshopId, kind: 'payment', amount: -homeAmount, paymentId: id, date: input.date });
    eshopEntry(db, clock, actor, { eshopId: input.eshopId, kind: 'difference', amount: -input.difference, paymentId: id, date: input.date });
    if (input.accountId !== null) {
      addAccountEntry(db, clock, actor, { accountId: input.accountId, amount: -input.amount, kind: 'eshop_payment', doc: { type: 'eshop_payment', id, date: input.date } });
    }
    return id;
  })();
}

export function getEshopPayment(db: Db, id: number): EshopPaymentSummary {
  const row = db.prepare(`${PAYMENT_SELECT} WHERE p.id = ?`).get(id) as PaymentRow | undefined;
  if (!row) throw notFound('That payment');
  return toPayment(row);
}

/** Undoes a payment entered by mistake: the money comes back into the account, and the commission is owed again. */
export function reverseEshopPayment(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT id, number, eshop_id, account_id, amount, home_amount, difference, reversed_at FROM eshop_payments WHERE id = ?').get(id) as
      | { id: number; number: string; eshop_id: number; account_id: number | null; amount: number; home_amount: number; difference: number; reversed_at: string | null }
      | undefined;
    if (!row) throw notFound('That payment');
    if (row.reversed_at) throw conflict('It has already been reversed.');
    const today = localDate(clock.now());
    eshopEntry(db, clock, actor, { eshopId: row.eshop_id, kind: 'payment_reversal', amount: row.home_amount + row.difference, paymentId: id, date: today });
    if (row.account_id !== null) {
      addAccountEntry(db, clock, actor, { accountId: row.account_id, amount: row.amount, kind: 'eshop_payment_reversal', doc: { type: 'eshop_payment', id, date: today } });
    }
    db.prepare('UPDATE eshop_payments SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Statement (FR-E7) ----

export function eshopStatement(db: Db, eshopId: number, from: string | null, to: string | null): EshopStatement {
  const eshop = eshopRow(db, eshopId);
  if (!eshop) throw notFound('That e-shop');
  const entries = db
    .prepare(
      `SELECT e.kind, e.amount, e.kept, e.business_date,
         s.number AS sale_number, s.eshop_order_no, s.total,
         r.number AS return_number, p.number AS payment_number, p.reference, p.difference_reason, s.void_reason
       FROM eshop_commission_entries e LEFT JOIN sales s ON s.id = e.sale_id LEFT JOIN customer_returns r ON r.id = e.return_id
       LEFT JOIN eshop_payments p ON p.id = e.payment_id
       WHERE e.eshop_id = ? ORDER BY e.business_date, e.id`,
    )
    .all(eshopId) as Array<{
    kind: EshopEntryKind;
    amount: number;
    kept: number;
    business_date: string;
    sale_number: string | null;
    eshop_order_no: string | null;
    total: number | null;
    return_number: string | null;
    payment_number: string | null;
    reference: string | null;
    difference_reason: string | null;
    void_reason: string | null;
  }>;
  let opening = 0;
  let balance = 0;
  const rows: EshopStatement['rows'] = [];
  const totals = { orders: 0, commission: 0, returned: 0, kept: 0, paid: 0 };
  for (const entry of entries) {
    if (from && entry.business_date < from) {
      opening += entry.amount;
      balance = opening;
      continue;
    }
    if (to && entry.business_date > to) continue;
    balance += entry.amount;
    const isOrder = entry.kind === 'order';
    if (isOrder) {
      totals.orders += entry.total ?? 0;
      totals.commission += entry.amount;
    } else if (entry.kind === 'return' || entry.kind === 'failed' || entry.kind === 'void') {
      totals.returned -= entry.amount;
    } else {
      totals.paid -= entry.amount;
    }
    totals.kept += entry.kept;
    const description =
      entry.kind === 'difference' ? entry.difference_reason : entry.kind === 'void' ? entry.void_reason : entry.kind === 'payment' ? entry.reference : entry.kind === 'return' ? entry.sale_number : null;
    rows.push({
      date: entry.business_date,
      kind: entry.kind,
      number: entry.return_number ?? entry.payment_number ?? entry.sale_number ?? '',
      orderNo: entry.eshop_order_no,
      description,
      total: isOrder ? entry.total : null,
      kept: entry.kept,
      increase: entry.amount > 0 ? entry.amount : 0,
      decrease: entry.amount < 0 ? -entry.amount : 0,
      balance,
    });
  }
  return { eshopName: eshop.name, from, to, opening, rows, closing: balance, totals };
}
