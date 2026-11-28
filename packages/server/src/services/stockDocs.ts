/** Damaged goods (FR-G8), stock counts (FR-G9) and opening stock and other adjustments. */
import type {
  DamageReport,
  DamageStatus,
  damageDecisionSchema,
  damageReportSchema,
  StockAdjustmentInput,
  StockAdjustmentSummary,
  stockCountSchema,
  StockCountDetail,
  StockCountSummary,
} from '@sm/shared';
import type { z } from 'zod';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { consignmentTerms, consignorEntry, createConsignorReturn } from './consignment';
import { imageUrl, type ImageStore } from './images';
import { made, nextNumber } from './records';
import { getLocation, issueStock, locationId, onHand, receiveAtCurrentCost, receiveStock, transferStock, unitCostNow } from './stock';

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

function variantExists(db: Db, variantId: number, field = 'variantId'): void {
  if (!db.prepare('SELECT 1 FROM variants WHERE id = ?').get(variantId)) throw fieldError(field, 'No such item');
}

// ---- Damaged goods (FR-G8) ----

/** Reports items as damaged: they move from the Store to the Damaged location until the Admin decides. */
export function reportDamage(db: Db, clock: Clock, actor: Actor, input: z.infer<typeof damageReportSchema>): number {
  variantExists(db, input.variantId);
  if (!db.prepare('SELECT 1 FROM damage_reasons WHERE id = ?').get(input.reasonId)) throw fieldError('reasonId', 'No such reason');
  const today = localDate(clock.now());
  return db.transaction(() => {
    const number = nextNumber(db, 'DMG', today);
    const result = db
      .prepare(
        `INSERT INTO damage_reports (number, variant_id, quantity, reason_id, note, status, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
      )
      .run(number, input.variantId, input.quantity, input.reasonId, input.note, ...made(clock, actor));
    const id = Number(result.lastInsertRowid);
    transferStock(db, clock, actor, {
      variantId: input.variantId,
      from: locationId(db, 'store'),
      to: locationId(db, 'damaged'),
      quantity: input.quantity,
      kind: 'damaged',
      doc: { type: 'damage', id, date: today },
    });
    return id;
  })();
}

export function setDamagePhoto(db: Db, images: ImageStore, id: number, upload: { image: string; thumbnail: string }): void {
  const before = db.prepare('SELECT photo, photo_thumb FROM damage_reports WHERE id = ?').get(id) as { photo: string | null; photo_thumb: string | null } | undefined;
  if (!before) throw notFound('That damage report');
  const saved = images.save('damage', upload.image, upload.thumbnail);
  db.prepare('UPDATE damage_reports SET photo = ?, photo_thumb = ? WHERE id = ?').run(saved.file, saved.thumb, id);
  images.remove(before.photo, before.photo_thumb);
}

/** The Admin's decision on damaged items: write off, repaired, or back on sale at a lower price (FR-G8). */
export function decideDamage(db: Db, clock: Clock, actor: Actor, id: number, input: z.infer<typeof damageDecisionSchema>): DamageStatus {
  return db.transaction(() => {
    const report = db.prepare('SELECT d.number, d.variant_id, d.quantity, d.status, v.product_id FROM damage_reports d JOIN variants v ON v.id = d.variant_id WHERE d.id = ?').get(id) as
      | { number: string; variant_id: number; quantity: number; status: DamageStatus; product_id: number }
      | undefined;
    if (!report) throw notFound('That damage report');
    if (report.status !== 'open') throw conflict('This has already been decided.');
    const today = localDate(clock.now());
    const doc = { type: 'damage', id, date: today };
    const damaged = locationId(db, 'damaged');
    const store = locationId(db, 'store');
    const terms = consignmentTerms(db, report.product_id);
    if (terms && input.decision === 'write_off') throw conflict("A consignor's goods aren't written off: give them back, or pay the consignor for them.");
    if (!terms && (input.decision === 'return_consignor' || input.decision === 'pay_consignor')) throw conflict("These are our own goods, not a consignor's.");
    let status: DamageStatus;
    let consignorReturnId: number | null = null;
    if (input.decision === 'return_consignor') {
      // Given back to the consignor as they are (FR-N6).
      consignorReturnId = createConsignorReturn(db, clock, actor, {
        consignorId: terms!.consignorId,
        date: today,
        note: `Damaged: ${report.number}`,
        lines: [{ variantId: report.variant_id, locationId: damaged, quantity: report.quantity }],
      });
      status = 'returned';
    } else if (input.decision === 'pay_consignor') {
      // We pay the consignor for it, the fixed payout or an amount agreed, and it is written off as our loss (FR-N6).
      const amount = input.amount ?? (terms!.rule?.kind === 'consignor_fixed' ? terms!.rule.value * report.quantity : null);
      if (amount === null) throw invalid('Some fields are not valid.', { fields: { amount: 'Type the amount agreed with the consignor' } });
      issueStock(db, clock, actor, { variantId: report.variant_id, locationId: damaged, quantity: report.quantity, kind: 'write_off', doc });
      consignorEntry(db, clock, actor, { consignorId: terms!.consignorId, kind: 'damage', amount, damageReportId: id, date: today });
      status = 'written_off';
    } else if (input.decision === 'write_off') {
      issueStock(db, clock, actor, { variantId: report.variant_id, locationId: damaged, quantity: report.quantity, kind: 'write_off', doc });
      status = 'written_off';
    } else {
      transferStock(db, clock, actor, { variantId: report.variant_id, from: damaged, to: store, quantity: report.quantity, kind: input.decision, doc });
      status = input.decision === 'repaired' ? 'repaired' : 'for_sale';
    }
    db.prepare('UPDATE damage_reports SET status = ?, decided_at = ?, decided_by = ?, decision_note = ?, sale_price = ?, consignor_return_id = ? WHERE id = ?').run(
      status,
      isoUtc(clock.now()),
      actor.userId,
      input.note,
      status === 'for_sale' ? input.salePrice : null,
      consignorReturnId,
      id,
    );
    return status;
  })();
}

export function listDamage(db: Db, status: DamageStatus | 'all', admin: boolean, id?: number): DamageReport[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (status !== 'all') {
    where.push('d.status = ?');
    params.push(status);
  }
  if (id !== undefined) {
    where.push('d.id = ?');
    params.push(id);
  }
  const rows = db
    .prepare(
      `SELECT d.*, v.product_id, v.sku, p.title, s.name AS size_name, c.name AS colour_name, r.name AS reason_name,
         cu.username AS created_by_name, du.username AS decided_by_name, p.owner_supplier_id AS consignor_id, o.name AS consignor_name,
         CASE WHEN ifnull(p.payout_kind, o.payout_kind) = 'consignor_fixed' THEN d.quantity * CASE WHEN p.payout_kind IS NULL THEN o.payout_value ELSE p.payout_value END END AS fixed_payout,
         (SELECT -sum(m.value) FROM stock_movements m WHERE m.doc_type = 'damage' AND m.doc_id = d.id AND m.kind = 'damaged' AND m.quantity < 0) AS value
       FROM damage_reports d JOIN variants v ON v.id = d.variant_id JOIN products p ON p.id = v.product_id
       LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id JOIN damage_reasons r ON r.id = d.reason_id
       LEFT JOIN users cu ON cu.id = d.created_by LEFT JOIN users du ON du.id = d.decided_by LEFT JOIN suppliers o ON o.id = p.owner_supplier_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY d.status = 'open' DESC, d.id DESC LIMIT 500`,
    )
    .all(...params) as Array<{
    id: number;
    number: string;
    variant_id: number;
    product_id: number;
    sku: string;
    title: string;
    size_name: string | null;
    colour_name: string | null;
    quantity: number;
    reason_name: string;
    note: string | null;
    photo: string | null;
    photo_thumb: string | null;
    status: DamageStatus;
    created_at: string;
    created_by_name: string | null;
    decided_at: string | null;
    decided_by_name: string | null;
    decision_note: string | null;
    sale_price: number | null;
    supplier_return_id: number | null;
    value: number | null;
    consignor_id: number | null;
    consignor_name: string | null;
    fixed_payout: number | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    variantId: row.variant_id,
    productId: row.product_id,
    sku: row.sku,
    title: row.title,
    sizeName: row.size_name,
    colourName: row.colour_name,
    quantity: row.quantity,
    reasonName: row.reason_name,
    note: row.note,
    photoUrl: imageUrl(row.photo),
    thumbUrl: imageUrl(row.photo_thumb),
    status: row.status,
    createdAt: row.created_at,
    createdBy: row.created_by_name,
    decidedAt: row.decided_at,
    decidedBy: row.decided_by_name,
    decisionNote: row.decision_note,
    salePrice: row.sale_price,
    supplierReturnId: row.supplier_return_id,
    consignorId: row.consignor_id,
    consignorName: row.consignor_name,
    ...(admin ? { value: row.value ?? 0, fixedPayout: row.fixed_payout } : {}),
  }));
}

// ---- Stock counts (FR-G9) ----

/** Starts a count: a draft with a line for every variant in scope (active, or with stock in the location). */
export function startCount(db: Db, clock: Clock, actor: Actor, input: z.infer<typeof stockCountSchema>): number {
  if (!getLocation(db, input.locationId)) throw fieldError('locationId', 'No such location');
  if (input.scope === 'category' && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(input.scopeId)) throw fieldError('scopeId', 'No such category');
  if (input.scope === 'brand' && !db.prepare('SELECT 1 FROM brands WHERE id = ?').get(input.scopeId)) throw fieldError('scopeId', 'No such brand');
  const scopeClause =
    input.scope === 'category'
      ? 'AND p.category_id IN (SELECT id FROM categories WHERE id = @scope OR parent_id = @scope)'
      : input.scope === 'brand'
        ? 'AND p.brand_id = @scope'
        : '';
  return db.transaction(() => {
    const number = nextNumber(db, 'CNT', localDate(clock.now()));
    const result = db
      .prepare(
        `INSERT INTO stock_counts (number, location_id, scope, scope_id, status, note, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
      )
      .run(number, input.locationId, input.scope, input.scopeId, input.note, ...made(clock, actor));
    const id = Number(result.lastInsertRowid);
    db.prepare(
      `INSERT INTO stock_count_lines (count_id, variant_id)
       SELECT @id, v.id FROM variants v JOIN products p ON p.id = v.product_id
       LEFT JOIN stock_levels sl ON sl.variant_id = v.id AND sl.location_id = @location
       WHERE ((v.active = 1 AND p.active = 1) OR ifnull(sl.quantity, 0) <> 0) ${scopeClause}`,
    ).run({ id, location: input.locationId, scope: input.scopeId });
    return id;
  })();
}

interface CountRow {
  id: number;
  number: string;
  location_id: number;
  location_name: string;
  scope: 'all' | 'category' | 'brand';
  scope_id: number | null;
  status: 'draft' | 'posted' | 'cancelled';
  note: string | null;
  created_at: string;
  created_by_name: string | null;
  posted_at: string | null;
  lines: number;
  counted: number;
}

const COUNT_SELECT = `
  SELECT sc.*, l.name AS location_name, u.username AS created_by_name,
    (SELECT count(*) FROM stock_count_lines WHERE count_id = sc.id) AS lines,
    (SELECT count(*) FROM stock_count_lines WHERE count_id = sc.id AND counted IS NOT NULL) AS counted
  FROM stock_counts sc JOIN locations l ON l.id = sc.location_id LEFT JOIN users u ON u.id = sc.created_by`;

function toCountSummary(db: Db, row: CountRow): StockCountSummary {
  const scopeName =
    row.scope === 'category'
      ? ((db.prepare('SELECT name FROM categories WHERE id = ?').get(row.scope_id) as { name: string } | undefined)?.name ?? null)
      : row.scope === 'brand'
        ? ((db.prepare('SELECT name FROM brands WHERE id = ?').get(row.scope_id) as { name: string } | undefined)?.name ?? null)
        : null;
  return {
    id: row.id,
    number: row.number,
    locationId: row.location_id,
    locationName: row.location_name,
    scope: row.scope,
    scopeName,
    status: row.status,
    note: row.note,
    createdAt: row.created_at,
    createdBy: row.created_by_name,
    postedAt: row.posted_at,
    lines: row.lines,
    counted: row.counted,
  };
}

export function listCounts(db: Db): StockCountSummary[] {
  return (db.prepare(`${COUNT_SELECT} ORDER BY sc.id DESC LIMIT 200`).all() as CountRow[]).map((row) => toCountSummary(db, row));
}

export function getCount(db: Db, id: number): StockCountDetail {
  const row = db.prepare(`${COUNT_SELECT} WHERE sc.id = ?`).get(id) as CountRow | undefined;
  if (!row) throw notFound('That stock count');
  const lines = db
    .prepare(
      `SELECT l.variant_id, l.counted, l.expected, ifnull(sl.quantity, 0) AS on_hand, v.product_id, v.sku, v.barcode, p.title,
         s.name AS size_name, c.name AS colour_name
       FROM stock_count_lines l JOIN variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
       LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id
       LEFT JOIN stock_levels sl ON sl.variant_id = v.id AND sl.location_id = ?
       WHERE l.count_id = ?
       ORDER BY p.title COLLATE NOCASE, p.id, ifnull(s.sort_order, 0), ifnull(c.sort_order, 0), v.id`,
    )
    .all(row.location_id, id) as Array<{
    variant_id: number;
    counted: number | null;
    expected: number | null;
    on_hand: number;
    product_id: number;
    sku: string;
    barcode: string | null;
    title: string;
    size_name: string | null;
    colour_name: string | null;
  }>;
  return {
    ...toCountSummary(db, row),
    rows: lines.map((line) => ({
      variantId: line.variant_id,
      productId: line.product_id,
      sku: line.sku,
      barcode: line.barcode,
      title: line.title,
      sizeName: line.size_name,
      colourName: line.colour_name,
      expected: row.status === 'posted' ? (line.expected ?? 0) : line.on_hand,
      counted: line.counted,
      unitCost: unitCostNow(db, line.variant_id),
    })),
  };
}

function draftCount(db: Db, id: number): { location_id: number } {
  const row = db.prepare('SELECT location_id, status FROM stock_counts WHERE id = ?').get(id) as { location_id: number; status: string } | undefined;
  if (!row) throw notFound('That stock count');
  if (row.status !== 'draft') throw conflict('This count is no longer a draft.');
  return row;
}

/** Saves counts on a draft. An item not in the count yet (scanned from elsewhere) is added to it. */
export function saveCountLines(db: Db, id: number, lines: ReadonlyArray<{ variantId: number; counted: number | null }>): void {
  db.transaction(() => {
    draftCount(db, id);
    const upsert = db.prepare(
      `INSERT INTO stock_count_lines (count_id, variant_id, counted) VALUES (?, ?, ?)
       ON CONFLICT (count_id, variant_id) DO UPDATE SET counted = excluded.counted`,
    );
    lines.forEach((line, index) => {
      variantExists(db, line.variantId, `lines.${index}.variantId`);
      upsert.run(id, line.variantId, line.counted);
    });
  })();
}

/** Posts a count: the differences from what is on hand now become movements (FR-G9). Returns gains and losses. */
export function postCount(db: Db, clock: Clock, actor: Actor, id: number, zeroUncounted: boolean): { gained: number; lost: number; value: number } {
  return db.transaction(() => {
    const count = draftCount(db, id);
    const today = localDate(clock.now());
    const doc = { type: 'stock_count', id, date: today };
    const lines = db.prepare('SELECT variant_id, counted FROM stock_count_lines WHERE count_id = ?').all(id) as Array<{ variant_id: number; counted: number | null }>;
    const setExpected = db.prepare('UPDATE stock_count_lines SET expected = ?, counted = ? WHERE count_id = ? AND variant_id = ?');
    let gained = 0;
    let lost = 0;
    let value = 0;
    for (const line of lines) {
      const expected = onHand(db, line.variant_id, count.location_id);
      const counted = line.counted ?? (zeroUncounted ? 0 : null);
      setExpected.run(expected, counted, id, line.variant_id);
      if (counted === null || counted === expected) continue;
      const difference = counted - expected;
      if (difference > 0) {
        gained += difference;
        value += receiveAtCurrentCost(db, clock, actor, { variantId: line.variant_id, locationId: count.location_id, quantity: difference, kind: 'count', doc });
      } else {
        lost -= difference;
        value -= issueStock(db, clock, actor, { variantId: line.variant_id, locationId: count.location_id, quantity: -difference, kind: 'count', doc, allowNegative: true });
      }
    }
    db.prepare("UPDATE stock_counts SET status = 'posted', posted_at = ?, posted_by = ?, count_date = ? WHERE id = ?").run(isoUtc(clock.now()), actor.userId, today, id);
    return { gained, lost, value };
  })();
}

export function cancelCount(db: Db, id: number): void {
  draftCount(db, id);
  db.prepare("UPDATE stock_counts SET status = 'cancelled' WHERE id = ?").run(id);
}

// ---- Opening stock and adjustments ----

/** Opening stock (or a correction): items in at the cost typed, or the current cost; items out at average cost. */
export function createAdjustment(db: Db, clock: Clock, actor: Actor, input: StockAdjustmentInput): number {
  if (!getLocation(db, input.locationId)) throw fieldError('locationId', 'No such location');
  input.lines.forEach((line, index) => {
    variantExists(db, line.variantId, `lines.${index}.variantId`);
    if (input.kind === 'opening' && line.quantity < 0) throw fieldError(`lines.${index}.quantity`, 'Opening stock is more than 0');
  });
  return db.transaction(() => {
    const number = nextNumber(db, 'ADJ', input.date);
    const result = db
      .prepare(
        `INSERT INTO stock_adjustments (number, kind, adjustment_date, location_id, note, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(number, input.kind, input.date, input.locationId, input.note, ...made(clock, actor));
    const id = Number(result.lastInsertRowid);
    const doc = { type: 'adjustment', id, date: input.date };
    const kind = input.kind === 'opening' ? 'opening' : 'adjustment';
    const insertLine = db.prepare('INSERT INTO stock_adjustment_lines (adjustment_id, variant_id, quantity, value) VALUES (?, ?, ?, ?)');
    for (const line of input.lines) {
      let value: number;
      if (line.quantity > 0) {
        const unit = line.unitCost ?? unitCostNow(db, line.variantId);
        value = receiveStock(db, clock, actor, { variantId: line.variantId, locationId: input.locationId, quantity: line.quantity, value: line.quantity * unit, kind, doc });
      } else {
        value = -issueStock(db, clock, actor, { variantId: line.variantId, locationId: input.locationId, quantity: -line.quantity, kind, doc });
      }
      insertLine.run(id, line.variantId, line.quantity, value);
    }
    return id;
  })();
}

export function listAdjustments(db: Db): StockAdjustmentSummary[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.number, a.kind, a.adjustment_date, l.name AS location_name, a.note, a.created_at, u.username,
         (SELECT count(*) FROM stock_adjustment_lines WHERE adjustment_id = a.id) AS lines,
         (SELECT ifnull(sum(quantity), 0) FROM stock_adjustment_lines WHERE adjustment_id = a.id) AS quantity,
         (SELECT ifnull(sum(value), 0) FROM stock_adjustment_lines WHERE adjustment_id = a.id) AS value
       FROM stock_adjustments a JOIN locations l ON l.id = a.location_id LEFT JOIN users u ON u.id = a.created_by
       ORDER BY a.id DESC LIMIT 200`,
    )
    .all() as Array<{
    id: number;
    number: string;
    kind: 'opening' | 'correction';
    adjustment_date: string;
    location_name: string;
    note: string | null;
    created_at: string;
    username: string | null;
    lines: number;
    quantity: number;
    value: number;
  }>;
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    kind: row.kind,
    date: row.adjustment_date,
    locationName: row.location_name,
    note: row.note,
    lines: row.lines,
    quantity: row.quantity,
    value: row.value,
    createdAt: row.created_at,
    createdBy: row.username,
  }));
}
