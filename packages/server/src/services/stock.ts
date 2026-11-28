/**
 * The stock ledger (FR-G4 to FR-G6). Every change of stock is a movement; the triggers keep on-hand quantities and
 * the stock's value equal to the ledger. Goods come in at their cost; goods go out at the weighted average cost.
 * Consigned goods are counted but have no value (FR-G6).
 */
import {
  averageCost,
  divRound,
  valueOut,
  type Location,
  type MovementListResponse,
  type MovementQuery,
  type PayoutKind,
  type StockListResponse,
  type StockQuery,
  type VariantHit,
} from '@sm/shared';
import type { Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid } from '../errors';
import type { Actor } from './audit';
import { imageUrl } from './images';
import { likeText, made } from './records';

export interface DocRef {
  type: string;
  id: number;
  date: string;
}

export function listLocations(db: Db): Location[] {
  return db.prepare('SELECT id, name, kind FROM locations WHERE active = 1 ORDER BY sort_order, id').all() as Location[];
}

export function locationId(db: Db, kind: 'store' | 'damaged'): number {
  return (db.prepare('SELECT id FROM locations WHERE kind = ?').get(kind) as { id: number }).id;
}

export function getLocation(db: Db, id: number): Location | undefined {
  return db.prepare('SELECT id, name, kind FROM locations WHERE id = ? AND active = 1').get(id) as Location | undefined;
}

interface CostInfo {
  sku: string;
  consigned: boolean;
  quantity: number;
  value: number;
  lastUnitCost: number | null;
  expectedCost: number;
}

function costInfo(db: Db, variantId: number): CostInfo {
  const row = db
    .prepare(
      `SELECT v.sku, p.owner_supplier_id, ifnull(v.cost_price, p.cost_price) AS expected,
         ifnull(sv.quantity, 0) AS quantity, ifnull(sv.value, 0) AS value, sv.last_unit_cost
       FROM variants v JOIN products p ON p.id = v.product_id LEFT JOIN stock_values sv ON sv.variant_id = v.id
       WHERE v.id = ?`,
    )
    .get(variantId) as
    | { sku: string; owner_supplier_id: number | null; expected: number; quantity: number; value: number; last_unit_cost: number | null }
    | undefined;
  if (!row) throw invalid('Some fields are not valid.', { fields: { variantId: 'No such item' } });
  return {
    sku: row.sku,
    consigned: row.owner_supplier_id !== null,
    quantity: row.quantity,
    value: row.value,
    lastUnitCost: row.last_unit_cost,
    expectedCost: row.expected,
  };
}

/** What one item costs now: the average cost, or while none is on hand the last cost paid, or the expected cost. */
export function unitCostNow(db: Db, variantId: number): number {
  const info = costInfo(db, variantId);
  if (info.consigned) return 0;
  return averageCost(info, info.lastUnitCost ?? info.expectedCost);
}

export function onHand(db: Db, variantId: number, location: number): number {
  const row = db.prepare('SELECT quantity FROM stock_levels WHERE variant_id = ? AND location_id = ?').get(variantId, location) as
    | { quantity: number }
    | undefined;
  return row?.quantity ?? 0;
}

function insertMovement(db: Db, clock: Clock, actor: Actor, variantId: number, location: number, quantity: number, value: number, kind: string, doc: DocRef): void {
  db.prepare(
    `INSERT INTO stock_movements (variant_id, location_id, quantity, value, kind, doc_type, doc_id, business_date, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(variantId, location, quantity, value, kind, doc.type, doc.id, doc.date, ...made(clock, actor));
}

/** Goods coming in, worth `value` in total at cost (0 for consigned goods). */
export function receiveStock(
  db: Db,
  clock: Clock,
  actor: Actor,
  move: { variantId: number; locationId: number; quantity: number; value: number; kind: string; doc: DocRef },
): number {
  const info = costInfo(db, move.variantId);
  const value = info.consigned ? 0 : move.value;
  insertMovement(db, clock, actor, move.variantId, move.locationId, move.quantity, value, move.kind, move.doc);
  if (!info.consigned && move.quantity > 0) {
    db.prepare('UPDATE stock_values SET last_unit_cost = ? WHERE variant_id = ?').run(Number(divRound(BigInt(value), BigInt(move.quantity))), move.variantId);
  }
  return value;
}

/** Goods coming in at what one item costs now, as for a stock count gain. Returns their value. */
export function receiveAtCurrentCost(
  db: Db,
  clock: Clock,
  actor: Actor,
  move: { variantId: number; locationId: number; quantity: number; kind: string; doc: DocRef },
): number {
  return receiveStock(db, clock, actor, { ...move, value: move.quantity * unitCostNow(db, move.variantId) });
}

/** Goods going out at the average cost; refused if the location hasn't that many (FR-G7). Returns their value. */
export function issueStock(
  db: Db,
  clock: Clock,
  actor: Actor,
  move: { variantId: number; locationId: number; quantity: number; kind: string; doc: DocRef; allowNegative?: boolean },
): number {
  const info = costInfo(db, move.variantId);
  const available = onHand(db, move.variantId, move.locationId);
  if (!move.allowNegative && available < move.quantity) {
    throw conflict(`Only ${available} of ${info.sku} ${available === 1 ? 'is' : 'are'} on hand there.`);
  }
  const value = info.consigned ? 0 : valueOut(info, move.quantity, averageCost(info, info.lastUnitCost ?? info.expectedCost));
  insertMovement(db, clock, actor, move.variantId, move.locationId, -move.quantity, -value, move.kind, move.doc);
  return value;
}

/** Moves goods between locations at their average cost; the total stock and its value don't change. */
export function transferStock(
  db: Db,
  clock: Clock,
  actor: Actor,
  move: { variantId: number; from: number; to: number; quantity: number; kind: string; doc: DocRef },
): number {
  const value = issueStock(db, clock, actor, { variantId: move.variantId, locationId: move.from, quantity: move.quantity, kind: move.kind, doc: move.doc });
  insertMovement(db, clock, actor, move.variantId, move.to, move.quantity, value, move.kind, move.doc);
  return value;
}

/** Writes the exact opposite of every movement a document made, as a correction (FR-G4). */
export function reverseMovements(db: Db, clock: Clock, actor: Actor, docType: string, docId: number, kind: string, date: string): void {
  const rows = db
    .prepare('SELECT variant_id, location_id, quantity, value FROM stock_movements WHERE doc_type = ? AND doc_id = ? ORDER BY id')
    .all(docType, docId) as Array<{ variant_id: number; location_id: number; quantity: number; value: number }>;
  for (const row of rows) {
    insertMovement(db, clock, actor, row.variant_id, row.location_id, -row.quantity, -row.value, kind, { type: docType, id: docId, date });
  }
}

/** True if any of these variants has left a location (sold, returned, moved) since movement `afterId`. */
export function goodsLeftSince(db: Db, variantIds: readonly number[], afterId: number): boolean {
  if (variantIds.length === 0) return false;
  const row = db
    .prepare(`SELECT 1 FROM stock_movements WHERE quantity < 0 AND id > ? AND variant_id IN (${variantIds.map(() => '?').join(', ')}) LIMIT 1`)
    .get(afterId, ...variantIds);
  return Boolean(row);
}

// ---- Looking up ----

/**
 * Variants for a picker or a scanner: an exact barcode or SKU first, then matches on the code, title or SKU.
 * Inactive items only come up for an exact barcode or SKU.
 */
export function searchVariants(db: Db, q: string, limit: number, admin: boolean): VariantHit[] {
  const store = locationId(db, 'store');
  const select = `
    SELECT v.id AS variant_id, p.id AS product_id, p.code, p.title, s.name AS size_name, c.name AS colour_name, c.hex AS colour_hex,
      v.sku, v.barcode, ifnull(v.selling_price, p.selling_price) AS price, ifnull(sl.quantity, 0) AS on_hand,
      p.owner_supplier_id IS NOT NULL AS consigned, (v.active = 1 AND p.active = 1) AS active,
      (SELECT ph.thumb FROM product_photos ph WHERE ph.product_id = p.id ORDER BY ph.sort_order, ph.id LIMIT 1) AS thumb,
      p.owner_supplier_id AS consignor_id, o.name AS consignor_name, p.min_price, v.reorder_level,
      ifnull(p.payout_kind, o.payout_kind) AS payout_kind, CASE WHEN p.payout_kind IS NULL THEN o.payout_value ELSE p.payout_value END AS payout_value
    FROM variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id
    LEFT JOIN suppliers o ON o.id = p.owner_supplier_id
    LEFT JOIN stock_levels sl ON sl.variant_id = v.id AND sl.location_id = ${store}`;
  type Row = {
    variant_id: number;
    product_id: number;
    code: string;
    title: string;
    size_name: string | null;
    colour_name: string | null;
    colour_hex: string | null;
    sku: string;
    barcode: string | null;
    price: number;
    on_hand: number;
    consigned: number;
    active: number;
    thumb: string | null;
    consignor_id: number | null;
    consignor_name: string | null;
    min_price: number | null;
    reorder_level: number | null;
    payout_kind: PayoutKind | null;
    payout_value: number | null;
  };
  const exact = db.prepare(`${select} WHERE v.barcode = ? OR v.sku = ?`).all(q, q) as Row[];
  const like = likeText(q);
  const rest = exact.length
    ? []
    : (db
        .prepare(
          `${select}
           WHERE v.active = 1 AND p.active = 1
             AND (p.code LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\')
           ORDER BY p.title COLLATE NOCASE, p.id, ifnull(s.sort_order, 0), ifnull(c.sort_order, 0), v.id
           LIMIT ?`,
        )
        .all(like, like, like, limit) as Row[]);
  return [...exact, ...rest].map((row) => ({
    variantId: row.variant_id,
    productId: row.product_id,
    code: row.code,
    title: row.title,
    sizeName: row.size_name,
    colourName: row.colour_name,
    colourHex: row.colour_hex,
    sku: row.sku,
    barcode: row.barcode,
    price: row.price,
    onHand: row.on_hand,
    consigned: row.consigned === 1,
    consignorId: row.consignor_id,
    consignorName: row.consignor_name,
    minPrice: row.min_price,
    reorderLevel: row.reorder_level,
    active: row.active === 1,
    thumbUrl: imageUrl(row.thumb),
    ...(admin
      ? {
          unitCost: unitCostNow(db, row.variant_id),
          payoutRule: row.consigned === 1 && row.payout_kind && row.payout_value !== null ? { kind: row.payout_kind, value: row.payout_value } : null,
        }
      : {}),
  }));
}

/** Stock on hand by variant, in every location, with its value at cost for the Admin (FR-G10, FR-R13). */
export function stockList(db: Db, query: StockQuery, admin: boolean): StockListResponse {
  const where = ['v.active = 1 OR ifnull(sv.quantity, 0) <> 0'];
  const params: unknown[] = [];
  if (!query.all) where.push('ifnull(sv.quantity, 0) <> 0 OR v.reorder_level IS NOT NULL');
  if (query.low) where.push('v.reorder_level IS NOT NULL AND ifnull(store.quantity, 0) <= v.reorder_level');
  if (query.categoryId) {
    where.push('p.category_id IN (SELECT id FROM categories WHERE id = ? OR parent_id = ?)');
    params.push(query.categoryId, query.categoryId);
  }
  if (query.brandId) {
    where.push('p.brand_id = ?');
    params.push(query.brandId);
  }
  if (query.search) {
    const like = likeText(query.search);
    where.push("(p.code LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\' OR v.barcode = ?)");
    params.push(like, like, like, query.search);
  }
  const store = locationId(db, 'store');
  const tables = `
    FROM variants v JOIN products p ON p.id = v.product_id
    LEFT JOIN stock_values sv ON sv.variant_id = v.id
    LEFT JOIN stock_levels store ON store.variant_id = v.id AND store.location_id = ${store}`;
  const filter = `WHERE ${where.map((clause) => `(${clause})`).join(' AND ')}`;
  const totals = db.prepare(`SELECT count(*) AS n, ifnull(sum(sv.quantity), 0) AS quantity, ifnull(sum(sv.value), 0) AS value ${tables} ${filter}`).get(...params) as {
    n: number;
    quantity: number;
    value: number;
  };
  const rows = db
    .prepare(
      `SELECT v.id AS variant_id, p.id AS product_id, p.code, p.title, s.name AS size_name, c.name AS colour_name, v.sku, v.barcode,
         CASE WHEN cp.id IS NULL THEN cat.name ELSE cp.name || ' > ' || cat.name END AS category_name, b.name AS brand_name,
         p.owner_supplier_id IS NOT NULL AS consigned, v.reorder_level, ifnull(v.selling_price, p.selling_price) AS price,
         ifnull(sv.quantity, 0) AS total, ifnull(sv.value, 0) AS value, sup.name AS supplier_name,
         (SELECT json_group_object(location_id, quantity) FROM stock_levels WHERE variant_id = v.id AND quantity <> 0) AS levels
       ${tables}
       LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id
       LEFT JOIN categories cat ON cat.id = p.category_id LEFT JOIN categories cp ON cp.id = cat.parent_id
       LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN suppliers sup ON sup.id = ifnull(p.owner_supplier_id, p.default_supplier_id)
       ${filter}
       ORDER BY p.title COLLATE NOCASE, p.id, ifnull(s.sort_order, 0), ifnull(c.sort_order, 0), v.id
       LIMIT ? OFFSET ?`,
    )
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as Array<{
    variant_id: number;
    product_id: number;
    code: string;
    title: string;
    size_name: string | null;
    colour_name: string | null;
    sku: string;
    barcode: string | null;
    category_name: string | null;
    brand_name: string | null;
    consigned: number;
    reorder_level: number | null;
    price: number;
    total: number;
    value: number;
    supplier_name: string | null;
    levels: string;
  }>;
  return {
    total: totals.n,
    totalQuantity: totals.quantity,
    ...(admin ? { totalValue: totals.value } : {}),
    rows: rows.map((row) => {
      const levels = JSON.parse(row.levels) as Record<string, number>;
      return {
        variantId: row.variant_id,
        productId: row.product_id,
        code: row.code,
        title: row.title,
        sizeName: row.size_name,
        colourName: row.colour_name,
        sku: row.sku,
        barcode: row.barcode,
        categoryName: row.category_name,
        brandName: row.brand_name,
        consigned: row.consigned === 1,
        onHand: Object.fromEntries(Object.entries(levels).map(([id, quantity]) => [Number(id), quantity])),
        total: row.total,
        reorderLevel: row.reorder_level,
        price: row.price,
        ...(admin ? { supplierName: row.supplier_name, unitCost: unitCostNow(db, row.variant_id), value: row.value } : {}),
      };
    }),
  };
}

/** The document number behind each kind of movement, for showing the ledger. */
const DOC_NUMBERS: Record<string, string> = {
  purchase: 'purchases',
  supplier_return: 'supplier_returns',
  damage: 'damage_reports',
  stock_count: 'stock_counts',
  adjustment: 'stock_adjustments',
};

export function listMovements(db: Db, query: MovementQuery): MovementListResponse {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.variantId) {
    where.push('m.variant_id = ?');
    params.push(query.variantId);
  }
  if (query.productId) {
    where.push('v.product_id = ?');
    params.push(query.productId);
  }
  if (query.kind) {
    where.push('m.kind = ?');
    params.push(query.kind);
  }
  if (query.from) {
    where.push('m.business_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('m.business_date <= ?');
    params.push(query.to);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM stock_movements m JOIN variants v ON v.id = m.variant_id ${clause}`).get(...params) as { n: number }).n;
  const numbers = Object.entries(DOC_NUMBERS)
    .map(([type, table]) => `WHEN '${type}' THEN (SELECT number FROM ${table} WHERE id = m.doc_id)`)
    .join(' ');
  const rows = db
    .prepare(
      `SELECT m.id, m.business_date, m.kind, m.doc_type, m.doc_id, CASE m.doc_type ${numbers} END AS doc_number, l.name AS location_name,
         v.product_id, v.sku, p.title, m.quantity, m.value, u.username, m.created_at
       FROM stock_movements m JOIN variants v ON v.id = m.variant_id JOIN products p ON p.id = v.product_id
       JOIN locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.created_by
       ${clause}
       ORDER BY m.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as Array<{
    id: number;
    business_date: string;
    kind: string;
    doc_type: string;
    doc_id: number;
    doc_number: string | null;
    location_name: string;
    product_id: number;
    sku: string;
    title: string;
    quantity: number;
    value: number;
    username: string | null;
    created_at: string;
  }>;
  return {
    total,
    movements: rows.map((row) => ({
      id: row.id,
      date: row.business_date,
      kind: row.kind,
      docType: row.doc_type,
      docId: row.doc_id,
      docNumber: row.doc_number,
      locationName: row.location_name,
      productId: row.product_id,
      sku: row.sku,
      title: row.title,
      quantity: row.quantity,
      value: row.value,
      username: row.username,
      createdAt: row.created_at,
    })),
  };
}

/** On hand per variant of a product, by location kind, for the product page. */
export function productStock(db: Db, productId: number): Map<number, { store: number; damaged: number; value: number; quantity: number }> {
  const rows = db
    .prepare(
      `SELECT v.id, ifnull(sum(CASE l.kind WHEN 'damaged' THEN 0 ELSE sl.quantity END), 0) AS store,
         ifnull(sum(CASE l.kind WHEN 'damaged' THEN sl.quantity ELSE 0 END), 0) AS damaged,
         ifnull((SELECT value FROM stock_values WHERE variant_id = v.id), 0) AS value,
         ifnull((SELECT quantity FROM stock_values WHERE variant_id = v.id), 0) AS quantity
       FROM variants v LEFT JOIN stock_levels sl ON sl.variant_id = v.id LEFT JOIN locations l ON l.id = sl.location_id
       WHERE v.product_id = ? GROUP BY v.id`,
    )
    .all(productId) as Array<{ id: number; store: number; damaged: number; value: number; quantity: number }>;
  return new Map(rows.map((row) => [row.id, row]));
}
