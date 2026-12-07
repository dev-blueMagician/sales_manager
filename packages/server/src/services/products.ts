/** Products, variants, photos, prices and e-shop commissions (FR-G1 to FR-G3, FR-G12, FR-E2). */
import {
  inStoreEan13,
  resolveCommission,
  type addVariantsSchema,
  type Audience,
  type CommissionKind,
  type CommissionRule,
  type CommissionSource,
  type CreateProductInput,
  type PriceChange,
  type ProductCommissionPreview,
  type ProductDetail,
  type ProductListResponse,
  type ProductQuery,
  type productCommissionsSchema,
  type UpdateProductInput,
  type updateVariantSchema,
  type VariantDetail,
} from '@sm/shared';
import type { z } from 'zod';
import { isoUtc, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { consignmentTerms } from './consignment';
import { imageUrl, type ImageStore } from './images';
import { categoryPath } from './lists';
import { bool, flag, isUnused, isUniqueError, likeText, made, parseTags, removeUnused } from './records';
import { productStock, unitCostNow } from './stock';

const MAX_PHOTOS = 10;

const fieldError = (field: string, message: string) => invalid('Some fields are not valid.', { fields: { [field]: message } });

// ---- Numbers the app makes: product codes and in-store barcodes ----

/** The next free number from a counter kept in the settings table, skipping any already used. */
function takeNumber(db: Db, key: string, start: number, used: (n: number) => boolean): number {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  let n = Math.max(start, Number(row?.value ?? start) || start);
  while (used(n)) n += 1;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, String(n + 1));
  return n;
}

function nextProductCode(db: Db): string {
  const used = (n: number) => Boolean(db.prepare('SELECT 1 FROM products WHERE code = ?').get(String(n)));
  return String(takeNumber(db, 'next_product_code', 10001, used));
}

/** An in-store EAN-13 (prefix 200, FR-G2) that no variant has yet. */
function nextBarcode(db: Db): string {
  const used = (n: number) => Boolean(db.prepare('SELECT 1 FROM variants WHERE barcode = ?').get(inStoreEan13(n)));
  return inStoreEan13(takeNumber(db, 'next_barcode', 1, used));
}

/** The SKU: product code, size and colour code, such as 10001-M-BLK, made unique if it is ever taken. */
function makeSku(db: Db, code: string, sizeName: string | null, colourCode: string | null): string {
  const part = (text: string) => text.toUpperCase().replace(/[^A-Z0-9.]/g, '');
  const base = [code, sizeName ? part(sizeName) : null, colourCode ? part(colourCode) : null].filter(Boolean).join('-').slice(0, 36);
  const taken = (sku: string) => Boolean(db.prepare('SELECT 1 FROM variants WHERE sku = ?').get(sku));
  if (!taken(base)) return base;
  for (let n = 2; ; n += 1) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}

// ---- Reading ----

interface ProductRow {
  id: number;
  code: string;
  title: string;
  category_id: number | null;
  brand_id: number | null;
  brand_name: string | null;
  size_scale_id: number | null;
  audience: Audience | null;
  season: string | null;
  material: string | null;
  tags: string;
  default_supplier_id: number | null;
  owner_supplier_id: number | null;
  owner_name: string | null;
  cost_price: number;
  selling_price: number;
  compare_at_price: number | null;
  notes: string | null;
  active: number;
  created_at: string;
}

function productRow(db: Db, id: number): ProductRow | undefined {
  return db
    .prepare(
      `SELECT p.*, b.name AS brand_name, o.name AS owner_name
       FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN suppliers o ON o.id = p.owner_supplier_id
       WHERE p.id = ?`,
    )
    .get(id) as ProductRow | undefined;
}

interface VariantRow {
  id: number;
  product_id: number;
  size_id: number | null;
  size_name: string | null;
  colour_id: number | null;
  colour_name: string | null;
  colour_hex: string | null;
  sku: string;
  barcode: string | null;
  selling_price: number | null;
  cost_price: number | null;
  reorder_level: number | null;
  active: number;
}

const VARIANT_SELECT = `
  SELECT v.id, v.product_id, v.size_id, s.name AS size_name, v.colour_id, c.name AS colour_name, c.hex AS colour_hex,
    v.sku, v.barcode, v.selling_price, v.cost_price, v.reorder_level, v.active
  FROM variants v LEFT JOIN sizes s ON s.id = v.size_id LEFT JOIN colours c ON c.id = v.colour_id`;

function variantRows(db: Db, productId: number): VariantRow[] {
  return db
    .prepare(`${VARIANT_SELECT} WHERE v.product_id = ? ORDER BY ifnull(s.sort_order, 0), ifnull(c.sort_order, 0), v.id`)
    .all(productId) as VariantRow[];
}

function variantRow(db: Db, id: number): VariantRow | undefined {
  return db.prepare(`${VARIANT_SELECT} WHERE v.id = ?`).get(id) as VariantRow | undefined;
}

function toVariant(db: Db, row: VariantRow, productPrice: number, admin: boolean, stock: ReturnType<typeof productStock>): VariantDetail {
  const level = stock.get(row.id);
  return {
    id: row.id,
    sizeId: row.size_id,
    sizeName: row.size_name,
    colourId: row.colour_id,
    colourName: row.colour_name,
    colourHex: row.colour_hex,
    sku: row.sku,
    barcode: row.barcode,
    sellingPrice: row.selling_price,
    price: row.selling_price ?? productPrice,
    reorderLevel: row.reorder_level,
    active: bool(row.active),
    onHand: level?.store ?? 0,
    damaged: level?.damaged ?? 0,
    ...(admin ? { costPrice: row.cost_price, averageCost: unitCostNow(db, row.id) } : {}),
  };
}

/** One product as the Admin sees it, or, for a User, without costs, suppliers and commissions (FR-A3). */
export function getProduct(db: Db, id: number, admin: boolean): ProductDetail {
  const row = productRow(db, id);
  if (!row) throw notFound('That product');
  const photos = db
    .prepare('SELECT id, file, thumb FROM product_photos WHERE product_id = ? ORDER BY sort_order, id')
    .all(id) as Array<{ id: number; file: string; thumb: string }>;
  const stock = productStock(db, id);
  const detail: ProductDetail = {
    id: row.id,
    code: row.code,
    title: row.title,
    categoryId: row.category_id,
    categoryName: categoryPath(db, row.category_id),
    brandId: row.brand_id,
    brandName: row.brand_name,
    audience: row.audience,
    season: row.season,
    material: row.material,
    tags: parseTags(row.tags),
    ownerSupplierId: row.owner_supplier_id,
    ownerName: row.owner_name,
    notes: row.notes,
    sellingPrice: row.selling_price,
    compareAtPrice: row.compare_at_price,
    sizeScaleId: row.size_scale_id,
    active: bool(row.active),
    variants: variantRows(db, id).map((variant) => toVariant(db, variant, row.selling_price, admin, stock)),
    photos: photos.map((photo) => ({ id: photo.id, url: imageUrl(photo.file), thumbUrl: imageUrl(photo.thumb) })),
    createdAt: row.created_at,
  };
  if (admin) {
    const commissions = db
      .prepare('SELECT eshop_id, kind, value FROM product_commissions WHERE product_id = ? ORDER BY eshop_id')
      .all(id) as Array<{ eshop_id: number; kind: CommissionKind; value: number }>;
    detail.costPrice = row.cost_price;
    detail.defaultSupplierId = row.default_supplier_id;
    detail.commissions = commissions.map((rule) => ({ eshopId: rule.eshop_id, rule: { kind: rule.kind, value: rule.value } }));
    const terms = consignmentTerms(db, id);
    detail.consignment = terms ? { rule: terms.rule, minPrice: terms.minPrice } : null;
  }
  return detail;
}

export function listProducts(db: Db, query: ProductQuery, admin: boolean): ProductListResponse {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.status !== 'all') where.push(`p.active = ${query.status === 'active' ? 1 : 0}`);
  if (query.owner === 'own') where.push('p.owner_supplier_id IS NULL');
  if (query.owner === 'consigned') where.push('p.owner_supplier_id IS NOT NULL');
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
    where.push(
      `(p.code LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR EXISTS (
         SELECT 1 FROM variants v WHERE v.product_id = p.id AND (v.sku LIKE ? ESCAPE '\\' OR v.barcode = ?)))`,
    );
    params.push(like, like, like, query.search);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM products p ${clause}`).get(...params) as { n: number }).n;
  const rows = db
    .prepare(
      `SELECT p.id, p.code, p.title, p.selling_price, p.compare_at_price, p.cost_price, p.active,
         CASE WHEN cp.id IS NULL THEN c.name ELSE cp.name || ' > ' || c.name END AS category_name,
         b.name AS brand_name, o.name AS owner_name,
         (SELECT count(*) FROM variants v WHERE v.product_id = p.id AND v.active = 1) AS variant_count,
         (SELECT ifnull(sum(sl.quantity), 0) FROM variants v JOIN stock_levels sl ON sl.variant_id = v.id JOIN locations l ON l.id = sl.location_id
           WHERE v.product_id = p.id AND l.kind <> 'damaged') AS on_hand,
         (SELECT ph.thumb FROM product_photos ph WHERE ph.product_id = p.id ORDER BY ph.sort_order, ph.id LIMIT 1) AS thumb
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories cp ON cp.id = c.parent_id
       LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN suppliers o ON o.id = p.owner_supplier_id
       ${clause}
       ORDER BY p.title COLLATE NOCASE, p.id
       LIMIT ? OFFSET ?`,
    )
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as Array<{
    id: number;
    code: string;
    title: string;
    selling_price: number;
    compare_at_price: number | null;
    cost_price: number;
    active: number;
    category_name: string | null;
    brand_name: string | null;
    owner_name: string | null;
    variant_count: number;
    on_hand: number;
    thumb: string | null;
  }>;
  return {
    total,
    products: rows.map((row) => ({
      id: row.id,
      code: row.code,
      title: row.title,
      categoryName: row.category_name,
      brandName: row.brand_name,
      ownerName: row.owner_name,
      sellingPrice: row.selling_price,
      compareAtPrice: row.compare_at_price,
      variantCount: row.variant_count,
      onHand: row.on_hand,
      thumbUrl: imageUrl(row.thumb),
      active: bool(row.active),
      ...(admin ? { costPrice: row.cost_price } : {}),
    })),
  };
}

// ---- Writing ----

type ProductFields = Omit<UpdateProductInput, 'code'>;

/** Checks that every list and supplier a product points to exists and fits. */
function checkReferences(db: Db, input: ProductFields): void {
  const exists = (table: string, id: number | null) => id === null || Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id));
  if (!exists('categories', input.categoryId)) throw fieldError('categoryId', 'No such category');
  if (!exists('brands', input.brandId)) throw fieldError('brandId', 'No such brand');
  if (!exists('size_scales', input.sizeScaleId)) throw fieldError('sizeScaleId', 'No such size scale');
  if (input.defaultSupplierId !== null) {
    const supplier = db.prepare('SELECT sells_to_us FROM suppliers WHERE id = ?').get(input.defaultSupplierId) as { sells_to_us: number } | undefined;
    if (!supplier || supplier.sells_to_us !== 1) throw fieldError('defaultSupplierId', 'Pick a supplier who sells to us');
  }
  if (input.ownerSupplierId !== null) {
    const owner = db.prepare('SELECT consigns_to_us FROM suppliers WHERE id = ?').get(input.ownerSupplierId) as { consigns_to_us: number } | undefined;
    if (!owner || owner.consigns_to_us !== 1) throw fieldError('ownerSupplierId', 'Pick a supplier who consigns goods to us');
  }
}

interface Option {
  id: number;
  name: string;
  code?: string;
}

/** The sizes, in the scale's order; each must belong to the product's scale. */
function sizesFor(db: Db, scaleId: number | null, ids: readonly number[]): Option[] {
  if (ids.length === 0) return [];
  if (scaleId === null) throw fieldError('sizeScaleId', 'Pick a size scale for the sizes');
  const rows = db.prepare('SELECT id, name FROM sizes WHERE scale_id = ? ORDER BY sort_order, id').all(scaleId) as Option[];
  const wanted = new Set(ids);
  const found = rows.filter((row) => wanted.has(row.id));
  if (found.length !== wanted.size) throw fieldError('sizeIds', 'A size is not in this size scale');
  return found;
}

function coloursFor(db: Db, ids: readonly number[]): Option[] {
  if (ids.length === 0) return [];
  const rows = db.prepare('SELECT id, name, code FROM colours ORDER BY sort_order, id').all() as Option[];
  const wanted = new Set(ids);
  const found = rows.filter((row) => wanted.has(row.id));
  if (found.length !== wanted.size) throw fieldError('colourIds', 'No such colour');
  return found;
}

/** Every combination of the sizes and colours, or one "One size" variant if there are neither (FR-G2). */
function combinations(sizes: Option[], colours: Option[]): Array<[Option | null, Option | null]> {
  const sizeList: Array<Option | null> = sizes.length ? sizes : [null];
  const colourList: Array<Option | null> = colours.length ? colours : [null];
  return sizeList.flatMap((size) => colourList.map((colour): [Option | null, Option | null] => [size, colour]));
}

function insertVariant(db: Db, clock: Clock, actor: Actor, product: { id: number; code: string }, size: Option | null, colour: Option | null): void {
  db.prepare(
    `INSERT INTO variants (product_id, size_id, colour_id, sku, barcode, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    product.id,
    size?.id ?? null,
    colour?.id ?? null,
    makeSku(db, product.code, size?.name ?? null, colour?.code ?? null),
    nextBarcode(db),
    ...made(clock, actor),
  );
}

function recordPrices(
  db: Db,
  clock: Clock,
  actor: Actor,
  productId: number,
  prices: { cost: number | null; selling: number | null; compareAt: number | null },
  variant?: { id: number; sku: string },
): void {
  db.prepare(
    `INSERT INTO price_changes (product_id, variant_id, variant_sku, cost_price, selling_price, compare_at_price, created_at, created_by, created_device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(productId, variant?.id ?? null, variant?.sku ?? null, prices.cost, prices.selling, prices.compareAt, ...made(clock, actor));
}

export function createProduct(db: Db, clock: Clock, actor: Actor, input: CreateProductInput): number {
  checkReferences(db, input);
  return db.transaction(() => {
    const sizes = sizesFor(db, input.sizeScaleId, input.sizeIds);
    const colours = coloursFor(db, input.colourIds);
    const code = input.code ?? nextProductCode(db);
    let id: number;
    try {
      const result = db
        .prepare(
          `INSERT INTO products (code, title, category_id, brand_id, size_scale_id, audience, season, material, tags,
             default_supplier_id, owner_supplier_id, cost_price, selling_price, compare_at_price, notes, active,
             created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(code, ...productValues(input), ...made(clock, actor));
      id = Number(result.lastInsertRowid);
    } catch (error) {
      if (isUniqueError(error)) throw fieldError('code', `Another product has the code ${code}`);
      throw error;
    }
    for (const [size, colour] of combinations(sizes, colours)) insertVariant(db, clock, actor, { id, code }, size, colour);
    recordPrices(db, clock, actor, id, { cost: input.costPrice, selling: input.sellingPrice, compareAt: input.compareAtPrice });
    return id;
  })();
}

function productValues(input: ProductFields): unknown[] {
  return [
    input.title,
    input.categoryId,
    input.brandId,
    input.sizeScaleId,
    input.audience,
    input.season,
    input.material,
    JSON.stringify(input.tags),
    input.defaultSupplierId,
    input.ownerSupplierId,
    input.costPrice,
    input.sellingPrice,
    input.compareAtPrice,
    input.notes,
    flag(input.active),
  ];
}

/** Saves a product's details and prices; a price change is kept in the price history (FR-G3). */
export function updateProduct(db: Db, clock: Clock, actor: Actor, id: number, input: UpdateProductInput): ProductRow {
  const before = productRow(db, id);
  if (!before) throw notFound('That product');
  checkReferences(db, input);
  if (input.sizeScaleId !== before.size_scale_id && db.prepare('SELECT 1 FROM variants WHERE product_id = ? AND size_id IS NOT NULL').get(id)) {
    throw fieldError('sizeScaleId', 'Its variants have sizes from the current scale, so the scale stays');
  }
  db.transaction(() => {
    try {
      db.prepare(
        `UPDATE products SET code = ?, title = ?, category_id = ?, brand_id = ?, size_scale_id = ?, audience = ?, season = ?,
           material = ?, tags = ?, default_supplier_id = ?, owner_supplier_id = ?, cost_price = ?, selling_price = ?,
           compare_at_price = ?, notes = ?, active = ?, updated_at = ?
         WHERE id = ?`,
      ).run(input.code, ...productValues(input), isoUtc(clock.now()), id);
    } catch (error) {
      if (isUniqueError(error)) throw fieldError('code', `Another product has the code ${input.code}`);
      throw error;
    }
    const changed =
      before.cost_price !== input.costPrice || before.selling_price !== input.sellingPrice || before.compare_at_price !== input.compareAtPrice;
    if (changed) recordPrices(db, clock, actor, id, { cost: input.costPrice, selling: input.sellingPrice, compareAt: input.compareAtPrice });
  })();
  return before;
}

/**
 * Adds the combinations of these sizes and colours (with those it has) that the product doesn't have yet. Once it has
 * sizes or colours, an unused variant without them ("One size") is removed.
 */
export function addVariants(db: Db, clock: Clock, actor: Actor, productId: number, input: z.infer<typeof addVariantsSchema>): number {
  const product = productRow(db, productId);
  if (!product) throw notFound('That product');
  return db.transaction(() => {
    const existing = variantRows(db, productId);
    const sizeIds = new Set([...existing.map((v) => v.size_id), ...input.sizeIds].filter((id): id is number => id !== null));
    const colourIds = new Set([...existing.map((v) => v.colour_id), ...input.colourIds].filter((id): id is number => id !== null));
    const sizes = sizesFor(db, product.size_scale_id, [...sizeIds]);
    const colours = coloursFor(db, [...colourIds]);
    const has = (sizeId: number | null, colourId: number | null) => existing.some((v) => v.size_id === sizeId && v.colour_id === colourId);
    let added = 0;
    for (const [size, colour] of combinations(sizes, colours)) {
      if (has(size?.id ?? null, colour?.id ?? null)) continue;
      insertVariant(db, clock, actor, product, size, colour);
      added += 1;
    }
    for (const variant of existing) {
      const incomplete = (sizes.length > 0 && variant.size_id === null) || (colours.length > 0 && variant.colour_id === null);
      const remove = () => db.prepare('DELETE FROM variants WHERE id = ?').run(variant.id);
      if (incomplete && isUnused(db, remove)) remove();
    }
    return added;
  })();
}

export function getVariant(db: Db, id: number): VariantRow | undefined {
  return variantRow(db, id);
}

export function updateVariant(db: Db, clock: Clock, actor: Actor, id: number, input: z.infer<typeof updateVariantSchema>): VariantRow {
  const before = variantRow(db, id);
  if (!before) throw notFound('That variant');
  const sku = input.sku ?? before.sku;
  db.transaction(() => {
    try {
      db.prepare('UPDATE variants SET sku = ?, barcode = ?, selling_price = ?, cost_price = ?, reorder_level = ?, active = ? WHERE id = ?').run(
        sku,
        input.barcode === undefined ? before.barcode : input.barcode,
        input.sellingPrice === undefined ? before.selling_price : input.sellingPrice,
        input.costPrice === undefined ? before.cost_price : input.costPrice,
        input.reorderLevel === undefined ? before.reorder_level : input.reorderLevel,
        input.active === undefined ? before.active : flag(input.active),
        id,
      );
    } catch (error) {
      if (!isUniqueError(error)) throw error;
      if (input.barcode && db.prepare('SELECT 1 FROM variants WHERE barcode = ? AND id <> ?').get(input.barcode, id)) {
        throw fieldError('barcode', 'Another item has this barcode');
      }
      throw fieldError('sku', 'Another item has this SKU');
    }
    const priceChanged =
      (input.sellingPrice !== undefined && input.sellingPrice !== before.selling_price) ||
      (input.costPrice !== undefined && input.costPrice !== before.cost_price);
    if (priceChanged) {
      const after = variantRow(db, id)!;
      recordPrices(db, clock, actor, before.product_id, { cost: after.cost_price, selling: after.selling_price, compareAt: null }, { id, sku });
    }
  })();
  return before;
}

/** Gives a variant an in-store barcode if it has none. */
export function assignBarcode(db: Db, id: number): string {
  const variant = variantRow(db, id);
  if (!variant) throw notFound('That variant');
  if (variant.barcode) return variant.barcode;
  return db.transaction(() => {
    const barcode = nextBarcode(db);
    db.prepare('UPDATE variants SET barcode = ? WHERE id = ?').run(barcode, id);
    return barcode;
  })();
}

export function deleteVariant(db: Db, id: number): VariantRow {
  const variant = variantRow(db, id);
  if (!variant) throw notFound('That variant');
  const count = (db.prepare('SELECT count(*) AS n FROM variants WHERE product_id = ?').get(variant.product_id) as { n: number }).n;
  if (count <= 1) throw conflict('A product needs at least one variant.');
  removeUnused(db, `${variant.sku} has been used, so it can only be switched off.`, () => {
    db.prepare('DELETE FROM variants WHERE id = ?').run(id);
  });
  return variant;
}

// ---- Photos (FR-G12) ----

export function addPhoto(db: Db, clock: Clock, actor: Actor, images: ImageStore, productId: number, upload: { image: string; thumbnail: string }): number {
  if (!productRow(db, productId)) throw notFound('That product');
  const count = (db.prepare('SELECT count(*) AS n FROM product_photos WHERE product_id = ?').get(productId) as { n: number }).n;
  if (count >= MAX_PHOTOS) throw conflict(`A product can have up to ${MAX_PHOTOS} photos.`);
  const saved = images.save('products', upload.image, upload.thumbnail);
  try {
    const sortOrder = (db.prepare('SELECT ifnull(max(sort_order), 0) + 1 AS n FROM product_photos WHERE product_id = ?').get(productId) as { n: number }).n;
    const result = db
      .prepare('INSERT INTO product_photos (product_id, file, thumb, sort_order, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(productId, saved.file, saved.thumb, sortOrder, ...made(clock, actor));
    return Number(result.lastInsertRowid);
  } catch (error) {
    images.remove(saved.file, saved.thumb);
    throw error;
  }
}

export function deletePhoto(db: Db, images: ImageStore, photoId: number): number {
  const photo = db.prepare('SELECT product_id, file, thumb FROM product_photos WHERE id = ?').get(photoId) as
    | { product_id: number; file: string; thumb: string }
    | undefined;
  if (!photo) throw notFound('That photo');
  db.prepare('DELETE FROM product_photos WHERE id = ?').run(photoId);
  images.remove(photo.file, photo.thumb);
  return photo.product_id;
}

/** The first photo is the main one (FR-G1). */
export function reorderPhotos(db: Db, productId: number, ids: readonly number[]): void {
  const update = db.prepare('UPDATE product_photos SET sort_order = ? WHERE id = ? AND product_id = ?');
  db.transaction(() => ids.forEach((id, index) => update.run(index + 1, id, productId)))();
}

// ---- Price history and e-shop commissions ----

export function priceHistory(db: Db, productId: number): PriceChange[] {
  const rows = db
    .prepare(
      `SELECT pc.created_at, u.username, pc.variant_sku, pc.cost_price, pc.selling_price, pc.compare_at_price, e.name AS eshop_name
       FROM price_changes pc LEFT JOIN users u ON u.id = pc.created_by LEFT JOIN eshops e ON e.id = pc.eshop_id
       WHERE pc.product_id = ? ORDER BY pc.id DESC`,
    )
    .all(productId) as Array<{
    created_at: string;
    username: string | null;
    variant_sku: string | null;
    cost_price: number | null;
    selling_price: number | null;
    compare_at_price: number | null;
    eshop_name: string | null;
  }>;
  return rows.map((row) => ({
    at: row.created_at,
    username: row.username,
    variantSku: row.variant_sku,
    costPrice: row.cost_price,
    sellingPrice: row.selling_price,
    compareAtPrice: row.compare_at_price,
    eshopName: row.eshop_name,
  }));
}

/** Replaces the product's own commission rules, one per e-shop (FR-E2, rule 1). */
export function setProductCommissions(db: Db, productId: number, input: z.infer<typeof productCommissionsSchema>): void {
  if (!productRow(db, productId)) throw notFound('That product');
  const ids = input.rules.map((rule) => rule.eshopId);
  if (new Set(ids).size !== ids.length) throw invalid('An e-shop is there twice.');
  db.transaction(() => {
    db.prepare('DELETE FROM product_commissions WHERE product_id = ?').run(productId);
    const insert = db.prepare('INSERT INTO product_commissions (product_id, eshop_id, kind, value) VALUES (?, ?, ?, ?)');
    for (const { eshopId, rule } of input.rules) {
      if (!db.prepare('SELECT 1 FROM eshops WHERE id = ?').get(eshopId)) throw conflict('An e-shop in the list no longer exists.');
      insert.run(productId, eshopId, rule.kind, rule.value);
    }
  })();
}

/**
 * The commission rule an e-shop takes on a product, and which level it comes from: the product's own rule, its
 * category's or the parent category's, or the e-shop's default (FR-E2). The sale screen and the product page both use it.
 */
export function eshopCommissionRule(
  db: Db,
  eshop: { id: number; commission_kind: CommissionKind; commission_value: number },
  productId: number,
): { rule: CommissionRule; source: CommissionSource } {
  const product = db.prepare('SELECT p.category_id, c.parent_id FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?').get(productId) as
    | { category_id: number | null; parent_id: number | null }
    | undefined;
  const ruleOf = (row: unknown): CommissionRule | null => {
    const found = row as { kind: CommissionKind; value: number } | undefined;
    return found ? { kind: found.kind, value: found.value } : null;
  };
  const categoryRule = db.prepare('SELECT kind, value FROM eshop_category_commissions WHERE eshop_id = ? AND category_id = ?');
  return resolveCommission({
    product: ruleOf(db.prepare('SELECT kind, value FROM product_commissions WHERE product_id = ? AND eshop_id = ?').get(productId, eshop.id)),
    categories: [product?.category_id ?? null, product?.parent_id ?? null].map((categoryId) => (categoryId === null ? null : ruleOf(categoryRule.get(eshop.id, categoryId)))),
    eshop: { kind: eshop.commission_kind, value: eshop.commission_value },
  });
}

/** The rule each active e-shop would use for this product, and which level it comes from. */
export function commissionPreview(db: Db, productId: number): ProductCommissionPreview[] {
  if (!productRow(db, productId)) throw notFound('That product');
  const eshops = db.prepare('SELECT id, name, commission_kind, commission_value FROM eshops WHERE active = 1 ORDER BY name').all() as Array<{
    id: number;
    name: string;
    commission_kind: CommissionKind;
    commission_value: number;
  }>;
  return eshops.map((eshop) => ({ eshopId: eshop.id, eshopName: eshop.name, ...eshopCommissionRule(db, eshop, productId) }));
}
