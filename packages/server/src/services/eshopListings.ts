/**
 * Goods management on e-shops: which products are listed on each e-shop, and at what price there. The goods stay in
 * the store, so a listed product is still sold in the store at the store price; an e-shop order uses the e-shop's
 * price (createSale). A product's e-shop price is for all its sizes and colours. Taking a product off an e-shop keeps
 * its row (listed = 0) and its price, for when it is listed again. Each e-shop price change goes into the price history.
 */
import type { EshopListingInput, EshopListings, ProductListing } from '@sm/shared';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, notFound } from '../errors';
import type { Actor } from './audit';
import { imageUrl } from './images';
import { made } from './records';

/** The price of a product on an e-shop, if it is listed there with one; otherwise null (the store price). */
export function eshopPrice(db: Db, eshopId: number, productId: number): number | null {
  const row = db.prepare('SELECT price FROM eshop_listings WHERE eshop_id = ? AND product_id = ? AND listed = 1').get(eshopId, productId) as { price: number | null } | undefined;
  return row?.price ?? null;
}

/** A product's listing on each e-shop: the active ones, and any other it is listed on. */
export function productListings(db: Db, productId: number): ProductListing[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.name, e.active, l.listed, l.price, l.listed_at
       FROM eshops e LEFT JOIN eshop_listings l ON l.eshop_id = e.id AND l.product_id = ?
       WHERE e.active = 1 OR l.listed = 1 ORDER BY e.name COLLATE NOCASE`,
    )
    .all(productId) as Array<{ id: number; name: string; active: number; listed: number | null; price: number | null; listed_at: string | null }>;
  return rows.map((row) => ({
    eshopId: row.id,
    eshopName: row.name,
    active: row.active === 1,
    listed: row.listed === 1,
    price: row.price,
    listedAt: row.listed_at,
  }));
}

/** Lists a product on an e-shop, changes its price there, or takes it off. Returns what changed, for the audit log. */
export function setListing(db: Db, clock: Clock, actor: Actor, productId: number, eshopId: number, input: EshopListingInput): { listed: boolean; price: number | null; was: { listed: boolean; price: number | null } } {
  if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId)) throw notFound('That product');
  const eshop = db.prepare('SELECT active FROM eshops WHERE id = ?').get(eshopId) as { active: number } | undefined;
  if (!eshop) throw notFound('That e-shop');
  if (input.listed && eshop.active !== 1) throw conflict('That e-shop is switched off.');
  return db.transaction(() => {
    const now = isoUtc(clock.now());
    const before = db.prepare('SELECT listed, price, listed_at FROM eshop_listings WHERE eshop_id = ? AND product_id = ?').get(eshopId, productId) as
      | { listed: number; price: number | null; listed_at: string | null }
      | undefined;
    const was = { listed: before?.listed === 1, price: before?.price ?? null };
    const listedAt = input.listed ? (was.listed ? (before?.listed_at ?? now) : now) : (before?.listed_at ?? null);
    db.prepare(
      `INSERT INTO eshop_listings (eshop_id, product_id, listed, price, listed_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (eshop_id, product_id) DO UPDATE SET listed = excluded.listed, price = excluded.price, listed_at = excluded.listed_at,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).run(eshopId, productId, input.listed ? 1 : 0, input.price, listedAt, now, actor.userId);
    if (input.price !== was.price) {
      // NULL selling_price on an e-shop's row: back to the store price.
      db.prepare(
        `INSERT INTO price_changes (product_id, eshop_id, selling_price, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(productId, eshopId, input.price, ...made(clock, actor));
    }
    return { listed: input.listed, price: input.price, was };
  })();
}

/**
 * The goods listed on an e-shop, with what the store has of each, its value at the e-shop's price, and how it sells
 * there and elsewhere in the month (YYYY-MM; the current month when left out).
 */
export function eshopListings(db: Db, clock: Clock, eshopId: number, month?: string): EshopListings {
  const eshop = db.prepare('SELECT id, name FROM eshops WHERE id = ?').get(eshopId) as { id: number; name: string } | undefined;
  if (!eshop) throw notFound('That e-shop');
  const shown = month ?? localDate(clock.now()).slice(0, 7);
  const from = `${shown}-01`;
  const to = `${shown}-31`;
  const sold = (where: string) => `ifnull((SELECT sum(sl.quantity) FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id JOIN variants v ON v.id = sl.variant_id
      WHERE v.product_id = p.id AND s.status = 'completed' AND ${where}), 0)`;
  const rows = db
    .prepare(
      `SELECT p.id, p.code, p.title, p.selling_price, l.price, l.listed_at,
         CASE WHEN cp.id IS NULL THEN c.name ELSE cp.name || ' > ' || c.name END AS category_name,
         (SELECT ph.thumb FROM product_photos ph WHERE ph.product_id = p.id ORDER BY ph.sort_order, ph.id LIMIT 1) AS thumb,
         (SELECT ifnull(sum(st.quantity), 0) FROM variants v JOIN stock_levels st ON st.variant_id = v.id JOIN locations lo ON lo.id = st.location_id
           WHERE v.product_id = p.id AND lo.kind = 'store') AS on_hand,
         ${sold('s.eshop_id = @eshop AND s.sale_date BETWEEN @from AND @to')} AS sold_month,
         ifnull((SELECT sum(sl.net) FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id JOIN variants v ON v.id = sl.variant_id
           WHERE v.product_id = p.id AND s.status = 'completed' AND s.eshop_id = @eshop AND s.sale_date BETWEEN @from AND @to), 0) AS amount_month,
         ${sold('s.eshop_id = @eshop')} AS sold_total,
         ${sold('(s.eshop_id IS NULL OR s.eshop_id <> @eshop) AND s.sale_date BETWEEN @from AND @to')} AS sold_elsewhere,
         (SELECT max(s.sale_date) FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id JOIN variants v ON v.id = sl.variant_id
           WHERE v.product_id = p.id AND s.status = 'completed' AND s.eshop_id = @eshop) AS last_sold
       FROM eshop_listings l JOIN products p ON p.id = l.product_id
       LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories cp ON cp.id = c.parent_id
       WHERE l.eshop_id = @eshop AND l.listed = 1
       ORDER BY p.title COLLATE NOCASE, p.id`,
    )
    .all({ eshop: eshopId, from, to }) as Array<{
    id: number;
    code: string;
    title: string;
    selling_price: number;
    price: number | null;
    listed_at: string | null;
    category_name: string | null;
    thumb: string | null;
    on_hand: number;
    sold_month: number;
    amount_month: number;
    sold_total: number;
    sold_elsewhere: number;
    last_sold: string | null;
  }>;
  const list = rows.map((row) => {
    const onHand = Math.max(0, row.on_hand);
    return {
      productId: row.id,
      code: row.code,
      title: row.title,
      photo: imageUrl(row.thumb),
      categoryName: row.category_name,
      storePrice: row.selling_price,
      price: row.price,
      onHand,
      value: onHand * (row.price ?? row.selling_price),
      soldThisMonth: row.sold_month,
      amountThisMonth: row.amount_month,
      soldTotal: row.sold_total,
      soldElsewhereThisMonth: row.sold_elsewhere,
      lastSold: row.last_sold,
      listedAt: row.listed_at,
    };
  });
  return {
    eshopId: eshop.id,
    eshopName: eshop.name,
    month: shown,
    rows: list,
    totals: {
      products: list.length,
      onHand: list.reduce((sum, row) => sum + row.onHand, 0),
      value: list.reduce((sum, row) => sum + row.value, 0),
      soldThisMonth: list.reduce((sum, row) => sum + row.soldThisMonth, 0),
      amountThisMonth: list.reduce((sum, row) => sum + row.amountThisMonth, 0),
    },
  };
}
