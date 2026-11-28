/**
 * Customer returns and exchanges (section 9.5). Goods come back at exactly the cost they left at, so profit stays
 * right; the refund is the price paid for them after discounts. An exchange is a return and a new sale in one step.
 */
import { consignorPayout, eshopReturn, formatMoney, toHome, valueOut, type ReturnDetail, type ReturnInput, type SaleInput } from '@sm/shared';
import { localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import { useApproval } from './approvals';
import { consignmentTerms, consignorEntry } from './consignment';
import { eshopEntry, eshopRow } from './eshopAccounts';
import { homeCurrency } from './money';
import { addDays, made, nextNumber } from './records';
import { createSale, recordMoney, resolvePayment, type Seller } from './sales';
import { getSalesSettings } from './settings';
import { locationId, receiveStock, unitCostNow } from './stock';

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

interface SaleLineRow {
  id: number;
  sale_id: number;
  variant_id: number;
  quantity: number;
  net: number;
  cost: number;
  payout: number;
  commission: number;
  consignor_id: number | null;
}

/** What is left of a sale line after earlier returns: its quantity, refund, cost, payout and e-shop commission. */
function remainingOf(db: Db, line: SaleLineRow) {
  const back = db
    .prepare(
      `SELECT ifnull(sum(quantity), 0) AS quantity, ifnull(sum(refund), 0) AS refund, ifnull(sum(cost), 0) AS cost, ifnull(sum(payout), 0) AS payout,
         ifnull(sum(commission), 0) AS commission FROM return_lines WHERE sale_line_id = ?`,
    )
    .get(line.id) as { quantity: number; refund: number; cost: number; payout: number; commission: number };
  return {
    quantity: line.quantity - back.quantity,
    net: line.net - back.refund,
    cost: line.cost - back.cost,
    payout: line.payout - back.payout,
    commission: line.commission - back.commission,
  };
}

/** The share of `total` for `quantity` of `left` items: the last item takes exactly what remains. */
const share = (total: number, left: number, quantity: number) => (left === quantity ? total : valueOut({ quantity: left, value: total }, quantity, 0));

/**
 * Takes goods back (FR-S13). With `refund`, the money goes back now (FR-S14); in an exchange the credit pays the new
 * sale instead. Returns the return's id and its credit.
 */
export function createReturn(db: Db, clock: Clock, seller: Seller, input: ReturnInput, mode: 'refund' | 'exchange', moreApprovals: readonly number[] = []): { id: number; credit: number } {
  const { actor } = seller;
  const today = localDate(clock.now());
  const settings = getSalesSettings(db);
  if (!db.prepare('SELECT 1 FROM return_reasons WHERE id = ?').get(input.reasonId)) throw fieldError('reasonId', 'No such reason');

  let sale: { id: number; number: string; status: string; sale_date: string; customer_id: number | null; eshop_id: number | null } | undefined;
  if (input.saleId !== null) {
    sale = db.prepare('SELECT id, number, status, sale_date, customer_id, eshop_id FROM sales WHERE id = ?').get(input.saleId) as typeof sale;
    if (!sale) throw fieldError('saleId', 'No such sale');
    if (sale.status !== 'completed') throw conflict('That sale was voided, or its delivery failed: there is nothing to return.');
    const delivery = db.prepare('SELECT status FROM deliveries WHERE sale_id = ?').get(sale.id) as { status: string } | undefined;
    if (delivery && delivery.status !== 'delivered') throw conflict("That sale hasn't been delivered yet. If the delivery failed, mark it failed on the Deliveries page.");
    // The e-shop took the customer's money, so it refunds them; we take the goods back and it owes us less (FR-E5).
    if (sale.eshop_id !== null) {
      if (mode === 'exchange') throw conflict("Goods from an e-shop order can't be exchanged here: take them back, and the e-shop refunds its customer.");
      if (input.refunds.length > 0) throw fieldError('refunds', 'The e-shop refunds its customer: no money is paid back here');
    }
  }

  // Each line's refund, cost and payout: a share of what the sale line has left, or for a return without the sale,
  // the price typed and the item's cost now.
  const store = locationId(db, 'store');
  const damaged = locationId(db, 'damaged');
  const lines = input.lines.map((line, index) => {
    if (sale) {
      if (line.saleLineId === null) throw fieldError(`lines.${index}.saleLineId`, 'Pick the line of the sale');
      const saleLine = db.prepare('SELECT id, sale_id, variant_id, quantity, net, cost, payout, commission, consignor_id FROM sale_lines WHERE id = ?').get(line.saleLineId) as
        | SaleLineRow
        | undefined;
      if (!saleLine || saleLine.sale_id !== sale.id || saleLine.variant_id !== line.variantId) throw fieldError(`lines.${index}.saleLineId`, 'Not a line of that sale');
      const left = remainingOf(db, saleLine);
      const earlier = input.lines.slice(0, index).filter((other) => other.saleLineId === line.saleLineId).reduce((sum, other) => sum + other.quantity, 0);
      if (line.quantity + earlier > left.quantity) throw fieldError(`lines.${index}.quantity`, `Only ${left.quantity} left to return`);
      return {
        ...line,
        refund: share(left.net, left.quantity, line.quantity),
        cost: share(left.cost, left.quantity, line.quantity),
        payout: share(left.payout, left.quantity, line.quantity),
        commission: share(left.commission, left.quantity, line.quantity),
        consignorId: saleLine.consignor_id,
      };
    }
    if (line.unitRefund === null) throw fieldError(`lines.${index}.unitRefund`, 'Type the price paid');
    const variant = db.prepare('SELECT product_id FROM variants WHERE id = ?').get(line.variantId) as { product_id: number } | undefined;
    if (!variant) throw fieldError(`lines.${index}.variantId`, 'No such item');
    const refund = line.unitRefund * line.quantity;
    // A consignor's item without its sale: what they were owed for it is taken to follow its rule at the price paid.
    const terms = consignmentTerms(db, variant.product_id);
    if (terms) {
      const payout = consignorPayout(terms.rule, refund, line.quantity);
      return { ...line, refund, cost: payout, payout, commission: 0, consignorId: terms.consignorId };
    }
    return { ...line, refund, cost: unitCostNow(db, line.variantId) * line.quantity, payout: 0, commission: 0, consignorId: null };
  });
  const credit = lines.reduce((sum, line) => sum + line.refund, 0);

  // After the return period, or without the sale, a User needs the Admin (FR-S16).
  const late = sale ? addDays(sale.sale_date, settings.returnPeriodDays) < today : true;
  const needsApproval = seller.role !== 'admin' && late;

  return db.transaction(() => {
    if (needsApproval) {
      useApproval(db, clock, [...(input.approvalId === null ? [] : [input.approvalId]), ...moreApprovals], seller.userId, {
        kind: 'return',
        value: credit,
        subjectId: input.saleId,
        message: sale
          ? `A return of ${formatMoney(credit, homeCurrency(db)!)} on sale ${sale.number}, after the return period of ${settings.returnPeriodDays} days.`
          : `A return of ${formatMoney(credit, homeCurrency(db)!)} without the sale.`,
      });
    }
    const number = nextNumber(db, 'R', today);
    const id = Number(
      db
        .prepare(
          `INSERT INTO customer_returns (number, sale_id, customer_id, return_date, reason_id, credit, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(number, input.saleId, input.customerId ?? sale?.customer_id ?? null, today, input.reasonId, credit, input.note, ...made(clock, actor))
        .lastInsertRowid,
    );
    const doc = { type: 'return', id, date: today };
    const insertLine = db.prepare(
      `INSERT INTO return_lines (return_id, sale_line_id, variant_id, quantity, condition, refund, cost, payout, damage_report_id, commission)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const damageReason = (db.prepare('SELECT id FROM damage_reasons WHERE active = 1 ORDER BY sort_order, id').get() as { id: number } | undefined)?.id;
    for (const line of lines) {
      // Goods that can be sold again go back on the shelf; damaged ones wait for the Admin's decision (FR-G8).
      receiveStock(db, clock, actor, {
        variantId: line.variantId,
        locationId: line.condition === 'resell' ? store : damaged,
        quantity: line.quantity,
        value: line.cost,
        kind: 'customer_return',
        doc,
      });
      let reportId: number | null = null;
      if (line.condition === 'damaged' && damageReason !== undefined) {
        reportId = Number(
          db
            .prepare(
              `INSERT INTO damage_reports (number, variant_id, quantity, reason_id, note, status, created_at, created_by, created_device)
               VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
            )
            .run(nextNumber(db, 'DMG', today), line.variantId, line.quantity, damageReason, `Brought back damaged by a customer: ${number}`, ...made(clock, actor)).lastInsertRowid,
        );
      }
      const lineId = Number(
        insertLine.run(id, line.saleLineId, line.variantId, line.quantity, line.condition, line.refund, line.cost, line.payout, reportId, line.commission).lastInsertRowid,
      );
      // The consignor is no longer owed for it: before a payout that cancels it, after one it comes off the next (FR-N4).
      if (line.consignorId !== null) consignorEntry(db, clock, actor, { consignorId: line.consignorId, kind: 'return', amount: -line.payout, returnLineId: lineId, date: today });
    }
    if (sale && sale.eshop_id !== null) {
      const keep = eshopRow(db, sale.eshop_id)!.return_keep_bp;
      const changes = lines.map((line) => eshopReturn(line.refund, line.commission, keep));
      eshopEntry(db, clock, actor, {
        eshopId: sale.eshop_id,
        kind: 'return',
        amount: changes.reduce((sum, change) => sum + change.change, 0),
        fee: changes.reduce((sum, change) => sum + change.kept, 0),
        saleId: sale.id,
        returnId: id,
        date: today,
      });
    } else if (mode === 'refund') {
      refund(db, clock, seller, { returnId: id, saleId: input.saleId, amount: credit, refunds: input.refunds, today });
    }
    return { id, credit };
  })();
}

/**
 * Pays money back (FR-S14), in any methods and currencies; together they must come to `amount` in the home currency,
 * give or take the rounding of a conversion.
 */
export function refund(
  db: Db,
  clock: Clock,
  seller: Seller,
  args: { returnId: number; saleId: number | null; amount: number; refunds: ReturnInput['refunds']; today: string },
): void {
  const home = homeCurrency(db)!;
  const resolved = args.refunds.map((payment, index) => resolvePayment(db, seller, payment, args.today, `refunds.${index}`));
  const homeAmounts = resolved.map((payment) => toHome(payment.amount, payment.decimals, payment.rate, home.decimals));
  const total = homeAmounts.reduce((sum, value) => sum + value, 0);
  const tolerance = resolved.reduce((sum, payment) => sum + (payment.currencyCode === home.code ? 0 : toHome(1, payment.decimals, payment.rate, home.decimals) + 1), 0);
  if (Math.abs(total - args.amount) > tolerance) {
    throw fieldError('refunds', args.amount === 0 ? 'Nothing is to be refunded' : 'The refunds must add up to what is owed back');
  }
  resolved.forEach((payment, index) => {
    recordMoney(db, clock, seller.actor, {
      saleId: args.saleId,
      returnId: args.returnId,
      kind: 'refund',
      methodId: payment.methodId,
      accountId: payment.accountId,
      currencyCode: payment.currencyCode,
      amount: -payment.amount,
      rate: payment.rate,
      homeAmount: -homeAmounts[index]!,
      date: args.today,
    });
  });
}

/**
 * An exchange (FR-S15): the goods come back, and their value pays the new sale. If they were worth more, the rest is
 * refunded with the return's refunds; if less, the new sale's payments pay the difference.
 */
export function createExchange(db: Db, clock: Clock, seller: Seller, input: { return: ReturnInput; sale: SaleInput }): { returnId: number; saleId: number } {
  return db.transaction(() => {
    const returned = createReturn(db, clock, seller, input.return, 'exchange', input.sale.approvalIds);
    const sale = createSale(db, clock, seller, input.sale, { returnId: returned.id, credit: returned.credit });
    db.prepare('UPDATE customer_returns SET exchange_sale_id = ? WHERE id = ?').run(sale.id, returned.id);
    if (sale.creditLeft > 0 || input.return.refunds.length > 0) {
      refund(db, clock, seller, { returnId: returned.id, saleId: input.return.saleId, amount: sale.creditLeft, refunds: input.return.refunds, today: localDate(clock.now()) });
    }
    return { returnId: returned.id, saleId: sale.id };
  })();
}

export function getReturn(db: Db, id: number): ReturnDetail {
  const row = db
    .prepare(
      `SELECT r.*, s.number AS sale_number, c.name AS customer_name, rr.name AS reason_name, x.number AS exchange_number, u.username
       FROM customer_returns r LEFT JOIN sales s ON s.id = r.sale_id LEFT JOIN customers c ON c.id = r.customer_id
       JOIN return_reasons rr ON rr.id = r.reason_id LEFT JOIN sales x ON x.id = r.exchange_sale_id LEFT JOIN users u ON u.id = r.created_by
       WHERE r.id = ?`,
    )
    .get(id) as
    | {
        id: number;
        number: string;
        return_date: string;
        sale_id: number | null;
        sale_number: string | null;
        customer_name: string | null;
        reason_name: string;
        credit: number;
        exchange_sale_id: number | null;
        exchange_number: string | null;
        note: string | null;
        username: string | null;
      }
    | undefined;
  if (!row) throw notFound('That return');
  const lines = db
    .prepare(
      `SELECT p.title, v.sku, s.name AS size_name, c.name AS colour_name, l.quantity, l.condition, l.refund
       FROM return_lines l JOIN variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
       LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id WHERE l.return_id = ? ORDER BY l.id`,
    )
    .all(id) as Array<{ title: string; sku: string; size_name: string | null; colour_name: string | null; quantity: number; condition: 'resell' | 'damaged'; refund: number }>;
  const refunds = db
    .prepare(
      `SELECT p.id, p.kind, m.name AS method_name, p.currency_code, p.amount, p.rate, p.home_amount
       FROM sale_payments p LEFT JOIN payment_methods m ON m.id = p.method_id WHERE p.return_id = ? AND p.kind = 'refund' ORDER BY p.id`,
    )
    .all(id) as Array<{ id: number; kind: 'refund'; method_name: string | null; currency_code: string; amount: number; rate: number; home_amount: number }>;
  return {
    id: row.id,
    number: row.number,
    date: row.return_date,
    saleId: row.sale_id,
    saleNumber: row.sale_number,
    customerName: row.customer_name,
    reasonName: row.reason_name,
    credit: row.credit,
    refunded: -refunds.reduce((sum, r) => sum + r.home_amount, 0),
    exchangeSaleId: row.exchange_sale_id,
    exchangeSaleNumber: row.exchange_number,
    note: row.note,
    createdBy: row.username,
    lines: lines.map((line) => ({ title: line.title, sku: line.sku, sizeName: line.size_name, colourName: line.colour_name, quantity: line.quantity, condition: line.condition, refund: line.refund })),
    refunds: refunds.map((r) => ({ id: r.id, kind: r.kind, methodName: r.method_name, currencyCode: r.currency_code, amount: r.amount, rate: r.rate, homeAmount: r.home_amount })),
  };
}

export function listReturns(db: Db, clock: Clock, viewer: { userId: number; seesAll: boolean }): ReturnDetail[] {
  const ids = viewer.seesAll
    ? (db.prepare('SELECT id FROM customer_returns ORDER BY id DESC LIMIT 200').all() as Array<{ id: number }>)
    : (db.prepare('SELECT id FROM customer_returns WHERE created_by = ? AND return_date = ? ORDER BY id DESC').all(viewer.userId, localDate(clock.now())) as Array<{ id: number }>);
  return ids.map((row) => getReturn(db, row.id));
}

