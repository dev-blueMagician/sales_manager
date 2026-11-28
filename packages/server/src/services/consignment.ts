/**
 * Consignment in (section 9.4). A consignor's goods come in on a receipt, which sets each product's payout rule and
 * minimum price; they have no value in our stock (FR-G6). What we owe each consignor is a ledger, consignor_entries:
 * goods sold and damaged goods paid for add to it, goods coming back take off, and each payout pays a set of entries.
 */
import type {
  AgeingRow,
  ConsignmentReceiptDetail,
  ConsignmentReceiptInput,
  ConsignmentReceiptSummary,
  ConsignmentTerms,
  ConsignorAccount,
  ConsignorBalance,
  ConsignorEntry,
  ConsignorEntryKind,
  ConsignorPayoutInput,
  ConsignorPayoutSummary,
  ConsignorReturnDetail,
  ConsignorReturnInput,
  ConsignorReturnSummary,
  ConsignorStatement,
  DocumentQuery,
  PayoutKind,
} from '@sm/shared';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { addAccountEntry, homeCurrency, usableAccount } from './money';
import { made, nextNumber } from './records';
import { goodsLeftSince, issueStock, locationId, receiveStock, reverseMovements } from './stock';

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

// ---- What we owe ----

export function consignorEntry(
  db: Db,
  clock: Clock,
  actor: Actor,
  entry: {
    consignorId: number;
    kind: ConsignorEntryKind;
    amount: number;
    date: string;
    saleLineId?: number;
    returnLineId?: number;
    damageReportId?: number;
    payoutId?: number;
  },
): void {
  if (entry.amount === 0) return;
  db.prepare(
    `INSERT INTO consignor_entries (consignor_id, kind, amount, sale_line_id, return_line_id, damage_report_id, payout_id, business_date, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.consignorId,
    entry.kind,
    entry.amount,
    entry.saleLineId ?? null,
    entry.returnLineId ?? null,
    entry.damageReportId ?? null,
    entry.payoutId ?? null,
    entry.date,
    ...made(clock, actor),
  );
}

/** A consigned product's owner and terms: those of its latest receipt, or the consignor's usual rule; null if ours. */
export function consignmentTerms(db: Db, productId: number): (ConsignmentTerms & { consignorId: number }) | null {
  const row = db
    .prepare(
      `SELECT p.owner_supplier_id, p.payout_kind, p.payout_value, p.min_price, s.payout_kind AS usual_kind, s.payout_value AS usual_value
       FROM products p LEFT JOIN suppliers s ON s.id = p.owner_supplier_id WHERE p.id = ?`,
    )
    .get(productId) as
    | { owner_supplier_id: number | null; payout_kind: PayoutKind | null; payout_value: number | null; min_price: number | null; usual_kind: PayoutKind | null; usual_value: number | null }
    | undefined;
  if (!row || row.owner_supplier_id === null) return null;
  const rule =
    row.payout_kind && row.payout_value !== null
      ? { kind: row.payout_kind, value: row.payout_value }
      : row.usual_kind && row.usual_value !== null
        ? { kind: row.usual_kind, value: row.usual_value }
        : null;
  return { consignorId: row.owner_supplier_id, rule, minPrice: row.min_price };
}

/** Changes what the consignor gets for a product, and its minimum price, as agreed with them again (FR-N8). */
export function setConsignmentTerms(db: Db, clock: Clock, productId: number, input: { rule: { kind: PayoutKind; value: number }; minPrice: number | null }): void {
  const row = db.prepare('SELECT owner_supplier_id FROM products WHERE id = ?').get(productId) as { owner_supplier_id: number | null } | undefined;
  if (!row) throw notFound('That product');
  if (row.owner_supplier_id === null) throw conflict("This is our own product, not a consignor's.");
  db.prepare('UPDATE products SET payout_kind = ?, payout_value = ?, min_price = ?, updated_at = ? WHERE id = ?').run(input.rule.kind, input.rule.value, input.minPrice, isoUtc(clock.now()), productId);
}

function consignor(db: Db, id: number, field = 'consignorId'): { id: number; name: string } {
  const row = db.prepare('SELECT id, name, consigns_to_us, active FROM suppliers WHERE id = ?').get(id) as
    | { id: number; name: string; consigns_to_us: number; active: number }
    | undefined;
  if (!row || row.consigns_to_us !== 1) throw fieldError(field, 'Pick a consignor');
  return row;
}

/** Checks that a variant is one of this consignor's goods. */
function consignorsVariant(db: Db, consignorId: number, variantId: number, field: string): number {
  const row = db.prepare('SELECT p.id, p.owner_supplier_id FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?').get(variantId) as
    | { id: number; owner_supplier_id: number | null }
    | undefined;
  if (!row) throw fieldError(field, 'No such item');
  if (row.owner_supplier_id !== consignorId) throw fieldError(field, "Not one of this consignor's items");
  return row.id;
}

const LINE_SELECT = `
  SELECT v.id AS variant_id, v.product_id, v.sku, p.title, s.name AS size_name, c.name AS colour_name
  FROM variants v JOIN products p ON p.id = v.product_id LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id`;

interface LineInfoRow {
  variant_id: number;
  product_id: number;
  sku: string;
  title: string;
  size_name: string | null;
  colour_name: string | null;
}

const lineInfo = (row: LineInfoRow, id: number, quantity: number) => ({
  id,
  variantId: row.variant_id,
  productId: row.product_id,
  sku: row.sku,
  title: row.title,
  sizeName: row.size_name,
  colourName: row.colour_name,
  quantity,
});

function dateFilter(column: string, query: { from?: string; to?: string }, where: string[], params: unknown[]): void {
  if (query.from) {
    where.push(`${column} >= ?`);
    params.push(query.from);
  }
  if (query.to) {
    where.push(`${column} <= ?`);
    params.push(query.to);
  }
}

// ---- Receipts (FR-N1) ----

export function createConsignmentReceipt(db: Db, clock: Clock, actor: Actor, input: ConsignmentReceiptInput): number {
  consignor(db, input.consignorId);
  const products = input.lines.map((line, index) => consignorsVariant(db, input.consignorId, line.variantId, `lines.${index}.variantId`));
  const store = locationId(db, 'store');
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO consignment_receipts (number, consignor_id, receipt_date, end_date, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(nextNumber(db, 'CI', input.date), input.consignorId, input.date, input.endDate, input.note, ...made(clock, actor)).lastInsertRowid,
    );
    const doc = { type: 'consignment_receipt', id, date: input.date };
    const insertLine = db.prepare(
      `INSERT INTO consignment_receipt_lines (receipt_id, variant_id, quantity, price, min_price, payout_kind, payout_value) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const setTerms = db.prepare('UPDATE products SET payout_kind = ?, payout_value = ?, min_price = ?, updated_at = ? WHERE id = ?');
    input.lines.forEach((line, index) => {
      const price = (
        db.prepare('SELECT ifnull(v.selling_price, p.selling_price) AS price FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?').get(line.variantId) as {
          price: number;
        }
      ).price;
      insertLine.run(id, line.variantId, line.quantity, price, line.minPrice, line.rule.kind, line.rule.value);
      receiveStock(db, clock, actor, { variantId: line.variantId, locationId: store, quantity: line.quantity, value: 0, kind: 'consignment_in', doc });
      // The latest receipt's terms are the product's (FR-N1).
      setTerms.run(line.rule.kind, line.rule.value, line.minPrice, isoUtc(clock.now()), products[index]);
    });
    return id;
  })();
}

const RECEIPT_SELECT = `
  SELECT r.*, s.name AS consignor_name, u.username,
    (SELECT ifnull(sum(quantity), 0) FROM consignment_receipt_lines WHERE receipt_id = r.id) AS items
  FROM consignment_receipts r JOIN suppliers s ON s.id = r.consignor_id LEFT JOIN users u ON u.id = r.created_by`;

interface ReceiptRow {
  id: number;
  number: string;
  consignor_id: number;
  consignor_name: string;
  receipt_date: string;
  end_date: string | null;
  items: number;
  note: string | null;
  username: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
}

const toReceiptSummary = (row: ReceiptRow): ConsignmentReceiptSummary => ({
  id: row.id,
  number: row.number,
  consignorId: row.consignor_id,
  consignorName: row.consignor_name,
  date: row.receipt_date,
  endDate: row.end_date,
  items: row.items,
  reversed: row.reversed_at !== null,
});

export function listConsignmentReceipts(db: Db, query: DocumentQuery): { total: number; receipts: ConsignmentReceiptSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.supplierId) {
    where.push('r.consignor_id = ?');
    params.push(query.supplierId);
  }
  dateFilter('r.receipt_date', query, where, params);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM consignment_receipts r ${clause}`).get(...params) as { n: number }).n;
  const rows = db.prepare(`${RECEIPT_SELECT} ${clause} ORDER BY r.receipt_date DESC, r.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as ReceiptRow[];
  return { total, receipts: rows.map(toReceiptSummary) };
}

/** Why a receipt can't be reversed now, or null: once any of its goods have left stock, it stands. */
function receiptReverseBlock(db: Db, row: { id: number; reversed_at: string | null }): string | null {
  if (row.reversed_at) return 'It has already been reversed.';
  const first = db.prepare("SELECT min(id) AS id FROM stock_movements WHERE doc_type = 'consignment_receipt' AND doc_id = ?").get(row.id) as { id: number | null };
  const variants = (db.prepare('SELECT DISTINCT variant_id FROM consignment_receipt_lines WHERE receipt_id = ?').all(row.id) as Array<{ variant_id: number }>).map((r) => r.variant_id);
  if (first.id !== null && goodsLeftSince(db, variants, first.id)) {
    return 'Some of these items have left stock since (sold, given back, moved or counted). It can no longer be reversed.';
  }
  return null;
}

export function getConsignmentReceipt(db: Db, id: number): ConsignmentReceiptDetail {
  const row = db.prepare(`${RECEIPT_SELECT} WHERE r.id = ?`).get(id) as ReceiptRow | undefined;
  if (!row) throw notFound('That receipt');
  const lines = db
    .prepare(`SELECT l.id, l.quantity, l.price, l.min_price, l.payout_kind, l.payout_value, i.* FROM consignment_receipt_lines l JOIN (${LINE_SELECT}) i ON i.variant_id = l.variant_id WHERE l.receipt_id = ? ORDER BY l.id`)
    .all(id) as Array<LineInfoRow & { id: number; quantity: number; price: number; min_price: number | null; payout_kind: PayoutKind; payout_value: number }>;
  return {
    ...toReceiptSummary(row),
    note: row.note,
    createdBy: row.username,
    reversedAt: row.reversed_at,
    reversalReason: row.reversal_reason,
    lines: lines.map((line) => ({ ...lineInfo(line, line.id, line.quantity), price: line.price, minPrice: line.min_price, rule: { kind: line.payout_kind, value: line.payout_value } })),
    reverseBlock: receiptReverseBlock(db, row),
  };
}

/** Reverses a receipt entered by mistake. The products keep the terms it set; change them on the product if need be. */
export function reverseConsignmentReceipt(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT id, number, reversed_at FROM consignment_receipts WHERE id = ?').get(id) as { id: number; number: string; reversed_at: string | null } | undefined;
    if (!row) throw notFound('That receipt');
    const block = receiptReverseBlock(db, row);
    if (block) throw conflict(block);
    reverseMovements(db, clock, actor, 'consignment_receipt', id, 'consignment_in_reversal', localDate(clock.now()));
    db.prepare('UPDATE consignment_receipts SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Giving goods back (FR-N5, FR-N6) ----

export function createConsignorReturn(db: Db, clock: Clock, actor: Actor, input: ConsignorReturnInput): number {
  consignor(db, input.consignorId);
  input.lines.forEach((line, index) => {
    consignorsVariant(db, input.consignorId, line.variantId, `lines.${index}.variantId`);
    if (!db.prepare('SELECT 1 FROM locations WHERE id = ?').get(line.locationId)) throw fieldError(`lines.${index}.locationId`, 'No such location');
  });
  return db.transaction(() => {
    const id = Number(
      db
        .prepare('INSERT INTO consignor_returns (number, consignor_id, return_date, note, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(nextNumber(db, 'CO', input.date), input.consignorId, input.date, input.note, ...made(clock, actor)).lastInsertRowid,
    );
    const doc = { type: 'consignor_return', id, date: input.date };
    const insertLine = db.prepare('INSERT INTO consignor_return_lines (return_id, variant_id, location_id, quantity) VALUES (?, ?, ?, ?)');
    for (const line of input.lines) {
      insertLine.run(id, line.variantId, line.locationId, line.quantity);
      issueStock(db, clock, actor, { variantId: line.variantId, locationId: line.locationId, quantity: line.quantity, kind: 'consignor_return', doc });
    }
    return id;
  })();
}

const RETURN_SELECT = `
  SELECT r.*, s.name AS consignor_name, u.username,
    (SELECT ifnull(sum(quantity), 0) FROM consignor_return_lines WHERE return_id = r.id) AS items
  FROM consignor_returns r JOIN suppliers s ON s.id = r.consignor_id LEFT JOIN users u ON u.id = r.created_by`;

interface ConsignorReturnRow {
  id: number;
  number: string;
  consignor_id: number;
  consignor_name: string;
  return_date: string;
  items: number;
  note: string | null;
  username: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
}

const toReturnSummary = (row: ConsignorReturnRow): ConsignorReturnSummary => ({
  id: row.id,
  number: row.number,
  consignorId: row.consignor_id,
  consignorName: row.consignor_name,
  date: row.return_date,
  items: row.items,
  reversed: row.reversed_at !== null,
});

export function listConsignorReturns(db: Db, query: DocumentQuery): { total: number; returns: ConsignorReturnSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.supplierId) {
    where.push('r.consignor_id = ?');
    params.push(query.supplierId);
  }
  dateFilter('r.return_date', query, where, params);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM consignor_returns r ${clause}`).get(...params) as { n: number }).n;
  const rows = db.prepare(`${RETURN_SELECT} ${clause} ORDER BY r.return_date DESC, r.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as ConsignorReturnRow[];
  return { total, returns: rows.map(toReturnSummary) };
}

function consignorReturnBlock(db: Db, row: { id: number; reversed_at: string | null }): string | null {
  if (row.reversed_at) return 'It has already been reversed.';
  if (db.prepare('SELECT 1 FROM damage_reports WHERE consignor_return_id = ?').get(row.id)) return 'It settled a damage report, so it stands.';
  return null;
}

export function getConsignorReturn(db: Db, id: number): ConsignorReturnDetail {
  const row = db.prepare(`${RETURN_SELECT} WHERE r.id = ?`).get(id) as ConsignorReturnRow | undefined;
  if (!row) throw notFound('That return');
  const lines = db
    .prepare(
      `SELECT l.id, l.quantity, loc.name AS location_name, i.* FROM consignor_return_lines l JOIN (${LINE_SELECT}) i ON i.variant_id = l.variant_id
       JOIN locations loc ON loc.id = l.location_id WHERE l.return_id = ? ORDER BY l.id`,
    )
    .all(id) as Array<LineInfoRow & { id: number; quantity: number; location_name: string }>;
  return {
    ...toReturnSummary(row),
    note: row.note,
    createdBy: row.username,
    reversedAt: row.reversed_at,
    reversalReason: row.reversal_reason,
    lines: lines.map((line) => ({ ...lineInfo(line, line.id, line.quantity), locationName: line.location_name })),
    reverseBlock: consignorReturnBlock(db, row),
  };
}

/** Brings goods given back by mistake into stock again, where they came from. */
export function reverseConsignorReturn(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT id, number, reversed_at FROM consignor_returns WHERE id = ?').get(id) as { id: number; number: string; reversed_at: string | null } | undefined;
    if (!row) throw notFound('That return');
    const block = consignorReturnBlock(db, row);
    if (block) throw conflict(block);
    reverseMovements(db, clock, actor, 'consignor_return', id, 'consignor_return_reversal', localDate(clock.now()));
    db.prepare('UPDATE consignor_returns SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Entries, balances and payouts (FR-N3, FR-N4) ----

const PAID_BY = `(SELECT p2.number FROM consignor_payout_lines pl JOIN consignor_payouts p2 ON p2.id = pl.payout_id WHERE pl.entry_id = e.id AND p2.reversed_at IS NULL)`;

const ENTRY_SELECT = `
  SELECT e.id, e.kind, e.business_date, e.amount, e.consignor_id,
    CASE WHEN e.sale_line_id IS NOT NULL THEN s.number WHEN e.return_line_id IS NOT NULL THEN cr.number
         WHEN e.damage_report_id IS NOT NULL THEN dr.number ELSE po.number END AS doc_number,
    coalesce(sl.sku, rv.sku, dv.sku) AS sku,
    coalesce(sl.title, rp.title, dp.title) AS title,
    coalesce(sl.quantity, rl.quantity, dr.quantity) AS quantity,
    coalesce(sl.net, rl.refund) AS price,
    ${PAID_BY} AS paid_by
  FROM consignor_entries e
  LEFT JOIN sale_lines sl ON sl.id = e.sale_line_id LEFT JOIN sales s ON s.id = sl.sale_id
  LEFT JOIN return_lines rl ON rl.id = e.return_line_id LEFT JOIN customer_returns cr ON cr.id = rl.return_id
  LEFT JOIN variants rv ON rv.id = rl.variant_id LEFT JOIN products rp ON rp.id = rv.product_id
  LEFT JOIN damage_reports dr ON dr.id = e.damage_report_id LEFT JOIN variants dv ON dv.id = dr.variant_id LEFT JOIN products dp ON dp.id = dv.product_id
  LEFT JOIN consignor_payouts po ON po.id = e.payout_id`;

interface EntryRow {
  id: number;
  kind: ConsignorEntryKind;
  business_date: string;
  amount: number;
  doc_number: string | null;
  sku: string | null;
  title: string | null;
  quantity: number | null;
  price: number | null;
  paid_by: string | null;
}

const toEntry = (row: EntryRow): ConsignorEntry => ({
  id: row.id,
  kind: row.kind,
  date: row.business_date,
  amount: row.amount,
  docNumber: row.doc_number,
  sku: row.sku,
  title: row.title,
  quantity: row.quantity,
  price: row.price,
  paidBy: row.paid_by,
});

/** Entries no standing payout has paid: goods sold, brought back or damaged; oldest first. */
function unpaidEntries(db: Db, consignorId: number): EntryRow[] {
  return db
    .prepare(`${ENTRY_SELECT} WHERE e.consignor_id = ? AND e.kind NOT IN ('payout', 'payout_reversal') AND ${PAID_BY} IS NULL ORDER BY e.business_date, e.id`)
    .all(consignorId) as EntryRow[];
}

export function consignorBalances(db: Db, consignorId?: number): ConsignorBalance[] {
  const rows = db
    .prepare(
      `SELECT s.id, s.name,
         (SELECT ifnull(sum(amount), 0) FROM consignor_entries WHERE consignor_id = s.id) AS owed,
         (SELECT ifnull(sum(sv.quantity), 0) FROM stock_values sv JOIN variants v ON v.id = sv.variant_id JOIN products p ON p.id = v.product_id WHERE p.owner_supplier_id = s.id) AS in_stock,
         (SELECT max(payout_date) FROM consignor_payouts WHERE consignor_id = s.id AND reversed_at IS NULL) AS last_payout
       FROM suppliers s
       WHERE (s.consigns_to_us = 1 OR EXISTS (SELECT 1 FROM consignor_entries WHERE consignor_id = s.id)) ${consignorId ? 'AND s.id = ?' : ''}
       ORDER BY s.name`,
    )
    .all(...(consignorId ? [consignorId] : [])) as Array<{ id: number; name: string; owed: number; in_stock: number; last_payout: string | null }>;
  return rows.map((row) => ({ consignorId: row.id, consignorName: row.name, owed: row.owed, inStock: row.in_stock, lastPayoutDate: row.last_payout }));
}

const PAYOUT_SELECT = `
  SELECT po.*, s.name AS consignor_name, a.name AS account_name, (SELECT count(*) FROM consignor_payout_lines WHERE payout_id = po.id) AS entries
  FROM consignor_payouts po JOIN suppliers s ON s.id = po.consignor_id JOIN money_accounts a ON a.id = po.account_id`;

interface PayoutRow {
  id: number;
  number: string;
  consignor_id: number;
  consignor_name: string;
  payout_date: string;
  account_name: string;
  amount: number;
  reference: string | null;
  note: string | null;
  entries: number;
  reversed_at: string | null;
  reversal_reason: string | null;
}

const toPayout = (row: PayoutRow): ConsignorPayoutSummary => ({
  id: row.id,
  number: row.number,
  consignorId: row.consignor_id,
  consignorName: row.consignor_name,
  date: row.payout_date,
  accountName: row.account_name,
  amount: row.amount,
  reference: row.reference,
  note: row.note,
  entries: row.entries,
  reversedAt: row.reversed_at,
  reversalReason: row.reversal_reason,
});

export function listConsignorPayouts(db: Db, query: DocumentQuery): { total: number; payouts: ConsignorPayoutSummary[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.supplierId) {
    where.push('po.consignor_id = ?');
    params.push(query.supplierId);
  }
  dateFilter('po.payout_date', query, where, params);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM consignor_payouts po ${clause}`).get(...params) as { n: number }).n;
  const rows = db.prepare(`${PAYOUT_SELECT} ${clause} ORDER BY po.payout_date DESC, po.id DESC LIMIT ? OFFSET ?`).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as PayoutRow[];
  return { total, payouts: rows.map(toPayout) };
}

export function consignorAccount(db: Db, consignorId: number): ConsignorAccount {
  const [balance] = consignorBalances(db, consignorId);
  if (!balance) throw notFound('That consignor');
  const payouts = db.prepare(`${PAYOUT_SELECT} WHERE po.consignor_id = ? ORDER BY po.payout_date DESC, po.id DESC LIMIT 100`).all(consignorId) as PayoutRow[];
  return { balance, unpaid: unpaidEntries(db, consignorId).map(toEntry), payouts: payouts.map(toPayout) };
}

/**
 * Pays a consignor (FR-N3): the entries picked, and every deduction not yet taken off (FR-N4), from a home-currency
 * account. What they come to must be more than 0.
 */
export function createConsignorPayout(db: Db, clock: Clock, actor: Actor, input: ConsignorPayoutInput): number {
  consignor(db, input.consignorId);
  const home = homeCurrency(db)!;
  usableAccount(db, input.accountId, home.code);
  const unpaid = unpaidEntries(db, input.consignorId);
  const picked = new Set(input.entryIds);
  for (const id of picked) {
    if (!unpaid.some((entry) => entry.id === id)) throw fieldError('entryIds', "Some of these are already paid, or not this consignor's");
  }
  const paying = unpaid.filter((entry) => picked.has(entry.id) || entry.amount < 0);
  const amount = paying.reduce((sum, entry) => sum + entry.amount, 0);
  if (amount <= 0) throw fieldError('entryIds', 'Goods brought back since the last payout take off more than this pays');
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO consignor_payouts (number, consignor_id, payout_date, account_id, amount, reference, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(nextNumber(db, 'CP', input.date), input.consignorId, input.date, input.accountId, amount, input.reference, input.note, ...made(clock, actor)).lastInsertRowid,
    );
    const insertLine = db.prepare('INSERT INTO consignor_payout_lines (payout_id, entry_id) VALUES (?, ?)');
    for (const entry of paying) insertLine.run(id, entry.id);
    consignorEntry(db, clock, actor, { consignorId: input.consignorId, kind: 'payout', amount: -amount, payoutId: id, date: input.date });
    addAccountEntry(db, clock, actor, { accountId: input.accountId, amount: -amount, kind: 'consignor_payout', doc: { type: 'consignor_payout', id, date: input.date } });
    return id;
  })();
}

export function getConsignorPayout(db: Db, id: number): ConsignorPayoutSummary & { lines: ConsignorEntry[] } {
  const row = db.prepare(`${PAYOUT_SELECT} WHERE po.id = ?`).get(id) as PayoutRow | undefined;
  if (!row) throw notFound('That payout');
  const lines = db.prepare(`${ENTRY_SELECT} WHERE e.id IN (SELECT entry_id FROM consignor_payout_lines WHERE payout_id = ?) ORDER BY e.business_date, e.id`).all(id) as EntryRow[];
  return { ...toPayout(row), lines: lines.map(toEntry) };
}

/** Undoes a payout made by mistake: the money comes back into the account, and what it paid is owed again. */
export function reverseConsignorPayout(db: Db, clock: Clock, actor: Actor, id: number, reason: string): string {
  return db.transaction(() => {
    const row = db.prepare('SELECT id, number, consignor_id, account_id, amount, reversed_at FROM consignor_payouts WHERE id = ?').get(id) as
      | { id: number; number: string; consignor_id: number; account_id: number; amount: number; reversed_at: string | null }
      | undefined;
    if (!row) throw notFound('That payout');
    if (row.reversed_at) throw conflict('It has already been reversed.');
    const today = localDate(clock.now());
    consignorEntry(db, clock, actor, { consignorId: row.consignor_id, kind: 'payout_reversal', amount: row.amount, payoutId: id, date: today });
    addAccountEntry(db, clock, actor, { accountId: row.account_id, amount: row.amount, kind: 'consignor_payout_reversal', doc: { type: 'consignor_payout', id, date: today } });
    db.prepare('UPDATE consignor_payouts SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(isoUtc(clock.now()), actor.userId, reason, id);
    return row.number;
  })();
}

// ---- Statement (FR-N7) and ageing (FR-N8) ----

export function consignorStatement(db: Db, consignorId: number, from: string | null, to: string | null): ConsignorStatement {
  const name = (db.prepare('SELECT name FROM suppliers WHERE id = ?').get(consignorId) as { name: string } | undefined)?.name;
  if (!name) throw notFound('That consignor');
  const period = (column: string) => `${from ? ` AND ${column} >= @from` : ''}${to ? ` AND ${column} <= @to` : ''}`;
  const params = { consignor: consignorId, ...(from ? { from } : {}), ...(to ? { to } : {}) };

  const received = db
    .prepare(
      `SELECT l.id, r.receipt_date AS date, r.number, l.quantity, l.price, i.* FROM consignment_receipt_lines l JOIN consignment_receipts r ON r.id = l.receipt_id
       JOIN (${LINE_SELECT}) i ON i.variant_id = l.variant_id
       WHERE r.consignor_id = @consignor AND r.reversed_at IS NULL${period('r.receipt_date')} ORDER BY r.receipt_date, l.id`,
    )
    .all(params) as Array<LineInfoRow & { id: number; date: string; number: string; quantity: number; price: number }>;
  const sold = db
    .prepare(
      `SELECT l.id, s.sale_date AS date, s.number, l.quantity, l.net AS price, l.payout, i.* FROM sale_lines l JOIN sales s ON s.id = l.sale_id
       JOIN (${LINE_SELECT}) i ON i.variant_id = l.variant_id
       WHERE l.consignor_id = @consignor AND s.status = 'completed'${period('s.sale_date')} ORDER BY s.sale_date, l.id`,
    )
    .all(params) as Array<LineInfoRow & { id: number; date: string; number: string; quantity: number; price: number; payout: number }>;
  const broughtBack = db
    .prepare(
      `SELECT rl.id, r.return_date AS date, r.number, rl.quantity, -e.amount AS payout, i.* FROM consignor_entries e
       JOIN return_lines rl ON rl.id = e.return_line_id JOIN customer_returns r ON r.id = rl.return_id JOIN (${LINE_SELECT}) i ON i.variant_id = rl.variant_id
       WHERE e.consignor_id = @consignor AND e.kind = 'return'${period('r.return_date')} ORDER BY r.return_date, rl.id`,
    )
    .all(params) as Array<LineInfoRow & { id: number; date: string; number: string; quantity: number; payout: number }>;
  const givenBack = db
    .prepare(
      `SELECT l.id, r.return_date AS date, r.number, l.quantity, i.* FROM consignor_return_lines l JOIN consignor_returns r ON r.id = l.return_id
       JOIN (${LINE_SELECT}) i ON i.variant_id = l.variant_id
       WHERE r.consignor_id = @consignor AND r.reversed_at IS NULL${period('r.return_date')} ORDER BY r.return_date, l.id`,
    )
    .all(params) as Array<LineInfoRow & { id: number; date: string; number: string; quantity: number }>;
  const inStock = db
    .prepare(
      `SELECT sv.quantity, ifnull(v.selling_price, p.selling_price) AS price, i.* FROM stock_values sv JOIN variants v ON v.id = sv.variant_id
       JOIN products p ON p.id = v.product_id JOIN (${LINE_SELECT}) i ON i.variant_id = sv.variant_id
       WHERE p.owner_supplier_id = @consignor AND sv.quantity <> 0 ORDER BY p.title, v.sku`,
    )
    .all({ consignor: consignorId }) as Array<LineInfoRow & { quantity: number; price: number }>;

  const entries = db.prepare(`${ENTRY_SELECT} WHERE e.consignor_id = ? ORDER BY e.business_date, e.id`).all(consignorId) as EntryRow[];
  let opening = 0;
  let balance = 0;
  const rows: ConsignorStatement['entries'] = [];
  for (const entry of entries) {
    if (from && entry.business_date < from) {
      opening += entry.amount;
      balance = opening;
      continue;
    }
    if (to && entry.business_date > to) continue;
    balance += entry.amount;
    rows.push({ ...toEntry(entry), balance });
  }
  return {
    consignorName: name,
    from,
    to,
    received: received.map((row) => ({ ...lineInfo(row, row.id, row.quantity), date: row.date, number: row.number, price: row.price })),
    sold: sold.map((row) => ({ ...lineInfo(row, row.id, row.quantity), date: row.date, number: row.number, price: row.price, payout: row.payout })),
    broughtBack: broughtBack.map((row) => ({ ...lineInfo(row, row.id, row.quantity), date: row.date, number: row.number, payout: row.payout })),
    givenBack: givenBack.map((row) => ({ ...lineInfo(row, row.id, row.quantity), date: row.date, number: row.number })),
    inStock: inStock.map((row) => ({ ...lineInfo(row, row.variant_id, row.quantity), price: row.price })),
    opening,
    entries: rows,
    closing: balance,
  };
}

/**
 * Consigned goods unsold for `days` days or more, or past their agreement's end date (FR-N8). Goods sell oldest
 * first, so the items on hand are taken to be the latest received.
 */
export function consignmentAgeing(db: Db, today: string, days: number): AgeingRow[] {
  const stock = db
    .prepare(
      `SELECT sv.quantity AS on_hand, s.id AS consignor_id, s.name AS consignor_name, ifnull(v.selling_price, p.selling_price) AS price, i.*
       FROM stock_values sv JOIN variants v ON v.id = sv.variant_id JOIN products p ON p.id = v.product_id JOIN suppliers s ON s.id = p.owner_supplier_id
       JOIN (${LINE_SELECT}) i ON i.variant_id = sv.variant_id
       WHERE sv.quantity > 0 ORDER BY s.name, p.title, v.sku`,
    )
    .all() as Array<LineInfoRow & { on_hand: number; consignor_id: number; consignor_name: string; price: number }>;
  const receiptsOf = db.prepare(
    `SELECT l.quantity, r.receipt_date, r.end_date FROM consignment_receipt_lines l JOIN consignment_receipts r ON r.id = l.receipt_id
     WHERE l.variant_id = ? AND r.reversed_at IS NULL ORDER BY r.receipt_date DESC, l.id DESC`,
  );
  const firstIn = db.prepare('SELECT min(business_date) AS date FROM stock_movements WHERE variant_id = ? AND quantity > 0');
  const rows: AgeingRow[] = [];
  for (const item of stock) {
    let left = item.on_hand;
    let receivedDate: string | null = null;
    let endDate: string | null = null;
    for (const receipt of receiptsOf.all(item.variant_id) as Array<{ quantity: number; receipt_date: string; end_date: string | null }>) {
      if (left <= 0) break;
      left -= receipt.quantity;
      receivedDate = receipt.receipt_date;
      if (receipt.end_date && (endDate === null || receipt.end_date < endDate)) endDate = receipt.end_date;
    }
    // Goods with no receipt, such as opening stock, count from when they first came in.
    if (left > 0 || receivedDate === null) {
      const first = (firstIn.get(item.variant_id) as { date: string | null }).date;
      if (first && (receivedDate === null || first < receivedDate)) receivedDate = first;
    }
    if (receivedDate === null) continue;
    const age = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${receivedDate}T00:00:00Z`)) / 86_400_000);
    const ended = endDate !== null && endDate < today;
    if (!ended && age < days) continue;
    rows.push({
      ...lineInfo(item, item.variant_id, item.on_hand),
      consignorId: item.consignor_id,
      consignorName: item.consignor_name,
      price: item.price,
      receivedDate,
      days: age,
      endDate,
      why: ended ? 'ended' : 'old',
    });
  }
  return rows;
}
