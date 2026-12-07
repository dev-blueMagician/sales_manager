/**
 * Phase 6 through the API: expenses, transfers and the owner's money, and the reports. A day's trading is entered
 * through every kind of document; each report's totals must then agree with the ledgers and the money accounts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  parseRate,
  type AccountHistory,
  type Dashboard,
  type DayCloseDraft,
  type ExpenseListResponse,
  type Location,
  type MoneyAccountSummary,
  type PaymentMethodSummary,
  type ProductDetail,
  type ReportResult,
  type SaleDetail,
  type SizeAdvice,
  type StatusResponse,
} from '@sm/shared';
import { createTestApp, setUpClerk, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
const get = async <T>(browser: Browser, url: string) => (await browser.get(url).expect(200)).body as T;
const DAY = '2026-11-27';

let ids: {
  cash: number;
  visa: number;
  transfer: number;
  cashUsd: number;
  cashEur: number;
  bank: number;
  terminal: number;
  store: number;
  dress: ProductDetail;
  scarf: ProductDetail;
  silk: ProductDetail;
  textile: number;
  saran: number;
  shop: number;
  courier: number;
  rent: number;
  supplies: number;
};

const variant = (product: ProductDetail, index = 0) => product.variants[index]!.id;
const cash = (amount: number, currencyCode = 'USD') => ({ methodId: ids.cash, currencyCode, amount });
const accounts = () => get<MoneyAccountSummary[]>(main, '/api/money-accounts');
const balance = async (id: number) => (await accounts()).find((a) => a.id === id)!.balance;
const report = (key: string, query: Record<string, string> = {}) => get<ReportResult>(main, `/api/reports/${key}?${new URLSearchParams({ from: DAY, to: DAY, group: 'day', ...query })}`);
const figure = (result: ReportResult, key: string) => result.figures.find((f) => f.key === key)!.value;
const section = (result: ReportResult, key: string) => result.sections.find((s) => s.key === key)!;
const one = <T>(sql: string, ...params: unknown[]) => t.db.prepare(sql).get(...params) as T;

async function sell(body: Record<string, unknown>, browser = main): Promise<SaleDetail> {
  const response = await browser.post('/api/sales', { heightCm: 165, weightKg: 55, ...body }).expect(201);
  return get<SaleDetail>(main, `/api/sales/${response.body.id}`);
}

beforeEach(async () => {
  t = createTestApp();
  main = await setUpStore(t);
  await main.put('/api/settings/store', { storeName: 'Test store', idleLockMinutes: 60 }).expect(200);
  await main.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(201);
  await main.put('/api/currencies/EUR/rates', { date: DAY, rate: parseRate('1.10') }).expect(200);
  const women = (await main.post('/api/categories', { name: 'Women' }).expect(201)).body.id;
  const dresses = (await main.post('/api/categories', { name: 'Dresses', parentId: women }).expect(201)).body.id;
  const aster = (await main.post('/api/lists/brands', { name: 'Aster' }).expect(201)).body.id;
  const scales = await get<Array<{ name: string; id: number; sizes: Array<{ id: number; name: string }> }>>(main, '/api/size-scales');
  const letters = scales.find((s) => s.name === 'Letters')!;
  const product = async (body: Record<string, unknown>) => get<ProductDetail>(main, `/api/products/${(await main.post('/api/products', body).expect(201)).body.id}`);
  const methods = await get<PaymentMethodSummary[]>(main, '/api/payment-methods');
  const list = await accounts();
  const locations = await get<Location[]>(main, '/api/locations');
  const textile = (await main.post('/api/suppliers', { name: 'Textile Co', currencyCode: 'USD', sellsToUs: true, consignsToUs: false }).expect(201)).body.id;
  const saran = (await main.post('/api/suppliers', { name: 'Saran', currencyCode: 'USD', sellsToUs: false, consignsToUs: true, payoutRule: { kind: 'consignor_percent', value: 6_000 } }).expect(201)).body.id;
  const categories = (await get<Array<{ id: number; name: string }>>(main, '/api/lists/expense-categories'));
  ids = {
    cash: methods.find((m) => m.type === 'cash')!.id,
    visa: methods.find((m) => m.name === 'Visa')!.id,
    transfer: methods.find((m) => m.name === 'Bank transfer')!.id,
    cashUsd: list.find((a) => a.name === 'Cash USD')!.id,
    cashEur: list.find((a) => a.name === 'Cash EUR')!.id,
    bank: list.find((a) => a.name === 'Bank account')!.id,
    terminal: list.find((a) => a.name === 'Card terminal')!.id,
    store: locations.find((l) => l.kind === 'store')!.id,
    dress: await product({ title: 'Dress', sellingPrice: 10_000, categoryId: dresses, brandId: aster, defaultSupplierId: textile, sizeScaleId: letters.id, sizeIds: letters.sizes.filter((s) => ['S', 'M'].includes(s.name)).map((s) => s.id) }),
    scarf: await product({ title: 'Scarf', sellingPrice: 2_500, defaultSupplierId: textile }),
    silk: await product({ title: 'Silk dress', sellingPrice: 20_000, ownerSupplierId: saran, categoryId: dresses }),
    textile,
    saran,
    shop: (await main.post('/api/eshops', { name: 'ShopMN', currencyCode: 'USD', commission: { kind: 'percent', value: 1_000 } }).expect(201)).body.id,
    courier: (await main.post('/api/couriers', { name: 'Bold', kind: 'staff' }).expect(201)).body.id,
    rent: categories.find((c) => c.name === 'Rent')!.id,
    supplies: categories.find((c) => /suppl/i.test(c.name))!.id,
  };
  // Visa costs the store 2% of each payment (FR-C3).
  await main.patch(`/api/payment-methods/${ids.visa}`, { feeBasisPoints: 200 }).expect(200);
});
afterEach(() => t.close());

/** A day's trading through every kind of document. */
async function trade() {
  // Bought on credit: 5 dresses in S and 5 in M at 40.00, 10 scarves at 10.00; 200.00 paid from the bank, which the
  // owner first puts 1,000.00 into.
  await main.post('/api/money-movements', { kind: 'owner_in', date: DAY, toAccountId: ids.bank, toAmount: 100_000, note: 'Capital' }).expect(201);
  await main.post('/api/money-movements', { kind: 'owner_in', date: DAY, toAccountId: ids.cashUsd, toAmount: 50_000, note: 'Float' }).expect(201);
  await main
    .post('/api/purchases', {
      supplierId: ids.textile,
      date: DAY,
      currencyCode: 'USD',
      lines: [
        { variantId: variant(ids.dress, 0), quantity: 5, unitCost: 4_000 },
        { variantId: variant(ids.dress, 1), quantity: 5, unitCost: 4_000 },
        { variantId: variant(ids.scarf), quantity: 10, unitCost: 1_000 },
      ],
    })
    .expect(201);
  await main.post('/api/supplier-payments', { supplierId: ids.textile, date: DAY, accountId: ids.bank, amount: 20_000 }).expect(201);
  await main.post('/api/consignment-receipts', { consignorId: ids.saran, date: DAY, lines: [{ variantId: variant(ids.silk), quantity: 2, rule: { kind: 'consignor_percent', value: 6_000 } }] }).expect(201);

  // A: two dresses in M, 10% off the sale, by Visa. B: a consigned silk dress, cash. C: a scarf delivered, paid on
  // delivery with a 5.00 fee; the courier costs 4.00. D: an e-shop order of a dress in S, paid to us in advance by bank
  // transfer; we pay ShopMN its 10.00 commission: 5.00, and 5.00 it lets us off.
  const a = await sell({ lines: [{ variantId: variant(ids.dress, 1), quantity: 2 }], saleDiscount: { kind: 'percent', value: 1_000 }, payments: [{ methodId: ids.visa, currencyCode: 'USD', amount: 18_000 }] });
  await sell({ lines: [{ variantId: variant(ids.silk), quantity: 1 }], payments: [cash(20_000)] });
  const c = await sell({ channel: 'delivery', delivery: { address: 'Street 1', phone: '99', courierId: ids.courier, fee: 500, courierCost: 400 }, lines: [{ variantId: variant(ids.scarf), quantity: 1 }] });
  await main.patch(`/api/deliveries/${c.delivery!.id}`, { status: 'delivered' }).expect(200);
  await main.post('/api/courier-handovers', { courierId: ids.courier, cashAmount: 3_000 }).expect(201);
  await sell({
    channel: 'eshop',
    eshop: { eshopId: ids.shop, orderNo: 'MN-1' },
    delivery: { address: 'Street 2', phone: '98' },
    lines: [{ variantId: variant(ids.dress, 0), quantity: 1 }],
    payments: [{ methodId: ids.transfer, currencyCode: 'USD', amount: 10_000 }],
  });
  await main.post('/api/eshop-payments', { eshopId: ids.shop, date: DAY, accountId: ids.bank, amount: 500, difference: 500, differenceReason: 'Discount' }).expect(201);
  // One dress from A comes back, refunded in cash.
  await main.post('/api/returns', { saleId: a.id, reasonId: 1, lines: [{ saleLineId: a.lines[0]!.id, variantId: variant(ids.dress, 1), quantity: 1, condition: 'resell' }], refunds: [cash(9_000)] }).expect(201);

  // Money: rent 50.00 from the drawer; 10.00 of supplies paid in euros the owner brought in; cash to the bank; the
  // owner takes 20.00.
  await main.post('/api/money-movements', { kind: 'owner_in', date: DAY, toAccountId: ids.cashEur, toAmount: 5_000 }).expect(201);
  await main.post('/api/expenses', { date: DAY, categoryId: ids.rent, description: 'November rent', accountId: ids.cashUsd, amount: 5_000 }).expect(201);
  await main.post('/api/expenses', { date: DAY, categoryId: ids.supplies, description: 'Bags', accountId: ids.cashEur, amount: 1_000 }).expect(201);
  await main.post('/api/money-movements', { kind: 'transfer', date: DAY, fromAccountId: ids.cashUsd, fromAmount: 10_000, toAccountId: ids.bank }).expect(201);
  await main.post('/api/money-movements', { kind: 'owner_out', date: DAY, fromAccountId: ids.cashUsd, fromAmount: 2_000 }).expect(201);

  // Stock: a scarf written off, and a dress in S counted missing.
  const torn = await main.post('/api/damage-reports', { variantId: variant(ids.scarf), quantity: 1, reasonId: 1 }).expect(201);
  await main.post(`/api/damage-reports/${torn.body.id}/decision`, { decision: 'write_off' }).expect(200);
  const count = await main.post('/api/stock-counts', { locationId: ids.store, scope: 'all' }).expect(201);
  await main.put(`/api/stock-counts/${count.body.id}/lines`, { lines: [{ variantId: variant(ids.dress, 0), counted: 3 }] }).expect(200);
  await main.post(`/api/stock-counts/${count.body.id}/post`, {}).expect(200);

  // The day close: the dollar drawer is 1.00 short. Saran is paid.
  const draft = await get<DayCloseDraft>(main, '/api/day-close');
  await main.post('/api/day-close', { counts: draft.cash.map((d) => ({ accountId: d.accountId, counted: d.currencyCode === 'USD' ? d.expected - 100 : d.expected })) }).expect(201);
  const owed = await get<{ unpaid: Array<{ id: number }> }>(main, `/api/consignors/${ids.saran}/account`);
  await main.post('/api/consignor-payouts', { consignorId: ids.saran, date: DAY, accountId: ids.bank, entryIds: owed.unpaid.map((e) => e.id) }).expect(201);
}

describe('expenses, transfers and the owner’s money (section 10, FR-C6)', () => {
  it('moves money between accounts, keeps each account’s history, and voids an expense', async () => {
    await main.post('/api/money-movements', { kind: 'owner_in', date: DAY, toAccountId: ids.cashUsd, toAmount: 50_000 }).expect(201);
    const rent = await main.post('/api/expenses', { date: DAY, categoryId: ids.rent, description: 'Rent', accountId: ids.cashUsd, amount: 30_000 }).expect(201);
    // Cash taken to the bank, and dollars changed into euros: what arrives is typed.
    await main.post('/api/money-movements', { kind: 'transfer', date: DAY, fromAccountId: ids.cashUsd, fromAmount: 10_000, toAccountId: ids.bank }).expect(201);
    await main.post('/api/money-movements', { kind: 'transfer', date: DAY, fromAccountId: ids.cashUsd, fromAmount: 1_100, toAccountId: ids.cashEur }).expect(400);
    const exchange = await main.post('/api/money-movements', { kind: 'transfer', date: DAY, fromAccountId: ids.cashUsd, fromAmount: 1_100, toAccountId: ids.cashEur, toAmount: 1_000 }).expect(201);
    await main.post('/api/money-movements', { kind: 'owner_out', date: DAY, fromAccountId: ids.cashUsd, toAccountId: ids.bank, fromAmount: 100 }).expect(400);
    expect(await balance(ids.cashUsd)).toBe(50_000 - 30_000 - 10_000 - 1_100);
    expect(await balance(ids.cashEur)).toBe(1_000);
    expect(await balance(ids.bank)).toBe(10_000);
    await main.post(`/api/money-movements/${exchange.body.id}/reverse`, { reason: 'Rate was wrong' }).expect(200);
    await main.post(`/api/expenses/${rent.body.id}/void`, { reason: 'Paid twice' }).expect(200);
    await main.post(`/api/expenses/${rent.body.id}/void`, { reason: 'Paid twice' }).expect(409);
    expect(await balance(ids.cashUsd)).toBe(40_000);
    const history = await get<AccountHistory>(main, `/api/money-accounts/${ids.cashUsd}/history`);
    expect(history.rows.map((row) => [row.kind, row.amount, row.balance])).toEqual([
      ['owner_in', 50_000, 50_000],
      ['expense', -30_000, 20_000],
      ['transfer_out', -10_000, 10_000],
      ['transfer_out', -1_100, 8_900],
      ['movement_reversal', 1_100, 10_000],
      ['expense_void', 30_000, 40_000],
    ]);
    expect(history.rows[1]!.docNumber).toBe('EX-2026-000001');
    const list = await get<ExpenseListResponse>(main, '/api/expenses');
    expect(list).toMatchObject({ total: 1, totalHome: 0 });
    expect(list.expenses[0]).toMatchObject({ voidReason: 'Paid twice', categoryName: 'Rent' });
  });

  it('lets a clerk pay small expenses from the drawer only when the Admin allows it', async () => {
    const clerk = await setUpClerk(t, main);
    const body = { date: DAY, categoryId: ids.supplies, description: 'Tape', accountId: ids.cashUsd, amount: 300 };
    await clerk.post('/api/expenses', body).expect(403);
    await main.put('/api/settings/permissions', { 'expenses.create': true }).expect(200);
    const status = await get<StatusResponse>(clerk, '/api/status');
    expect(status.session?.permissions).toEqual({ 'expenses.create': true });
    await clerk.post('/api/expenses', { ...body, accountId: ids.bank }).expect(400);
    const made = await clerk.post('/api/expenses', body).expect(201);
    await clerk.post(`/api/expenses/${made.body.id}/void`, { reason: 'Mistake' }).expect(403);
    // With no account named, a clerk's expense is paid from the drawer.
    const { accountId: _account, ...noAccount } = body;
    await clerk.post('/api/expenses', noAccount).expect(201);
    expect(await balance(ids.cashUsd)).toBe(-600);
    await clerk.get('/api/money-movements').expect(403);
    await clerk.get('/api/reports/sales?from=2026-11-01&to=2026-11-30').expect(403);
    expect((await get<ExpenseListResponse>(clerk, '/api/expenses')).expenses).toHaveLength(2);
  });
});

describe('reports agree with the ledgers (section 11)', () => {
  it('works out sales and profit for the day: the worked example', async () => {
    await trade();
    const sales = await report('sales');
    // Goods 180.00 + 200.00 + 25.00 + 100.00 = 505.00, less 90.00 brought back.
    expect(Object.fromEntries(sales.figures.map((f) => [f.key, f.value]))).toEqual({ net: 41_500, gross: 52_500, discounts: 2_000, returns: 9_000, count: 4, items: 5, average: 12_625 });
    expect(section(sales, 'byChannel').rows).toEqual([
      { channel: 'channels.delivery', count: 1, returns: 0, net: 2_500 },
      { channel: 'channels.store', count: 2, returns: 9_000, net: 29_000 },
      { channel: 'ShopMN', count: 1, returns: 0, net: 10_000 },
    ]);
    expect(section(sales, 'byOwner').rows).toEqual([
      { owner: 'reports.owners.own', items: 3, net: 21_500 },
      { owner: 'reports.owners.consigned', items: 1, net: 20_000 },
    ]);

    const profit = await report('profit');
    const lines = Object.fromEntries(section(profit, 'statement').rows.map((row) => [String(row.line).replace('reports.profitLines.', ''), row.amount]));
    expect(lines).toEqual({
      netSales: 41_500,
      // 2 dresses 80.00, Saran's 120.00, the scarf 10.00, the e-shop dress 40.00, less the dress back at 40.00.
      cogs: 21_000,
      // ShopMN's 10% of 100.00, less the 5.00 it let us off.
      eshopFees: 500,
      merchantFees: 360,
      // The courier cost 4.00; the customer paid 5.00 for delivery.
      deliveryNet: -100,
      grossProfit: 41_500 - 21_000 - 500 - 360 + 100,
      // Rent 50.00, and €10.00 of bags at 1.10.
      expenses: 6_100,
      // The scarf written off at 10.00, and the dress counted missing at 40.00.
      stockLosses: 5_000,
      cashDifferences: 100,
      netProfit: 41_500 - 21_000 - 500 - 360 + 100 - 6_100 - 5_000 - 100,
      consignedSales: 20_000,
      consignedShare: 8_000,
    });
    // The same lines, from the ledgers themselves.
    expect(lines.merchantFees).toBe(one<{ n: number }>('SELECT sum(merchant_fee) AS n FROM sale_payments').n);
    expect(lines.stockLosses).toBe(-one<{ n: number }>("SELECT sum(value) AS n FROM stock_movements WHERE kind IN ('write_off', 'count')").n);
    const ownCost = -one<{ n: number }>("SELECT sum(value) AS n FROM stock_movements WHERE kind IN ('sale', 'customer_return')").n;
    expect(lines.cogs).toBe(ownCost + 12_000);
    const byPeriod = section(profit, 'byPeriod');
    expect(byPeriod.rows).toHaveLength(1);
    expect(byPeriod.rows[0]).toMatchObject({ period: DAY, netProfit: lines.netProfit });

    // Every way of slicing the sales adds up to the same net sales and profit.
    for (const key of ['products', 'categories', 'brands', 'clerks']) {
      const totals = (await report(key)).sections[0]!.totals!;
      expect(totals.net, key).toBe(41_500);
    }
    const products = (await report('products')).sections[0]!;
    // Profit by item: net sales less cost and the e-shop's commission on each line.
    expect(products.totals!.profit).toBe(41_500 - 21_000 - 1_000);
    expect((await report('products', { detail: 'variant' })).sections[0]!.rows.find((row) => row.size === 'M')).toMatchObject({ qty: 1, net: 9_000, onHand: 4 });
  });

  it('values the assets at the ledgers’ figures, and the stock movements close at what is on hand', async () => {
    await trade();
    const assets = await report('assets');
    const lines = Object.fromEntries(section(assets, 'assetsAt').rows.map((row) => [String(row.line).replace('reports.assetLines.', ''), row.amount]));
    const list = await accounts();
    const eur = list.find((a) => a.id === ids.cashEur)!.balance;
    const usdAccounts = list.filter((a) => a.currencyCode === 'USD');
    expect(lines.cash).toBe(usdAccounts.find((a) => a.kind === 'cash')!.balance + Math.round((eur * 11) / 10));
    expect(lines.otherAccounts).toBe(usdAccounts.filter((a) => a.kind !== 'cash').reduce((sum, a) => sum + a.balance, 0));
    expect(lines.stock).toBe(one<{ n: number }>('SELECT sum(value) AS n FROM stock_values').n);
    expect(lines.eshopsOwed).toBe(0);
    expect(lines.courierCash).toBe(0);
    expect(lines.suppliersOwed).toBe(50_000 - 20_000);
    expect(lines.consignorsOwed).toBe(0);
    expect(lines.netAssets).toBe(Number(lines.assets) - Number(lines.liabilities));
    expect(figure(assets, 'netAssets')).toBe(lines.netAssets);

    const movements = await report('movements');
    expect(figure(movements, 'closingQty')).toBe(one<{ n: number }>('SELECT sum(quantity) AS n FROM stock_levels').n);
    expect(figure(movements, 'closingValue')).toBe(lines.stock);
    expect(section(movements, 'movementList').rows).toHaveLength(one<{ n: number }>('SELECT count(*) AS n FROM stock_movements WHERE business_date = ?', DAY).n);
    const stock = await report('stock');
    expect(figure(stock, 'value')).toBe(lines.stock);
    expect(figure(stock, 'shrinkage')).toBe(4_000);

    const payments = await report('payments');
    expect(figure(payments, 'takings')).toBe(one<{ n: number }>("SELECT sum(home_amount) AS n FROM sale_payments WHERE kind <> 'exchange'").n);
    expect(section(payments, 'byMethod').totals!.fees).toBe(360);
    expect(section(payments, 'dayCloses').rows).toEqual([expect.objectContaining({ sales: 4, difference: -100 })]);

    const expenses = await report('expenses');
    expect(Object.fromEntries(expenses.figures.map((f) => [f.key, f.value]))).toEqual({ expenses: 6_100, ofSales: Math.round((6_100 * 10_000) / 41_500) });
    expect(section(expenses, 'byCategory').rows.map((row) => [row.category, row.amount])).toEqual([
      ['Rent', 5_000],
      [expect.stringMatching(/suppl/i), 1_100],
    ]);
  });

  it('reports each partner: suppliers, couriers, e-shops, consignors and customers', async () => {
    await trade();
    const suppliers = section(await report('suppliers'), 'suppliers').rows;
    expect(suppliers.find((row) => row.supplier === 'Textile Co')).toMatchObject({ purchases: 50_000, owed: 30_000, qty: 3 });
    expect(section(await report('couriers'), 'couriers').rows).toEqual([expect.objectContaining({ courier: 'Bold', deliveries: 1, delivered: 1, feesPaid: 400, codCollected: 3_000, held: 0 })]);
    expect(section(await report('eshops'), 'eshops').rows).toEqual([
      { eshop: 'ShopMN', orders: 1, items: 1, returnedItems: 0, net: 10_000, commission: 1_000, paid: 1_000, owed: 0 },
    ]);
    expect(section(await report('consignors'), 'consignors').rows).toEqual([{ consignor: 'Saran', qty: 1, net: 20_000, theirShare: 12_000, paid: 12_000, owed: 0, unsold: 1, ourShare: 8_000 }]);
    const customers = await report('customers');
    expect(figure(customers, 'walkInSales')).toBe(4);
    const sellThrough = section(await report('sellThrough'), 'byProduct').rows.find((row) => row.title === 'Dress');
    expect(sellThrough).toMatchObject({ received: 10, sold: 3, sellThrough: 3_000 });
    const sizes = section(await report('sizes'), 'sizes').rows;
    expect(sizes.find((row) => row.size === 'M')).toMatchObject({ category: 'Women > Dresses', sold: 1, onHand: 4, heights: '165' });
  });

  it('compares with the period before, and groups by week, month, quarter and year', async () => {
    await trade();
    const compared = await report('sales', { from: '2026-11-27', to: '2026-11-28', compare: 'previous' });
    expect(compared).toMatchObject({ compareFrom: '2026-11-25', compareTo: '2026-11-26' });
    expect(compared.figures.find((f) => f.key === 'net')).toEqual({ key: 'net', kind: 'money', value: 41_500, compare: 0 });
    for (const [group, period] of [
      ['week', '2026-11-23'],
      ['month', '2026-11'],
      ['quarter', '2026-Q4'],
      ['year', '2026'],
    ]) {
      const grouped = await report('sales', { from: '2026-11-01', to: '2026-11-30', group: group! });
      expect(section(grouped, 'byPeriod').rows.find((row) => row.period === period), group).toMatchObject({ net: 41_500 });
    }
    expect(section(await report('sales', { from: '2026-11-01', to: '2026-11-30', group: 'day' }), 'byPeriod').rows).toHaveLength(30);
    await main.get('/api/reports/nothing?from=2026-11-01&to=2026-11-30').expect(404);
    await main.get('/api/reports/sales?from=2026-11-30&to=2026-11-01').expect(400);
  });

  it('fills the dashboard and advises a size', async () => {
    await trade();
    const board = await get<Dashboard>(main, '/api/dashboard');
    expect(board).toMatchObject({ today: DAY, salesToday: { count: 4, net: 41_500 }, approvalsPending: 0, deliveries: { waiting: 1, out: 0 }, courierCash: 0 });
    expect(board.month.net).toBe(41_500);
    expect(board.paymentMix.map((m) => m.method)).toContain('Visa');
    expect(board.lastDays).toHaveLength(30);
    // People of a similar height and weight kept a dress in S and one in M (the second M came back), in that brand.
    const advice = await get<SizeAdvice>(main, `/api/size-advice?variantId=${variant(ids.dress, 0)}&heightCm=163&weightKg=57`);
    expect(advice.basis).toBe('category_brand');
    expect(advice.sizes.map((size) => [size.sizeName, size.count]).sort()).toEqual([
      ['M', 1],
      ['S', 1],
    ]);
    const nobody = await get<SizeAdvice>(main, `/api/size-advice?variantId=${variant(ids.dress, 0)}&heightCm=190&weightKg=95`);
    expect(nobody.sizes).toEqual([]);
  });
});
