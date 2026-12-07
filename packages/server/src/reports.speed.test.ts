/**
 * NFR-5: reports over three years of data open within 3 seconds. Three years of a busy store's trading are written
 * straight into the database (the API would take far longer to build it), one sale in ten an e-shop order, then every
 * report is asked for over the whole three years. The e-shop goods page is timed too.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPORT_KEYS } from '@sm/shared';
import { createTestApp, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
let eshop: number;
const FROM = '2023-12-01';
const TO = '2026-11-27';
const SALES_PER_DAY = 30;

/** A small, repeatable random number generator, so the data is the same on every run. */
function random(seed: number) {
  let state = seed;
  return (max: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % max;
  };
}

beforeAll(async () => {
  t = createTestApp();
  main = await setUpStore(t);
  const db = t.db;
  const pick = random(7);
  const now = '2026-11-27T09:00:00.000Z';
  const cashAccount = (db.prepare("SELECT id FROM money_accounts WHERE kind = 'cash'").get() as { id: number }).id;
  const cashMethod = (db.prepare("SELECT id FROM payment_methods WHERE type = 'cash'").get() as { id: number }).id;
  const store = (db.prepare("SELECT id FROM locations WHERE kind = 'store'").get() as { id: number }).id;
  const expenseCategory = (db.prepare('SELECT id FROM expense_categories LIMIT 1').get() as { id: number }).id;
  db.transaction(() => {
    const categories: number[] = [];
    for (let i = 0; i < 20; i += 1) categories.push(Number(db.prepare('INSERT INTO categories (name, created_at) VALUES (?, ?)').run(`Category ${i}`, now).lastInsertRowid));
    const brands: number[] = [];
    for (let i = 0; i < 10; i += 1) brands.push(Number(db.prepare('INSERT INTO brands (name, created_at) VALUES (?, ?)').run(`Brand ${i}`, now).lastInsertRowid));
    eshop = Number(
      db.prepare("INSERT INTO eshops (name, currency_code, settlement_period, commission_kind, commission_value, created_at) VALUES ('ShopMN', 'USD', 'monthly', 'percent', 1000, ?)").run(now).lastInsertRowid,
    );
    const sizes = db.prepare("SELECT s.id, s.name FROM sizes s JOIN size_scales c ON c.id = s.scale_id WHERE c.name = 'Letters'").all() as Array<{ id: number; name: string }>;
    const variants: Array<{ id: number; price: number; title: string; sku: string; size: string; listed: boolean }> = [];
    const insertProduct = db.prepare('INSERT INTO products (code, title, category_id, brand_id, cost_price, selling_price, season, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const insertVariant = db.prepare('INSERT INTO variants (product_id, size_id, sku, created_at) VALUES (?, ?, ?, ?)');
    const insertMovement = db.prepare(
      'INSERT INTO stock_movements (variant_id, location_id, quantity, value, kind, doc_type, doc_id, business_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (let p = 0; p < 300; p += 1) {
      const price = (20 + pick(200)) * 100;
      const product = Number(insertProduct.run(`P${p}`, `Product ${p}`, categories[p % 20], brands[p % 10], Math.round(price * 0.4), price, `SS${23 + (p % 4)}`, now).lastInsertRowid);
      for (const size of sizes.slice(0, 4)) {
        const sku = `P${p}-${size.name}`;
        const id = Number(insertVariant.run(product, size.id, sku, now).lastInsertRowid);
        variants.push({ id, price, title: `Product ${p}`, sku, size: size.name, listed: p < 100 });
        insertMovement.run(id, store, 400, 400 * Math.round(price * 0.4), 'opening', 'adjustment', 1, FROM, now);
      }
      if (p < 100) {
        db.prepare('INSERT INTO eshop_listings (eshop_id, product_id, listed, price, listed_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)').run(eshop, product, p % 2 ? price + 500 : null, now, now);
      }
    }
    for (let c = 0; c < 500; c += 1) db.prepare('INSERT INTO customers (name, phone, phone_digits, created_at) VALUES (?, ?, ?, ?)').run(`Customer ${c}`, `99${c}`, `99${c}`, now);

    const insertSale = db.prepare(
      `INSERT INTO sales (number, sale_date, channel, eshop_id, eshop_commission, customer_id, height_cm, weight_kg, list_total, goods_total, discount_total, total, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    );
    const insertLine = db.prepare(
      `INSERT INTO sale_lines (sale_id, variant_id, title, sku, size_name, quantity, list_price, unit_price, line_discount, sale_discount, net, cost, commission)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
    );
    const insertPayment = db.prepare(
      `INSERT INTO sale_payments (sale_id, kind, method_id, account_id, currency_code, amount, rate, home_amount, business_date, created_at)
       VALUES (?, 'payment', ?, ?, 'USD', ?, 10000000000, ?, ?, ?)`,
    );
    const insertEntry = db.prepare('INSERT INTO account_entries (account_id, amount, kind, doc_type, doc_id, business_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const insertReturn = db.prepare('INSERT INTO customer_returns (number, sale_id, return_date, reason_id, credit, created_at) VALUES (?, ?, ?, 1, ?, ?)');
    const insertReturnLine = db.prepare('INSERT INTO return_lines (return_id, sale_line_id, variant_id, quantity, condition, refund, cost, commission) VALUES (?, ?, ?, 1, ?, ?, ?, ?)');
    const insertOwed = db.prepare(
      'INSERT INTO eshop_commission_entries (eshop_id, kind, amount, sale_id, return_id, payment_id, business_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const insertEshopPayment = db.prepare(
      `INSERT INTO eshop_payments (number, eshop_id, payment_date, account_id, currency_code, amount, rate, home_amount, created_at)
       VALUES (?, ?, ?, ?, 'USD', ?, 10000000000, ?, ?)`,
    );
    let owedNow = 0;
    let paymentNo = 0;
    const insertExpense = db.prepare(
      `INSERT INTO expenses (number, expense_date, category_id, description, account_id, currency_code, amount, rate, home_amount, created_at)
       VALUES (?, ?, ?, 'Generated', ?, 'USD', ?, 10000000000, ?, ?)`,
    );
    let saleNo = 0;
    let returnNo = 0;
    let expenseNo = 0;
    for (let day = new Date(`${FROM}T00:00:00Z`); day <= new Date(`${TO}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) {
      const date = day.toISOString().slice(0, 10);
      for (let s = 0; s < SALES_PER_DAY; s += 1) {
        // One sale in ten is an e-shop order of listed goods, with ShopMN's 10% commission owed.
        const online = pick(10) === 0;
        const from = online ? variants.filter((variant) => variant.listed) : variants;
        const lines = Array.from({ length: 1 + pick(3) }, () => from[pick(from.length)]!);
        const goods = lines.reduce((sum, line) => sum + line.price, 0);
        const commission = online ? lines.reduce((sum, line) => sum + Math.round(line.price / 10), 0) : 0;
        saleNo += 1;
        const sale = Number(
          insertSale.run(`S-${saleNo}`, date, online ? 'eshop' : 'store', online ? eshop : null, commission, pick(3) === 0 ? 1 + pick(500) : null, 150 + pick(40), 45 + pick(40), goods, goods, 0, goods, now)
            .lastInsertRowid,
        );
        if (online) {
          insertOwed.run(eshop, 'order', commission, sale, null, null, date, now);
          owedNow += commission;
        }
        for (const line of lines) {
          const cost = Math.round(line.price * 0.4);
          const lineCommission = online ? Math.round(line.price / 10) : 0;
          const lineId = Number(insertLine.run(sale, line.id, line.title, line.sku, line.size, 1, line.price, line.price, line.price, cost, lineCommission).lastInsertRowid);
          insertMovement.run(line.id, store, -1, -cost, 'sale', 'sale', sale, date, now);
          if (pick(50) === 0) {
            returnNo += 1;
            const back = Number(insertReturn.run(`R-${returnNo}`, sale, date, line.price, now).lastInsertRowid);
            insertReturnLine.run(back, lineId, line.id, 'resell', line.price, cost, lineCommission);
            if (online) {
              insertOwed.run(eshop, 'return', -lineCommission, sale, back, null, date, now);
              owedNow -= lineCommission;
            }
            insertMovement.run(line.id, store, 1, cost, 'customer_return', 'return', back, date, now);
          }
        }
        insertPayment.run(sale, cashMethod, cashAccount, goods, goods, date, now);
        insertEntry.run(cashAccount, goods, 'sale_payment', 'sale', sale, date, now);
      }
      // ShopMN is paid what it is owed on the 10th of each month.
      if (date.endsWith('-10') && owedNow > 0) {
        paymentNo += 1;
        const id = Number(insertEshopPayment.run(`EP-${paymentNo}`, eshop, date, cashAccount, owedNow, owedNow, now).lastInsertRowid);
        insertOwed.run(eshop, 'payment', -owedNow, null, null, id, date, now);
        insertEntry.run(cashAccount, -owedNow, 'eshop_payment', 'eshop_payment', id, date, now);
        owedNow = 0;
      }
      for (let e = 0; e < 2; e += 1) {
        expenseNo += 1;
        const amount = (5 + pick(100)) * 100;
        const id = Number(insertExpense.run(`EX-${expenseNo}`, date, expenseCategory, cashAccount, amount, amount, now).lastInsertRowid);
        insertEntry.run(cashAccount, -amount, 'expense', 'expense', id, date, now);
      }
    }
  })();
  db.exec('ANALYZE');
}, 180_000);
afterAll(() => t.close());

describe('reports over three years of data (NFR-5)', () => {
  it('has three years of trading to report on', () => {
    const counts = t.db.prepare("SELECT (SELECT count(*) FROM sales) AS sales, (SELECT count(*) FROM sale_lines) AS lines, (SELECT count(*) FROM stock_movements) AS movements").get() as {
      sales: number;
      lines: number;
      movements: number;
    };
    expect(counts.sales).toBeGreaterThan(30_000);
    expect((t.db.prepare("SELECT count(*) AS n FROM sales WHERE channel = 'eshop'").get() as { n: number }).n).toBeGreaterThan(2_500);
    expect(counts.lines).toBeGreaterThan(60_000);
  });

  for (const key of REPORT_KEYS) {
    it(`opens the ${key} report within 3 seconds`, async () => {
      for (const group of ['month', 'day'] as const) {
        const started = performance.now();
        const response = await main.get(`/api/reports/${key}?from=${FROM}&to=${TO}&group=${group}&compare=previous`).expect(200);
        const took = performance.now() - started;
        expect(response.body.report).toBe(key);
        expect(took, `${key} by ${group}: ${Math.round(took)} ms`).toBeLessThan(3_000);
      }
    }, 30_000);
  }

  it('opens the dashboard within 3 seconds', async () => {
    const started = performance.now();
    await main.get('/api/dashboard').expect(200);
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it('opens the e-shop goods page within 3 seconds', async () => {
    const started = performance.now();
    const response = await main.get(`/api/eshops/${eshop}/listings?month=2026-11`).expect(200);
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(response.body.rows).toHaveLength(100);
  });
});
