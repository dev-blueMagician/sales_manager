/**
 * Money (Phase 6): expenses (FR-X1, FR-X2), money moved between accounts or by the owner (FR-C6, FR-X3), and each money
 * account's history. Money only moves through addAccountEntry, and documents are corrected by voiding or reversing.
 */
import {
  toHome,
  type AccountHistory,
  type ExpenseInput,
  type ExpenseListResponse,
  type ExpenseQuery,
  type ExpenseSummary,
  type MoneyMovementInput,
  type MoneyMovementKind,
  type MoneyMovementSummary,
  type Role,
} from '@sm/shared';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, forbidden, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { imageUrl, type ImageStore } from './images';
import { addAccountEntry, documentRate, getCurrency, getMoneyAccount, homeCurrency } from './money';
import { made, nextNumber } from './records';

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

function activeAccount(db: Db, id: number, field: string) {
  const account = getMoneyAccount(db, id);
  if (!account || account.active !== 1) throw fieldError(field, 'Not an active account');
  return account;
}

/** The home value of an amount in a currency on a date. */
function homeValue(db: Db, code: string, amount: number, date: string, typedRate: number | null = null): { rate: number; home: number } {
  const home = homeCurrency(db)!;
  const rate = documentRate(db, code, date, typedRate);
  return { rate, home: toHome(amount, getCurrency(db, code)!.decimals, rate, home.decimals) };
}

// ---- Expenses (FR-X1, FR-X2) ----

export function createExpense(db: Db, clock: Clock, actor: Actor, role: Role, input: ExpenseInput): number {
  const category = db.prepare('SELECT active FROM expense_categories WHERE id = ?').get(input.categoryId) as { active: number } | undefined;
  if (!category || category.active !== 1) throw fieldError('categoryId', 'Not an active category');
  const drawer = () => (db.prepare("SELECT id FROM money_accounts WHERE kind = 'cash' AND currency_code = ? AND active = 1").get(homeCurrency(db)!.code) as { id: number } | undefined)?.id;
  const accountId = input.accountId ?? drawer();
  if (accountId === undefined) throw fieldError('accountId', 'Pick the account it was paid from');
  const account = activeAccount(db, accountId, 'accountId');
  // A User may record expenses only when the Admin allows it, and only paid from a cash drawer (FR-A3).
  if (role !== 'admin') {
    if (account.kind !== 'cash') throw fieldError('accountId', 'Pay it from a cash drawer');
    if (input.rate !== null) throw forbidden('Only the Admin can change an exchange rate.');
  }
  if (input.supplierId !== null && !db.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(input.supplierId)) throw fieldError('supplierId', 'No such supplier');
  const { rate, home } = homeValue(db, account.currency_code, input.amount, input.date, input.rate);
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO expenses (number, expense_date, category_id, description, account_id, currency_code, amount, rate, home_amount, supplier_id,
             created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(nextNumber(db, 'EX', input.date), input.date, input.categoryId, input.description, account.id, account.currency_code, input.amount, rate, home, input.supplierId, ...made(clock, actor))
        .lastInsertRowid,
    );
    addAccountEntry(db, clock, actor, { accountId: account.id, amount: -input.amount, kind: 'expense', doc: { type: 'expense', id, date: input.date } });
    return id;
  })();
}

const EXPENSE_SELECT = `
  SELECT x.*, c.name AS category_name, a.name AS account_name, s.name AS supplier_name, u.username
  FROM expenses x JOIN expense_categories c ON c.id = x.category_id JOIN money_accounts a ON a.id = x.account_id
  LEFT JOIN suppliers s ON s.id = x.supplier_id LEFT JOIN users u ON u.id = x.created_by`;

interface ExpenseRow {
  id: number;
  number: string;
  expense_date: string;
  category_id: number;
  category_name: string;
  description: string;
  account_name: string;
  currency_code: string;
  amount: number;
  home_amount: number;
  supplier_name: string | null;
  photo: string | null;
  photo_thumb: string | null;
  username: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_by: number | null;
}

const toExpense = (row: ExpenseRow): ExpenseSummary => ({
  id: row.id,
  number: row.number,
  date: row.expense_date,
  categoryId: row.category_id,
  categoryName: row.category_name,
  description: row.description,
  accountName: row.account_name,
  currencyCode: row.currency_code,
  amount: row.amount,
  homeAmount: row.home_amount,
  supplierName: row.supplier_name,
  photoUrl: imageUrl(row.photo),
  thumbUrl: imageUrl(row.photo_thumb),
  createdBy: row.username,
  voidedAt: row.voided_at,
  voidReason: row.void_reason,
});

/** The Admin sees every expense; a User sees the ones they recorded today. */
export function listExpenses(db: Db, clock: Clock, query: ExpenseQuery, viewer: { userId: number; seesAll: boolean }): ExpenseListResponse {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!viewer.seesAll) {
    where.push('x.created_by = ? AND x.expense_date = ?');
    params.push(viewer.userId, localDate(clock.now()));
  }
  if (query.from) {
    where.push('x.expense_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('x.expense_date <= ?');
    params.push(query.to);
  }
  if (query.categoryId) {
    where.push('x.category_id = ?');
    params.push(query.categoryId);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totals = db.prepare(`SELECT count(*) AS n, ifnull(sum(CASE WHEN x.voided_at IS NULL THEN x.home_amount END), 0) AS home FROM expenses x ${clause}`).get(...params) as {
    n: number;
    home: number;
  };
  const rows = db.prepare(`${EXPENSE_SELECT} ${clause} ORDER BY x.expense_date DESC, x.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as ExpenseRow[];
  return { total: totals.n, expenses: rows.map(toExpense), totalHome: totals.home };
}

export function getExpense(db: Db, id: number): ExpenseSummary & { createdById: number | null } {
  const row = db.prepare(`${EXPENSE_SELECT} WHERE x.id = ?`).get(id) as ExpenseRow | undefined;
  if (!row) throw notFound('That expense');
  return { ...toExpense(row), createdById: row.created_by };
}

/** Voids an expense entered by mistake (FR-X2): the money comes back into the account, and the expense stays visible. */
export function voidExpense(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT number, account_id, amount, voided_at FROM expenses WHERE id = ?').get(id) as
      | { number: string; account_id: number; amount: number; voided_at: string | null }
      | undefined;
    if (!row) throw notFound('That expense');
    if (row.voided_at) throw conflict('It has already been voided.');
    const today = localDate(clock.now());
    addAccountEntry(db, clock, actor, { accountId: row.account_id, amount: row.amount, kind: 'expense_void', doc: { type: 'expense', id, date: today } });
    db.prepare('UPDATE expenses SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

/** A photo of the bill (FR-X1). */
export function setExpensePhoto(db: Db, images: ImageStore, id: number, upload: { image: string; thumbnail: string }): void {
  const before = db.prepare('SELECT photo, photo_thumb FROM expenses WHERE id = ?').get(id) as { photo: string | null; photo_thumb: string | null } | undefined;
  if (!before) throw notFound('That expense');
  const saved = images.save('expenses', upload.image, upload.thumbnail);
  db.prepare('UPDATE expenses SET photo = ?, photo_thumb = ? WHERE id = ?').run(saved.file, saved.thumb, id);
  images.remove(before.photo, before.photo_thumb);
}

// ---- Transfers and the owner's money (FR-C6, FR-X3) ----

export function createMoneyMovement(db: Db, clock: Clock, actor: Actor, input: MoneyMovementInput): number {
  const from = input.fromAccountId === null ? null : activeAccount(db, input.fromAccountId, 'fromAccountId');
  const to = input.toAccountId === null ? null : activeAccount(db, input.toAccountId, 'toAccountId');
  let toAmount = input.toAmount;
  if (input.kind === 'transfer') {
    if (from!.currency_code === to!.currency_code) {
      if (toAmount !== null && toAmount !== input.fromAmount) throw fieldError('toAmount', 'In one currency, what arrives is what left');
      toAmount = input.fromAmount;
    } else if (toAmount === null) {
      throw fieldError('toAmount', `Type what arrived, in ${to!.currency_code}`);
    }
  }
  const { home } = from ? homeValue(db, from.currency_code, input.fromAmount!, input.date) : homeValue(db, to!.currency_code, toAmount!, input.date);
  const prefix = input.kind === 'transfer' ? 'TR' : 'OM';
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO money_movements (number, kind, movement_date, from_account_id, from_amount, to_account_id, to_amount, home_amount, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(nextNumber(db, prefix, input.date), input.kind, input.date, from?.id ?? null, from ? input.fromAmount : null, to?.id ?? null, to ? toAmount : null, home, input.note, ...made(clock, actor))
        .lastInsertRowid,
    );
    const doc = { type: 'money_movement', id, date: input.date };
    const kinds: Record<MoneyMovementKind, [string, string]> = { transfer: ['transfer_out', 'transfer_in'], owner_in: ['', 'owner_in'], owner_out: ['owner_out', ''] };
    if (from) addAccountEntry(db, clock, actor, { accountId: from.id, amount: -input.fromAmount!, kind: kinds[input.kind][0], doc });
    if (to) addAccountEntry(db, clock, actor, { accountId: to.id, amount: toAmount!, kind: kinds[input.kind][1], doc });
    return id;
  })();
}

const MOVEMENT_SELECT = `
  SELECT m.*, fa.name AS from_name, fa.currency_code AS from_currency, ta.name AS to_name, ta.currency_code AS to_currency, u.username
  FROM money_movements m LEFT JOIN money_accounts fa ON fa.id = m.from_account_id LEFT JOIN money_accounts ta ON ta.id = m.to_account_id
  LEFT JOIN users u ON u.id = m.created_by`;

interface MovementRow {
  id: number;
  number: string;
  kind: MoneyMovementKind;
  movement_date: string;
  from_name: string | null;
  from_currency: string | null;
  from_amount: number | null;
  to_name: string | null;
  to_currency: string | null;
  to_amount: number | null;
  home_amount: number;
  note: string | null;
  username: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
}

const toMovement = (row: MovementRow): MoneyMovementSummary => ({
  id: row.id,
  number: row.number,
  kind: row.kind,
  date: row.movement_date,
  fromAccountName: row.from_name,
  fromCurrency: row.from_currency,
  fromAmount: row.from_amount,
  toAccountName: row.to_name,
  toCurrency: row.to_currency,
  toAmount: row.to_amount,
  homeAmount: row.home_amount,
  note: row.note,
  createdBy: row.username,
  reversedAt: row.reversed_at,
  reversalReason: row.reversal_reason,
});

export function listMoneyMovements(db: Db, query: { from?: string; to?: string; page: number; pageSize: number }): { total: number; movements: MoneyMovementSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.from) {
    where.push('m.movement_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('m.movement_date <= ?');
    params.push(query.to);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM money_movements m ${clause}`).get(...params) as { n: number }).n;
  const rows = db.prepare(`${MOVEMENT_SELECT} ${clause} ORDER BY m.movement_date DESC, m.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as MovementRow[];
  return { total, movements: rows.map(toMovement) };
}

export function getMoneyMovement(db: Db, id: number): MoneyMovementSummary {
  const row = db.prepare(`${MOVEMENT_SELECT} WHERE m.id = ?`).get(id) as MovementRow | undefined;
  if (!row) throw notFound('That movement');
  return toMovement(row);
}

/** Undoes a movement entered by mistake, with the exact opposite entries. */
export function reverseMoneyMovement(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT number, from_account_id, from_amount, to_account_id, to_amount, reversed_at FROM money_movements WHERE id = ?').get(id) as
      | { number: string; from_account_id: number | null; from_amount: number | null; to_account_id: number | null; to_amount: number | null; reversed_at: string | null }
      | undefined;
    if (!row) throw notFound('That movement');
    if (row.reversed_at) throw conflict('It has already been reversed.');
    const doc = { type: 'money_movement', id, date: localDate(clock.now()) };
    if (row.from_account_id !== null) addAccountEntry(db, clock, actor, { accountId: row.from_account_id, amount: row.from_amount!, kind: 'movement_reversal', doc });
    if (row.to_account_id !== null) addAccountEntry(db, clock, actor, { accountId: row.to_account_id, amount: -row.to_amount!, kind: 'movement_reversal', doc });
    db.prepare('UPDATE money_movements SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- A money account's history (FR-C6) ----

/** The number of the document each kind of entry comes from. */
const DOC_NUMBER = `CASE e.doc_type
    WHEN 'sale' THEN (SELECT number FROM sales WHERE id = e.doc_id)
    WHEN 'return' THEN (SELECT number FROM customer_returns WHERE id = e.doc_id)
    WHEN 'purchase' THEN (SELECT number FROM purchases WHERE id = e.doc_id)
    WHEN 'supplier_payment' THEN (SELECT number FROM supplier_payments WHERE id = e.doc_id)
    WHEN 'supplier_return' THEN (SELECT number FROM supplier_returns WHERE id = e.doc_id)
    WHEN 'handover' THEN (SELECT number FROM courier_handovers WHERE id = e.doc_id)
    WHEN 'consignor_payout' THEN (SELECT number FROM consignor_payouts WHERE id = e.doc_id)
    WHEN 'eshop_settlement' THEN (SELECT number FROM eshop_settlements WHERE id = e.doc_id)
    WHEN 'eshop_payment' THEN (SELECT number FROM eshop_payments WHERE id = e.doc_id)
    WHEN 'expense' THEN (SELECT number FROM expenses WHERE id = e.doc_id)
    WHEN 'money_movement' THEN (SELECT number FROM money_movements WHERE id = e.doc_id)
    ELSE NULL END`;

export function accountHistory(db: Db, accountId: number, from: string | null, to: string | null): AccountHistory {
  const account = getMoneyAccount(db, accountId);
  if (!account) throw notFound('That money account');
  const rows = db
    .prepare(`SELECT e.id, e.business_date, e.kind, e.doc_type, e.doc_id, e.amount, ${DOC_NUMBER} AS doc_number FROM account_entries e WHERE e.account_id = ? ORDER BY e.business_date, e.id`)
    .all(accountId) as Array<{ id: number; business_date: string; kind: string; doc_type: string; doc_id: number; amount: number; doc_number: string | null }>;
  let opening = account.opening_balance;
  let balance = opening;
  const shown: AccountHistory['rows'] = [];
  for (const row of rows) {
    if (from && row.business_date < from) {
      opening += row.amount;
      balance = opening;
      continue;
    }
    if (to && row.business_date > to) continue;
    balance += row.amount;
    shown.push({ id: row.id, date: row.business_date, kind: row.kind, docType: row.doc_type, docId: row.doc_id, docNumber: row.doc_number, amount: row.amount, balance });
  }
  return { accountId, accountName: account.name, currencyCode: account.currency_code, from, to, opening, rows: shown, closing: balance };
}
