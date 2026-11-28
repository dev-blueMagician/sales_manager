/** Suppliers and consignors, couriers and e-shops (FR-P1, section 9.2, FR-E1, FR-E2). */
import type {
  categoryCommissionsSchema,
  CommissionKind,
  CourierKind,
  courierSchema,
  CourierSummary,
  EshopSummary,
  eshopSchema,
  PayoutKind,
  SettlementPeriod,
  SupplierSummary,
  supplierSchema,
} from '@sm/shared';
import type { z } from 'zod';
import type { Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { activeCurrency } from './money';
import { bool, flag, likeText, made, unique } from './records';

// ---- Suppliers ----

interface SupplierRow {
  id: number;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  currency_code: string;
  payment_terms_days: number;
  sells_to_us: number;
  consigns_to_us: number;
  payout_kind: PayoutKind | null;
  payout_value: number | null;
  notes: string | null;
  active: number;
  created_at: string;
}

function toSupplier(row: SupplierRow): SupplierSummary {
  return {
    id: row.id,
    name: row.name,
    contactPerson: row.contact_person,
    phone: row.phone,
    email: row.email,
    address: row.address,
    currencyCode: row.currency_code,
    paymentTermsDays: row.payment_terms_days,
    sellsToUs: bool(row.sells_to_us),
    consignsToUs: bool(row.consigns_to_us),
    payoutRule: row.payout_kind && row.payout_value !== null ? { kind: row.payout_kind, value: row.payout_value } : null,
    notes: row.notes,
    active: bool(row.active),
    createdAt: row.created_at,
  };
}

export function getSupplier(db: Db, id: number): SupplierSummary | undefined {
  const row = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as SupplierRow | undefined;
  return row ? toSupplier(row) : undefined;
}

export function listSuppliers(db: Db, query: { search?: string; role?: 'sells' | 'consigns' }): SupplierSummary[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.search) {
    where.push("(name LIKE ? ESCAPE '\\' OR contact_person LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')");
    const like = likeText(query.search);
    params.push(like, like, like);
  }
  if (query.role === 'sells') where.push('sells_to_us = 1');
  if (query.role === 'consigns') where.push('consigns_to_us = 1');
  const rows = db
    .prepare(`SELECT * FROM suppliers ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY active DESC, name`)
    .all(...params) as SupplierRow[];
  return rows.map(toSupplier);
}

type SupplierInput = z.infer<typeof supplierSchema>;

function supplierValues(input: SupplierInput): unknown[] {
  const payout = input.consignsToUs ? input.payoutRule : null;
  return [
    input.name,
    input.contactPerson,
    input.phone,
    input.email,
    input.address,
    input.currencyCode,
    input.paymentTermsDays,
    flag(input.sellsToUs),
    flag(input.consignsToUs),
    payout?.kind ?? null,
    payout?.value ?? null,
    input.notes,
    flag(input.active),
  ];
}

export function createSupplier(db: Db, clock: Clock, actor: Actor, input: SupplierInput): number {
  activeCurrency(db, input.currencyCode);
  const result = unique(`There is already a supplier called ${input.name}.`, () =>
    db
      .prepare(
        `INSERT INTO suppliers (name, contact_person, phone, email, address, currency_code, payment_terms_days, sells_to_us,
           consigns_to_us, payout_kind, payout_value, notes, active, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...supplierValues(input), ...made(clock, actor)),
  );
  return Number(result.lastInsertRowid);
}

export function updateSupplier(db: Db, id: number, input: SupplierInput): SupplierSummary {
  const before = getSupplier(db, id);
  if (!before) throw notFound('That supplier');
  if (input.currencyCode !== before.currencyCode) activeCurrency(db, input.currencyCode);
  if (before.consignsToUs && !input.consignsToUs && db.prepare('SELECT 1 FROM products WHERE owner_supplier_id = ?').get(id)) {
    throw invalid('Some fields are not valid.', { fields: { consignsToUs: 'They own consigned products, so they stay a consignor' } });
  }
  unique(`There is already a supplier called ${input.name}.`, () =>
    db
      .prepare(
        `UPDATE suppliers SET name = ?, contact_person = ?, phone = ?, email = ?, address = ?, currency_code = ?,
           payment_terms_days = ?, sells_to_us = ?, consigns_to_us = ?, payout_kind = ?, payout_value = ?, notes = ?, active = ?
         WHERE id = ?`,
      )
      .run(...supplierValues(input), id),
  );
  return before;
}

// ---- Couriers (section 9.2, D8) ----

interface CourierRow {
  id: number;
  name: string;
  kind: CourierKind;
  company: string | null;
  phone: string | null;
  default_fee: number;
  notes: string | null;
  active: number;
}

function toCourier(row: CourierRow): CourierSummary {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    company: row.company,
    phone: row.phone,
    defaultFee: row.default_fee,
    notes: row.notes,
    active: bool(row.active),
  };
}

export function getCourier(db: Db, id: number): CourierSummary | undefined {
  const row = db.prepare('SELECT * FROM couriers WHERE id = ?').get(id) as CourierRow | undefined;
  return row ? toCourier(row) : undefined;
}

export function listCouriers(db: Db): CourierSummary[] {
  return (db.prepare('SELECT * FROM couriers ORDER BY active DESC, name').all() as CourierRow[]).map(toCourier);
}

type CourierInput = z.infer<typeof courierSchema>;

export function createCourier(db: Db, clock: Clock, actor: Actor, input: CourierInput): number {
  const result = unique(`There is already a courier called ${input.name}.`, () =>
    db
      .prepare(
        `INSERT INTO couriers (name, kind, company, phone, default_fee, notes, active, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.name, input.kind, input.company, input.phone, input.defaultFee, input.notes, flag(input.active), ...made(clock, actor)),
  );
  return Number(result.lastInsertRowid);
}

export function updateCourier(db: Db, id: number, input: CourierInput): CourierSummary {
  const before = getCourier(db, id);
  if (!before) throw notFound('That courier');
  unique(`There is already a courier called ${input.name}.`, () =>
    db
      .prepare('UPDATE couriers SET name = ?, kind = ?, company = ?, phone = ?, default_fee = ?, notes = ?, active = ? WHERE id = ?')
      .run(input.name, input.kind, input.company, input.phone, input.defaultFee, input.notes, flag(input.active), id),
  );
  return before;
}

// ---- E-shops (FR-E1, FR-E2) ----

interface EshopRow {
  id: number;
  name: string;
  contact: string | null;
  phone: string | null;
  website: string | null;
  currency_code: string;
  settlement_period: SettlementPeriod;
  payment_terms_days: number;
  commission_kind: CommissionKind;
  commission_value: number;
  order_fee: number;
  commission_on_delivery: number;
  return_keep_bp: number;
  notes: string | null;
  active: number;
}

function toEshop(db: Db, row: EshopRow, admin: boolean): EshopSummary {
  if (!admin) return { id: row.id, name: row.name, active: bool(row.active) };
  const rules = db
    .prepare('SELECT category_id, kind, value FROM eshop_category_commissions WHERE eshop_id = ? ORDER BY category_id')
    .all(row.id) as Array<{ category_id: number; kind: CommissionKind; value: number }>;
  return {
    id: row.id,
    name: row.name,
    active: bool(row.active),
    contact: row.contact,
    phone: row.phone,
    website: row.website,
    currencyCode: row.currency_code,
    settlementPeriod: row.settlement_period,
    paymentTermsDays: row.payment_terms_days,
    commission: { kind: row.commission_kind, value: row.commission_value },
    orderFee: row.order_fee,
    commissionOnDelivery: bool(row.commission_on_delivery),
    returnKeepBasisPoints: row.return_keep_bp,
    notes: row.notes,
    categoryRules: rules.map((rule) => ({ categoryId: rule.category_id, rule: { kind: rule.kind, value: rule.value } })),
  };
}

export function getEshop(db: Db, id: number, admin = true): EshopSummary | undefined {
  const row = db.prepare('SELECT * FROM eshops WHERE id = ?').get(id) as EshopRow | undefined;
  return row ? toEshop(db, row, admin) : undefined;
}

/** The Admin sees each e-shop's terms; the clerk only needs the names, to enter orders. */
export function listEshops(db: Db, admin: boolean): EshopSummary[] {
  const rows = db.prepare(`SELECT * FROM eshops ${admin ? '' : 'WHERE active = 1'} ORDER BY active DESC, name`).all() as EshopRow[];
  return rows.map((row) => toEshop(db, row, admin));
}

type EshopInput = z.infer<typeof eshopSchema>;

function eshopValues(input: EshopInput): unknown[] {
  return [
    input.name,
    input.contact,
    input.phone,
    input.website,
    input.currencyCode,
    input.settlementPeriod,
    input.paymentTermsDays,
    input.commission.kind,
    input.commission.value,
    input.orderFee,
    flag(input.commissionOnDelivery),
    input.returnKeepBasisPoints,
    input.notes,
    flag(input.active),
  ];
}

export function createEshop(db: Db, clock: Clock, actor: Actor, input: EshopInput): number {
  activeCurrency(db, input.currencyCode);
  const result = unique(`There is already an e-shop called ${input.name}.`, () =>
    db
      .prepare(
        `INSERT INTO eshops (name, contact, phone, website, currency_code, settlement_period, payment_terms_days, commission_kind,
           commission_value, order_fee, commission_on_delivery, return_keep_bp, notes, active, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...eshopValues(input), ...made(clock, actor)),
  );
  return Number(result.lastInsertRowid);
}

export function updateEshop(db: Db, id: number, input: EshopInput): EshopSummary {
  const before = getEshop(db, id);
  if (!before) throw notFound('That e-shop');
  if (input.currencyCode !== before.currencyCode) activeCurrency(db, input.currencyCode);
  unique(`There is already an e-shop called ${input.name}.`, () =>
    db
      .prepare(
        `UPDATE eshops SET name = ?, contact = ?, phone = ?, website = ?, currency_code = ?, settlement_period = ?,
           payment_terms_days = ?, commission_kind = ?, commission_value = ?, order_fee = ?, commission_on_delivery = ?,
           return_keep_bp = ?, notes = ?, active = ?
         WHERE id = ?`,
      )
      .run(...eshopValues(input), id),
  );
  return before;
}

/** Replaces an e-shop's commission rules by category (FR-E2, rule 2). */
export function setCategoryCommissions(db: Db, eshopId: number, input: z.infer<typeof categoryCommissionsSchema>): void {
  if (!getEshop(db, eshopId)) throw notFound('That e-shop');
  const ids = input.rules.map((rule) => rule.categoryId);
  if (new Set(ids).size !== ids.length) throw invalid('A category is there twice.');
  db.transaction(() => {
    db.prepare('DELETE FROM eshop_category_commissions WHERE eshop_id = ?').run(eshopId);
    const insert = db.prepare('INSERT INTO eshop_category_commissions (eshop_id, category_id, kind, value) VALUES (?, ?, ?, ?)');
    for (const { categoryId, rule } of input.rules) {
      if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw conflict('A category in the list no longer exists.');
      insert.run(eshopId, categoryId, rule.kind, rule.value);
    }
  })();
}
