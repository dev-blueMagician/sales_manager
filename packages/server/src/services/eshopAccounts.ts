/**
 * What e-shops owe us (section 9.3). The ledger eshop_entries holds, in the home currency, each order (the customer's
 * money less the commission and the fee per order), goods coming back, failed deliveries and voids, and the e-shop's
 * payments. Payments settle the orders oldest first (FR-E6).
 */
import {
  toHome,
  type CommissionKind,
  type DocumentQuery,
  type EshopAccount,
  type EshopBalance,
  type EshopEntryKind,
  type EshopOpenOrder,
  type EshopSettlementInput,
  type EshopSettlementSummary,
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

export function eshopEntry(
  db: Db,
  clock: Clock,
  actor: Actor,
  entry: { eshopId: number; kind: EshopEntryKind; amount: number; fee?: number; saleId?: number | null; returnId?: number; settlementId?: number; date: string },
): void {
  const fee = entry.fee ?? 0;
  if (entry.amount === 0 && fee === 0) return;
  db.prepare(
    `INSERT INTO eshop_entries (eshop_id, kind, amount, fee, sale_id, return_id, settlement_id, business_date, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(entry.eshopId, entry.kind, entry.amount, fee, entry.saleId ?? null, entry.returnId ?? null, entry.settlementId ?? null, entry.date, ...made(clock, actor));
}

// ---- Balances and open orders ----

/**
 * Orders with something still owed for them. What each order is owed after its returns is paid by the e-shop's
 * settlements, and by orders that ended up owing it something, oldest order first (FR-E6).
 */
function openOrders(db: Db, eshopId: number): EshopOpenOrder[] {
  const orders = db
    .prepare(
      `SELECT s.id, s.number, s.eshop_order_no, s.sale_date, s.total, s.eshop_commission + s.eshop_order_fee AS commission,
         (SELECT sum(amount) FROM eshop_entries WHERE sale_id = s.id) AS own
       FROM sales s WHERE s.eshop_id = ? AND EXISTS (SELECT 1 FROM eshop_entries WHERE sale_id = s.id) ORDER BY s.sale_date, s.id`,
    )
    .all(eshopId) as Array<{ id: number; number: string; eshop_order_no: string | null; sale_date: string; total: number; commission: number; own: number }>;
  let credit = -(db.prepare('SELECT ifnull(sum(amount), 0) AS n FROM eshop_entries WHERE eshop_id = ? AND sale_id IS NULL').get(eshopId) as { n: number }).n;
  credit += orders.filter((order) => order.own < 0).reduce((sum, order) => sum - order.own, 0);
  const open: EshopOpenOrder[] = [];
  for (const order of orders) {
    if (order.own <= 0) continue;
    const paid = Math.max(0, Math.min(order.own, credit));
    credit -= paid;
    if (order.own - paid > 0) {
      open.push({ saleId: order.id, saleNumber: order.number, orderNo: order.eshop_order_no, date: order.sale_date, total: order.total, commission: order.commission, due: order.own, left: order.own - paid });
    }
  }
  return open;
}

export function eshopBalances(db: Db, eshopId?: number): EshopBalance[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.name, e.currency_code,
         (SELECT ifnull(sum(amount), 0) FROM eshop_entries WHERE eshop_id = e.id) AS owed,
         (SELECT max(settlement_date) FROM eshop_settlements WHERE eshop_id = e.id AND reversed_at IS NULL) AS last_settlement
       FROM eshops e WHERE (e.active = 1 OR EXISTS (SELECT 1 FROM eshop_entries WHERE eshop_id = e.id)) ${eshopId ? 'AND e.id = ?' : ''} ORDER BY e.name`,
    )
    .all(...(eshopId ? [eshopId] : [])) as Array<{ id: number; name: string; currency_code: string; owed: number; last_settlement: string | null }>;
  return rows.map((row) => {
    const open = openOrders(db, row.id);
    return {
      eshopId: row.id,
      eshopName: row.name,
      currencyCode: row.currency_code,
      owed: row.owed,
      openOrders: open.length,
      oldestOpenDate: open[0]?.date ?? null,
      lastSettlementDate: row.last_settlement,
    };
  });
}

const SETTLEMENT_SELECT = `
  SELECT st.*, e.name AS eshop_name, a.name AS account_name
  FROM eshop_settlements st JOIN eshops e ON e.id = st.eshop_id LEFT JOIN money_accounts a ON a.id = st.account_id`;

interface SettlementRow {
  id: number;
  number: string;
  eshop_id: number;
  eshop_name: string;
  settlement_date: string;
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

const toSettlement = (row: SettlementRow): EshopSettlementSummary => ({
  id: row.id,
  number: row.number,
  eshopId: row.eshop_id,
  eshopName: row.eshop_name,
  date: row.settlement_date,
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
  const settlements = db.prepare(`${SETTLEMENT_SELECT} WHERE st.eshop_id = ? ORDER BY st.settlement_date DESC, st.id DESC LIMIT 100`).all(eshopId) as SettlementRow[];
  return { balance, openOrders: openOrders(db, eshopId), settlements: settlements.map(toSettlement) };
}

export function listEshopSettlements(db: Db, query: DocumentQuery & { eshopId?: number }): { total: number; settlements: EshopSettlementSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.eshopId) {
    where.push('st.eshop_id = ?');
    params.push(query.eshopId);
  }
  if (query.from) {
    where.push('st.settlement_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('st.settlement_date <= ?');
    params.push(query.to);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM eshop_settlements st ${clause}`).get(...params) as { n: number }).n;
  const rows = db.prepare(`${SETTLEMENT_SELECT} ${clause} ORDER BY st.settlement_date DESC, st.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as SettlementRow[];
  return { total, settlements: rows.map(toSettlement) };
}

// ---- Settlements (FR-E6) ----

export function createEshopSettlement(db: Db, clock: Clock, actor: Actor, input: EshopSettlementInput): number {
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
          `INSERT INTO eshop_settlements (number, eshop_id, settlement_date, account_id, currency_code, amount, rate, home_amount, difference, difference_reason,
             reference, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          nextNumber(db, 'ES', input.date),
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
    eshopEntry(db, clock, actor, { eshopId: input.eshopId, kind: 'settlement', amount: -homeAmount, settlementId: id, date: input.date });
    eshopEntry(db, clock, actor, { eshopId: input.eshopId, kind: 'difference', amount: -input.difference, settlementId: id, date: input.date });
    if (input.accountId !== null) {
      addAccountEntry(db, clock, actor, { accountId: input.accountId, amount: input.amount, kind: 'eshop_settlement', doc: { type: 'eshop_settlement', id, date: input.date } });
    }
    return id;
  })();
}

export function getEshopSettlement(db: Db, id: number): EshopSettlementSummary {
  const row = db.prepare(`${SETTLEMENT_SELECT} WHERE st.id = ?`).get(id) as SettlementRow | undefined;
  if (!row) throw notFound('That settlement');
  return toSettlement(row);
}

/** Undoes a settlement entered by mistake: the money leaves the account again, and the orders are owed again. */
export function reverseEshopSettlement(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT id, number, eshop_id, account_id, amount, home_amount, difference, reversed_at FROM eshop_settlements WHERE id = ?').get(id) as
      | { id: number; number: string; eshop_id: number; account_id: number | null; amount: number; home_amount: number; difference: number; reversed_at: string | null }
      | undefined;
    if (!row) throw notFound('That settlement');
    if (row.reversed_at) throw conflict('It has already been reversed.');
    const today = localDate(clock.now());
    eshopEntry(db, clock, actor, { eshopId: row.eshop_id, kind: 'settlement_reversal', amount: row.home_amount + row.difference, settlementId: id, date: today });
    if (row.account_id !== null) {
      addAccountEntry(db, clock, actor, { accountId: row.account_id, amount: -row.amount, kind: 'eshop_settlement_reversal', doc: { type: 'eshop_settlement', id, date: today } });
    }
    db.prepare('UPDATE eshop_settlements SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Statement (FR-E7) ----

export function eshopStatement(db: Db, eshopId: number, from: string | null, to: string | null): EshopStatement {
  const eshop = eshopRow(db, eshopId);
  if (!eshop) throw notFound('That e-shop');
  const entries = db
    .prepare(
      `SELECT e.kind, e.amount, e.fee, e.business_date,
         s.number AS sale_number, s.eshop_order_no, s.total, s.eshop_commission + s.eshop_order_fee AS commission,
         r.number AS return_number, st.number AS settlement_number, st.reference, st.difference_reason, s.void_reason
       FROM eshop_entries e LEFT JOIN sales s ON s.id = e.sale_id LEFT JOIN customer_returns r ON r.id = e.return_id
       LEFT JOIN eshop_settlements st ON st.id = e.settlement_id
       WHERE e.eshop_id = ? ORDER BY e.business_date, e.id`,
    )
    .all(eshopId) as Array<{
    kind: EshopEntryKind;
    amount: number;
    fee: number;
    business_date: string;
    sale_number: string | null;
    eshop_order_no: string | null;
    total: number | null;
    commission: number | null;
    return_number: string | null;
    settlement_number: string | null;
    reference: string | null;
    difference_reason: string | null;
    void_reason: string | null;
  }>;
  let opening = 0;
  let balance = 0;
  const rows: EshopStatement['rows'] = [];
  const totals = { orders: 0, returns: 0, commission: 0, fees: 0, settled: 0 };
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
      totals.commission += entry.commission ?? 0;
    } else if (entry.kind === 'return' || entry.kind === 'failed' || entry.kind === 'void') {
      totals.returns -= entry.amount;
    } else {
      totals.settled -= entry.amount;
    }
    totals.fees += entry.fee;
    const description =
      entry.kind === 'difference' ? entry.difference_reason : entry.kind === 'void' ? entry.void_reason : entry.kind === 'settlement' ? entry.reference : entry.kind === 'return' ? entry.sale_number : null;
    rows.push({
      date: entry.business_date,
      kind: entry.kind,
      number: entry.return_number ?? entry.settlement_number ?? entry.sale_number ?? '',
      orderNo: entry.eshop_order_no,
      description,
      total: isOrder ? entry.total : null,
      commission: isOrder ? entry.commission : null,
      fee: entry.fee,
      increase: entry.amount > 0 ? entry.amount : 0,
      decrease: entry.amount < 0 ? -entry.amount : 0,
      balance,
    });
  }
  return { eshopName: eshop.name, from, to, opening, rows, closing: balance, totals };
}
