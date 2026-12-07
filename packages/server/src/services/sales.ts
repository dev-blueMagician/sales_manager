/**
 * Sales (section 9.1, 9.2): saving a sale in one transaction (FR-S6), voiding it (FR-S9), and reading sales back.
 * Each line keeps its prices and its cost at that moment, so later changes never change past sales or profit.
 */
import {
  consignmentPriceProblem,
  consignorPayout,
  eshopFailed,
  eshopOrder,
  formatPercent,
  fromHome,
  percentOf,
  priceSale,
  RATE_SCALE,
  settle,
  type PaymentInput,
  type Role,
  type SaleDetail,
  type SaleInput,
  type SaleListResponse,
  type SaleQuery,
  type SaleSummary,
} from '@sm/shared';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { ApiError, conflict, forbidden, invalid, notFound } from '../errors';
import { useApproval } from './approvals';
import type { Actor } from './audit';
import { consignmentTerms, consignorEntry } from './consignment';
import { eshopEntry, eshopRow, eshopTerms, type EshopRow } from './eshopAccounts';
import { addAccountEntry, getCurrency, homeCurrency, rateOn } from './money';
import { eshopPrice } from './eshopListings';
import { eshopCommissionRule } from './products';
import { likeText, made, nextNumber } from './records';
import { getSalesSettings } from './settings';
import { deliveryOfSale } from './deliveries';
import { issueStock, locationId, onHand, reverseMovements } from './stock';

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

export interface Seller {
  actor: Actor;
  role: Role;
  userId: number;
}

// ---- Payments: shared by sales, refunds and the day close ----

export interface ResolvedPayment {
  methodId: number;
  accountId: number;
  cash: boolean;
  currencyCode: string;
  decimals: number;
  amount: number;
  rate: number;
}

/**
 * Checks a payment and finds where its money goes: cash to the drawer of its currency, other methods to their account.
 * Today's rate is used unless the Admin typed one (FR-C5).
 */
export function resolvePayment(db: Db, seller: Seller, payment: PaymentInput, today: string, field: string): ResolvedPayment {
  const method = db.prepare('SELECT id, type, currency_code, account_id, active FROM payment_methods WHERE id = ?').get(payment.methodId) as
    | { id: number; type: string; currency_code: string | null; account_id: number | null; active: number }
    | undefined;
  if (!method || method.active !== 1) throw fieldError(`${field}.methodId`, 'Not an active payment method');
  const currency = getCurrency(db, payment.currencyCode);
  if (!currency || currency.active !== 1) throw fieldError(`${field}.currencyCode`, 'Not an active currency');
  let accountId: number;
  if (method.type === 'cash') {
    const drawer = db.prepare("SELECT id FROM money_accounts WHERE kind = 'cash' AND currency_code = ? AND active = 1").get(currency.code) as { id: number } | undefined;
    if (!drawer) throw fieldError(`${field}.currencyCode`, `There is no cash drawer for ${currency.code}`);
    accountId = drawer.id;
  } else {
    if (method.currency_code !== currency.code) throw fieldError(`${field}.currencyCode`, `This method takes ${method.currency_code}`);
    accountId = method.account_id!;
  }
  let rate: number;
  if (currency.is_home === 1) rate = Number(RATE_SCALE);
  else if (payment.rate !== null) {
    if (seller.role !== 'admin') throw forbidden('Only the Admin can change an exchange rate.');
    rate = payment.rate;
  } else {
    const found = rateOn(db, currency.code, today);
    if (!found) throw fieldError(`${field}.currencyCode`, `There is no exchange rate for ${currency.code} yet`);
    rate = found.rate;
  }
  return { methodId: method.id, accountId, cash: method.type === 'cash', currencyCode: currency.code, decimals: currency.decimals, amount: payment.amount, rate };
}

/** Records money of a sale or return, and moves it in or out of its account. */
export function recordMoney(
  db: Db,
  clock: Clock,
  actor: Actor,
  row: {
    saleId: number | null;
    returnId: number | null;
    kind: 'payment' | 'change' | 'cod' | 'exchange' | 'refund' | 'void' | 'failed';
    methodId: number | null;
    accountId: number | null;
    currencyCode: string;
    amount: number;
    rate: number;
    homeAmount: number;
    date: string;
    /** What the card terminal or bank charges for it; left out, its method's fee % now (FR-C3). */
    merchantFee?: number;
  },
): void {
  if (row.amount === 0 && row.homeAmount === 0) return;
  const method = row.methodId === null ? undefined : (db.prepare('SELECT type, fee_bp FROM payment_methods WHERE id = ?').get(row.methodId) as { type: string; fee_bp: number } | undefined);
  const fee = row.merchantFee ?? (method && method.type !== 'cash' ? percentOf(row.homeAmount, method.fee_bp) : 0);
  db.prepare(
    `INSERT INTO sale_payments (sale_id, return_id, kind, method_id, account_id, currency_code, amount, rate, home_amount, business_date, merchant_fee,
       created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.saleId, row.returnId, row.kind, row.methodId, row.accountId, row.currencyCode, row.amount, row.rate, row.homeAmount, row.date, fee, ...made(clock, actor));
  if (row.accountId !== null) {
    const doc = row.saleId !== null && row.kind !== 'refund' ? { type: 'sale', id: row.saleId, date: row.date } : { type: 'return', id: row.returnId!, date: row.date };
    addAccountEntry(db, clock, actor, { accountId: row.accountId, amount: row.amount, kind: `sale_${row.kind}`, doc });
  }
}

/** Gives back, into the same accounts, every payment of a sale (on a void or a failed delivery). */
function reversePayments(db: Db, clock: Clock, actor: Actor, saleId: number, kind: 'void' | 'failed', date: string): void {
  const rows = db
    .prepare("SELECT method_id, account_id, currency_code, amount, rate, home_amount, merchant_fee FROM sale_payments WHERE sale_id = ? AND kind IN ('payment', 'change', 'exchange', 'cod')")
    .all(saleId) as Array<{ method_id: number | null; account_id: number | null; currency_code: string; amount: number; rate: number; home_amount: number; merchant_fee: number }>;
  for (const row of rows) {
    recordMoney(db, clock, actor, {
      saleId,
      returnId: null,
      kind,
      methodId: row.method_id,
      accountId: row.account_id,
      currencyCode: row.currency_code,
      amount: -row.amount,
      rate: row.rate,
      homeAmount: -row.home_amount,
      date,
      // The fee is given back with the payment.
      merchantFee: -row.merchant_fee,
    });
  }
}

// ---- Saving a sale (FR-S6) ----

interface VariantInfo {
  variant_id: number;
  product_id: number;
  title: string;
  sku: string;
  size_name: string | null;
  colour_name: string | null;
  price: number;
  active: number;
  owner_supplier_id: number | null;
}

function variantInfo(db: Db, variantId: number, field: string): VariantInfo {
  const row = db
    .prepare(
      `SELECT v.id AS variant_id, p.id AS product_id, p.title, v.sku, s.name AS size_name, c.name AS colour_name,
         ifnull(v.selling_price, p.selling_price) AS price, (v.active = 1 AND p.active = 1) AS active,
         p.owner_supplier_id
       FROM variants v JOIN products p ON p.id = v.product_id LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id
       WHERE v.id = ?`,
    )
    .get(variantId) as VariantInfo | undefined;
  if (!row) throw fieldError(field, 'No such item');
  if (row.active !== 1) throw fieldError(field, `${row.sku} is switched off`);
  return row;
}

/** Items of a "sell as damaged" decision still unsold (FR-G8). */
function damagedLeft(db: Db, reportId: number): { variantId: number; price: number; left: number } | null {
  const report = db.prepare("SELECT variant_id, quantity, sale_price FROM damage_reports WHERE id = ? AND status = 'for_sale'").get(reportId) as
    | { variant_id: number; quantity: number; sale_price: number }
    | undefined;
  if (!report) return null;
  const sold = (
    db
      .prepare("SELECT ifnull(sum(l.quantity), 0) AS n FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE l.damage_report_id = ? AND s.status = 'completed'")
      .get(reportId) as { n: number }
  ).n;
  return { variantId: report.variant_id, price: report.sale_price, left: report.quantity - sold };
}

export interface ExchangeCredit {
  returnId: number;
  credit: number;
}

/** Saves a sale, everything about it in one transaction (FR-S6). Returns its id and what is left of an exchange credit. */
export function createSale(db: Db, clock: Clock, seller: Seller, input: SaleInput, exchange?: ExchangeCredit): { id: number; creditLeft: number } {
  const { actor } = seller;
  const home = homeCurrency(db)!;
  const today = localDate(clock.now());
  const settings = getSalesSettings(db);

  if (input.customerId !== null) {
    const customer = db.prepare('SELECT erased_at FROM customers WHERE id = ?').get(input.customerId) as { erased_at: string | null } | undefined;
    if (!customer || customer.erased_at) throw fieldError('customerId', 'No such customer');
  }

  // An e-shop order is priced at the e-shop's prices (goods management on e-shops).
  let eshop: EshopRow | null = null;
  if (input.channel === 'eshop') {
    eshop = eshopRow(db, input.eshop!.eshopId) ?? null;
    if (!eshop || eshop.active !== 1) throw fieldError('eshop.eshopId', 'Not an active e-shop');
    if (exchange) throw conflict("An exchange can't be an e-shop order.");
  }

  // Lines and their prices.
  const infos = input.lines.map((line, index) => variantInfo(db, line.variantId, `lines.${index}.variantId`));
  const listPrices = input.lines.map((line, index) => {
    if (line.damageReportId === null) return (eshop ? eshopPrice(db, eshop.id, infos[index]!.product_id) : null) ?? infos[index]!.price;
    const damaged = damagedLeft(db, line.damageReportId);
    if (!damaged || damaged.variantId !== line.variantId) throw fieldError(`lines.${index}.damageReportId`, 'Not on sale as damaged');
    if (damaged.left < line.quantity) throw fieldError(`lines.${index}.quantity`, `Only ${damaged.left} left at the damaged price`);
    return damaged.price;
  });
  const deliveryFee = input.delivery?.fee ?? 0;
  const totals = priceSale(
    input.lines.map((line, index) => ({ listPrice: listPrices[index]!, unitPrice: line.unitPrice ?? listPrices[index]!, quantity: line.quantity, discount: line.discount })),
    input.saleDiscount,
    deliveryFee,
  );

  // A consignor's goods: what the consignor gets for each line (FR-N2).
  const terms = infos.map((info, index) => {
    if (info.owner_supplier_id === null) return null;
    const found = consignmentTerms(db, info.product_id)!;
    if (!found.rule) throw fieldError(`lines.${index}.variantId`, `What the consignor gets for ${info.sku} isn't set yet: the Admin sets it on its consignment receipt or product`);
    return found;
  });

  // Discounts beyond the User's limit, or a lower price, need the Admin (FR-A3, FR-A4); so does selling a consignor's
  // goods below their minimum price, or for less than a fixed payout (FR-N2). Approvals needed are checked, and used
  // up, only as the sale is saved.
  const needs: Array<Parameters<typeof useApproval>[4]> = [];
  const largest = Math.max(0, ...totals.lines.map((line) => line.discountBp));
  if (seller.role !== 'admin') {
    const reasons: string[] = [];
    if (largest > settings.discountLimitBasisPoints) {
      reasons.push(`A discount of ${formatPercent(largest)} is over the clerk's limit of ${formatPercent(settings.discountLimitBasisPoints)}.`);
    }
    terms.forEach((found, index) => {
      const problem = found ? consignmentPriceProblem(found, totals.lines[index]!.net, input.lines[index]!.quantity) : null;
      if (problem === 'below_minimum') reasons.push(`${infos[index]!.sku} would sell below the consignor's minimum price.`);
      if (problem === 'loss') reasons.push(`${infos[index]!.sku} would sell for less than the consignor gets.`);
    });
    if (reasons.length > 0) needs.push({ kind: 'discount', value: largest, message: reasons.join(' ') });
  }

  // An e-shop order: each line's commission by the rule that wins for it, which the store owes the e-shop (FR-E2, FR-E4).
  const commissionRules = eshop ? infos.map((info) => eshopCommissionRule(db, eshop!, info.product_id)) : null;
  const order = eshop
    ? eshopOrder(
        totals.lines.map((line, index) => ({ net: line.net, quantity: input.lines[index]!.quantity, rule: commissionRules![index]!.rule })),
        deliveryFee,
        eshopTerms(eshop),
      )
    : null;

  // Selling more than is on hand (FR-G7).
  const store = locationId(db, 'store');
  const wanted = new Map<number, number>();
  input.lines.forEach((line) => wanted.set(line.variantId, (wanted.get(line.variantId) ?? 0) + line.quantity));
  const short = new Map<number, number>();
  for (const [variantId, quantity] of wanted) {
    const missing = quantity - Math.max(0, onHand(db, variantId, store));
    if (missing > 0) short.set(variantId, missing);
  }
  const shortTotal = [...short.values()].reduce((sum, n) => sum + n, 0);
  if (shortTotal > 0) {
    const names = [...short.keys()].map((id) => infos.find((info) => info.variant_id === id)!.sku).join(', ');
    if (seller.role === 'admin') {
      if (!input.oversellReason) {
        throw new ApiError(409, 'CONFLICT', `There isn't enough of ${names} on hand. Give a reason to sell it anyway.`, { oversell: shortTotal });
      }
    } else {
      needs.push({ kind: 'oversell', value: shortTotal, message: `Selling ${shortTotal} more of ${names} than is on hand.` });
    }
  }

  // Payments (FR-C4): an exchange credit first, then the rest; only cash gives change.
  const creditUsed = exchange ? Math.min(exchange.credit, totals.total) : 0;
  const toPay = totals.total - creditUsed;
  const payments = input.payments.map((payment, index) => resolvePayment(db, seller, payment, today, `payments.${index}`));
  const settlement = settle(toPay, payments, home.decimals);
  if (settlement.nonCashOver) throw fieldError('payments', 'Card, bank and e-wallet payments can only pay up to the total; only cash gives change');
  if (input.channel === 'store' && settlement.due > 0) throw fieldError('payments', 'The sale is not fully paid');
  let change: { accountId: number; currencyCode: string; amount: number; rate: number } | null = null;
  if (settlement.change > 0) {
    const code = input.changeCurrency ?? home.code;
    const drawer = db.prepare("SELECT id FROM money_accounts WHERE kind = 'cash' AND currency_code = ? AND active = 1").get(code) as { id: number } | undefined;
    const currency = getCurrency(db, code);
    const rate = currency?.is_home === 1 ? Number(RATE_SCALE) : rateOn(db, code, today)?.rate;
    if (!drawer || !currency || !rate) throw fieldError('changeCurrency', `Change can't be given in ${code}`);
    change = { accountId: drawer.id, currencyCode: code, amount: currency.is_home === 1 ? settlement.change : fromHome(settlement.change, home.decimals, rate, currency.decimals), rate };
  }

  if (input.delivery?.courierId) {
    const courier = db.prepare('SELECT active FROM couriers WHERE id = ?').get(input.delivery.courierId) as { active: number } | undefined;
    if (!courier || courier.active !== 1) throw fieldError('delivery.courierId', 'Not an active courier');
  }

  return db.transaction(() => {
    for (const need of needs) useApproval(db, clock, input.approvalIds, seller.userId, need);
    const number = nextNumber(db, 'S', today);
    const id = Number(
      db
        .prepare(
          `INSERT INTO sales (number, sale_date, channel, eshop_id, eshop_order_no, customer_id, height_cm, weight_kg, list_total, goods_total, discount_total,
             delivery_fee, total, cod_amount, eshop_commission, eshop_order_fee, eshop_due, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          number,
          today,
          input.channel,
          eshop?.id ?? null,
          input.eshop?.orderNo ?? null,
          input.customerId,
          input.heightCm,
          input.weightKg,
          totals.listTotal,
          totals.goods,
          totals.discount,
          deliveryFee,
          totals.total,
          input.channel === 'store' ? 0 : settlement.due,
          order?.commission ?? 0,
          order?.orderFee ?? 0,
          // What the e-shop owed for orders it was paid for, before e-shops became introducers (migration 9).
          0,
          input.note,
          ...made(clock, actor),
        ).lastInsertRowid,
    );
    const doc = { type: 'sale', id, date: today };

    // Lines: the goods leave the Store, each with its cost at this moment (FR-S6).
    const insertLine = db.prepare(
      `INSERT INTO sale_lines (sale_id, variant_id, title, sku, size_name, colour_name, quantity, list_price, unit_price, line_discount, sale_discount, net,
         cost, consignor_id, payout, damage_report_id, oversold, for_name, for_height_cm, for_weight_kg, commission, commission_kind, commission_value, commission_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    input.lines.forEach((line, index) => {
      const info = infos[index]!;
      const priced = totals.lines[index]!;
      const value = issueStock(db, clock, actor, { variantId: line.variantId, locationId: store, quantity: line.quantity, kind: 'sale', doc, allowNegative: shortTotal > 0 });
      const found = terms[index];
      const payout = found ? consignorPayout(found.rule, priced.net, line.quantity) : 0;
      const commission = commissionRules?.[index] ?? null;
      const lineId = Number(insertLine.run(
        id,
        line.variantId,
        info.title,
        info.sku,
        info.size_name,
        info.colour_name,
        line.quantity,
        listPrices[index],
        line.unitPrice ?? listPrices[index],
        priced.lineDiscount,
        priced.saleDiscount,
        priced.net,
        info.owner_supplier_id !== null ? payout : value,
        info.owner_supplier_id,
        payout,
        line.damageReportId,
        short.has(line.variantId) ? 1 : 0,
        line.forName,
        line.forHeightCm,
        line.forWeightKg,
        order?.lineCommissions[index] ?? 0,
        commission?.rule.kind ?? null,
        commission?.rule.value ?? null,
        commission?.source ?? null,
      ).lastInsertRowid);
      // What we owe the consignor, from now (FR-N2).
      if (found) consignorEntry(db, clock, actor, { consignorId: found.consignorId, kind: 'sale', amount: payout, saleLineId: lineId, date: today });
    });
    if (eshop && order) eshopEntry(db, clock, actor, { eshopId: eshop.id, kind: 'order', amount: order.owed, saleId: id, date: today });

    // Money in, and change out.
    if (exchange && creditUsed > 0) {
      recordMoney(db, clock, actor, { saleId: id, returnId: exchange.returnId, kind: 'exchange', methodId: null, accountId: null, currencyCode: home.code, amount: creditUsed, rate: Number(RATE_SCALE), homeAmount: creditUsed, date: today });
    }
    payments.forEach((payment, index) => {
      recordMoney(db, clock, actor, {
        saleId: id,
        returnId: null,
        kind: 'payment',
        methodId: payment.methodId,
        accountId: payment.accountId,
        currencyCode: payment.currencyCode,
        amount: payment.amount,
        rate: payment.rate,
        homeAmount: settlement.homeAmounts[index]!,
        date: today,
      });
    });
    if (change) {
      const cashMethod = (db.prepare("SELECT id FROM payment_methods WHERE type = 'cash'").get() as { id: number }).id;
      recordMoney(db, clock, actor, {
        saleId: id,
        returnId: null,
        kind: 'change',
        methodId: cashMethod,
        accountId: change.accountId,
        currencyCode: change.currencyCode,
        amount: -change.amount,
        rate: change.rate,
        homeAmount: -settlement.change,
        date: today,
      });
    }

    if (input.delivery) {
      db.prepare(
        `INSERT INTO deliveries (sale_id, address, phone, courier_id, fee, courier_cost, cod_amount, status, note, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?)`,
      ).run(
        id,
        input.delivery.address,
        input.delivery.phone,
        input.delivery.courierId,
        input.delivery.fee,
        input.delivery.courierCost,
        input.channel === 'store' ? 0 : settlement.due,
        input.delivery.note,
        ...made(clock, actor),
      );
    }

    // A known customer's height and weight are kept up to date, with the old ones in the history (FR-K2).
    if (input.customerId !== null) {
      const profile = db.prepare('SELECT height_cm, weight_kg FROM customers WHERE id = ?').get(input.customerId) as { height_cm: number | null; weight_kg: number | null };
      if (profile.height_cm !== input.heightCm || profile.weight_kg !== input.weightKg) {
        db.prepare('UPDATE customers SET height_cm = ?, weight_kg = ?, updated_at = ? WHERE id = ?').run(input.heightCm, input.weightKg, isoUtc(clock.now()), input.customerId);
        db.prepare(
          `INSERT INTO customer_measurements (customer_id, height_cm, weight_kg, source, created_at, created_by, created_device) VALUES (?, ?, ?, 'sale', ?, ?, ?)`,
        ).run(input.customerId, input.heightCm, input.weightKg, ...made(clock, actor));
      }
    }
    return { id, creditLeft: exchange ? exchange.credit - creditUsed : 0 };
  })();
}

// ---- Voiding (FR-S9) ----

function voidBlock(db: Db, sale: { id: number; status: string; sale_date: string }, today: string): string | null {
  if (sale.status !== 'completed') return 'It has already been voided or its delivery failed.';
  if (sale.sale_date !== today) return "Only today's sales can be voided. Take the goods back as a return instead.";
  if (db.prepare('SELECT 1 FROM customer_returns WHERE sale_id = ? OR exchange_sale_id = ?').get(sale.id, sale.id)) return 'Goods from it have been returned or exchanged.';
  const delivery = db.prepare('SELECT status FROM deliveries WHERE sale_id = ?').get(sale.id) as { status: string } | undefined;
  if (delivery && delivery.status !== 'waiting') return 'Its delivery is under way. Mark the delivery failed instead.';
  return null;
}

export function voidSale(db: Db, clock: Clock, seller: Seller, id: number, reason: string, approvalId: number | null): string {
  const today = localDate(clock.now());
  return db.transaction(() => {
    const sale = db.prepare('SELECT id, number, status, sale_date FROM sales WHERE id = ?').get(id) as { id: number; number: string; status: string; sale_date: string } | undefined;
    if (!sale) throw notFound('That sale');
    const block = voidBlock(db, sale, today);
    if (block) throw conflict(block);
    if (seller.role !== 'admin') {
      useApproval(db, clock, approvalId === null ? [] : [approvalId], seller.userId, { kind: 'void', value: 0, subjectId: id, message: `Voiding sale ${sale.number}.` });
    }
    reverseMovements(db, clock, seller.actor, 'sale', id, 'sale_void', today);
    reversePayments(db, clock, seller.actor, id, 'void', today);
    cancelOwed(db, clock, seller.actor, id, 'void', today);
    db.prepare("UPDATE deliveries SET status = 'cancelled' WHERE sale_id = ?").run(id);
    db.prepare("UPDATE sales SET status = 'voided', voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?").run(isoUtc(clock.now()), seller.userId, reason, id);
    return sale.number;
  })();
}

/** A delivery that failed (FR-S11): the goods come back, and what was paid goes back, in one step. */
export function failSale(db: Db, clock: Clock, actor: Actor, saleId: number): void {
  const today = localDate(clock.now());
  reverseMovements(db, clock, actor, 'sale', saleId, 'delivery_failed', today);
  reversePayments(db, clock, actor, saleId, 'failed', today);
  cancelOwed(db, clock, actor, saleId, 'failed', today);
  db.prepare("UPDATE sales SET status = 'failed' WHERE id = ?").run(saleId);
}

/**
 * A sale undone by a void or a failed delivery no longer owes its consignors anything (FR-N4), nor the e-shop its
 * commission. On a failed delivery the e-shop keeps its fee per order and its share of the commission (FR-E5).
 */
function cancelOwed(db: Db, clock: Clock, actor: Actor, saleId: number, kind: 'void' | 'failed', today: string): void {
  const lines = db.prepare('SELECT id, consignor_id, payout, commission FROM sale_lines WHERE sale_id = ?').all(saleId) as Array<{
    id: number;
    consignor_id: number | null;
    payout: number;
    commission: number;
  }>;
  for (const line of lines) {
    if (line.consignor_id !== null) consignorEntry(db, clock, actor, { consignorId: line.consignor_id, kind, amount: -line.payout, saleLineId: line.id, date: today });
  }
  const sale = db.prepare('SELECT eshop_id, eshop_commission, eshop_order_fee FROM sales WHERE id = ?').get(saleId) as {
    eshop_id: number | null;
    eshop_commission: number;
    eshop_order_fee: number;
  };
  if (sale.eshop_id === null || paidToEshop(db, saleId)) return;
  const owed = sale.eshop_commission + sale.eshop_order_fee;
  if (kind === 'void') {
    eshopEntry(db, clock, actor, { eshopId: sale.eshop_id, kind, amount: -owed, saleId, date: today });
  } else {
    const terms = eshopTerms(eshopRow(db, sale.eshop_id)!);
    const lineCommission = lines.reduce((sum, line) => sum + line.commission, 0);
    const failed = eshopFailed({ owed, orderFee: sale.eshop_order_fee, lineCommission }, terms.returnKeepBasisPoints);
    eshopEntry(db, clock, actor, { eshopId: sale.eshop_id, kind, amount: failed.change, kept: failed.kept, saleId, date: today });
  }
}

/**
 * An e-shop order from before e-shops became introducers (migration 9): the e-shop took the customer's money, and the
 * order is in the old ledger only. Such orders are left as they were.
 */
export function paidToEshop(db: Db, saleId: number): boolean {
  return db.prepare('SELECT 1 FROM eshop_entries WHERE sale_id = ? LIMIT 1').get(saleId) !== undefined;
}

// ---- Reading ----

const SUMMARY_SELECT = `
  SELECT s.*, c.name AS customer_name, c.phone AS customer_phone, u.username, e.name AS eshop_name,
    (SELECT sum(quantity) FROM sale_lines WHERE sale_id = s.id) AS items,
    d.status AS delivery_status,
    EXISTS (SELECT 1 FROM customer_returns r WHERE r.sale_id = s.id) AS returned
  FROM sales s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN users u ON u.id = s.created_by LEFT JOIN deliveries d ON d.sale_id = s.id
    LEFT JOIN eshops e ON e.id = s.eshop_id`;

interface SaleRow {
  id: number;
  number: string;
  sale_date: string;
  created_at: string;
  channel: SaleSummary['channel'];
  status: SaleSummary['status'];
  customer_id: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  items: number;
  total: number;
  cod_amount: number;
  delivery_status: SaleSummary['deliveryStatus'];
  username: string | null;
  returned: number;
  height_cm: number;
  weight_kg: number;
  list_total: number;
  goods_total: number;
  discount_total: number;
  delivery_fee: number;
  note: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_by: number | null;
  eshop_name: string | null;
  eshop_order_no: string | null;
  eshop_commission: number;
  eshop_order_fee: number;
  eshop_due: number;
}

function toSummary(row: SaleRow): SaleSummary {
  return {
    id: row.id,
    number: row.number,
    date: row.sale_date,
    createdAt: row.created_at,
    channel: row.channel,
    status: row.status,
    customerId: row.customer_id,
    customerName: row.customer_name,
    items: row.items,
    total: row.total,
    cod: row.delivery_status === 'delivered' || row.status !== 'completed' ? 0 : row.cod_amount,
    deliveryStatus: row.delivery_status,
    createdBy: row.username,
    returned: row.returned === 1,
    eshopName: row.eshop_name,
    eshopOrderNo: row.eshop_order_no,
  };
}

/** The Admin sees every sale; a User sees their own sales of today (FR-A3). */
export function listSales(db: Db, clock: Clock, query: SaleQuery, viewer: { userId: number; seesAll: boolean }): SaleListResponse {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!viewer.seesAll) {
    where.push('s.created_by = ? AND s.sale_date = ?');
    params.push(viewer.userId, localDate(clock.now()));
  }
  if (query.from) {
    where.push('s.sale_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('s.sale_date <= ?');
    params.push(query.to);
  }
  if (query.channel) {
    where.push('s.channel = ?');
    params.push(query.channel);
  }
  if (query.customerId) {
    where.push('s.customer_id = ?');
    params.push(query.customerId);
  }
  if (query.search) {
    const digits = query.search.replace(/\D/g, '');
    where.push(`(s.number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\'${digits.length >= 3 ? ' OR c.phone_digits LIKE ?' : ''})`);
    params.push(likeText(query.search), likeText(query.search), ...(digits.length >= 3 ? [`%${digits}%`] : []));
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totals = db
    .prepare(
      `SELECT count(*) AS n, ifnull(sum(CASE WHEN s.status = 'completed' THEN s.total END), 0) AS amount
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id ${clause}`,
    )
    .get(...params) as { n: number; amount: number };
  const rows = db.prepare(`${SUMMARY_SELECT} ${clause} ORDER BY s.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as SaleRow[];
  return { total: totals.n, sales: rows.map(toSummary), totals: { count: totals.n, amount: totals.amount } };
}

/**
 * Finding the sale a customer brings goods back from (FR-S13): by its number, the customer's phone, or the barcode or
 * SKU of an item on it. Any User may look, as returns are counter work.
 */
export function findSales(db: Db, q: string): SaleSummary[] {
  const text = q.trim();
  const digits = text.replace(/\D/g, '');
  const rows = db
    .prepare(
      `${SUMMARY_SELECT}
       WHERE s.number = ? COLLATE NOCASE OR s.number LIKE ? ESCAPE '\\'
         ${digits.length >= 4 ? 'OR c.phone_digits LIKE ?' : ''}
         OR s.id IN (SELECT l.sale_id FROM sale_lines l JOIN variants v ON v.id = l.variant_id WHERE v.barcode = ? OR v.sku = ? COLLATE NOCASE)
       ORDER BY s.id DESC LIMIT 20`,
    )
    .all(text, `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}`, ...(digits.length >= 4 ? [`%${digits}%`] : []), text, text) as SaleRow[];
  return rows.map(toSummary);
}

export function getSale(db: Db, clock: Clock, id: number, admin: boolean): SaleDetail {
  const row = db.prepare(`${SUMMARY_SELECT} WHERE s.id = ?`).get(id) as SaleRow | undefined;
  if (!row) throw notFound('That sale');
  const lines = db
    .prepare(
      `SELECT l.*, v.product_id, sup.name AS consignor_name,
         (SELECT ifnull(sum(rl.quantity), 0) FROM return_lines rl WHERE rl.sale_line_id = l.id) AS returned,
         (SELECT ifnull(sum(rl.refund), 0) FROM return_lines rl WHERE rl.sale_line_id = l.id) AS refunded
       FROM sale_lines l JOIN variants v ON v.id = l.variant_id LEFT JOIN suppliers sup ON sup.id = l.consignor_id
       WHERE l.sale_id = ? ORDER BY l.id`,
    )
    .all(id) as Array<{
    id: number;
    variant_id: number;
    product_id: number;
    title: string;
    sku: string;
    size_name: string | null;
    colour_name: string | null;
    quantity: number;
    list_price: number;
    unit_price: number;
    line_discount: number;
    sale_discount: number;
    net: number;
    cost: number;
    payout: number;
    damage_report_id: number | null;
    oversold: number;
    for_name: string | null;
    for_height_cm: number | null;
    for_weight_kg: number | null;
    consignor_name: string | null;
    returned: number;
    refunded: number;
    commission: number;
    commission_kind: 'percent' | 'fixed' | null;
    commission_value: number | null;
    commission_source: 'product' | 'category' | 'eshop' | null;
  }>;
  const payments = db
    .prepare(
      `SELECT p.id, p.kind, m.name AS method_name, p.currency_code, p.amount, p.rate, p.home_amount
       FROM sale_payments p LEFT JOIN payment_methods m ON m.id = p.method_id WHERE p.sale_id = ? ORDER BY p.id`,
    )
    .all(id) as Array<{ id: number; kind: SaleDetail['payments'][number]['kind']; method_name: string | null; currency_code: string; amount: number; rate: number; home_amount: number }>;
  const returns = db.prepare('SELECT id, number, return_date, credit FROM customer_returns WHERE sale_id = ? ORDER BY id').all(id) as Array<{ id: number; number: string; return_date: string; credit: number }>;
  const paid = payments.filter((p) => ['payment', 'change', 'exchange', 'cod'].includes(p.kind)).reduce((sum, p) => sum + p.home_amount, 0);
  return {
    ...toSummary(row),
    heightCm: row.height_cm,
    weightKg: row.weight_kg,
    customerPhone: row.customer_phone,
    listTotal: row.list_total,
    goods: row.goods_total,
    discount: row.discount_total,
    deliveryFee: row.delivery_fee,
    paid,
    note: row.note,
    voidedAt: row.voided_at,
    voidReason: row.void_reason,
    lines: lines.map((line) => ({
      id: line.id,
      variantId: line.variant_id,
      productId: line.product_id,
      title: line.title,
      sku: line.sku,
      sizeName: line.size_name,
      colourName: line.colour_name,
      quantity: line.quantity,
      listPrice: line.list_price,
      unitPrice: line.unit_price,
      lineDiscount: line.line_discount,
      saleDiscount: line.sale_discount,
      net: line.net,
      damaged: line.damage_report_id !== null,
      forName: line.for_name,
      forHeightCm: line.for_height_cm,
      forWeightKg: line.for_weight_kg,
      consignorName: line.consignor_name,
      returned: line.returned,
      refundLeft: line.net - line.refunded,
      ...(admin
        ? {
            cost: line.cost,
            payout: line.payout,
            oversold: line.oversold === 1,
            commission: line.commission,
            commissionRule:
              line.commission_kind && line.commission_value !== null && line.commission_source
                ? { kind: line.commission_kind, value: line.commission_value, source: line.commission_source }
                : null,
          }
        : {}),
    })),
    payments: payments.map((p) => ({ id: p.id, kind: p.kind, methodName: p.method_name, currencyCode: p.currency_code, amount: p.amount, rate: p.rate, homeAmount: p.home_amount })),
    delivery: deliveryOfSale(db, id),
    returns: returns.map((r) => ({ id: r.id, number: r.number, date: r.return_date, credit: r.credit })),
    voidBlock: voidBlock(db, { id, status: row.status, sale_date: row.sale_date }, localDate(clock.now())),
    ...(admin && row.channel === 'eshop' ? { eshopCommission: row.eshop_commission, eshopOrderFee: row.eshop_order_fee } : {}),
    ...(row.channel === 'eshop' && paidToEshop(db, id) ? { paidToEshop: true, ...(admin ? { eshopDue: row.eshop_due } : {}) } : {}),
  };
}

/** Who made a sale, so a User can only see their own (FR-A3). */
export function saleOwner(db: Db, id: number): { createdBy: number | null; date: string } {
  const row = db.prepare('SELECT created_by, sale_date FROM sales WHERE id = ?').get(id) as { created_by: number | null; sale_date: string } | undefined;
  if (!row) throw notFound('That sale');
  return { createdBy: row.created_by, date: row.sale_date };
}
