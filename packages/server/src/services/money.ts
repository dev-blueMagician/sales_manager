/** Currencies and exchange rates, money accounts and payment methods (FR-C1 to FR-C3, FR-C6). */
import {
  RATE_SCALE,
  type createMoneyAccountSchema,
  type createPaymentMethodSchema,
  type CurrencyInput,
  type CurrencyRef,
  type CurrencySummary,
  type ExchangeRateEntry,
  type MoneyAccountKind,
  type MoneyAccountSummary,
  type PaymentMethodSummary,
  type PaymentType,
  type updateCurrencySchema,
  type updateMoneyAccountSchema,
  type updatePaymentMethodSchema,
} from '@sm/shared';
import type { z } from 'zod';
import type { Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { bool, flag, made, nextSortOrder, removeUnused, reorder, unique } from './records';

// ---- Currencies ----

interface CurrencyRow {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
  is_home: number;
  active: number;
}

export function getCurrency(db: Db, code: string): CurrencyRow | undefined {
  return db.prepare('SELECT code, name, symbol, decimals, is_home, active FROM currencies WHERE code = ?').get(code) as CurrencyRow | undefined;
}

export function homeCurrency(db: Db): CurrencyRef | null {
  const row = db.prepare('SELECT code, symbol, decimals FROM currencies WHERE is_home = 1').get() as CurrencyRef | undefined;
  return row ?? null;
}

/** A currency that exists and is active, for a new record that uses it. */
export function activeCurrency(db: Db, code: string, field = 'currencyCode'): CurrencyRow {
  const currency = getCurrency(db, code);
  if (!currency || currency.active !== 1) throw invalid('Some fields are not valid.', { fields: { [field]: 'Not an active currency' } });
  return currency;
}

export function listCurrencies(db: Db, today: string): CurrencySummary[] {
  const rows = db.prepare('SELECT code, name, symbol, decimals, is_home, active FROM currencies ORDER BY is_home DESC, code').all() as CurrencyRow[];
  return rows.map((row) => {
    const rate = rateOn(db, row.code, today);
    return {
      code: row.code,
      name: row.name,
      symbol: row.symbol,
      decimals: row.decimals,
      isHome: bool(row.is_home),
      active: bool(row.active),
      rate: rate?.rate ?? null,
      rateDate: rate?.date ?? null,
    };
  });
}

export function addCurrency(db: Db, clock: Clock, actor: Actor, input: CurrencyInput): void {
  db.transaction(() => {
    unique(`${input.code} is already in the list.`, () =>
      db
        .prepare('INSERT INTO currencies (code, name, symbol, decimals, is_home, created_at) VALUES (?, ?, ?, ?, 0, ?)')
        .run(input.code, input.name, input.symbol, input.decimals, made(clock, actor)[0]),
    );
    ensureCashAccount(db, clock, actor, input.code);
  })();
}

export function updateCurrency(db: Db, code: string, input: z.infer<typeof updateCurrencySchema>): CurrencyRow {
  const currency = getCurrency(db, code);
  if (!currency) throw notFound('That currency');
  if (input.active === false) {
    if (currency.is_home === 1) throw conflict("The home currency can't be switched off.");
    const methods = db
      .prepare('SELECT name FROM payment_methods WHERE currency_code = ? AND active = 1')
      .all(code) as Array<{ name: string }>;
    if (methods.length > 0) {
      throw conflict(`Switch off the payment methods in ${code} first: ${methods.map((method) => method.name).join(', ')}.`);
    }
  }
  db.prepare('UPDATE currencies SET name = ?, symbol = ?, active = ? WHERE code = ?').run(
    input.name ?? currency.name,
    input.symbol ?? currency.symbol,
    input.active === undefined ? currency.active : flag(input.active),
    code,
  );
  if (input.active !== undefined) {
    db.prepare("UPDATE money_accounts SET active = ? WHERE currency_code = ? AND kind = 'cash'").run(flag(input.active), code);
  }
  return currency;
}

/** Removes a currency added by mistake, with its rates and empty cash drawer. Refused once anything uses it. */
export function deleteCurrency(db: Db, code: string): void {
  const currency = getCurrency(db, code);
  if (!currency) throw notFound('That currency');
  if (currency.is_home === 1) throw conflict("The home currency can't be removed.");
  removeUnused(db, `${code} has been used, so it can only be switched off.`, () => {
    const drawer = db.prepare("SELECT opening_balance FROM money_accounts WHERE currency_code = ? AND kind = 'cash'").get(code) as
      | { opening_balance: number }
      | undefined;
    if (drawer && drawer.opening_balance !== 0) throw conflict(`The ${code} cash drawer has an opening balance, so ${code} can only be switched off.`);
    db.prepare("DELETE FROM money_accounts WHERE currency_code = ? AND kind = 'cash'").run(code);
    db.prepare('DELETE FROM exchange_rates WHERE currency_code = ?').run(code);
    db.prepare('DELETE FROM currencies WHERE code = ?').run(code);
  });
}

// ---- Exchange rates (FR-C2, FR-C5) ----

/** The rate on `date`, or the latest one before it (FR-C5). The home currency's rate is always 1. */
export function rateOn(db: Db, code: string, date: string): { rate: number; date: string } | null {
  const currency = getCurrency(db, code);
  if (!currency) return null;
  if (currency.is_home === 1) return { rate: Number(RATE_SCALE), date };
  const row = db
    .prepare('SELECT rate, rate_date FROM exchange_rates WHERE currency_code = ? AND rate_date <= ? ORDER BY rate_date DESC LIMIT 1')
    .get(code, date) as { rate: number; rate_date: string } | undefined;
  return row ? { rate: row.rate, date: row.rate_date } : null;
}

export function listRates(db: Db, code: string): ExchangeRateEntry[] {
  const rows = db
    .prepare(
      `SELECT r.rate_date, r.rate, r.created_at, u.username
       FROM exchange_rates r LEFT JOIN users u ON u.id = r.created_by
       WHERE r.currency_code = ? ORDER BY r.rate_date DESC LIMIT 366`,
    )
    .all(code) as Array<{ rate_date: string; rate: number; created_at: string; username: string | null }>;
  return rows.map((row) => ({ date: row.rate_date, rate: row.rate, createdAt: row.created_at, createdBy: row.username }));
}

/** Saves the rate for a day. A second rate for the same day replaces the first; returns the one it replaced. */
export function setRate(db: Db, clock: Clock, actor: Actor, code: string, date: string, rate: number): number | null {
  const currency = getCurrency(db, code);
  if (!currency) throw notFound('That currency');
  if (currency.is_home === 1) throw conflict('The home currency has no exchange rate: it is always 1.');
  const before = db.prepare('SELECT rate FROM exchange_rates WHERE currency_code = ? AND rate_date = ?').get(code, date) as
    | { rate: number }
    | undefined;
  db.prepare(
    `INSERT INTO exchange_rates (currency_code, rate_date, rate, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (currency_code, rate_date) DO UPDATE SET rate = excluded.rate, created_at = excluded.created_at,
       created_by = excluded.created_by, created_device = excluded.created_device`,
  ).run(code, date, rate, ...made(clock, actor));
  return before?.rate ?? null;
}

// ---- Money accounts (FR-C6) ----

interface AccountRow {
  id: number;
  name: string;
  kind: MoneyAccountKind;
  currency_code: string;
  opening_balance: number;
  opening_date: string | null;
  active: number;
}

export function getMoneyAccount(db: Db, id: number): AccountRow | undefined {
  return db.prepare('SELECT id, name, kind, currency_code, opening_balance, opening_date, active FROM money_accounts WHERE id = ?').get(id) as
    | AccountRow
    | undefined;
}

/** Each cash currency is a drawer of its own (FR-C6). */
export function ensureCashAccount(db: Db, clock: Clock, actor: Actor, code: string): void {
  const exists = db.prepare("SELECT 1 FROM money_accounts WHERE currency_code = ? AND kind = 'cash'").get(code);
  if (exists) return;
  let name = `Cash ${code}`;
  if (db.prepare('SELECT 1 FROM money_accounts WHERE name = ?').get(name)) name = `Cash drawer ${code}`;
  db.prepare(
    "INSERT INTO money_accounts (name, kind, currency_code, created_at, created_by, created_device) VALUES (?, 'cash', ?, ?, ?, ?)",
  ).run(name, code, ...made(clock, actor));
}

export function listMoneyAccounts(db: Db): MoneyAccountSummary[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.name, a.kind, a.currency_code, a.opening_balance, a.opening_date, a.active,
         (SELECT ifnull(sum(e.amount), 0) FROM account_entries e WHERE e.account_id = a.id) AS entries,
         (SELECT json_group_array(m.name) FROM payment_methods m WHERE m.account_id = a.id OR (a.kind = 'cash' AND m.type = 'cash')) AS methods
       FROM money_accounts a
       ORDER BY CASE a.kind WHEN 'cash' THEN 0 ELSE 1 END, a.currency_code, a.name`,
    )
    .all() as Array<AccountRow & { methods: string; entries: number }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    currencyCode: row.currency_code,
    openingBalance: row.opening_balance,
    openingDate: row.opening_date,
    balance: row.opening_balance + row.entries,
    active: bool(row.active),
    methods: JSON.parse(row.methods) as string[],
  }));
}

export function createMoneyAccount(db: Db, clock: Clock, actor: Actor, input: z.infer<typeof createMoneyAccountSchema>): number {
  activeCurrency(db, input.currencyCode);
  const result = unique(`There is already an account called ${input.name}.`, () =>
    db
      .prepare(
        `INSERT INTO money_accounts (name, kind, currency_code, opening_balance, opening_date, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.name, input.kind, input.currencyCode, input.openingBalance, input.openingDate, ...made(clock, actor)),
  );
  return Number(result.lastInsertRowid);
}

export function updateMoneyAccount(db: Db, id: number, input: z.infer<typeof updateMoneyAccountSchema>): AccountRow {
  const account = getMoneyAccount(db, id);
  if (!account) throw notFound('That money account');
  if (input.active === false) {
    if (account.kind === 'cash') throw conflict('A cash drawer is switched off with its currency.');
    const methods = db.prepare('SELECT name FROM payment_methods WHERE account_id = ? AND active = 1').all(id) as Array<{ name: string }>;
    if (methods.length > 0) throw conflict(`Move or switch off its payment methods first: ${methods.map((method) => method.name).join(', ')}.`);
  }
  unique(`There is already an account called ${input.name ?? ''}.`, () =>
    db
      .prepare('UPDATE money_accounts SET name = ?, opening_balance = ?, opening_date = ?, active = ? WHERE id = ?')
      .run(
        input.name ?? account.name,
        input.openingBalance ?? account.opening_balance,
        input.openingDate === undefined ? account.opening_date : input.openingDate,
        input.active === undefined ? account.active : flag(input.active),
        id,
      ),
  );
  return account;
}

export function deleteMoneyAccount(db: Db, id: number): void {
  const account = getMoneyAccount(db, id);
  if (!account) throw notFound('That money account');
  if (account.kind === 'cash') throw conflict('A cash drawer is removed with its currency.');
  removeUnused(db, 'This account has been used, so it can only be switched off.', () => {
    db.prepare('DELETE FROM money_accounts WHERE id = ?').run(id);
  });
}

// ---- Payment methods (FR-C3) ----

interface MethodRow {
  id: number;
  type: PaymentType;
  name: string;
  currency_code: string | null;
  account_id: number | null;
  account_name: string | null;
  fee_bp: number;
  sort_order: number;
  active: number;
}

export function getPaymentMethod(db: Db, id: number): MethodRow | undefined {
  return db
    .prepare(
      `SELECT m.id, m.type, m.name, m.currency_code, m.account_id, a.name AS account_name, m.fee_bp, m.sort_order, m.active
       FROM payment_methods m LEFT JOIN money_accounts a ON a.id = m.account_id WHERE m.id = ?`,
    )
    .get(id) as MethodRow | undefined;
}

/** The list the clerk picks from; merchant fees and accounts are for the Admin only. */
export function listPaymentMethods(db: Db, admin: boolean): PaymentMethodSummary[] {
  const rows = db
    .prepare(
      `SELECT m.id, m.type, m.name, m.currency_code, m.account_id, a.name AS account_name, m.fee_bp, m.sort_order, m.active
       FROM payment_methods m LEFT JOIN money_accounts a ON a.id = m.account_id
       ${admin ? '' : 'WHERE m.active = 1'}
       ORDER BY m.sort_order, m.id`,
    )
    .all() as MethodRow[];
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    name: row.name,
    currencyCode: row.currency_code,
    active: bool(row.active),
    sortOrder: row.sort_order,
    ...(admin ? { feeBasisPoints: row.fee_bp, accountId: row.account_id, accountName: row.account_name } : {}),
  }));
}

/** A non-cash account in `currency` that payments by a method can go to. */
function paymentAccount(db: Db, accountId: number, currency: string): AccountRow {
  const account = getMoneyAccount(db, accountId);
  if (!account || account.active !== 1) throw invalid('Some fields are not valid.', { fields: { accountId: 'Not an active account' } });
  if (account.kind === 'cash') throw invalid('Some fields are not valid.', { fields: { accountId: 'Cash payments always go to the cash drawer' } });
  if (account.currency_code !== currency) {
    throw invalid('Some fields are not valid.', { fields: { accountId: `The account must be in ${currency}` } });
  }
  return account;
}

export function createPaymentMethod(db: Db, clock: Clock, actor: Actor, input: z.infer<typeof createPaymentMethodSchema>): number {
  activeCurrency(db, input.currencyCode);
  return db.transaction(() => {
    let accountId = input.accountId;
    if (accountId === null) {
      accountId = createMoneyAccount(db, clock, actor, {
        name: accountNameFor(db, input.name),
        kind: input.type,
        currencyCode: input.currencyCode,
        openingBalance: 0,
        openingDate: null,
      });
    } else {
      paymentAccount(db, accountId, input.currencyCode);
    }
    const result = unique(`There is already a payment method called ${input.name}.`, () =>
      db
        .prepare(
          `INSERT INTO payment_methods (type, name, currency_code, account_id, fee_bp, sort_order, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(input.type, input.name, input.currencyCode, accountId, input.feeBasisPoints, nextSortOrder(db, 'payment_methods'), ...made(clock, actor)),
    );
    return Number(result.lastInsertRowid);
  })();
}

function accountNameFor(db: Db, methodName: string): string {
  const taken = (name: string) => Boolean(db.prepare('SELECT 1 FROM money_accounts WHERE name = ?').get(name));
  if (!taken(methodName)) return methodName;
  for (let n = 2; ; n += 1) {
    const name = `${methodName} (${n})`;
    if (!taken(name)) return name;
  }
}

export function updatePaymentMethod(db: Db, id: number, input: z.infer<typeof updatePaymentMethodSchema>): MethodRow {
  const method = getPaymentMethod(db, id);
  if (!method) throw notFound('That payment method');
  if (method.type === 'cash') {
    if (input.active === false) throw conflict('Cash is always available.');
    if (input.feeBasisPoints) throw conflict('Cash has no merchant fee.');
    if (input.accountId !== undefined) throw conflict('Cash payments always go to the cash drawer of their currency.');
  }
  if (input.accountId !== undefined) paymentAccount(db, input.accountId, method.currency_code ?? '');
  if (input.active === true && method.currency_code) activeCurrency(db, method.currency_code, 'active');
  unique(`There is already a payment method called ${input.name ?? ''}.`, () =>
    db
      .prepare('UPDATE payment_methods SET name = ?, fee_bp = ?, account_id = ?, active = ? WHERE id = ?')
      .run(
        input.name ?? method.name,
        input.feeBasisPoints ?? method.fee_bp,
        input.accountId ?? method.account_id,
        input.active === undefined ? method.active : flag(input.active),
        id,
      ),
  );
  return method;
}

export function deletePaymentMethod(db: Db, id: number): MethodRow {
  const method = getPaymentMethod(db, id);
  if (!method) throw notFound('That payment method');
  if (method.type === 'cash') throw conflict("Cash can't be removed.");
  removeUnused(db, 'This payment method has been used, so it can only be switched off.', () => {
    db.prepare('DELETE FROM payment_methods WHERE id = ?').run(id);
  });
  return method;
}

export function reorderPaymentMethods(db: Db, ids: readonly number[]): void {
  reorder(db, 'payment_methods', ids);
}

// ---- Money in and out (FR-C6) ----

/** An account money can be paid from or into now, in `currency`. */
export function usableAccount(db: Db, accountId: number, currency: string, field = 'accountId'): AccountRow {
  const account = getMoneyAccount(db, accountId);
  if (!account || account.active !== 1) throw invalid('Some fields are not valid.', { fields: { [field]: 'Not an active account' } });
  if (account.currency_code !== currency) throw invalid('Some fields are not valid.', { fields: { [field]: `The account must be in ${currency}` } });
  return account;
}

/** Records money in (more than 0) or out (less than 0) of an account. */
export function addAccountEntry(
  db: Db,
  clock: Clock,
  actor: Actor,
  entry: { accountId: number; amount: number; kind: string; doc: { type: string; id: number; date: string } },
): void {
  if (entry.amount === 0) return;
  db.prepare(
    `INSERT INTO account_entries (account_id, amount, kind, doc_type, doc_id, business_date, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(entry.accountId, entry.amount, entry.kind, entry.doc.type, entry.doc.id, entry.doc.date, ...made(clock, actor));
}

/** The exchange rate for a document: the home currency's is 1; otherwise the one typed, else the day's (FR-C5). */
export function documentRate(db: Db, currency: string, date: string, typed: number | null): number {
  if (getCurrency(db, currency)?.is_home === 1) return Number(RATE_SCALE);
  if (typed !== null) return typed;
  const rate = rateOn(db, currency, date);
  if (!rate) throw invalid('Some fields are not valid.', { fields: { rate: `There is no rate for ${currency} on or before ${date}; type one` } });
  return rate.rate;
}
