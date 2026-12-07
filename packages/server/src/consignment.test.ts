/**
 * Phase 5 through the API: consignment in (receipts, sales, payouts, returns before and after a payout, giving goods
 * back, damaged goods, statements, ageing) and e-shops (orders paid to the store, with the commission we owe; returns,
 * exchanges, failed deliveries, payments to e-shops and statements; goods listed on e-shops at their own prices). The
 * worked examples are the ones in REQUIREMENTS.md, FR-N1 and FR-E4.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AgeingRow,
  ConsignmentReceiptDetail,
  ConsignorAccount,
  ConsignorBalance,
  ConsignorPayoutSummary,
  ConsignorStatement,
  DamageReport,
  EshopAccount,
  EshopBalance,
  EshopListings,
  EshopStatement,
  Location,
  MoneyAccountSummary,
  PaymentMethodSummary,
  PriceChange,
  ProductDetail,
  ProductListing,
  SaleDetail,
  VariantHit,
} from '@sm/shared';
import { createTestApp, setUpClerk, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
const get = async <T>(browser: Browser, url: string) => (await browser.get(url).expect(200)).body as T;
const DAY = 24 * 60 * 60 * 1000;

let ids: {
  saran: number;
  silk: ProductDetail;
  coat: ProductDetail;
  scarf: ProductDetail;
  cash: number;
  cashUsd: number;
  bank: number;
  store: number;
  damaged: number;
};

const variant = (product: ProductDetail) => product.variants[0]!.id;
const cash = (amount: number) => ({ methodId: ids.cash, currencyCode: 'USD', amount });
const balance = async (accountId: number) => (await get<MoneyAccountSummary[]>(main, '/api/money-accounts')).find((a) => a.id === accountId)!.balance;
const account = (id = ids.saran) => get<ConsignorAccount>(main, `/api/consignors/${id}/account`);
/** The next day: the Admin signs in again after the night. */
async function nextDay() {
  t.clock.advance(DAY);
  await main.post('/api/auth/sign-in', { username: 'admin', password: 'admin-pass-123' }).expect(200);
}

async function product(body: Record<string, unknown>): Promise<ProductDetail> {
  const created = await main.post('/api/products', body).expect(201);
  return get<ProductDetail>(main, `/api/products/${created.body.id}`);
}

async function sell(body: Record<string, unknown>, browser = main): Promise<SaleDetail> {
  const response = await browser.post('/api/sales', { heightCm: 165, weightKg: 55, ...body }).expect(201);
  return get<SaleDetail>(main, `/api/sales/${response.body.id}`);
}

beforeEach(async () => {
  t = createTestApp();
  main = await setUpStore(t);
  await main.put('/api/settings/store', { storeName: 'Test store', idleLockMinutes: 60 }).expect(200);
  const saran = await main.post('/api/suppliers', { name: 'Saran', currencyCode: 'USD', sellsToUs: false, consignsToUs: true, payoutRule: { kind: 'consignor_percent', value: 6_000 } }).expect(201);
  const methods = await get<PaymentMethodSummary[]>(main, '/api/payment-methods');
  const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
  const locations = await get<Location[]>(main, '/api/locations');
  ids = {
    saran: saran.body.id,
    silk: await product({ title: 'Silk dress', sellingPrice: 100_000, ownerSupplierId: saran.body.id }),
    coat: await product({ title: 'Wool coat', sellingPrice: 100_000, ownerSupplierId: saran.body.id }),
    scarf: await product({ title: 'Scarf', sellingPrice: 2_500, costPrice: 1_000 }),
    cash: methods.find((m) => m.type === 'cash')!.id,
    cashUsd: accounts.find((a) => a.name === 'Cash USD')!.id,
    bank: accounts.find((a) => a.name === 'Bank account')!.id,
    store: locations.find((l) => l.kind === 'store')!.id,
    damaged: locations.find((l) => l.kind === 'damaged')!.id,
  };
  await main.post('/api/stock/adjustments', { date: '2026-11-27', locationId: ids.store, lines: [{ variantId: variant(ids.scarf), quantity: 10, unitCost: 1_000 }] }).expect(201);
});
afterEach(() => {
  checkInvariants();
  t.close();
});

/**
 * Stock equals the ledger; each sale's money adds up, e-shop orders too (the customer pays us), and each e-shop order
 * owes its e-shop its commission and fee; each standing payout paid exactly the entries it names, each entry paid at
 * most once.
 */
function checkInvariants() {
  expect(t.db.prepare('SELECT variant_id, location_id, sum(quantity) AS q FROM stock_movements GROUP BY 1, 2 HAVING q <> 0 ORDER BY 1, 2').all()).toEqual(
    t.db.prepare('SELECT variant_id, location_id, quantity AS q FROM stock_levels WHERE quantity <> 0 ORDER BY 1, 2').all(),
  );
  const sales = t.db
    .prepare(
      `SELECT s.number, s.channel, s.total, s.cod_amount, s.eshop_commission, s.eshop_order_fee,
         (SELECT ifnull(sum(home_amount), 0) FROM sale_payments p WHERE p.sale_id = s.id AND p.kind IN ('payment', 'change', 'exchange')) AS paid,
         (SELECT sum(amount) FROM eshop_commission_entries e WHERE e.sale_id = s.id AND e.kind = 'order') AS owed
       FROM sales s WHERE s.status = 'completed'`,
    )
    .all() as Array<{ number: string; channel: string; total: number; cod_amount: number; eshop_commission: number; eshop_order_fee: number; paid: number; owed: number | null }>;
  for (const sale of sales) {
    expect(sale.paid + sale.cod_amount).toBe(sale.total);
    if (sale.channel === 'eshop') expect(sale.owed ?? 0).toBe(sale.eshop_commission + sale.eshop_order_fee);
  }
  // Nothing is written to the ledgers from before e-shops became introducers.
  expect(t.db.prepare('SELECT count(*) AS n FROM eshop_entries').get()).toEqual({ n: 0 });
  const payouts = t.db
    .prepare(
      `SELECT p.number, p.amount, (SELECT sum(e.amount) FROM consignor_payout_lines l JOIN consignor_entries e ON e.id = l.entry_id WHERE l.payout_id = p.id) AS lines
       FROM consignor_payouts p WHERE p.reversed_at IS NULL`,
    )
    .all() as Array<{ number: string; amount: number; lines: number }>;
  for (const payout of payouts) expect(payout.lines).toBe(payout.amount);
  expect(
    t.db
      .prepare(
        `SELECT l.entry_id FROM consignor_payout_lines l JOIN consignor_payouts p ON p.id = l.payout_id WHERE p.reversed_at IS NULL GROUP BY l.entry_id HAVING count(*) > 1`,
      )
      .all(),
  ).toEqual([]);
}

/** Receives Saran's goods: silk dresses at 70% to her, wool coats at a fixed 700.00 with a minimum price of 800.00. */
async function receive(dresses = 3, coats = 2, date = '2026-11-27', endDate: string | null = null) {
  const created = await main
    .post('/api/consignment-receipts', {
      consignorId: ids.saran,
      date,
      endDate,
      lines: [
        { variantId: variant(ids.silk), quantity: dresses, rule: { kind: 'consignor_percent', value: 7_000 } },
        { variantId: variant(ids.coat), quantity: coats, rule: { kind: 'consignor_fixed', value: 70_000 }, minPrice: 80_000 },
      ].filter((line) => line.quantity > 0),
    })
    .expect(201);
  return get<ConsignmentReceiptDetail>(main, `/api/consignment-receipts/${created.body.id}`);
}

describe('consignment receipts (FR-N1)', () => {
  it('brings the goods in at no value and sets each product’s terms', async () => {
    const receipt = await receive();
    expect(receipt).toMatchObject({ number: 'CI-2026-000001', consignorName: 'Saran', items: 5, reversed: false, reverseBlock: null });
    expect(receipt.lines.map((line) => [line.title, line.quantity, line.price, line.minPrice, line.rule])).toEqual([
      ['Silk dress', 3, 100_000, null, { kind: 'consignor_percent', value: 7_000 }],
      ['Wool coat', 2, 100_000, 80_000, { kind: 'consignor_fixed', value: 70_000 }],
    ]);
    expect((await get<ProductDetail>(main, `/api/products/${ids.coat.id}`)).consignment).toEqual({ rule: { kind: 'consignor_fixed', value: 70_000 }, minPrice: 80_000 });
    const value = t.db.prepare('SELECT sum(value) AS v FROM stock_movements WHERE doc_type = ?').get('consignment_receipt') as { v: number };
    expect(value.v).toBe(0);
    // The sale screen sees the consignor and the minimum price; only the Admin sees what the consignor gets.
    const [hit] = await get<VariantHit[]>(main, `/api/variants/search?q=${encodeURIComponent(ids.coat.variants[0]!.sku)}`);
    expect(hit).toMatchObject({ onHand: 2, consigned: true, consignorName: 'Saran', minPrice: 80_000, payoutRule: { kind: 'consignor_fixed', value: 70_000 } });
    const clerk = await setUpClerk(t, main);
    const [seen] = await get<VariantHit[]>(clerk, `/api/variants/search?q=${encodeURIComponent(ids.coat.variants[0]!.sku)}`);
    expect(seen).toMatchObject({ consignorName: 'Saran', minPrice: 80_000 });
    expect(seen).not.toHaveProperty('payoutRule');
    await clerk.get('/api/consignment-receipts').expect(403);
    await clerk.get('/api/consignor-balances').expect(403);
    await clerk.get('/api/eshop-balances').expect(403);
  });

  it('refuses our own goods, and is reversed only while none of its goods have left', async () => {
    await main.post('/api/consignment-receipts', { consignorId: ids.saran, date: '2026-11-27', lines: [{ variantId: variant(ids.scarf), quantity: 1, rule: { kind: 'consignor_percent', value: 5_000 } }] }).expect(400);
    const first = await receive(1, 0);
    await sell({ lines: [{ variantId: variant(ids.silk), quantity: 1 }], payments: [cash(100_000)] });
    expect((await get<ConsignmentReceiptDetail>(main, `/api/consignment-receipts/${first.id}`)).reverseBlock).toMatch(/left stock/);
    await main.post(`/api/consignment-receipts/${first.id}/reverse`, { reason: 'Typed twice' }).expect(409);
    const second = await receive(0, 2);
    await main.post(`/api/consignment-receipts/${second.id}/reverse`, { reason: 'Typed twice' }).expect(200);
    expect((await get<ProductDetail>(main, `/api/products/${ids.coat.id}`)).variants[0]!.onHand).toBe(0);
  });
});

describe('selling consigned goods (FR-N2)', () => {
  it('owes the consignor 70% of the price after every discount: the worked example', async () => {
    await receive();
    // A silk dress and our own scarf, with 10% off the whole sale: the dress costs the customer 900.00.
    const sold = await sell({ lines: [{ variantId: variant(ids.silk), quantity: 1 }, { variantId: variant(ids.scarf), quantity: 1 }], saleDiscount: { kind: 'percent', value: 1_000 }, payments: [cash(92_250)] });
    expect(sold.lines.map((line) => [line.title, line.net, line.payout, line.cost, line.consignorName])).toEqual([
      ['Silk dress', 90_000, 63_000, 63_000, 'Saran'],
      ['Scarf', 2_250, 0, 1_000, null],
    ]);
    const owed = await account();
    expect(owed.balance).toMatchObject({ owed: 63_000, inStock: 4 });
    expect(owed.unpaid.map((entry) => [entry.kind, entry.amount, entry.docNumber, entry.title, entry.price])).toEqual([['sale', 63_000, sold.number, 'Silk dress', 90_000]]);
  });

  it('pays the fixed rule whatever the price, and a clerk needs the Admin below the minimum or at a loss', async () => {
    await receive();
    // The Admin sells a coat for 900.00: the consignor still gets 700.00, and we keep 200.00.
    const byAdmin = await sell({ lines: [{ variantId: variant(ids.coat), quantity: 1, discount: { kind: 'amount', value: 10_000 } }], payments: [cash(90_000)] });
    expect(byAdmin.lines[0]).toMatchObject({ net: 90_000, payout: 70_000 });
    // The Admin may sell below the minimum; a clerk needs the Admin, even within their discount limit.
    await main.put('/api/settings/sales', { discountLimitBasisPoints: 5_000, returnPeriodDays: 14, cashDifferenceLimit: 1_000, receiptPaper: '80mm' }).expect(200);
    await main.post('/api/me/pin', { currentPassword: 'admin-pass-123', pin: '2468' }).expect(200);
    const clerk = await setUpClerk(t, main);
    const below = { heightCm: 170, weightKg: 70, lines: [{ variantId: variant(ids.coat), quantity: 1, discount: { kind: 'amount', value: 25_000 } }], payments: [cash(75_000)] };
    const refused = await clerk.post('/api/sales', below).expect(403);
    expect(refused.body.error).toMatchObject({ code: 'APPROVAL_REQUIRED', details: { kind: 'discount', value: 2_500 } });
    expect(refused.body.error.message).toBe(`${ids.coat.variants[0]!.sku} would sell below the consignor's minimum price.`);
    const approval = await clerk.post('/api/approvals/pin', { kind: 'discount', value: 2_500, summary: refused.body.error.message, pin: '2468' }).expect(201);
    const sold = await sell({ ...below, approvalIds: [approval.body.id] }, clerk);
    expect(sold.lines[0]).toMatchObject({ net: 75_000, payout: 70_000 });

    // With no minimum, agreed again on the product, selling for less than the fixed payout would leave the store less
    // than nothing.
    await receive(0, 1);
    await main.put(`/api/products/${ids.coat.id}/consignment-terms`, { rule: { kind: 'consignor_fixed', value: 70_000 }, minPrice: null }).expect(200);
    expect((await get<ProductDetail>(main, `/api/products/${ids.coat.id}`)).consignment).toEqual({ rule: { kind: 'consignor_fixed', value: 70_000 }, minPrice: null });
    const atLoss = await clerk.post('/api/sales', { ...below, lines: [{ variantId: variant(ids.coat), quantity: 1, discount: { kind: 'amount', value: 35_000 } }], payments: [cash(65_000)] }).expect(403);
    expect(atLoss.body.error.message).toBe(`${ids.coat.variants[0]!.sku} would sell for less than the consignor gets.`);
    // Our own product has no consignment terms to change.
    await main.put(`/api/products/${ids.scarf.id}/consignment-terms`, { rule: { kind: 'consignor_fixed', value: 1_000 }, minPrice: null }).expect(409);
    expect((await account()).balance.owed).toBe(70_000 + 70_000);
  });

  it('refuses a consigned item whose payout was never set', async () => {
    const other = await main.post('/api/suppliers', { name: 'Tsetseg', currencyCode: 'USD', sellsToUs: false, consignsToUs: true }).expect(201);
    const bag = await product({ title: 'Bag', sellingPrice: 30_000, ownerSupplierId: other.body.id });
    await main.post('/api/stock/adjustments', { date: '2026-11-27', locationId: ids.store, lines: [{ variantId: variant(bag), quantity: 1 }] }).expect(201);
    const refused = await main.post('/api/sales', { heightCm: 165, weightKg: 55, lines: [{ variantId: variant(bag), quantity: 1 }], payments: [cash(30_000)] }).expect(400);
    expect(refused.body.error.details.fields['lines.0.variantId']).toMatch(/consignor gets/);
  });
});

describe('payouts and returns (FR-N3, FR-N4)', () => {
  it('takes goods brought back after a payout off the next payout: the worked example', async () => {
    await receive();
    // Two silk dresses at 1,000.00 each: Saran is owed 700.00 for each, and paid 1,400.00.
    const first = await sell({ lines: [{ variantId: variant(ids.silk), quantity: 2 }], payments: [cash(200_000)] });
    const before = await account();
    await main.post('/api/consignor-payouts', { consignorId: ids.saran, date: '2026-11-27', accountId: ids.cashUsd, entryIds: before.unpaid.map((e) => e.id), reference: 'Cash in hand' }).expect(201);
    expect(await balance(ids.cashUsd)).toBe(200_000 - 140_000);
    expect((await account()).balance.owed).toBe(0);
    // A customer brings one back the next day: it comes off what Saran will be paid next.
    await nextDay();
    await main
      .post('/api/returns', { saleId: first.id, reasonId: 1, lines: [{ saleLineId: first.lines[0]!.id, variantId: variant(ids.silk), quantity: 1, condition: 'resell' }], refunds: [cash(100_000)] })
      .expect(201);
    const after = await account();
    expect(after.balance.owed).toBe(-70_000);
    expect(after.unpaid.map((entry) => [entry.kind, entry.amount])).toEqual([['return', -70_000]]);
    // Alone, the deduction can't be paid out.
    const nothing = await main.post('/api/consignor-payouts', { consignorId: ids.saran, date: '2026-11-28', accountId: ids.cashUsd, entryIds: [after.unpaid[0]!.id] }).expect(400);
    expect(nothing.body.error.details.fields.entryIds).toMatch(/take off more/);
    // Two more sales, a dress and a coat: 1,400.00 owed, less the 700.00 taken off, so 700.00 is paid.
    await sell({ lines: [{ variantId: variant(ids.silk), quantity: 1 }, { variantId: variant(ids.coat), quantity: 1 }], payments: [cash(200_000)] });
    const next = await account();
    const sales = next.unpaid.filter((entry) => entry.kind === 'sale');
    expect(sales.map((entry) => entry.amount)).toEqual([70_000, 70_000]);
    const second = await main.post('/api/consignor-payouts', { consignorId: ids.saran, date: '2026-11-28', accountId: ids.cashUsd, entryIds: sales.map((e) => e.id) }).expect(201);
    const payout = await get<ConsignorPayoutSummary & { lines: unknown[] }>(main, `/api/consignor-payouts/${second.body.id}`);
    expect(payout).toMatchObject({ number: 'CP-2026-000002', amount: 70_000, entries: 3 });
    expect((await account()).balance.owed).toBe(0);
    // The home account can be the bank too, but not an account in another currency.
    await main.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(201);
    const eur = (await get<MoneyAccountSummary[]>(main, '/api/money-accounts')).find((a) => a.name === 'Cash EUR')!.id;
    await sell({ lines: [{ variantId: variant(ids.coat), quantity: 1 }], payments: [cash(100_000)] });
    const coat = (await account()).unpaid.map((entry) => entry.id);
    await main.post('/api/consignor-payouts', { consignorId: ids.saran, date: '2026-11-28', accountId: eur, entryIds: coat }).expect(400);

    // The statement: what came in, what sold, what came back, what is left, and the money.
    const statement = await get<ConsignorStatement>(main, `/api/consignors/${ids.saran}/statement`);
    expect(statement.received.map((row) => [row.title, row.quantity])).toEqual([
      ['Silk dress', 3],
      ['Wool coat', 2],
    ]);
    expect(statement.sold.map((row) => [row.title, row.quantity, row.price, row.payout])).toEqual([
      ['Silk dress', 2, 200_000, 140_000],
      ['Silk dress', 1, 100_000, 70_000],
      ['Wool coat', 1, 100_000, 70_000],
      ['Wool coat', 1, 100_000, 70_000],
    ]);
    expect(statement.broughtBack.map((row) => [row.title, row.quantity, row.payout])).toEqual([['Silk dress', 1, 70_000]]);
    expect(statement.inStock.map((row) => [row.title, row.quantity])).toEqual([['Silk dress', 1]]);
    expect(statement.entries.map((entry) => [entry.kind, entry.amount, entry.balance])).toEqual([
      ['sale', 140_000, 140_000],
      ['payout', -140_000, 0],
      ['return', -70_000, -70_000],
      ['sale', 70_000, 0],
      ['sale', 70_000, 70_000],
      ['payout', -70_000, 0],
      ['sale', 70_000, 70_000],
    ]);
    expect(statement.closing).toBe(70_000);
    const fromTomorrow = await get<ConsignorStatement>(main, `/api/consignors/${ids.saran}/statement?from=2026-11-28`);
    expect(fromTomorrow.opening).toBe(0);
    expect(fromTomorrow.sold).toHaveLength(3);

    // A payout made by mistake is reversed: the money comes back, and what it paid is owed again.
    await main.post(`/api/consignor-payouts/${second.body.id}/reverse`, { reason: 'Paid the wrong person' }).expect(200);
    expect((await account()).balance.owed).toBe(140_000);
    expect((await account()).unpaid).toHaveLength(4);
    expect(await balance(ids.cashUsd)).toBe(200_000 - 140_000 - 100_000 + 200_000 + 100_000);
    const balances = await get<ConsignorBalance[]>(main, '/api/consignor-balances');
    expect(balances.find((b) => b.consignorId === ids.saran)).toMatchObject({ owed: 140_000, inStock: 1, lastPayoutDate: '2026-11-27' });
  });

  it('cancels what is owed when a sale is voided or its delivery fails', async () => {
    await receive();
    const voided = await sell({ lines: [{ variantId: variant(ids.silk), quantity: 1 }], payments: [cash(100_000)] });
    await main.post(`/api/sales/${voided.id}/void`, { reason: 'Rang up twice' }).expect(200);
    const courier = await main.post('/api/couriers', { name: 'Bold', kind: 'staff' }).expect(201);
    const delivered = await sell({ channel: 'delivery', delivery: { address: 'Street 1', phone: '9911', courierId: courier.body.id }, lines: [{ variantId: variant(ids.coat), quantity: 1 }] });
    await main.patch(`/api/deliveries/${delivered.delivery!.id}`, { status: 'failed', reason: 'Nobody home' }).expect(200);
    const owed = await account();
    expect(owed.balance.owed).toBe(0);
    expect(owed.unpaid.map((entry) => [entry.kind, entry.amount])).toEqual([
      ['sale', 70_000],
      ['void', -70_000],
      ['sale', 70_000],
      ['failed', -70_000],
    ]);
    // Paying them all pays nothing: they cancel out.
    await main.post('/api/consignor-payouts', { consignorId: ids.saran, date: '2026-11-27', accountId: ids.cashUsd, entryIds: owed.unpaid.map((e) => e.id) }).expect(400);
  });
});

describe('giving goods back, damaged goods and ageing (FR-N5, FR-N6, FR-N8)', () => {
  it('gives unsold goods back, and a mistake is reversed', async () => {
    await receive();
    const given = await main
      .post('/api/consignor-returns', { consignorId: ids.saran, date: '2026-11-27', lines: [{ variantId: variant(ids.silk), locationId: ids.store, quantity: 2 }] })
      .expect(201);
    expect((await get<ProductDetail>(main, `/api/products/${ids.silk.id}`)).variants[0]!.onHand).toBe(1);
    await main.post('/api/consignor-returns', { consignorId: ids.saran, date: '2026-11-27', lines: [{ variantId: variant(ids.silk), locationId: ids.store, quantity: 5 }] }).expect(409);
    await main.post('/api/consignor-returns', { consignorId: ids.saran, date: '2026-11-27', lines: [{ variantId: variant(ids.scarf), locationId: ids.store, quantity: 1 }] }).expect(400);
    await main.post(`/api/consignor-returns/${given.body.id}/reverse`, { reason: 'Wrong items' }).expect(200);
    expect((await get<ProductDetail>(main, `/api/products/${ids.silk.id}`)).variants[0]!.onHand).toBe(3);
    const statement = await get<ConsignorStatement>(main, `/api/consignors/${ids.saran}/statement`);
    expect(statement.givenBack).toEqual([]);
    expect((await account()).balance.owed).toBe(0);
  });

  it('gives damaged goods back or pays for them, never writes them off', async () => {
    await receive();
    const torn = await main.post('/api/damage-reports', { variantId: variant(ids.coat), quantity: 1, reasonId: 1 }).expect(201);
    await main.post(`/api/damage-reports/${torn.body.id}/decision`, { decision: 'write_off' }).expect(409);
    // Paid for at the fixed payout, and written off as our loss.
    await main.post(`/api/damage-reports/${torn.body.id}/decision`, { decision: 'pay_consignor' }).expect(200);
    const stained = await main.post('/api/damage-reports', { variantId: variant(ids.silk), quantity: 1, reasonId: 1 }).expect(201);
    await main.post(`/api/damage-reports/${stained.body.id}/decision`, { decision: 'pay_consignor' }).expect(400);
    await main.post(`/api/damage-reports/${stained.body.id}/decision`, { decision: 'return_consignor', note: 'Saran agreed' }).expect(200);
    const reports = await get<DamageReport[]>(main, '/api/damage-reports?status=all');
    expect(reports.map((report) => report.status).sort()).toEqual(['returned', 'written_off']);
    const owed = await account();
    expect(owed.unpaid.map((entry) => [entry.kind, entry.amount, entry.title])).toEqual([['damage', 70_000, 'Wool coat']]);
    const given = (await main.get('/api/consignor-returns').expect(200)).body.returns as Array<{ id: number; items: number }>;
    expect(given).toHaveLength(1);
    await main.post(`/api/consignor-returns/${given[0]!.id}/reverse`, { reason: 'Typed by mistake' }).expect(409);
    // Our own damaged goods can't be "given back to the consignor".
    const own = await main.post('/api/damage-reports', { variantId: variant(ids.scarf), quantity: 1, reasonId: 1 }).expect(201);
    await main.post(`/api/damage-reports/${own.body.id}/decision`, { decision: 'return_consignor' }).expect(409);
    expect((await get<ProductDetail>(main, `/api/products/${ids.coat.id}`)).variants[0]!.onHand).toBe(1);
  });

  it('lists goods unsold for 90 days, or past their agreement', async () => {
    await receive(2, 0, '2026-08-01');
    await receive(0, 1, '2026-11-01', '2026-11-20');
    await receive(1, 0, '2026-11-20');
    // Goods sell oldest first: of three dresses, one sold, so the two left are one old and one new.
    await sell({ lines: [{ variantId: variant(ids.silk), quantity: 1 }], payments: [cash(100_000)] });
    const ageing = await get<AgeingRow[]>(main, '/api/consignment-ageing');
    expect(ageing.map((row) => [row.title, row.quantity, row.receivedDate, row.why])).toEqual([
      ['Silk dress', 2, '2026-08-01', 'old'],
      ['Wool coat', 1, '2026-11-01', 'ended'],
    ]);
    expect(ageing[0]!.days).toBe(118);
  });
});

describe('e-shop orders (FR-E2 to FR-E5)', () => {
  let shop: number;
  let dress: ProductDetail;
  let shirt: ProductDetail;
  let belt: ProductDetail;
  let visa: number;
  const delivery = { address: 'Peace Avenue 1', phone: '9900 1122' };

  beforeEach(async () => {
    shop = (await main.post('/api/eshops', { name: 'ShopMN', currencyCode: 'USD', commission: { kind: 'percent', value: 800 } }).expect(201)).body.id;
    const accessories = (await main.post('/api/categories', { name: 'Accessories' }).expect(201)).body.id;
    const belts = (await main.post('/api/categories', { name: 'Belts', parentId: accessories }).expect(201)).body.id;
    dress = await product({ title: 'Evening dress', sellingPrice: 100_000, costPrice: 40_000 });
    shirt = await product({ title: 'Shirt', sellingPrice: 50_000, costPrice: 20_000 });
    belt = await product({ title: 'Belt', sellingPrice: 20_000, costPrice: 5_000, categoryId: belts });
    visa = (await get<PaymentMethodSummary[]>(main, '/api/payment-methods')).find((m) => m.name === 'Visa')!.id;
    await main.put(`/api/products/${shirt.id}/commissions`, { rules: [{ eshopId: shop, rule: { kind: 'fixed', value: 5_000 } }] }).expect(200);
    await main.put(`/api/eshops/${shop}/category-commissions`, { rules: [{ categoryId: accessories, rule: { kind: 'percent', value: 1_000 } }] }).expect(200);
    await main
      .post('/api/stock/adjustments', {
        date: '2026-11-27',
        locationId: ids.store,
        lines: [dress, shirt, belt].map((p) => ({ variantId: variant(p), quantity: 5, unitCost: 1_000 })),
      })
      .expect(201);
  });

  const order = (lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}, browser = main) =>
    sell({ channel: 'eshop', eshop: { eshopId: shop, orderNo: 'MN-1001' }, delivery: { ...delivery, fee: 6_000 }, lines, ...extra }, browser);
  const eshopAccount = () => get<EshopAccount>(main, `/api/eshops/${shop}/account`);

  it('is paid to us like a delivery, and we owe the e-shop 8% of the dress and 50.00 for the shirt: the worked example', async () => {
    const sold = await order([{ variantId: variant(dress), quantity: 1 }, { variantId: variant(shirt), quantity: 1 }]);
    expect(sold).toMatchObject({ channel: 'eshop', eshopName: 'ShopMN', eshopOrderNo: 'MN-1001', total: 156_000, paid: 0, cod: 156_000, eshopCommission: 13_000, eshopOrderFee: 0 });
    expect(sold).not.toHaveProperty('eshopDue');
    expect(sold.lines.map((line) => [line.title, line.commission, line.commissionRule])).toEqual([
      ['Evening dress', 8_000, { kind: 'percent', value: 800, source: 'eshop' }],
      ['Shirt', 5_000, { kind: 'fixed', value: 5_000, source: 'product' }],
    ]);
    // The courier collects the money on delivery, as for any delivery.
    expect(sold.delivery).toMatchObject({ cod: 156_000, eshopName: 'ShopMN', eshopOrderNo: 'MN-1001' });
    // The parent category's rule beats the e-shop's default; paid in advance by card, nothing is collected.
    const belted = await order([{ variantId: variant(belt), quantity: 1 }], {
      eshop: { eshopId: shop, orderNo: 'MN-1002' },
      delivery: { ...delivery, fee: 0 },
      payments: [{ methodId: visa, currencyCode: 'USD', amount: 20_000 }],
    });
    expect(belted).toMatchObject({ paid: 20_000, cod: 0 });
    expect(belted.lines[0]).toMatchObject({ commission: 2_000, commissionRule: { kind: 'percent', value: 1_000, source: 'category' } });
    const owed = await eshopAccount();
    expect(owed.balance).toMatchObject({ owed: 13_000 + 2_000, openOrders: 2, oldestOpenDate: '2026-11-27' });
    expect(owed.openOrders.map((o) => [o.orderNo, o.owed, o.left])).toEqual([
      ['MN-1001', 13_000, 13_000],
      ['MN-1002', 2_000, 2_000],
    ]);

    // The clerk enters orders too, but sees no commission; the e-shop's order number may be left out.
    const clerk = await setUpClerk(t, main);
    const byClerk = await order([{ variantId: variant(dress), quantity: 1 }], { eshop: { eshopId: shop } }, clerk);
    const seen = await get<SaleDetail>(clerk, `/api/sales/${byClerk.id}`);
    expect(seen).toMatchObject({ eshopName: 'ShopMN', eshopOrderNo: null });
    expect(seen).not.toHaveProperty('eshopCommission');
    expect(seen.lines[0]).not.toHaveProperty('commission');
    // An e-shop order needs its e-shop.
    await main.post('/api/sales', { heightCm: 165, weightKg: 55, channel: 'eshop', delivery, lines: [{ variantId: variant(dress), quantity: 1 }] }).expect(400);
  });

  it('pays e-shops oldest order first, writes off a difference, and owes less for goods brought back or exchanged', async () => {
    // The first order is paid in advance (into the drawer, so that it can be refunded); the second on delivery.
    const first = await order([{ variantId: variant(dress), quantity: 1 }, { variantId: variant(shirt), quantity: 1 }], { payments: [cash(156_000)] });
    const second = await order([{ variantId: variant(belt), quantity: 1 }], { eshop: { eshopId: shop, orderNo: 'MN-1002' }, delivery: { ...delivery, fee: 0 } });
    const courier = (await main.post('/api/couriers', { name: 'Bold', kind: 'staff' }).expect(201)).body.id;
    for (const sale of [first, second]) await main.patch(`/api/deliveries/${sale.delivery!.id}`, { status: 'delivered', courierId: courier }).expect(200);

    // We pay ShopMN 120.00 for the first order's 130.00: it gave 10.00 off, which needs a reason.
    await nextDay();
    await main.post('/api/eshop-payments', { eshopId: shop, date: '2026-11-28', accountId: ids.bank, amount: 12_000, difference: 1_000 }).expect(400);
    await main.post('/api/eshop-payments', { eshopId: shop, date: '2026-11-28', amount: 12_000 }).expect(400);
    const paid = await main
      .post('/api/eshop-payments', { eshopId: shop, date: '2026-11-28', accountId: ids.bank, amount: 12_000, difference: 1_000, differenceReason: 'Discount', reference: 'November' })
      .expect(201);
    expect(await balance(ids.bank)).toBe(-12_000);
    let owed = await eshopAccount();
    expect(owed.balance.owed).toBe(2_000);
    expect(owed.openOrders.map((o) => [o.orderNo, o.left])).toEqual([['MN-1002', 2_000]]);
    expect(owed.payments[0]).toMatchObject({ number: 'EP-2026-000001', amount: 12_000, homeAmount: 12_000, difference: 1_000, differenceReason: 'Discount' });

    // The shirt comes back: we refund the customer, and no longer owe its 50.00 commission, already paid.
    await main
      .post('/api/returns', { saleId: first.id, reasonId: 1, lines: [{ saleLineId: first.lines[1]!.id, variantId: variant(shirt), quantity: 1, condition: 'resell' }], refunds: [cash(50_000)] })
      .expect(201);
    owed = await eshopAccount();
    expect(owed.balance.owed).toBe(2_000 - 5_000);
    expect(owed.openOrders).toEqual([]);
    // The dress is exchanged for another in the store: its 80.00 commission isn't owed either.
    await main
      .post('/api/exchanges', {
        return: { saleId: first.id, reasonId: 1, lines: [{ saleLineId: first.lines[0]!.id, variantId: variant(dress), quantity: 1, condition: 'resell' }] },
        sale: { heightCm: 165, weightKg: 55, lines: [{ variantId: variant(dress), quantity: 1 }] },
      })
      .expect(201);
    owed = await eshopAccount();
    expect(owed.balance.owed).toBe(-3_000 - 8_000);

    // The statement for the period.
    const statement = await get<EshopStatement>(main, `/api/eshops/${shop}/statement`);
    expect(statement.rows.map((row) => [row.kind, row.increase, row.decrease, row.balance])).toEqual([
      ['order', 13_000, 0, 13_000],
      ['order', 2_000, 0, 15_000],
      ['payment', 0, 12_000, 3_000],
      ['difference', 0, 1_000, 2_000],
      ['return', 0, 5_000, -3_000],
      ['return', 0, 8_000, -11_000],
    ]);
    expect(statement.totals).toEqual({ orders: 176_000, commission: 15_000, returned: 13_000, kept: 0, paid: 13_000 });
    const balances = await get<EshopBalance[]>(main, '/api/eshop-balances');
    expect(balances.find((b) => b.eshopId === shop)).toMatchObject({ owed: -11_000, openOrders: 0, lastPaymentDate: '2026-11-28' });

    // A payment entered by mistake is reversed: the money comes back, and the commission is owed again.
    await main.post(`/api/eshop-payments/${paid.body.id}/reverse`, { reason: 'Wrong e-shop' }).expect(200);
    owed = await eshopAccount();
    expect(owed.balance.owed).toBe(-11_000 + 13_000);
    expect(owed.openOrders.map((o) => [o.orderNo, o.owed, o.left])).toEqual([['MN-1002', 2_000, 2_000]]);
    expect(await balance(ids.bank)).toBe(0);
    // The clerk can't pay e-shops.
    const clerk = await setUpClerk(t, main);
    await clerk.post('/api/eshop-payments', { eshopId: shop, date: '2026-11-28', accountId: ids.bank, amount: 2_000 }).expect(403);
  });

  it('keeps its fee and part of its commission when a delivery fails, and nothing when an order is voided', async () => {
    const market = (
      await main
        .post('/api/eshops', { name: 'Market', currencyCode: 'USD', commission: { kind: 'percent', value: 1_000 }, orderFee: 100, commissionOnDelivery: true, returnKeepBasisPoints: 5_000 })
        .expect(201)
    ).body.id;
    const failed = await sell({ channel: 'eshop', eshop: { eshopId: market, orderNo: 'M-1' }, delivery: { ...delivery, fee: 6_000 }, lines: [{ variantId: variant(dress), quantity: 1 }] });
    // 10% of 1,000.00 and of the 60.00 delivery fee, and 1.00 per order: we owe Market 107.00.
    expect(failed).toMatchObject({ eshopCommission: 10_600, eshopOrderFee: 100, cod: 106_000 });
    await main.patch(`/api/deliveries/${failed.delivery!.id}`, { status: 'failed', reason: 'Refused' }).expect(200);
    // Market keeps its 1.00 fee and half its 100.00 commission on the dress: we still owe it 51.00.
    let owed = await get<EshopAccount>(main, `/api/eshops/${market}/account`);
    expect(owed.balance.owed).toBe(5_100);
    const voided = await sell({ channel: 'eshop', eshop: { eshopId: market, orderNo: 'M-2' }, delivery, lines: [{ variantId: variant(shirt), quantity: 1 }] });
    await main.post(`/api/sales/${voided.id}/void`, { reason: 'Typed twice' }).expect(200);
    owed = await get<EshopAccount>(main, `/api/eshops/${market}/account`);
    expect(owed.balance.owed).toBe(5_100);
    const statement = await get<EshopStatement>(main, `/api/eshops/${market}/statement`);
    expect(statement.totals).toMatchObject({ kept: 5_000, returned: 5_600 + 5_100 });
    // A small balance is settled with a difference alone.
    await main.post('/api/eshop-payments', { eshopId: market, date: '2026-11-27', difference: 5_100, differenceReason: 'Netted off' }).expect(201);
    expect((await get<EshopAccount>(main, `/api/eshops/${market}/account`)).balance.owed).toBe(0);
  });
});

describe('goods on e-shops', () => {
  let shop: number;
  let dress: ProductDetail;
  let shirt: ProductDetail;
  const delivery = { address: 'Peace Avenue 1', phone: '9900 1122', fee: 0 };

  beforeEach(async () => {
    shop = (await main.post('/api/eshops', { name: 'ShopMN', currencyCode: 'USD', commission: { kind: 'percent', value: 800 } }).expect(201)).body.id;
    dress = await product({ title: 'Evening dress', sellingPrice: 100_000, costPrice: 40_000 });
    shirt = await product({ title: 'Shirt', sellingPrice: 50_000, costPrice: 20_000 });
    await main
      .post('/api/stock/adjustments', { date: '2026-11-27', locationId: ids.store, lines: [dress, shirt].map((p) => ({ variantId: variant(p), quantity: 5, unitCost: 1_000 })) })
      .expect(201);
  });

  it('lists goods at a price of their own, sells them at it on the e-shop and at the store price in the store', async () => {
    await main.put(`/api/products/${dress.id}/listings/${shop}`, { listed: true, price: 110_000 }).expect(200);
    await main.put(`/api/products/${shirt.id}/listings/${shop}`, { listed: true }).expect(200);
    expect(await get<ProductListing[]>(main, `/api/products/${dress.id}/listings`)).toMatchObject([{ eshopId: shop, eshopName: 'ShopMN', listed: true, price: 110_000 }]);
    // The e-shop order is at the e-shop's price, with its commission on that price.
    const online = await sell({ channel: 'eshop', eshop: { eshopId: shop, orderNo: 'MN-1' }, delivery, lines: [{ variantId: variant(dress), quantity: 1 }, { variantId: variant(shirt), quantity: 1 }] });
    expect(online.lines.map((line) => [line.title, line.listPrice, line.commission])).toEqual([
      ['Evening dress', 110_000, 8_800],
      ['Shirt', 50_000, 4_000],
    ]);
    // The goods stay in the store and sell there at the store price.
    const inStore = await sell({ lines: [{ variantId: variant(dress), quantity: 1 }], payments: [cash(100_000)] });
    expect(inStore.lines[0]).toMatchObject({ listPrice: 100_000 });

    const goods = await get<EshopListings>(main, `/api/eshops/${shop}/listings?month=2026-11`);
    expect(goods.rows.map((row) => [row.title, row.price, row.onHand, row.value, row.soldThisMonth, row.amountThisMonth, row.soldElsewhereThisMonth, row.lastSold])).toEqual([
      ['Evening dress', 110_000, 3, 330_000, 1, 110_000, 1, '2026-11-27'],
      ['Shirt', null, 4, 200_000, 1, 50_000, 0, '2026-11-27'],
    ]);
    expect(goods.totals).toEqual({ products: 2, onHand: 7, value: 530_000, soldThisMonth: 2, amountThisMonth: 160_000 });
    expect((await get<EshopListings>(main, `/api/eshops/${shop}/listings?month=2026-10`)).totals).toMatchObject({ soldThisMonth: 0, amountThisMonth: 0 });
    // The clerk gets the e-shop's prices for the sale screen, but can't change them.
    const clerk = await setUpClerk(t, main);
    expect(await get<Record<string, number>>(clerk, `/api/eshops/${shop}/prices`)).toEqual({ [dress.id]: 110_000 });
    await clerk.put(`/api/products/${dress.id}/listings/${shop}`, { listed: true, price: 1 }).expect(403);
    await clerk.get(`/api/eshops/${shop}/listings`).expect(403);
  });

  it('keeps the price history and the price when goods are taken off, and lists nothing on a switched-off e-shop', async () => {
    await main.put(`/api/products/${dress.id}/listings/${shop}`, { listed: true, price: 110_000 }).expect(200);
    await main.put(`/api/products/${dress.id}/listings/${shop}`, { listed: true, price: 120_000 }).expect(200);
    await main.put(`/api/products/${dress.id}/listings/${shop}`, { listed: false, price: 120_000 }).expect(200);
    expect((await get<EshopListings>(main, `/api/eshops/${shop}/listings`)).rows).toEqual([]);
    expect(await get<ProductListing[]>(main, `/api/products/${dress.id}/listings`)).toMatchObject([{ listed: false, price: 120_000 }]);
    // Taken off, it sells on the e-shop at the store price.
    const online = await sell({ channel: 'eshop', eshop: { eshopId: shop }, delivery, lines: [{ variantId: variant(dress), quantity: 1 }] });
    expect(online.lines[0]).toMatchObject({ listPrice: 100_000 });
    const history = await get<PriceChange[]>(main, `/api/products/${dress.id}/price-history`);
    expect(history.filter((row) => row.eshopName === 'ShopMN').map((row) => row.sellingPrice)).toEqual([120_000, 110_000]);
    // Switched off, an e-shop takes no new listings.
    const eshop = await get<Record<string, unknown>>(main, `/api/eshops/${shop}`);
    await main.put(`/api/eshops/${shop}`, { ...eshop, active: false }).expect(200);
    await main.put(`/api/products/${shirt.id}/listings/${shop}`, { listed: true }).expect(409);
  });
});
