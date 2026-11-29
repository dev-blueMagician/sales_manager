/** The Admin's live dashboard (section 11), and the size advisor on the sale screen (FR-K4). */
import type { Dashboard, SizeAdvice } from '@sm/shared';
import { localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { payablesDue } from './buying';
import { consignorBalances } from './consignment';
import { courierBalances } from './deliveries';
import { eshopBalances } from './eshopAccounts';
import { listCurrencies } from './money';
import { addDays } from './records';
import { lastMonthToDate, profitTotals } from './reports';
import { getSalesSettings } from './settings';
import { locationId } from './stock';

/** Net sales over a range: goods sold less goods brought back. */
function netSales(db: Db, from: string, to: string): { count: number; net: number } {
  const sold = db.prepare("SELECT count(*) AS count, ifnull(sum(goods_total), 0) AS goods FROM sales WHERE status = 'completed' AND sale_date BETWEEN ? AND ?").get(from, to) as {
    count: number;
    goods: number;
  };
  const back = (db.prepare('SELECT ifnull(sum(l.refund), 0) AS n FROM return_lines l JOIN customer_returns r ON r.id = l.return_id WHERE r.return_date BETWEEN ? AND ?').get(from, to) as { n: number }).n;
  return { count: sold.count, net: sold.goods - back };
}

export function dashboard(db: Db, clock: Clock): Omit<Dashboard, 'backups'> {
  const today = localDate(clock.now());
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonth = lastMonthToDate(today);
  const daysFrom = addDays(today, -29);
  const byDay = new Map(
    (
      db
        .prepare(
          `SELECT d, sum(v) AS net FROM (
             SELECT sale_date AS d, goods_total AS v FROM sales WHERE status = 'completed' AND sale_date BETWEEN ? AND ?
             UNION ALL SELECT r.return_date, -l.refund FROM return_lines l JOIN customer_returns r ON r.id = l.return_id WHERE r.return_date BETWEEN ? AND ?
           ) GROUP BY d`,
        )
        .all(daysFrom, today, daysFrom, today) as Array<{ d: string; net: number }>
    ).map((row) => [row.d, row.net]),
  );
  const lastDays: Dashboard['lastDays'] = [];
  for (let date = daysFrom; date <= today; date = addDays(date, 1)) lastDays.push({ date, net: byDay.get(date) ?? 0 });

  const store = locationId(db, 'store');
  const lowStock = (
    db
      .prepare(
        `SELECT count(*) AS n FROM variants v JOIN products p ON p.id = v.product_id LEFT JOIN stock_levels sl ON sl.variant_id = v.id AND sl.location_id = ?
         WHERE v.active = 1 AND p.active = 1 AND v.reorder_level IS NOT NULL AND ifnull(sl.quantity, 0) <= v.reorder_level`,
      )
      .get(store) as { n: number }
  ).n;
  const deliveries = db.prepare("SELECT ifnull(sum(status = 'waiting'), 0) AS waiting, ifnull(sum(status = 'out'), 0) AS out FROM deliveries").get() as { waiting: number; out: number };
  const due = payablesDue(db, today);
  const slowDays = getSalesSettings(db).consignmentAgeDays;
  const slowMovers = db
    .prepare(
      `SELECT * FROM (
         SELECT p.id AS productId, p.title, (SELECT ifnull(sum(sv.quantity), 0) FROM stock_values sv JOIN variants x ON x.id = sv.variant_id WHERE x.product_id = p.id) AS onHand,
           (SELECT max(s.sale_date) FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN variants x ON x.id = l.variant_id WHERE x.product_id = p.id AND s.status = 'completed') AS lastSold,
           (SELECT max(m.business_date) FROM stock_movements m JOIN variants x ON x.id = m.variant_id WHERE x.product_id = p.id AND m.quantity > 0) AS lastIn
         FROM products p WHERE p.active = 1)
       WHERE onHand > 0 AND ifnull(lastSold, lastIn) <= ? ORDER BY ifnull(lastSold, lastIn) LIMIT 5`,
    )
    .all(addDays(today, -slowDays)) as Array<{ productId: number; title: string; onHand: number; lastSold: string | null }>;
  return {
    today,
    salesToday: netSales(db, today, today),
    month: { net: netSales(db, monthStart, today).net, lastMonth: netSales(db, lastMonth.from, lastMonth.to).net, profit: profitTotals(db, { from: monthStart, to: today }).netProfit ?? 0 },
    paymentMix: db
      .prepare(
        `SELECT ifnull(m.name, 'reports.cod') AS method, sum(p.home_amount) AS amount FROM sale_payments p LEFT JOIN payment_methods m ON m.id = p.method_id
         WHERE p.business_date BETWEEN ? AND ? AND p.kind <> 'exchange' GROUP BY m.id HAVING sum(p.home_amount) <> 0 ORDER BY sum(p.home_amount) DESC`,
      )
      .all(monthStart, today) as Dashboard['paymentMix'],
    lastDays,
    approvalsPending: (db.prepare("SELECT count(*) AS n FROM approvals WHERE status = 'pending'").get() as { n: number }).n,
    lowStock,
    deliveries,
    courierCash: courierBalances(db).reduce((sum, courier) => sum + courier.held, 0),
    eshopsOwed: eshopBalances(db)
      .filter((row) => row.owed > 0)
      .map((row) => ({ eshopId: row.eshopId, name: row.eshopName, owed: row.owed, oldestOpenDate: row.oldestOpenDate })),
    consignorsOwed: consignorBalances(db)
      .filter((row) => row.owed > 0)
      .map((row) => ({ consignorId: row.consignorId, name: row.consignorName, owed: row.owed })),
    payablesDue: { count: due.length, overdue: due.filter((row) => row.dueDate < today).length },
    // A rate more than a day old is worth a look (FR-C5).
    oldRates: listCurrencies(db, today)
      .filter((currency) => currency.active && !currency.isHome && (currency.rateDate === null || currency.rateDate < addDays(today, -1)))
      .map((currency) => ({ code: currency.code, rateDate: currency.rateDate })),
    slowMovers,
  };
}

/**
 * The size advisor (FR-K4): the sizes people of a similar height and weight bought and kept, in the item's category
 * and brand, or its category if that brand has too few. It needs nothing typed beyond the height and weight.
 */
export function sizeAdvice(db: Db, input: { variantId: number; heightCm: number; weightKg: number }): SizeAdvice {
  const product = db.prepare('SELECT p.category_id, p.brand_id FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?').get(input.variantId) as
    | { category_id: number | null; brand_id: number | null }
    | undefined;
  if (!product || product.category_id === null) return { sizes: [], people: 0, within: 0, basis: 'none' };
  const lookup = (brand: boolean, within: number) => {
    const rows = db
      .prepare(
        `SELECT l.size_name AS size, sum(l.quantity - ifnull((SELECT sum(rl.quantity) FROM return_lines rl WHERE rl.sale_line_id = l.id), 0)) AS kept, count(DISTINCT l.sale_id) AS people
         FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
         WHERE s.status = 'completed' AND l.size_name IS NOT NULL AND p.category_id = @category ${brand ? 'AND p.brand_id = @brand' : ''}
           AND abs(ifnull(l.for_height_cm, s.height_cm) - @height) <= @within AND abs(ifnull(l.for_weight_kg, s.weight_kg) - @weight) <= @within
         GROUP BY l.size_name HAVING kept > 0 ORDER BY kept DESC LIMIT 4`,
      )
      .all({ category: product.category_id, brand: product.brand_id, height: input.heightCm, weight: input.weightKg, within }) as Array<{ size: string; kept: number; people: number }>;
    return { sizes: rows.map((row) => ({ sizeName: row.size, count: row.kept })), people: rows.reduce((sum, row) => sum + row.people, 0) };
  };
  const tries: Array<[boolean, number]> = product.brand_id !== null ? [[true, 5], [false, 5], [true, 8], [false, 8]] : [[false, 5], [false, 8]];
  let best: SizeAdvice = { sizes: [], people: 0, within: 0, basis: 'none' };
  for (const [brand, within] of tries) {
    const found = lookup(brand, within);
    if (found.people > best.people) best = { ...found, within, basis: brand ? 'category_brand' : 'category' };
    if (found.people >= 3) return { ...found, within, basis: brand ? 'category_brand' : 'category' };
  }
  return best;
}
