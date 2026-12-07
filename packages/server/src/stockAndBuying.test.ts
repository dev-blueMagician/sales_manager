/** Phase 3: the stock ledger, average cost, buying on credit, returns, damaged goods and stock counts, through the API. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  parseRate,
  type DamageReport,
  type Location,
  type MoneyAccountSummary,
  type MovementListResponse,
  type PayableDue,
  type ProductDetail,
  type PurchaseDetail,
  type StockCountDetail,
  type StockListResponse,
  type SupplierAccount,
  type SupplierBalance,
  type SupplierPaymentSummary,
  type SupplierStatement,
  type VariantHit,
} from '@sm/shared';
import { createTestApp, setUpClerk, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
const get = async <T>(browser: Browser, url: string) => (await browser.get(url).expect(200)).body as T;

/** The rule of the whole phase: stock always equals the ledger, and what we owe equals open purchases less credits. */
async function checkInvariants() {
  const ledger = t.db
    .prepare('SELECT variant_id, location_id, sum(quantity) AS quantity FROM stock_movements GROUP BY variant_id, location_id HAVING sum(quantity) <> 0')
    .all();
  const levels = t.db.prepare('SELECT variant_id, location_id, quantity FROM stock_levels WHERE quantity <> 0 ORDER BY variant_id, location_id').all();
  expect(levels).toEqual(ledger);
  const ledgerValues = t.db.prepare('SELECT variant_id, sum(quantity) AS quantity, sum(value) AS value FROM stock_movements GROUP BY variant_id ORDER BY variant_id').all();
  const values = t.db.prepare('SELECT variant_id, quantity, value FROM stock_values ORDER BY variant_id').all();
  expect(values).toEqual(ledgerValues);
  for (const balance of await get<SupplierBalance[]>(main, '/api/payables')) {
    expect(balance.owed).toBe(balance.openPurchases - balance.credit);
  }
}

let ids: { supplier: number; consignor: number; dress: ProductDetail; scarf: ProductDetail; store: number; damaged: number; cashUsd: number; bank: number };

beforeEach(async () => {
  t = createTestApp();
  main = await setUpStore(t);
  const supplier = await main.post('/api/suppliers', { name: 'Textile Co', currencyCode: 'USD', sellsToUs: true, consignsToUs: false, paymentTermsDays: 30 }).expect(201);
  const consignor = await main.post('/api/suppliers', { name: 'Anna', currencyCode: 'USD', sellsToUs: false, consignsToUs: true }).expect(201);
  const scales = await get<Array<{ name: string; id: number; sizes: Array<{ id: number; name: string }> }>>(main, '/api/size-scales');
  const letters = scales.find((scale) => scale.name === 'Letters')!;
  const dress = await main
    .post('/api/products', { title: 'Dress', sellingPrice: 10_000, costPrice: 5_000, sizeScaleId: letters.id, sizeIds: letters.sizes.slice(1, 3).map((size) => size.id) })
    .expect(201);
  const scarf = await main.post('/api/products', { title: 'Scarf', sellingPrice: 2_000, costPrice: 700 }).expect(201);
  const locations = await get<Location[]>(main, '/api/locations');
  const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
  ids = {
    supplier: supplier.body.id,
    consignor: consignor.body.id,
    dress: await get<ProductDetail>(main, `/api/products/${dress.body.id}`),
    scarf: await get<ProductDetail>(main, `/api/products/${scarf.body.id}`),
    store: locations.find((l) => l.kind === 'store')!.id,
    damaged: locations.find((l) => l.kind === 'damaged')!.id,
    cashUsd: accounts.find((a) => a.name === 'Cash USD')!.id,
    bank: accounts.find((a) => a.name === 'Bank account')!.id,
  };
});
afterEach(() => t.close());

const dressS = () => ids.dress.variants[0]!.id;
const dressM = () => ids.dress.variants[1]!.id;
const scarf = () => ids.scarf.variants[0]!.id;

async function purchase(body: Record<string, unknown> = {}) {
  const response = await main
    .post('/api/purchases', { supplierId: ids.supplier, date: '2026-11-27', currencyCode: 'USD', lines: [{ variantId: dressS(), quantity: 10, unitCost: 800 }], ...body })
    .expect(201);
  return get<PurchaseDetail>(main, `/api/purchases/${response.body.id}`);
}

const variant = async (productId: number, variantId: number) => (await get<ProductDetail>(main, `/api/products/${productId}`)).variants.find((v) => v.id === variantId)!;
const balance = async (currency = 'USD') => (await get<SupplierBalance[]>(main, '/api/payables')).find((b) => b.supplierId === ids.supplier && b.currencyCode === currency);

describe('stock ledger and average cost (FR-G4, FR-G6)', () => {
  it('values opening stock and purchases at weighted average cost', async () => {
    await main.post('/api/stock/adjustments', { date: '2026-11-26', locationId: ids.store, lines: [{ variantId: dressS(), quantity: 10, unitCost: 500 }] }).expect(201);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 10, averageCost: 500 });
    const bought = await purchase();
    expect(bought).toMatchObject({ number: 'P-2026-000001', total: 8_000, totalHome: 8_000, dueDate: '2026-12-27', open: 8_000 });
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 20, averageCost: 650 });
    const list = await get<StockListResponse>(main, '/api/stock');
    expect(list).toMatchObject({ totalQuantity: 20, totalValue: 13_000 });
    await checkInvariants();
  });

  it("can't be edited or deleted, even directly in the database", async () => {
    await purchase({ payments: [{ accountId: ids.bank, amount: 1_000 }] });
    expect(() => t.db.prepare('UPDATE stock_movements SET quantity = 99').run()).toThrow(/cannot be changed/);
    expect(() => t.db.prepare('DELETE FROM stock_movements').run()).toThrow(/cannot be changed/);
    expect(() => t.db.prepare('DELETE FROM purchase_lines').run()).toThrow(/cannot be changed/);
    expect(() => t.db.prepare('UPDATE account_entries SET amount = 1').run()).toThrow(/cannot be changed/);
  });

  it('spreads a discount and extra costs over the lines, in another currency (FR-P2)', async () => {
    await main.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(201);
    await main.put('/api/currencies/EUR/rates', { date: '2026-11-27', rate: parseRate('1.10') }).expect(200);
    const bought = await purchase({
      currencyCode: 'EUR',
      discount: 2_500,
      extraCosts: 1_500,
      lines: [
        { variantId: dressS(), quantity: 2, unitCost: 10_000 },
        { variantId: scarf(), quantity: 1, unitCost: 5_000 },
      ],
    });
    // 250.00 - 25.00 + 15.00 = 240.00 EUR, which is 264.00 USD, shared 200 : 50.
    expect(bought).toMatchObject({ subtotal: 25_000, total: 24_000, totalHome: 26_400, currencyCode: 'EUR' });
    expect(bought.lines.map((line) => line.valueHome)).toEqual([21_120, 5_280]);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ averageCost: 10_560 });
    expect(await balance('EUR')).toMatchObject({ owed: 24_000 });
    await checkInvariants();
  });

  it("doesn't buy a consignor's goods, and gives them no value (FR-G6)", async () => {
    const coat = await main.post('/api/products', { title: 'Coat', sellingPrice: 30_000, ownerSupplierId: ids.consignor }).expect(201);
    const coatVariant = (await get<ProductDetail>(main, `/api/products/${coat.body.id}`)).variants[0]!.id;
    const refused = await main.post('/api/purchases', { supplierId: ids.supplier, date: '2026-11-27', currencyCode: 'USD', lines: [{ variantId: coatVariant, quantity: 1, unitCost: 100 }] }).expect(400);
    expect(refused.body.error.details.fields['lines.0.variantId']).toContain('consignor');
    await main.post('/api/stock/adjustments', { date: '2026-11-27', locationId: ids.store, lines: [{ variantId: coatVariant, quantity: 2, unitCost: 9_000 }] }).expect(201);
    const list = await get<StockListResponse>(main, '/api/stock');
    expect(list.rows.find((row) => row.variantId === coatVariant)).toMatchObject({ total: 2, value: 0, consigned: true });
  });
});

describe('buying on credit (FR-P2, FR-P3)', () => {
  it('records a part paid now, then pays the oldest due first, and keeps the rest as credit', async () => {
    const first = await purchase({ payments: [{ accountId: ids.bank, amount: 3_000 }] });
    expect(first).toMatchObject({ open: 5_000 });
    expect(first.allocations).toEqual([expect.objectContaining({ kind: 'payment', amount: 3_000 })]);
    const second = await purchase({ date: '2026-11-28', lines: [{ variantId: scarf(), quantity: 5, unitCost: 600 }] });
    expect(await balance()).toMatchObject({ owed: 8_000, openPurchases: 8_000, credit: 0 });

    await main.post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-28', accountId: ids.cashUsd, amount: 6_000 }).expect(201);
    expect((await get<PurchaseDetail>(main, `/api/purchases/${first.id}`)).open).toBe(0);
    expect((await get<PurchaseDetail>(main, `/api/purchases/${second.id}`)).open).toBe(2_000);
    await main.post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-28', accountId: ids.cashUsd, amount: 2_500 }).expect(201);
    expect(await balance()).toMatchObject({ owed: -500, openPurchases: 0, credit: 500 });

    // The credit pays the next purchase by itself.
    const third = await purchase({ lines: [{ variantId: scarf(), quantity: 1, unitCost: 700 }] });
    expect(third.open).toBe(200);
    expect(await balance()).toMatchObject({ owed: 200, credit: 0 });

    const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    expect(accounts.find((a) => a.id === ids.bank)!.balance).toBe(-3_000);
    expect(accounts.find((a) => a.id === ids.cashUsd)!.balance).toBe(-8_500);
    await checkInvariants();
  });

  it('lets the Admin choose which purchases a payment pays, and undo it', async () => {
    const first = await purchase();
    const second = await purchase({ date: '2026-11-28' });
    const paid = await main
      .post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-28', accountId: ids.bank, amount: 5_000, allocations: [{ purchaseId: second.id, amount: 5_000 }] })
      .expect(201);
    expect((await get<PurchaseDetail>(main, `/api/purchases/${second.id}`)).open).toBe(3_000);
    const tooMuch = await main
      .post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-28', accountId: ids.bank, amount: 1_000, allocations: [{ purchaseId: first.id, amount: 2_000 }] })
      .expect(400);
    expect(tooMuch.body.error.details.fields['allocations.0.amount']).toBeDefined();
    const allocation = (await get<PurchaseDetail>(main, `/api/purchases/${second.id}`)).allocations[0]!;
    await main.delete(`/api/supplier-allocations/${allocation.id}`).expect(200);
    expect(await balance()).toMatchObject({ owed: 11_000, credit: 5_000 });
    await main.post('/api/supplier-allocations', { purchaseId: first.id, paymentId: paid.body.id, amount: 5_000 }).expect(201);
    expect((await get<PurchaseDetail>(main, `/api/purchases/${first.id}`)).open).toBe(3_000);
    await checkInvariants();
  });

  it('is paid from several accounts, in several currencies', async () => {
    await main.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(201);
    await main.put('/api/currencies/EUR/rates', { date: '2026-11-27', rate: parseRate('1.10') }).expect(200);
    const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    const cashEur = accounts.find((a) => a.name === 'Cash EUR')!.id;
    // €100.00 of scarves: $55.00 in cash is €50.00 at 1.10; €20.00 from the euro drawer; and $30.00 by bank, which the
    // supplier takes as €25.00.
    const bought = await purchase({
      currencyCode: 'EUR',
      lines: [{ variantId: scarf(), quantity: 10, unitCost: 1_000 }],
      payments: [
        { accountId: ids.cashUsd, amount: 5_500 },
        { accountId: cashEur, amount: 2_000 },
        { accountId: ids.bank, amount: 3_000, settles: 2_500, reference: 'TR-9' },
      ],
    });
    expect(bought).toMatchObject({ total: 10_000, totalHome: 11_000, open: 500 });
    expect(bought.allocations.map((allocation) => allocation.amount)).toEqual([5_000, 2_000, 2_500]);
    const payments = (await get<{ payments: SupplierPaymentSummary[] }>(main, '/api/supplier-payments')).payments;
    expect(payments.map((p) => [p.accountName, p.currencyCode, p.amount, p.accountCurrencyCode, p.accountAmount]).reverse()).toEqual([
      ['Cash USD', 'EUR', 5_000, 'USD', 5_500],
      ['Cash EUR', 'EUR', 2_000, null, null],
      ['Bank account', 'EUR', 2_500, 'USD', 3_000],
    ]);
    // The money left each account in its own currency; the supplier is owed the rest in euros.
    const after = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    expect([ids.cashUsd, cashEur, ids.bank].map((id) => after.find((a) => a.id === id)!.balance)).toEqual([-5_500, -2_000, -3_000]);
    expect(await balance('EUR')).toMatchObject({ owed: 500 });
    // The rate the bank payment worked out at: €25.00 for $30.00 is 1.20.
    expect(t.db.prepare('SELECT rate FROM supplier_payments WHERE account_amount = 3000').get()).toEqual({ rate: parseRate('1.2') });

    // A payment entered by mistake is reversed: the dollars go back into the drawer.
    const cashPayment = payments.find((p) => p.accountName === 'Cash USD')!;
    await main.post(`/api/supplier-payments/${cashPayment.id}/reverse`, { reason: 'Paid twice' }).expect(200);
    expect((await get<MoneyAccountSummary[]>(main, '/api/money-accounts')).find((a) => a.id === ids.cashUsd)!.balance).toBe(0);
    expect(await balance('EUR')).toMatchObject({ owed: 5_500 });
    // The rest, paid later in dollars from the bank: it pays off euros at the day's rate.
    await main.post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-27', accountId: ids.bank, amount: 6_050, currencyCode: 'EUR' }).expect(201);
    expect(await balance('EUR')).toMatchObject({ owed: 0 });
    expect((await get<PurchaseDetail>(main, `/api/purchases/${bought.id}`)).open).toBe(0);
    // Without a rate for the day, it can't be converted.
    const noRate = await main.post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-20', accountId: ids.bank, amount: 100, currencyCode: 'EUR' }).expect(400);
    expect(noRate.body.error.details.fields.rate).toContain('no rate');
    const noPurchaseRate = await main.post('/api/purchases', { supplierId: ids.supplier, date: '2026-11-20', currencyCode: 'EUR', lines: [{ variantId: scarf(), quantity: 1, unitCost: 100 }] }).expect(400);
    expect(noPurchaseRate.body.error.details.fields.rate).toContain('no rate');
    await checkInvariants();
  });

  it('lists what is due, and keeps a statement with a running balance (FR-P5)', async () => {
    await purchase({ date: '2026-10-20' }); // due 2026-11-19: overdue
    await purchase({ date: '2026-11-01', lines: [{ variantId: scarf(), quantity: 2, unitCost: 500 }] }); // due 2026-12-01: soon
    await purchase({ date: '2026-11-27' }); // due 2026-12-27: later
    const due = await get<PayableDue[]>(main, '/api/payables/due');
    expect(due.map((item) => [item.number, item.daysOverdue])).toEqual([
      ['P-2026-000001', 8],
      ['P-2026-000002', -4],
    ]);
    expect(await balance()).toMatchObject({ overdue: 8_000, dueSoon: 1_000 });
    await main.post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-25', accountId: ids.bank, amount: 4_000, reference: 'TR-77' }).expect(201);
    const statement = await get<SupplierStatement>(main, `/api/suppliers/${ids.supplier}/statement?currency=USD&from=2026-11-01`);
    expect(statement.opening).toBe(8_000);
    expect(statement.rows.map((row) => [row.kind, row.increase, row.decrease, row.balance])).toEqual([
      ['purchase', 1_000, 0, 9_000],
      ['payment', 0, 4_000, 5_000],
      ['purchase', 8_000, 0, 13_000],
    ]);
    expect(statement.closing).toBe(13_000);
  });
});

describe('returns to suppliers (FR-P4)', () => {
  it('takes goods out at average cost and reduces what we owe, or brings the money back', async () => {
    const bought = await purchase();
    const credit = await main
      .post('/api/supplier-returns', {
        supplierId: ids.supplier,
        purchaseId: bought.id,
        date: '2026-11-28',
        reason: 'wrong_item',
        currencyCode: 'USD',
        settlement: 'credit',
        lines: [{ variantId: dressS(), locationId: ids.store, quantity: 2, unitPrice: 800 }],
      })
      .expect(201);
    expect(await balance()).toMatchObject({ owed: 6_400, openPurchases: 6_400, credit: 0 });
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 8 });
    expect((await get<PurchaseDetail>(main, `/api/purchases/${bought.id}`)).lines[0]!.returned).toBe(2);

    await main
      .post('/api/supplier-returns', {
        supplierId: ids.supplier,
        purchaseId: bought.id,
        date: '2026-11-28',
        reason: 'unsold',
        currencyCode: 'USD',
        settlement: 'refund',
        refundAccountId: ids.cashUsd,
        lines: [{ variantId: dressS(), locationId: ids.store, quantity: 1, unitPrice: 800 }],
      })
      .expect(201);
    expect(await balance()).toMatchObject({ owed: 6_400 });
    const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    expect(accounts.find((a) => a.id === ids.cashUsd)!.balance).toBe(800);

    const tooMany = await main
      .post('/api/supplier-returns', {
        supplierId: ids.supplier,
        purchaseId: bought.id,
        date: '2026-11-28',
        reason: 'unsold',
        currencyCode: 'USD',
        settlement: 'credit',
        lines: [{ variantId: dressS(), locationId: ids.store, quantity: 8, unitPrice: 800 }],
      })
      .expect(409);
    expect(tooMany.body.error.message).toContain('(7)');

    await main.post(`/api/supplier-returns/${credit.body.id}/reverse`, { reason: 'Entered twice' }).expect(200);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 9 });
    expect(await balance()).toMatchObject({ owed: 8_000 });
    await checkInvariants();
  });
});

describe('reversing a purchase (FR-P6)', () => {
  it('is refused while payments are set against it, or once its goods have left stock', async () => {
    const bought = await purchase({ payments: [{ accountId: ids.bank, amount: 1_000 }] });
    expect(bought.reverseBlock).toContain('Undo those first');
    await main.post(`/api/purchases/${bought.id}/reverse`, { reason: 'Wrong supplier' }).expect(409);
    await main.delete(`/api/supplier-allocations/${bought.allocations[0]!.id}`).expect(200);
    await main.post(`/api/purchases/${bought.id}/reverse`, { reason: 'Wrong supplier' }).expect(200);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 0 });
    expect(await balance()).toMatchObject({ owed: -1_000, credit: 1_000 });
    const movements = await get<MovementListResponse>(main, `/api/stock/movements?variantId=${dressS()}`);
    expect(movements.movements.map((m) => [m.kind, m.quantity, m.value, m.docNumber])).toEqual([
      ['purchase_reversal', -10, -8_000, 'P-2026-000001'],
      ['purchase', 10, 8_000, 'P-2026-000001'],
    ]);

    const again = await purchase();
    expect(again.open).toBe(7_000);
    await main.post('/api/damage-reports', { variantId: dressS(), quantity: 1, reasonId: 1 }).expect(201);
    await main.delete(`/api/supplier-allocations/${again.allocations[0]!.id}`).expect(200);
    const late = await get<PurchaseDetail>(main, `/api/purchases/${again.id}`);
    expect(late.reverseBlock).toContain('left stock');
    await checkInvariants();
  });
});

describe('damaged goods (FR-G8)', () => {
  it('lets the clerk report damage, and the Admin decide', async () => {
    await purchase();
    const counter = await setUpClerk(t, main);
    const reported = await counter.post('/api/damage-reports', { variantId: dressS(), quantity: 2, reasonId: 1, note: 'Torn seam' }).expect(201);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 8, damaged: 2 });
    const [report] = await get<DamageReport[]>(counter, '/api/damage-reports?status=open');
    expect(report).toMatchObject({ number: 'DMG-2026-000001', status: 'open', reasonName: 'Torn' });
    expect(report).not.toHaveProperty('value');
    await counter.post(`/api/damage-reports/${reported.body.id}/decision`, { decision: 'write_off' }).expect(403);
    await counter.post('/api/damage-reports', { variantId: dressS(), quantity: 20, reasonId: 1 }).expect(409);

    await main.post(`/api/damage-reports/${reported.body.id}/decision`, { decision: 'for_sale' }).expect(400);
    await main.post(`/api/damage-reports/${reported.body.id}/decision`, { decision: 'write_off', note: 'Not worth repairing' }).expect(200);
    await main.post(`/api/damage-reports/${reported.body.id}/decision`, { decision: 'repaired' }).expect(409);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 8, damaged: 0, averageCost: 800 });

    const second = await main.post('/api/damage-reports', { variantId: dressS(), quantity: 1, reasonId: 2 }).expect(201);
    await main.post(`/api/damage-reports/${second.body.id}/decision`, { decision: 'for_sale', salePrice: 5_000 }).expect(200);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 8, damaged: 0 });
    const decided = await get<DamageReport>(main, `/api/damage-reports/${second.body.id}`);
    expect(decided).toMatchObject({ status: 'for_sale', salePrice: 5_000, value: 800 });
    await checkInvariants();
  });

  it('returns damaged goods to the supplier from the Damaged location', async () => {
    const bought = await purchase();
    const reported = await main.post('/api/damage-reports', { variantId: dressS(), quantity: 1, reasonId: 3 }).expect(201);
    const body = {
      supplierId: ids.supplier,
      purchaseId: bought.id,
      date: '2026-11-28',
      reason: 'damaged',
      currencyCode: 'USD',
      settlement: 'credit',
      damageReportId: reported.body.id,
      lines: [{ variantId: dressS(), locationId: ids.store, quantity: 1, unitPrice: 800 }],
    };
    await main.post('/api/supplier-returns', body).expect(400);
    await main.post('/api/supplier-returns', { ...body, lines: [{ ...body.lines[0], locationId: ids.damaged }] }).expect(201);
    expect(await get<DamageReport>(main, `/api/damage-reports/${reported.body.id}`)).toMatchObject({ status: 'returned' });
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 9, damaged: 0 });
    await checkInvariants();
  });
});

describe('stock counts (FR-G9)', () => {
  it('posts the differences from what is on hand, as gains and losses at cost', async () => {
    await purchase();
    await purchase({ lines: [{ variantId: scarf(), quantity: 4, unitCost: 700 }] });
    const started = await main.post('/api/stock-counts', { locationId: ids.store, scope: 'all' }).expect(201);
    let count = await get<StockCountDetail>(main, `/api/stock-counts/${started.body.id}`);
    expect(count.rows.map((row) => [row.sku, row.expected, row.counted])).toEqual([
      ['10001-S', 10, null],
      ['10001-M', 0, null],
      ['10002', 4, null],
    ]);
    await main.put(`/api/stock-counts/${started.body.id}/lines`, { lines: [{ variantId: dressS(), counted: 8 }, { variantId: scarf(), counted: 5 }] }).expect(200);
    const posted = await main.post(`/api/stock-counts/${started.body.id}/post`, {}).expect(200);
    expect(posted.body).toEqual({ gained: 1, lost: 2, value: 700 - 1_600 });
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 8 });
    expect(await variant(ids.scarf.id, scarf())).toMatchObject({ onHand: 5, averageCost: 700 });
    count = await get<StockCountDetail>(main, `/api/stock-counts/${started.body.id}`);
    expect(count).toMatchObject({ status: 'posted', counted: 2 });
    expect(count.rows.find((row) => row.variantId === dressS())).toMatchObject({ expected: 10, counted: 8 });
    await main.put(`/api/stock-counts/${started.body.id}/lines`, { lines: [] }).expect(409);
    await checkInvariants();
  });

  it('can set what nobody counted to zero', async () => {
    await purchase();
    const started = await main.post('/api/stock-counts', { locationId: ids.store, scope: 'all' }).expect(201);
    await main.post(`/api/stock-counts/${started.body.id}/post`, { zeroUncounted: true }).expect(200);
    expect(await variant(ids.dress.id, dressS())).toMatchObject({ onHand: 0 });
    await checkInvariants();
  });
});

describe('what the clerk sees', () => {
  it('shows stock and finds items by barcode, without costs or buying', async () => {
    await purchase();
    const counter = await setUpClerk(t, main);
    const barcode = ids.dress.variants[0]!.barcode!;
    const hits = await get<VariantHit[]>(counter, `/api/variants/search?q=${barcode}`);
    expect(hits).toEqual([expect.objectContaining({ variantId: dressS(), onHand: 10, sizeName: 'S' })]);
    expect(hits[0]).not.toHaveProperty('unitCost');
    const stock = await counter.get('/api/stock').expect(200);
    expect(JSON.stringify(stock.body)).not.toMatch(/value|unitCost|supplier/i);
    expect((await get<ProductDetail>(counter, `/api/products/${ids.dress.id}`)).variants[0]).not.toHaveProperty('averageCost');
    await counter.get('/api/stock/movements').expect(403);
    await counter.get('/api/purchases').expect(403);
    await counter.get('/api/payables').expect(403);
    await counter.post('/api/stock/adjustments', { date: '2026-11-27', locationId: ids.store, lines: [{ variantId: scarf(), quantity: 1 }] }).expect(403);
    await counter.post('/api/stock-counts', { locationId: ids.store, scope: 'all' }).expect(403);
  });
});

describe('supplier account', () => {
  it('shows balances, open purchases and unused credits', async () => {
    await purchase();
    await main.post('/api/supplier-payments', { supplierId: ids.supplier, date: '2026-11-28', accountId: ids.bank, amount: 10_000 }).expect(201);
    const account = await get<SupplierAccount>(main, `/api/suppliers/${ids.supplier}/account`);
    expect(account.balances).toEqual([expect.objectContaining({ currencyCode: 'USD', owed: -2_000, credit: 2_000, openPurchases: 0 })]);
    expect(account.openPurchases).toEqual([]);
    expect(account.credits).toEqual([expect.objectContaining({ kind: 'payment', number: 'PAY-2026-000001', unallocated: 2_000 })]);
  });
});
