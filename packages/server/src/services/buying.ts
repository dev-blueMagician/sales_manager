/**
 * Buying on credit (section 7): purchases, payments to suppliers, returns to suppliers, and which payment or credit
 * pays which purchase. What we owe a supplier, per currency, is always
 *   purchases - payments - returns + refunds received,
 * and equals the open purchases less the credits not yet used (FR-P3).
 *
 * A payment can leave an account in another currency than the purchases it pays (paying a purchase in CNY with US
 * dollars in cash, say): it then pays off the amount converted at the day's rates, or what the supplier agreed. Its
 * currency and amount are always what it pays off; what left the account is kept beside them.
 */
import {
  allocate,
  convertCurrency,
  impliedRate,
  toHome,
  type Allocation,
  type DocumentQuery,
  type PayableDue,
  type PurchaseDetail,
  type PurchaseInput,
  type PurchaseListResponse,
  type PurchaseSummary,
  type StatementRow,
  type SupplierAccount,
  type SupplierBalance,
  type SupplierCredit,
  type SupplierPaymentInput,
  type SupplierPaymentPart,
  type SupplierPaymentSummary,
  type SupplierReturnInput,
  type SupplierReturnReason,
  type SupplierReturnSummary,
  type SupplierStatement,
} from '@sm/shared';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { activeCurrency, addAccountEntry, documentRate, getCurrency, getMoneyAccount, homeCurrency, usableAccount } from './money';
import { addDays, made, nextNumber } from './records';
import { getLocation, goodsLeftSince, issueStock, locationId, receiveStock, reverseMovements } from './stock';

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

interface SupplierRow {
  id: number;
  name: string;
  sells_to_us: number;
  payment_terms_days: number;
}

function supplier(db: Db, id: number, field = 'supplierId'): SupplierRow {
  const row = db.prepare('SELECT id, name, sells_to_us, payment_terms_days FROM suppliers WHERE id = ?').get(id) as SupplierRow | undefined;
  if (!row) throw fieldError(field, 'No such supplier');
  return row;
}

// ---- Open amounts ----

const OPEN = '(p.total - ifnull((SELECT sum(a.amount) FROM supplier_allocations a WHERE a.purchase_id = p.id), 0))';
const PAYMENT_LEFT = '(sp.amount - ifnull((SELECT sum(a.amount) FROM supplier_allocations a WHERE a.payment_id = sp.id), 0))';
const RETURN_LEFT = '(sr.amount - ifnull((SELECT sum(a.amount) FROM supplier_allocations a WHERE a.return_id = sr.id), 0))';

function purchaseOpen(db: Db, purchaseId: number): number {
  return (db.prepare(`SELECT ${OPEN} AS open FROM purchases p WHERE p.id = ?`).get(purchaseId) as { open: number }).open;
}

/** Credits not yet set against purchases: payments, and returns settled as credit notes (not refunded). */
function unusedCredits(db: Db, supplierId: number, currency: string): Array<{ kind: 'payment' | 'return'; id: number; left: number }> {
  const payments = db
    .prepare(
      `SELECT sp.id, ${PAYMENT_LEFT} AS left FROM supplier_payments sp
       WHERE sp.supplier_id = ? AND sp.currency_code = ? AND sp.reversed_at IS NULL AND ${PAYMENT_LEFT} > 0
       ORDER BY sp.payment_date, sp.id`,
    )
    .all(supplierId, currency) as Array<{ id: number; left: number }>;
  const returns = db
    .prepare(
      `SELECT sr.id, ${RETURN_LEFT} AS left FROM supplier_returns sr
       WHERE sr.supplier_id = ? AND sr.currency_code = ? AND sr.reversed_at IS NULL AND sr.refund_account_id IS NULL AND ${RETURN_LEFT} > 0
       ORDER BY sr.return_date, sr.id`,
    )
    .all(supplierId, currency) as Array<{ id: number; left: number }>;
  return [...payments.map((row) => ({ kind: 'payment' as const, ...row })), ...returns.map((row) => ({ kind: 'return' as const, ...row }))];
}

function openPurchaseRows(db: Db, supplierId: number, currency: string): Array<{ id: number; open: number }> {
  return db
    .prepare(
      `SELECT p.id, ${OPEN} AS open FROM purchases p
       WHERE p.supplier_id = ? AND p.currency_code = ? AND p.reversed_at IS NULL AND ${OPEN} > 0
       ORDER BY p.due_date, p.purchase_date, p.id`,
    )
    .all(supplierId, currency) as Array<{ id: number; open: number }>;
}

function insertAllocation(db: Db, clock: Clock, actor: Actor, purchaseId: number, credit: { kind: 'payment' | 'return'; id: number }, amount: number): void {
  db.prepare(
    `INSERT INTO supplier_allocations (purchase_id, payment_id, return_id, amount, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(purchaseId, credit.kind === 'payment' ? credit.id : null, credit.kind === 'return' ? credit.id : null, amount, ...made(clock, actor));
}

/** Sets a credit against open purchases, the oldest due first, as far as it goes. */
function spendCredit(db: Db, clock: Clock, actor: Actor, supplierId: number, currency: string, credit: { kind: 'payment' | 'return'; id: number; left: number }, first?: number): void {
  let left = credit.left;
  const purchases = openPurchaseRows(db, supplierId, currency);
  const ordered = first === undefined ? purchases : [...purchases.filter((p) => p.id === first), ...purchases.filter((p) => p.id !== first)];
  for (const purchase of ordered) {
    if (left <= 0) break;
    const amount = Math.min(left, purchase.open);
    insertAllocation(db, clock, actor, purchase.id, credit, amount);
    left -= amount;
  }
}

/** Uses every unused credit with a supplier against open purchases (FR-P3: a credit is used against later purchases). */
function applyCredits(db: Db, clock: Clock, actor: Actor, supplierId: number, currency: string): void {
  for (const credit of unusedCredits(db, supplierId, currency)) spendCredit(db, clock, actor, supplierId, currency, credit);
}

// ---- Purchases (FR-P2, FR-P6) ----

export function postPurchase(db: Db, clock: Clock, actor: Actor, input: PurchaseInput): number {
  const seller = supplier(db, input.supplierId);
  if (seller.sells_to_us !== 1) throw fieldError('supplierId', 'This supplier is only a consignor; consigned goods come in on a consignment receipt');
  const currency = activeCurrency(db, input.currencyCode);
  const home = homeCurrency(db)!;
  const rate = documentRate(db, currency.code, input.date, input.rate);
  input.payments.forEach((part, index) => activeAccount(db, part.accountId, `payments.${index}.accountId`));
  input.lines.forEach((line, index) => {
    const variant = db
      .prepare('SELECT p.owner_supplier_id FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?')
      .get(line.variantId) as { owner_supplier_id: number | null } | undefined;
    if (!variant) throw fieldError(`lines.${index}.variantId`, 'No such item');
    if (variant.owner_supplier_id !== null) throw fieldError(`lines.${index}.variantId`, "A consignor's goods aren't bought");
  });
  const lineTotals = input.lines.map((line) => line.quantity * line.unitCost);
  const subtotal = lineTotals.reduce((sum, value) => sum + value, 0);
  const total = subtotal - input.discount + input.extraCosts;
  const totalHome = toHome(total, currency.decimals, rate, home.decimals);
  // The discount and extra costs become part of each line's cost, in proportion to its value (FR-P2).
  const values = allocate(totalHome, lineTotals);
  const store = locationId(db, 'store');

  return db.transaction(() => {
    const number = nextNumber(db, 'P', input.date);
    const result = db
      .prepare(
        `INSERT INTO purchases (number, supplier_id, purchase_date, invoice_no, currency_code, rate, due_date, subtotal, discount, extra_costs,
           total, total_home, note, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        number,
        seller.id,
        input.date,
        input.invoiceNo,
        currency.code,
        rate,
        addDays(input.date, seller.payment_terms_days),
        subtotal,
        input.discount,
        input.extraCosts,
        total,
        totalHome,
        input.note,
        ...made(clock, actor),
      );
    const id = Number(result.lastInsertRowid);
    const doc = { type: 'purchase', id, date: input.date };
    const insertLine = db.prepare(
      'INSERT INTO purchase_lines (purchase_id, variant_id, quantity, unit_cost, line_total, value_home) VALUES (?, ?, ?, ?, ?, ?)',
    );
    input.lines.forEach((line, index) => {
      insertLine.run(id, line.variantId, line.quantity, line.unitCost, lineTotals[index], values[index]);
      receiveStock(db, clock, actor, { variantId: line.variantId, locationId: store, quantity: line.quantity, value: values[index]!, kind: 'purchase', doc });
    });
    // Each payment pays this purchase first; anything over is a credit with the supplier, used below.
    input.payments.forEach((part: SupplierPaymentPart, index) => {
      paySupplier(
        db,
        clock,
        actor,
        {
          supplierId: seller.id,
          date: input.date,
          accountId: part.accountId,
          amount: part.amount,
          rate: part.rate,
          currencyCode: currency.code,
          settles: part.settles,
          reference: part.reference,
          note: `Paid with ${number}`,
          allocations: null,
        },
        { debtRate: rate, payFirst: id, field: `payments.${index}` },
      );
    });
    applyCredits(db, clock, actor, seller.id, currency.code);
    return id;
  })();
}

interface PurchaseRow {
  id: number;
  number: string;
  supplier_id: number;
  supplier_name: string;
  purchase_date: string;
  invoice_no: string | null;
  currency_code: string;
  rate: number;
  due_date: string;
  subtotal: number;
  discount: number;
  extra_costs: number;
  total: number;
  total_home: number;
  note: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  open: number;
  quantity: number;
  username: string | null;
}

const PURCHASE_SELECT = `
  SELECT p.*, s.name AS supplier_name, ${OPEN} AS open, u.username,
    (SELECT sum(quantity) FROM purchase_lines WHERE purchase_id = p.id) AS quantity
  FROM purchases p JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.created_by`;

function toPurchaseSummary(row: PurchaseRow): PurchaseSummary {
  return {
    id: row.id,
    number: row.number,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    date: row.purchase_date,
    invoiceNo: row.invoice_no,
    currencyCode: row.currency_code,
    total: row.total,
    open: row.reversed_at ? 0 : row.open,
    dueDate: row.due_date,
    quantity: row.quantity,
    reversed: row.reversed_at !== null,
  };
}

function dateFilter(column: string, query: DocumentQuery, where: string[], params: unknown[]): void {
  if (query.from) {
    where.push(`${column} >= ?`);
    params.push(query.from);
  }
  if (query.to) {
    where.push(`${column} <= ?`);
    params.push(query.to);
  }
}

export function listPurchases(db: Db, query: DocumentQuery): PurchaseListResponse {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.supplierId) {
    where.push('p.supplier_id = ?');
    params.push(query.supplierId);
  }
  dateFilter('p.purchase_date', query, where, params);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM purchases p ${clause}`).get(...params) as { n: number }).n;
  const rows = db
    .prepare(`${PURCHASE_SELECT} ${clause} ORDER BY p.purchase_date DESC, p.id DESC LIMIT ? OFFSET ?`)
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as PurchaseRow[];
  return { total, purchases: rows.map(toPurchaseSummary) };
}

function allocationsWhere(db: Db, column: 'purchase_id' | 'payment_id' | 'return_id', id: number): Allocation[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.purchase_id, p.number AS purchase_number, a.amount,
         CASE WHEN a.payment_id IS NULL THEN 'return' ELSE 'payment' END AS kind,
         ifnull(a.payment_id, a.return_id) AS doc_id,
         ifnull(sp.number, sr.number) AS doc_number, ifnull(sp.payment_date, sr.return_date) AS date
       FROM supplier_allocations a JOIN purchases p ON p.id = a.purchase_id
       LEFT JOIN supplier_payments sp ON sp.id = a.payment_id LEFT JOIN supplier_returns sr ON sr.id = a.return_id
       WHERE a.${column} = ? ORDER BY a.id`,
    )
    .all(id) as Array<{ id: number; purchase_id: number; purchase_number: string; amount: number; kind: 'payment' | 'return'; doc_id: number; doc_number: string; date: string }>;
  return rows.map((row) => ({
    id: row.id,
    purchaseId: row.purchase_id,
    purchaseNumber: row.purchase_number,
    kind: row.kind,
    docId: row.doc_id,
    docNumber: row.doc_number,
    date: row.date,
    amount: row.amount,
  }));
}

const LINE_SELECT = `
  SELECT v.product_id, v.sku, pr.title, s.name AS size_name, c.name AS colour_name
  FROM variants v JOIN products pr ON pr.id = v.product_id LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id
  WHERE v.id = ?`;

function lineInfo(db: Db, variantId: number) {
  const row = db.prepare(LINE_SELECT).get(variantId) as { product_id: number; sku: string; title: string; size_name: string | null; colour_name: string | null };
  return { variantId, productId: row.product_id, sku: row.sku, title: row.title, sizeName: row.size_name, colourName: row.colour_name };
}

/** How many of each purchased variant have gone back to the supplier on returns that stand. */
function returnedFromPurchase(db: Db, purchaseId: number): Map<number, number> {
  const rows = db
    .prepare(
      `SELECT l.variant_id, sum(l.quantity) AS quantity FROM supplier_return_lines l JOIN supplier_returns r ON r.id = l.return_id
       WHERE r.purchase_id = ? AND r.reversed_at IS NULL GROUP BY l.variant_id`,
    )
    .all(purchaseId) as Array<{ variant_id: number; quantity: number }>;
  return new Map(rows.map((row) => [row.variant_id, row.quantity]));
}

/** Why a purchase can't be reversed now, or null (FR-P6). */
function reverseBlock(db: Db, purchase: { id: number; reversed_at: string | null }): string | null {
  if (purchase.reversed_at) return 'It has already been reversed.';
  if (db.prepare('SELECT 1 FROM supplier_allocations WHERE purchase_id = ?').get(purchase.id)) {
    return 'Payments or credits are set against it. Undo those first.';
  }
  if (db.prepare('SELECT 1 FROM supplier_returns WHERE purchase_id = ? AND reversed_at IS NULL').get(purchase.id)) {
    return 'Goods from it have been returned to the supplier. Reverse the return first.';
  }
  const first = db.prepare("SELECT min(id) AS id FROM stock_movements WHERE doc_type = 'purchase' AND doc_id = ?").get(purchase.id) as { id: number | null };
  const variants = (db.prepare('SELECT DISTINCT variant_id FROM purchase_lines WHERE purchase_id = ?').all(purchase.id) as Array<{ variant_id: number }>).map(
    (row) => row.variant_id,
  );
  if (first.id !== null && goodsLeftSince(db, variants, first.id)) {
    return 'Some of these items have left stock since (sold, returned, moved or counted). It can no longer be reversed.';
  }
  return null;
}

export function getPurchase(db: Db, id: number): PurchaseDetail {
  const row = db.prepare(`${PURCHASE_SELECT} WHERE p.id = ?`).get(id) as PurchaseRow | undefined;
  if (!row) throw notFound('That purchase');
  const returned = returnedFromPurchase(db, id);
  const lines = db.prepare('SELECT * FROM purchase_lines WHERE purchase_id = ? ORDER BY id').all(id) as Array<{
    id: number;
    variant_id: number;
    quantity: number;
    unit_cost: number;
    line_total: number;
    value_home: number;
  }>;
  return {
    ...toPurchaseSummary(row),
    rate: row.rate,
    subtotal: row.subtotal,
    discount: row.discount,
    extraCosts: row.extra_costs,
    totalHome: row.total_home,
    note: row.note,
    reversedAt: row.reversed_at,
    reversalReason: row.reversal_reason,
    createdBy: row.username,
    lines: lines.map((line) => ({
      id: line.id,
      ...lineInfo(db, line.variant_id),
      quantity: line.quantity,
      unitCost: line.unit_cost,
      lineTotal: line.line_total,
      valueHome: line.value_home,
      returned: returned.get(line.variant_id) ?? 0,
    })),
    allocations: allocationsWhere(db, 'purchase_id', id),
    reverseBlock: reverseBlock(db, row),
  };
}

/** Reverses a purchase posted by mistake, with the exact opposite stock movements (FR-P6). */
export function reversePurchase(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT id, number, reversed_at FROM purchases WHERE id = ?').get(id) as
      | { id: number; number: string; reversed_at: string | null }
      | undefined;
    if (!row) throw notFound('That purchase');
    const block = reverseBlock(db, row);
    if (block) throw conflict(block);
    reverseMovements(db, clock, actor, 'purchase', id, 'purchase_reversal', localDate(clock.now()));
    db.prepare('UPDATE purchases SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Payments to suppliers (FR-P3) ----

function activeAccount(db: Db, accountId: number, field: string) {
  const account = getMoneyAccount(db, accountId);
  if (!account || account.active !== 1) throw fieldError(field, 'Not an active account');
  return account;
}

export function createSupplierPayment(db: Db, clock: Clock, actor: Actor, input: SupplierPaymentInput): number {
  return db.transaction(() => paySupplier(db, clock, actor, input, {}))();
}

/**
 * A payment to a supplier from one account. In the account's currency, or in another one (`currencyCode`, the
 * currency of the purchases it pays): it then pays off `settles`, or the amount converted at the rates; `debtRate` is
 * the rate of that currency to use (a purchase's own), otherwise the day's.
 */
function paySupplier(
  db: Db,
  clock: Clock,
  actor: Actor,
  input: SupplierPaymentInput,
  options: { debtRate?: number; payFirst?: number; field?: string },
): number {
  const field = (name: string) => (options.field ? `${options.field}.${name}` : name);
  const payee = supplier(db, input.supplierId);
  const account = activeAccount(db, input.accountId, field('accountId'));
  const accountCurrency = getCurrency(db, account.currency_code)!;
  const currency = input.currencyCode ? activeCurrency(db, input.currencyCode, field('currencyCode')) : accountCurrency;
  const accountRate = documentRate(db, accountCurrency.code, input.date, input.rate);
  let amount = input.amount;
  let rate = currency.code === accountCurrency.code ? (options.debtRate ?? accountRate) : 0;
  if (currency.code !== accountCurrency.code) {
    if (input.settles !== null) {
      // What the supplier agreed it pays off: the rate it worked out at.
      amount = input.settles;
      rate = impliedRate(input.amount, { decimals: accountCurrency.decimals, rate: accountRate }, amount, currency.decimals);
    } else {
      rate = options.debtRate ?? documentRate(db, currency.code, input.date, null);
      amount = convertCurrency(input.amount, { decimals: accountCurrency.decimals, rate: accountRate }, { decimals: currency.decimals, rate });
      if (amount <= 0) throw fieldError(field('amount'), 'Too little to pay anything off');
    }
  }
  const crossCurrency = currency.code !== accountCurrency.code;

  const number = nextNumber(db, 'PAY', input.date);
  const result = db
    .prepare(
      `INSERT INTO supplier_payments (number, supplier_id, payment_date, account_id, currency_code, amount, rate, account_currency, account_amount,
         reference, note, created_at, created_by, created_device)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      number,
      payee.id,
      input.date,
      input.accountId,
      currency.code,
      amount,
      rate,
      crossCurrency ? accountCurrency.code : null,
      crossCurrency ? input.amount : null,
      input.reference,
      input.note,
      ...made(clock, actor),
    );
  const id = Number(result.lastInsertRowid);
  addAccountEntry(db, clock, actor, { accountId: input.accountId, amount: -input.amount, kind: 'supplier_payment', doc: { type: 'supplier_payment', id, date: input.date } });
  if (input.allocations) {
    let left = amount;
    input.allocations.forEach((allocation, index) => {
      checkAllocation(db, payee.id, currency.code, allocation.purchaseId, allocation.amount, `allocations.${index}.amount`);
      if (allocation.amount > left) throw fieldError(`allocations.${index}.amount`, 'More than the payment');
      insertAllocation(db, clock, actor, allocation.purchaseId, { kind: 'payment', id }, allocation.amount);
      left -= allocation.amount;
    });
  } else {
    spendCredit(db, clock, actor, payee.id, currency.code, { kind: 'payment', id, left: amount }, options.payFirst);
  }
  return id;
}

function checkAllocation(db: Db, supplierId: number, currency: string, purchaseId: number, amount: number, field: string): void {
  const purchase = db.prepare('SELECT supplier_id, currency_code, reversed_at FROM purchases WHERE id = ?').get(purchaseId) as
    | { supplier_id: number; currency_code: string; reversed_at: string | null }
    | undefined;
  if (!purchase || purchase.supplier_id !== supplierId || purchase.reversed_at) throw fieldError(field, "Not an open purchase from this supplier");
  if (purchase.currency_code !== currency) throw fieldError(field, `The purchase is in ${purchase.currency_code}`);
  if (amount > purchaseOpen(db, purchaseId)) throw fieldError(field, 'More than is still owed on the purchase');
}

/** Sets part of a payment or credit note against a purchase, by hand. */
export function addAllocation(db: Db, clock: Clock, actor: Actor, input: { purchaseId: number; paymentId?: number; returnId?: number; amount: number }): void {
  db.transaction(() => {
    let credit: { kind: 'payment' | 'return'; id: number; supplierId: number; currency: string; left: number };
    if (input.paymentId !== undefined) {
      const row = db
        .prepare(`SELECT sp.supplier_id, sp.currency_code, sp.reversed_at, ${PAYMENT_LEFT} AS left FROM supplier_payments sp WHERE sp.id = ?`)
        .get(input.paymentId) as { supplier_id: number; currency_code: string; reversed_at: string | null; left: number } | undefined;
      if (!row || row.reversed_at) throw notFound('That payment');
      credit = { kind: 'payment', id: input.paymentId, supplierId: row.supplier_id, currency: row.currency_code, left: row.left };
    } else {
      const row = db
        .prepare(`SELECT sr.supplier_id, sr.currency_code, sr.reversed_at, sr.refund_account_id, ${RETURN_LEFT} AS left FROM supplier_returns sr WHERE sr.id = ?`)
        .get(input.returnId) as { supplier_id: number; currency_code: string; reversed_at: string | null; refund_account_id: number | null; left: number } | undefined;
      if (!row || row.reversed_at || row.refund_account_id !== null) throw notFound('That credit note');
      credit = { kind: 'return', id: input.returnId!, supplierId: row.supplier_id, currency: row.currency_code, left: row.left };
    }
    if (input.amount > credit.left) throw fieldError('amount', 'More than is left of it');
    checkAllocation(db, credit.supplierId, credit.currency, input.purchaseId, input.amount, 'amount');
    insertAllocation(db, clock, actor, input.purchaseId, credit, input.amount);
  })();
}

/** Undoes an allocation: the purchase is open again and the money is a credit again. */
export function removeAllocation(db: Db, id: number): Allocation {
  const row = db.prepare('SELECT purchase_id FROM supplier_allocations WHERE id = ?').get(id) as { purchase_id: number } | undefined;
  if (!row) throw notFound('That allocation');
  const allocation = allocationsWhere(db, 'purchase_id', row.purchase_id).find((item) => item.id === id)!;
  db.prepare('DELETE FROM supplier_allocations WHERE id = ?').run(id);
  return allocation;
}

const PAYMENT_SELECT = `
  SELECT sp.*, s.name AS supplier_name, a.name AS account_name, ${PAYMENT_LEFT} AS left
  FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id JOIN money_accounts a ON a.id = sp.account_id`;

interface PaymentRow {
  id: number;
  number: string;
  supplier_id: number;
  supplier_name: string;
  payment_date: string;
  account_name: string;
  currency_code: string;
  amount: number;
  account_currency: string | null;
  account_amount: number | null;
  left: number;
  reference: string | null;
  note: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
}

function toPayment(db: Db, row: PaymentRow): SupplierPaymentSummary {
  return {
    id: row.id,
    number: row.number,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    date: row.payment_date,
    accountName: row.account_name,
    currencyCode: row.currency_code,
    amount: row.amount,
    accountCurrencyCode: row.account_currency,
    accountAmount: row.account_amount,
    unallocated: row.reversed_at ? 0 : row.left,
    reference: row.reference,
    note: row.note,
    reversed: row.reversed_at !== null,
    reversalReason: row.reversal_reason,
    allocations: allocationsWhere(db, 'payment_id', row.id),
  };
}

export function listSupplierPayments(db: Db, query: DocumentQuery): { total: number; payments: SupplierPaymentSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.supplierId) {
    where.push('sp.supplier_id = ?');
    params.push(query.supplierId);
  }
  dateFilter('sp.payment_date', query, where, params);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM supplier_payments sp ${clause}`).get(...params) as { n: number }).n;
  const rows = db
    .prepare(`${PAYMENT_SELECT} ${clause} ORDER BY sp.payment_date DESC, sp.id DESC LIMIT ? OFFSET ?`)
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as PaymentRow[];
  return { total, payments: rows.map((row) => toPayment(db, row)) };
}

export function getSupplierPayment(db: Db, id: number): SupplierPaymentSummary {
  const row = db.prepare(`${PAYMENT_SELECT} WHERE sp.id = ?`).get(id) as PaymentRow | undefined;
  if (!row) throw notFound('That payment');
  return toPayment(db, row);
}

/** Reverses a payment entered by mistake: the money goes back into the account and its allocations are undone. */
export function reverseSupplierPayment(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT number, account_id, ifnull(account_amount, amount) AS amount, reversed_at FROM supplier_payments WHERE id = ?').get(id) as
      | { number: string; account_id: number; amount: number; reversed_at: string | null }
      | undefined;
    if (!row) throw notFound('That payment');
    if (row.reversed_at) throw conflict('It has already been reversed.');
    db.prepare('DELETE FROM supplier_allocations WHERE payment_id = ?').run(id);
    addAccountEntry(db, clock, actor, {
      accountId: row.account_id,
      amount: row.amount,
      kind: 'supplier_payment_reversal',
      doc: { type: 'supplier_payment', id, date: localDate(clock.now()) },
    });
    db.prepare('UPDATE supplier_payments SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Returns to suppliers (FR-P4) ----

export function createSupplierReturn(db: Db, clock: Clock, actor: Actor, input: SupplierReturnInput): number {
  const vendor = supplier(db, input.supplierId);
  let currencyCode = input.currencyCode;
  let rate: number;
  let purchased: Map<number, number> | null = null;
  if (input.purchaseId !== null) {
    const purchase = db.prepare('SELECT supplier_id, currency_code, rate, reversed_at FROM purchases WHERE id = ?').get(input.purchaseId) as
      | { supplier_id: number; currency_code: string; rate: number; reversed_at: string | null }
      | undefined;
    if (!purchase || purchase.supplier_id !== vendor.id || purchase.reversed_at) throw fieldError('purchaseId', 'Not a purchase from this supplier');
    currencyCode = purchase.currency_code;
    rate = input.rate ?? purchase.rate;
    const bought = db.prepare('SELECT variant_id, sum(quantity) AS quantity FROM purchase_lines WHERE purchase_id = ? GROUP BY variant_id').all(input.purchaseId) as Array<{
      variant_id: number;
      quantity: number;
    }>;
    const returned = returnedFromPurchase(db, input.purchaseId);
    purchased = new Map(bought.map((row) => [row.variant_id, row.quantity - (returned.get(row.variant_id) ?? 0)]));
  } else {
    activeCurrency(db, currencyCode);
    rate = documentRate(db, currencyCode, input.date, input.rate);
  }
  if (input.refundAccountId !== null && input.settlement === 'refund') usableAccount(db, input.refundAccountId, currencyCode, 'refundAccountId');
  const wanted = new Map<number, number>();
  input.lines.forEach((line, index) => {
    if (!getLocation(db, line.locationId)) throw fieldError(`lines.${index}.locationId`, 'No such location');
    wanted.set(line.variantId, (wanted.get(line.variantId) ?? 0) + line.quantity);
    if (purchased && !purchased.has(line.variantId)) throw fieldError(`lines.${index}.variantId`, 'Not on that purchase');
  });
  if (purchased) {
    for (const [variantId, quantity] of wanted) {
      if (quantity > (purchased.get(variantId) ?? 0)) throw conflict(`More of an item than is left to return from that purchase (${purchased.get(variantId) ?? 0}).`);
    }
  }
  const amount = input.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);

  return db.transaction(() => {
    let damage: { id: number; variant_id: number; quantity: number } | undefined;
    if (input.damageReportId !== null) {
      damage = db.prepare("SELECT id, variant_id, quantity FROM damage_reports WHERE id = ? AND status = 'open'").get(input.damageReportId) as
        | { id: number; variant_id: number; quantity: number }
        | undefined;
      if (!damage) throw fieldError('damageReportId', 'Not an open damage report');
      const damaged = locationId(db, 'damaged');
      const covered = input.lines.some((line) => line.variantId === damage!.variant_id && line.locationId === damaged && line.quantity === damage!.quantity);
      if (!covered) throw fieldError('damageReportId', 'The return must take the damaged items from the Damaged location');
    }
    const number = nextNumber(db, 'RS', input.date);
    const result = db
      .prepare(
        `INSERT INTO supplier_returns (number, supplier_id, purchase_id, return_date, currency_code, rate, reason, amount, refund_account_id, note,
           created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        number,
        vendor.id,
        input.purchaseId,
        input.date,
        currencyCode,
        rate,
        input.reason,
        amount,
        input.settlement === 'refund' ? input.refundAccountId : null,
        input.note,
        ...made(clock, actor),
      );
    const id = Number(result.lastInsertRowid);
    const doc = { type: 'supplier_return', id, date: input.date };
    const insertLine = db.prepare(
      'INSERT INTO supplier_return_lines (return_id, variant_id, location_id, quantity, unit_price, amount, value_home) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const line of input.lines) {
      const value = issueStock(db, clock, actor, { variantId: line.variantId, locationId: line.locationId, quantity: line.quantity, kind: 'supplier_return', doc });
      insertLine.run(id, line.variantId, line.locationId, line.quantity, line.unitPrice, line.quantity * line.unitPrice, value);
    }
    if (input.settlement === 'refund') {
      addAccountEntry(db, clock, actor, { accountId: input.refundAccountId!, amount, kind: 'supplier_refund', doc });
    } else if (amount > 0) {
      spendCredit(db, clock, actor, vendor.id, currencyCode, { kind: 'return', id, left: amount }, input.purchaseId ?? undefined);
    }
    if (damage) {
      db.prepare("UPDATE damage_reports SET status = 'returned', supplier_return_id = ?, decided_at = ?, decided_by = ? WHERE id = ?").run(
        id,
        isoUtc(clock.now()),
        actor.userId,
        damage.id,
      );
    }
    return id;
  })();
}

const RETURN_SELECT = `
  SELECT sr.*, s.name AS supplier_name, p.number AS purchase_number, a.name AS refund_account_name, ${RETURN_LEFT} AS left
  FROM supplier_returns sr JOIN suppliers s ON s.id = sr.supplier_id LEFT JOIN purchases p ON p.id = sr.purchase_id
  LEFT JOIN money_accounts a ON a.id = sr.refund_account_id`;

interface ReturnRow {
  id: number;
  number: string;
  supplier_id: number;
  supplier_name: string;
  purchase_id: number | null;
  purchase_number: string | null;
  return_date: string;
  reason: SupplierReturnReason;
  currency_code: string;
  amount: number;
  refund_account_id: number | null;
  refund_account_name: string | null;
  left: number;
  note: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
}

function toReturn(db: Db, row: ReturnRow): SupplierReturnSummary {
  const lines = db
    .prepare('SELECT l.*, loc.name AS location_name FROM supplier_return_lines l JOIN locations loc ON loc.id = l.location_id WHERE l.return_id = ? ORDER BY l.id')
    .all(row.id) as Array<{ id: number; variant_id: number; location_name: string; quantity: number; unit_price: number; amount: number }>;
  return {
    id: row.id,
    number: row.number,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    purchaseId: row.purchase_id,
    purchaseNumber: row.purchase_number,
    date: row.return_date,
    reason: row.reason,
    currencyCode: row.currency_code,
    amount: row.amount,
    refundAccountName: row.refund_account_name,
    unallocated: row.reversed_at || row.refund_account_id !== null ? 0 : row.left,
    note: row.note,
    reversed: row.reversed_at !== null,
    reversalReason: row.reversal_reason,
    lines: lines.map((line) => ({
      id: line.id,
      ...lineInfo(db, line.variant_id),
      quantity: line.quantity,
      locationName: line.location_name,
      unitPrice: line.unit_price,
      amount: line.amount,
    })),
    allocations: allocationsWhere(db, 'return_id', row.id),
  };
}

export function listSupplierReturns(db: Db, query: DocumentQuery): { total: number; returns: SupplierReturnSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.supplierId) {
    where.push('sr.supplier_id = ?');
    params.push(query.supplierId);
  }
  dateFilter('sr.return_date', query, where, params);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM supplier_returns sr ${clause}`).get(...params) as { n: number }).n;
  const rows = db
    .prepare(`${RETURN_SELECT} ${clause} ORDER BY sr.return_date DESC, sr.id DESC LIMIT ? OFFSET ?`)
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as ReturnRow[];
  return { total, returns: rows.map((row) => toReturn(db, row)) };
}

export function getSupplierReturn(db: Db, id: number): SupplierReturnSummary {
  const row = db.prepare(`${RETURN_SELECT} WHERE sr.id = ?`).get(id) as ReturnRow | undefined;
  if (!row) throw notFound('That return');
  return toReturn(db, row);
}

/** Reverses a return entered by mistake: the goods come back where they were, and any refund or credit is undone. */
export function reverseSupplierReturn(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT number, amount, refund_account_id, reversed_at FROM supplier_returns WHERE id = ?').get(id) as
      | { number: string; amount: number; refund_account_id: number | null; reversed_at: string | null }
      | undefined;
    if (!row) throw notFound('That return');
    if (row.reversed_at) throw conflict('It has already been reversed.');
    const today = localDate(clock.now());
    db.prepare('DELETE FROM supplier_allocations WHERE return_id = ?').run(id);
    reverseMovements(db, clock, actor, 'supplier_return', id, 'supplier_return_reversal', today);
    if (row.refund_account_id !== null) {
      addAccountEntry(db, clock, actor, { accountId: row.refund_account_id, amount: -row.amount, kind: 'supplier_refund_reversal', doc: { type: 'supplier_return', id, date: today } });
    }
    db.prepare("UPDATE damage_reports SET status = 'open', supplier_return_id = NULL, decided_at = NULL, decided_by = NULL WHERE supplier_return_id = ?").run(id);
    db.prepare('UPDATE supplier_returns SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Balances, statements and what is due (FR-P3, FR-P5) ----

export function supplierBalances(db: Db, today: string, supplierId?: number): SupplierBalance[] {
  const filter = supplierId === undefined ? '' : 'AND supplier_id = ?';
  const params = supplierId === undefined ? [] : [supplierId];
  const rows = db
    .prepare(
      `SELECT supplier_id, currency_code, sum(owed) AS owed FROM (
         SELECT supplier_id, currency_code, total AS owed FROM purchases WHERE reversed_at IS NULL ${filter}
         UNION ALL SELECT supplier_id, currency_code, -amount FROM supplier_payments WHERE reversed_at IS NULL ${filter}
         UNION ALL SELECT supplier_id, currency_code, -amount FROM supplier_returns WHERE reversed_at IS NULL AND refund_account_id IS NULL ${filter}
       ) GROUP BY supplier_id, currency_code`,
    )
    .all(...params, ...params, ...params) as Array<{ supplier_id: number; currency_code: string; owed: number }>;
  const soon = addDays(today, 7);
  return rows
    .map((row) => {
      const open = openPurchaseRows(db, row.supplier_id, row.currency_code);
      const dues = db
        .prepare(
          `SELECT ifnull(sum(CASE WHEN p.due_date < ? THEN ${OPEN} END), 0) AS overdue,
             ifnull(sum(CASE WHEN p.due_date >= ? AND p.due_date <= ? THEN ${OPEN} END), 0) AS soon
           FROM purchases p WHERE p.supplier_id = ? AND p.currency_code = ? AND p.reversed_at IS NULL`,
        )
        .get(today, today, soon, row.supplier_id, row.currency_code) as { overdue: number; soon: number };
      const name = (db.prepare('SELECT name FROM suppliers WHERE id = ?').get(row.supplier_id) as { name: string }).name;
      return {
        supplierId: row.supplier_id,
        supplierName: name,
        currencyCode: row.currency_code,
        owed: row.owed,
        openPurchases: open.reduce((sum, purchase) => sum + purchase.open, 0),
        credit: unusedCredits(db, row.supplier_id, row.currency_code).reduce((sum, credit) => sum + credit.left, 0),
        overdue: dues.overdue,
        dueSoon: dues.soon,
      };
    })
    .sort((a, b) => a.supplierName.localeCompare(b.supplierName) || a.currencyCode.localeCompare(b.currencyCode));
}

export function supplierAccount(db: Db, supplierId: number, today: string): SupplierAccount {
  const rows = db
    .prepare(`${PURCHASE_SELECT} WHERE p.supplier_id = ? AND p.reversed_at IS NULL AND ${OPEN} > 0 ORDER BY p.due_date, p.id`)
    .all(supplierId) as PurchaseRow[];
  const currencies = [...new Set([
    ...(db.prepare('SELECT DISTINCT currency_code FROM supplier_payments WHERE supplier_id = ?').all(supplierId) as Array<{ currency_code: string }>),
    ...(db.prepare('SELECT DISTINCT currency_code FROM supplier_returns WHERE supplier_id = ?').all(supplierId) as Array<{ currency_code: string }>),
  ].map((row) => row.currency_code))];
  const credits: SupplierCredit[] = [];
  for (const currency of currencies) {
    for (const credit of unusedCredits(db, supplierId, currency)) {
      const doc =
        credit.kind === 'payment'
          ? (db.prepare('SELECT number, payment_date AS date FROM supplier_payments WHERE id = ?').get(credit.id) as { number: string; date: string })
          : (db.prepare('SELECT number, return_date AS date FROM supplier_returns WHERE id = ?').get(credit.id) as { number: string; date: string });
      credits.push({ kind: credit.kind, id: credit.id, number: doc.number, date: doc.date, currencyCode: currency, unallocated: credit.left });
    }
  }
  return { balances: supplierBalances(db, today, supplierId), openPurchases: rows.map(toPurchaseSummary), credits };
}

/** Purchases, payments and returns in date order, with a running balance of what we owe (FR-P5). */
export function supplierStatement(db: Db, supplierId: number, currency: string, from: string | null, to: string | null): SupplierStatement {
  const name = (db.prepare('SELECT name FROM suppliers WHERE id = ?').get(supplierId) as { name: string } | undefined)?.name;
  if (!name) throw notFound('That supplier');
  type Event = { date: string; at: string; kind: StatementRow['kind']; number: string; description: string | null; change: number };
  const events: Event[] = [];
  const day = (iso: string) => localDate(Date.parse(iso));
  const purchases = db
    .prepare('SELECT number, purchase_date, invoice_no, total, created_at, reversed_at, reversal_reason FROM purchases WHERE supplier_id = ? AND currency_code = ?')
    .all(supplierId, currency) as Array<{ number: string; purchase_date: string; invoice_no: string | null; total: number; created_at: string; reversed_at: string | null; reversal_reason: string | null }>;
  for (const p of purchases) {
    events.push({ date: p.purchase_date, at: p.created_at, kind: 'purchase', number: p.number, description: p.invoice_no ? `Invoice ${p.invoice_no}` : null, change: p.total });
    if (p.reversed_at) events.push({ date: day(p.reversed_at), at: p.reversed_at, kind: 'purchase_reversal', number: p.number, description: p.reversal_reason, change: -p.total });
  }
  const payments = db
    .prepare('SELECT number, payment_date, reference, amount, created_at, reversed_at, reversal_reason FROM supplier_payments WHERE supplier_id = ? AND currency_code = ?')
    .all(supplierId, currency) as Array<{ number: string; payment_date: string; reference: string | null; amount: number; created_at: string; reversed_at: string | null; reversal_reason: string | null }>;
  for (const p of payments) {
    events.push({ date: p.payment_date, at: p.created_at, kind: 'payment', number: p.number, description: p.reference, change: -p.amount });
    if (p.reversed_at) events.push({ date: day(p.reversed_at), at: p.reversed_at, kind: 'payment_reversal', number: p.number, description: p.reversal_reason, change: p.amount });
  }
  const returns = db
    .prepare('SELECT number, return_date, reason, amount, refund_account_id, created_at, reversed_at, reversal_reason FROM supplier_returns WHERE supplier_id = ? AND currency_code = ?')
    .all(supplierId, currency) as Array<{ number: string; return_date: string; reason: string; amount: number; refund_account_id: number | null; created_at: string; reversed_at: string | null; reversal_reason: string | null }>;
  for (const r of returns) {
    events.push({ date: r.return_date, at: r.created_at, kind: 'return', number: r.number, description: null, change: -r.amount });
    if (r.refund_account_id !== null) events.push({ date: r.return_date, at: r.created_at, kind: 'refund', number: r.number, description: null, change: r.amount });
    if (r.reversed_at) {
      events.push({ date: day(r.reversed_at), at: r.reversed_at, kind: 'return_reversal', number: r.number, description: r.reversal_reason, change: r.amount });
      if (r.refund_account_id !== null) {
        events.push({ date: day(r.reversed_at), at: r.reversed_at, kind: 'refund_reversal', number: r.number, description: r.reversal_reason, change: -r.amount });
      }
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
  let balance = 0;
  let opening = 0;
  const rows: StatementRow[] = [];
  for (const event of events) {
    if (from && event.date < from) {
      opening += event.change;
      balance = opening;
      continue;
    }
    if (to && event.date > to) continue;
    balance += event.change;
    rows.push({
      date: event.date,
      kind: event.kind,
      number: event.number,
      description: event.description,
      increase: event.change > 0 ? event.change : 0,
      decrease: event.change < 0 ? -event.change : 0,
      balance,
    });
  }
  return { supplierName: name, currencyCode: currency, from, to, opening, rows, closing: balance };
}

/** Open purchases due within `days` or overdue, for the Admin's dashboard (FR-P3). */
export function payablesDue(db: Db, today: string, days = 7): PayableDue[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.number, p.supplier_id, s.name AS supplier_name, p.due_date, p.currency_code, ${OPEN} AS open
       FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.reversed_at IS NULL AND p.due_date <= ? AND ${OPEN} > 0
       ORDER BY p.due_date, p.id`,
    )
    .all(addDays(today, days)) as Array<{ id: number; number: string; supplier_id: number; supplier_name: string; due_date: string; currency_code: string; open: number }>;
  const dayMs = 24 * 60 * 60 * 1000;
  return rows.map((row) => ({
    purchaseId: row.id,
    number: row.number,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    dueDate: row.due_date,
    currencyCode: row.currency_code,
    open: row.open,
    daysOverdue: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${row.due_date}T00:00:00Z`)) / dayMs),
  }));
}
