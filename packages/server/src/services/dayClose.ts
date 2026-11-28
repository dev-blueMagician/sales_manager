/**
 * The day close (FR-C7): the day's takings by payment method, and the cash counted in each drawer against what should
 * be there. A difference is booked to the drawer, so its balance then matches the count.
 */
import { formatMoney, toHome, type DayCloseDraft, type DayCloseSummary, type dayCloseSchema, type MyDay } from '@sm/shared';
import type { z } from 'zod';
import { localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { invalid } from '../errors';
import { useApproval } from './approvals';
import { addAccountEntry, getCurrency, homeCurrency, listMoneyAccounts, rateOn } from './money';
import { made } from './records';
import type { Seller } from './sales';
import { getSalesSettings } from './settings';

function summary(db: Db, id: number): DayCloseSummary {
  const row = db
    .prepare('SELECT d.*, u.display_name FROM day_closes d LEFT JOIN users u ON u.id = d.created_by WHERE d.id = ?')
    .get(id) as { id: number; close_date: string; created_at: string; display_name: string | null; note: string | null; sales_count: number; sales_total: number };
  const counts = db
    .prepare('SELECT a.name, a.currency_code, c.expected, c.counted FROM day_close_counts c JOIN money_accounts a ON a.id = c.account_id WHERE c.day_close_id = ? ORDER BY a.currency_code')
    .all(id) as Array<{ name: string; currency_code: string; expected: number; counted: number }>;
  return {
    id: row.id,
    date: row.close_date,
    closedAt: row.created_at,
    closedBy: row.display_name,
    note: row.note,
    salesCount: row.sales_count,
    salesTotal: row.sales_total,
    counts: counts.map((count) => ({ accountName: count.name, currencyCode: count.currency_code, expected: count.expected, counted: count.counted, difference: count.counted - count.expected })),
  };
}

function salesOfDay(db: Db, date: string): { count: number; total: number; discount: number } {
  return db
    .prepare("SELECT count(*) AS count, ifnull(sum(total), 0) AS total, ifnull(sum(discount_total), 0) AS discount FROM sales WHERE sale_date = ? AND status = 'completed'")
    .get(date) as { count: number; total: number; discount: number };
}

export function dayCloseDraft(db: Db, clock: Clock): DayCloseDraft {
  const date = localDate(clock.now());
  const closed = db.prepare('SELECT id FROM day_closes WHERE close_date = ? ORDER BY id DESC').get(date) as { id: number } | undefined;
  const returns = db
    .prepare("SELECT count(DISTINCT r.id) AS count, ifnull(-sum(p.home_amount), 0) AS refunded FROM customer_returns r LEFT JOIN sale_payments p ON p.return_id = r.id AND p.kind = 'refund' WHERE r.return_date = ?")
    .get(date) as { count: number; refunded: number };
  const byMethod = db
    .prepare(
      `SELECT m.name AS method_name, p.currency_code, sum(p.amount) AS amount, sum(p.home_amount) AS home_amount
       FROM sale_payments p LEFT JOIN payment_methods m ON m.id = p.method_id
       WHERE p.business_date = ? AND p.account_id IS NOT NULL
       GROUP BY p.method_id, p.currency_code ORDER BY m.sort_order, p.currency_code`,
    )
    .all(date) as Array<{ method_name: string | null; currency_code: string; amount: number; home_amount: number }>;
  const handed = db.prepare('SELECT ifnull(sum(cash_amount), 0) AS n FROM courier_handovers WHERE handover_date = ?').get(date) as { n: number };
  const cash = listMoneyAccounts(db).filter((account) => account.kind === 'cash' && account.active);
  return {
    date,
    closed: closed ? summary(db, closed.id) : null,
    sales: salesOfDay(db, date),
    returns,
    byMethod: [
      ...byMethod.filter((row) => row.amount !== 0).map((row) => ({ methodName: row.method_name, currencyCode: row.currency_code, amount: row.amount, homeAmount: row.home_amount })),
      ...(handed.n > 0 ? [{ methodName: null, currencyCode: homeCurrency(db)!.code, amount: handed.n, homeAmount: handed.n }] : []),
    ],
    cash: cash.map((account) => ({ accountId: account.id, accountName: account.name, currencyCode: account.currencyCode, expected: account.balance })),
    differenceLimit: getSalesSettings(db).cashDifferenceLimit,
  };
}

export function closeDay(db: Db, clock: Clock, seller: Seller, input: z.infer<typeof dayCloseSchema>): DayCloseSummary {
  const date = localDate(clock.now());
  const accounts = new Map(listMoneyAccounts(db).filter((account) => account.kind === 'cash').map((account) => [account.id, account]));
  input.counts.forEach((count, index) => {
    if (!accounts.has(count.accountId)) throw invalid('Some fields are not valid.', { fields: { [`counts.${index}.accountId`]: 'Not a cash drawer' } });
  });
  const differences = input.counts.map((count) => count.counted - accounts.get(count.accountId)!.balance);
  // The limit is in the home currency, so each drawer's difference is converted at today's rate. A foreign drawer
  // with no rate can't be weighed, so any difference in it counts as over the limit.
  const home = homeCurrency(db)!;
  const total = input.counts.reduce((sum, count, index) => {
    const difference = Math.abs(differences[index]!);
    if (difference === 0) return sum;
    const code = accounts.get(count.accountId)!.currencyCode;
    const rate = rateOn(db, code, date);
    return sum + (rate ? toHome(difference, getCurrency(db, code)!.decimals, rate.rate, home.decimals) : Number.MAX_SAFE_INTEGER);
  }, 0);
  const limit = getSalesSettings(db).cashDifferenceLimit;
  return db.transaction(() => {
    let approvalId: number | null = null;
    if (seller.role !== 'admin' && total > limit) {
      approvalId = useApproval(db, clock, input.approvalId === null ? [] : [input.approvalId], seller.userId, {
        kind: 'cash_difference',
        value: total,
        message:
          total >= Number.MAX_SAFE_INTEGER
            ? 'The cash counted differs from what should be in a drawer that has no exchange rate.'
            : `The cash counted differs by ${formatMoney(total, home)} in all, over the limit of ${formatMoney(limit, home)}.`,
      });
    }
    const sales = salesOfDay(db, date);
    const id = Number(
      db
        .prepare('INSERT INTO day_closes (close_date, note, sales_count, sales_total, approval_id, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(date, input.note, sales.count, sales.total, approvalId, ...made(clock, seller.actor)).lastInsertRowid,
    );
    const insertCount = db.prepare('INSERT INTO day_close_counts (day_close_id, account_id, expected, counted) VALUES (?, ?, ?, ?)');
    input.counts.forEach((count, index) => {
      insertCount.run(id, count.accountId, accounts.get(count.accountId)!.balance, count.counted);
      // The drawer now holds what was counted.
      addAccountEntry(db, clock, seller.actor, { accountId: count.accountId, amount: differences[index]!, kind: 'cash_difference', doc: { type: 'day_close', id, date } });
    });
    return summary(db, id);
  })();
}

export function listDayCloses(db: Db): DayCloseSummary[] {
  return (db.prepare('SELECT id FROM day_closes ORDER BY id DESC LIMIT 60').all() as Array<{ id: number }>).map((row) => summary(db, row.id));
}

/** The User's home screen: their own sales today, and what needs doing (section 11). */
export function myDay(db: Db, clock: Clock, userId: number): MyDay {
  const date = localDate(clock.now());
  const sales = db
    .prepare("SELECT count(*) AS n, ifnull(sum(total), 0) AS total FROM sales WHERE created_by = ? AND sale_date = ? AND status = 'completed'")
    .get(userId, date) as { n: number; total: number };
  const deliveries = db.prepare("SELECT ifnull(sum(status = 'waiting'), 0) AS waiting, ifnull(sum(status = 'out'), 0) AS out FROM deliveries").get() as { waiting: number; out: number };
  const pending = db.prepare("SELECT count(*) AS n FROM approvals WHERE requested_by = ? AND status = 'pending'").get(userId) as { n: number };
  return { sales: sales.n, total: sales.total, deliveriesWaiting: deliveries.waiting, deliveriesOut: deliveries.out, pendingApprovals: pending.n };
}
