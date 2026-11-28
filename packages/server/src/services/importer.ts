/**
 * Importing products and opening stock (FR-G13). Rows with the same code (or, without a code, the same title) make
 * one product; each row is one size and colour of it. Missing categories, brands, colours, size scales and sizes are
 * made. Everything is checked and saved in one transaction, or not at all; a check run saves nothing.
 */
import { isValidBarcode, type ImportResult, type ImportRow } from '@sm/shared';
import type { Clock } from '../clock';
import type { Db } from '../db/database';
import { ApiError } from '../errors';
import type { Actor } from './audit';
import { addCategory, addListItem } from './lists';
import { createProduct, updateVariant } from './products';
import { made } from './records';
import { locationId } from './stock';
import { createAdjustment } from './stockDocs';

class Rollback extends Error {}

const key = (text: string | null) => (text ?? '').trim().toLowerCase();

type StockLine = { variantId: number; quantity: number; unitCost: number | null };

export function importProducts(db: Db, clock: Clock, actor: Actor, rows: readonly ImportRow[], date: string, dryRun: boolean): ImportResult {
  const result: ImportResult = {
    products: 0,
    variants: 0,
    quantity: 0,
    value: 0,
    created: { categories: [], brands: [], colours: [], sizes: [] },
    errors: [],
    saved: false,
  };
  const fail = (line: number, message: string) => result.errors.push({ line, message });

  // ---- Lists: found by name, or made ----

  const categoryId = (path: string): number => {
    let parent: number | null = null;
    for (const name of path.split('>').map((part) => part.trim()).filter(Boolean).slice(0, 2)) {
      const found = db.prepare('SELECT id FROM categories WHERE ifnull(parent_id, 0) = ? AND name = ? COLLATE NOCASE').get(parent ?? 0, name) as { id: number } | undefined;
      if (found) {
        parent = found.id;
      } else {
        parent = addCategory(db, clock, actor, { name, parentId: parent });
        result.created.categories.push(name);
      }
    }
    if (parent === null) throw new ApiError(400, 'VALIDATION', `"${path}" isn't a category`);
    return parent;
  };

  const listId = (table: 'brands' | 'colours', name: string): number => {
    const found = (
      table === 'colours'
        ? db.prepare('SELECT id FROM colours WHERE name = ? COLLATE NOCASE OR code = ? COLLATE NOCASE').get(name, name)
        : db.prepare('SELECT id FROM brands WHERE name = ? COLLATE NOCASE').get(name)
    ) as { id: number } | undefined;
    if (found) return found.id;
    result.created[table].push(name);
    return addListItem(db, clock, actor, table, { name });
  };

  const scaleId = (name: string): number => {
    const found = db.prepare('SELECT id FROM size_scales WHERE name = ? COLLATE NOCASE').get(name) as { id: number } | undefined;
    if (found) return found.id;
    const order = (db.prepare('SELECT ifnull(max(sort_order), 0) + 1 AS n FROM size_scales').get() as { n: number }).n;
    return Number(
      db.prepare('INSERT INTO size_scales (name, sort_order, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?)').run(name, order, ...made(clock, actor)).lastInsertRowid,
    );
  };

  const sizeId = (scale: number, scaleName: string, name: string): number => {
    const found = db.prepare('SELECT id FROM sizes WHERE scale_id = ? AND name = ? COLLATE NOCASE').get(scale, name) as { id: number } | undefined;
    if (found) return found.id;
    const order = (db.prepare('SELECT ifnull(max(sort_order), 0) + 1 AS n FROM sizes WHERE scale_id = ?').get(scale) as { n: number }).n;
    result.created.sizes.push(`${scaleName} ${name}`);
    return Number(
      db
        .prepare('INSERT INTO sizes (scale_id, name, sort_order, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?)')
        .run(scale, name, order, ...made(clock, actor)).lastInsertRowid,
    );
  };

  const colourKey = (name: string | null): string => {
    if (!name) return '';
    const row = db.prepare('SELECT name FROM colours WHERE name = ? COLLATE NOCASE OR code = ? COLLATE NOCASE').get(name, name) as { name: string } | undefined;
    return key(row?.name ?? name);
  };

  // ---- One product: its rows are its sizes and colours ----

  const importProduct = (group: ImportRow[], stock: StockLine[]): void => {
    const first = group[0]!;
    if (first.code && !/^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/.test(first.code)) {
      fail(first.line, `The code ${first.code} can have up to 20 letters, digits or dashes`);
      return;
    }
    if (first.code && db.prepare('SELECT 1 FROM products WHERE code = ?').get(first.code)) {
      fail(first.line, `A product with the code ${first.code} already exists; the import only adds new products`);
      return;
    }
    const scaleName = group.find((row) => row.sizeScale)?.sizeScale ?? null;
    if (group.some((row) => row.size) && !scaleName) {
      fail(first.line, `${first.title}: give the size scale of its sizes, such as Letters`);
      return;
    }
    if (first.compareAtPrice !== null && first.compareAtPrice <= first.sellingPrice) {
      fail(first.line, 'The compare-at price must be more than the selling price');
      return;
    }
    let supplierId: number | null = null;
    if (first.supplier) {
      const supplier = db.prepare('SELECT id, sells_to_us FROM suppliers WHERE name = ? COLLATE NOCASE').get(first.supplier) as { id: number; sells_to_us: number } | undefined;
      if (!supplier || supplier.sells_to_us !== 1) {
        fail(first.line, `No supplier who sells to us is called ${first.supplier}`);
        return;
      }
      supplierId = supplier.id;
    }
    const combos = new Map<string, ImportRow>();
    for (const row of group) {
      const combo = `${key(row.size)}|${colourKey(row.colour)}`;
      if (combos.has(combo)) {
        fail(row.line, `${row.title} ${[row.size, row.colour].filter(Boolean).join(' ')} is in the file twice`);
        return;
      }
      combos.set(combo, row);
    }

    const scale = scaleName ? scaleId(scaleName) : null;
    const sizeIds = [...new Set(group.filter((row) => row.size).map((row) => sizeId(scale!, scaleName!, row.size!)))];
    const colourIds = [...new Set(group.filter((row) => row.colour).map((row) => listId('colours', row.colour!)))];
    const productId = createProduct(db, clock, actor, {
      code: first.code?.toUpperCase(),
      title: first.title,
      categoryId: first.category ? categoryId(first.category) : null,
      brandId: first.brand ? listId('brands', first.brand) : null,
      audience: null,
      season: null,
      material: null,
      tags: [],
      defaultSupplierId: supplierId,
      ownerSupplierId: null,
      notes: null,
      costPrice: first.costPrice ?? 0,
      sellingPrice: first.sellingPrice,
      compareAtPrice: first.compareAtPrice,
      sizeScaleId: scale,
      sizeIds,
      colourIds,
      active: true,
    });
    result.products += 1;

    // Every size-and-colour combination was made: keep those in the file, with their own barcode, price and cost.
    const variants = db
      .prepare(
        `SELECT v.id, s.name AS size, c.name AS colour FROM variants v LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id
         WHERE v.product_id = ?`,
      )
      .all(productId) as Array<{ id: number; size: string | null; colour: string | null }>;
    for (const variant of variants) {
      const row = combos.get(`${key(variant.size)}|${key(variant.colour)}`);
      if (!row) {
        db.prepare('DELETE FROM variants WHERE id = ?').run(variant.id);
        continue;
      }
      result.variants += 1;
      const own = {
        ...(row.barcode ? { barcode: row.barcode } : {}),
        ...(row.sellingPrice !== first.sellingPrice ? { sellingPrice: row.sellingPrice } : {}),
        ...(row.costPrice !== null && row.costPrice !== first.costPrice ? { costPrice: row.costPrice } : {}),
      };
      if (Object.keys(own).length > 0) updateVariant(db, clock, actor, variant.id, own);
      if (row.quantity > 0) stock.push({ variantId: variant.id, quantity: row.quantity, unitCost: row.costPrice ?? first.costPrice });
    }
  };

  // ---- The whole file ----

  const barcodes = new Set<string>();
  for (const row of rows) {
    if (!row.barcode) continue;
    if (!isValidBarcode(row.barcode)) fail(row.line, `Barcode ${row.barcode} isn't valid`);
    else if (barcodes.has(key(row.barcode))) fail(row.line, `Barcode ${row.barcode} is in the file twice`);
    else if (db.prepare('SELECT 1 FROM variants WHERE barcode = ?').get(row.barcode)) fail(row.line, `Barcode ${row.barcode} is already used`);
    barcodes.add(key(row.barcode));
  }
  const groups = new Map<string, ImportRow[]>();
  for (const row of rows) {
    const group = row.code ? `code:${key(row.code)}` : `title:${key(row.title)}`;
    groups.set(group, [...(groups.get(group) ?? []), row]);
  }

  try {
    db.transaction(() => {
      const stock: StockLine[] = [];
      for (const group of groups.values()) {
        try {
          importProduct(group, stock);
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          const fields = (error.details as { fields?: Record<string, string> } | undefined)?.fields;
          fail(group[0]!.line, fields ? Object.values(fields).join('; ') : error.message);
        }
      }
      if (stock.length > 0 && result.errors.length === 0) {
        createAdjustment(db, clock, actor, { kind: 'opening', date, locationId: locationId(db, 'store'), note: 'Imported', lines: stock });
        result.quantity = stock.reduce((sum, line) => sum + line.quantity, 0);
        result.value = stock.reduce((sum, line) => sum + line.quantity * (line.unitCost ?? 0), 0);
      }
      if (dryRun || result.errors.length > 0) throw new Rollback();
    })();
    result.saved = true;
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  result.errors.sort((a, b) => a.line - b.line);
  return result;
}
