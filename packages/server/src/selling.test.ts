/** Phase 4: a day at the counter through the API — sales, payments, approvals, deliveries, returns and the day close. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  parseRate,
  type CourierBalance,
  type CustomerDetail,
  type DayCloseDraft,
  type DayCloseSummary,
  type DeliveryDetail,
  type Location,
  type MoneyAccountSummary,
  type PaymentMethodSummary,
  type ProductDetail,
  type ReturnDetail,
  type SaleDetail,
  type SaleListResponse,
} from '@sm/shared';
import { createTestApp, setUpClerk, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
const get = async <T>(browser: Browser, url: string) => (await browser.get(url).expect(200)).body as T;
const DAY = 24 * 60 * 60 * 1000;

let ids: {
  dress: ProductDetail;
  scarf: ProductDetail;
  cash: number;
  visa: number;
  cashUsd: number;
  cashEur: number;
  terminal: number;
  store: number;
  damaged: number;
};

beforeEach(async () => {
  t = createTestApp();
  main = await setUpStore(t);
  await main.put('/api/settings/store', { storeName: 'Test store', idleLockMinutes: 60 }).expect(200);
  await main.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(201);
  await main.put('/api/currencies/EUR/rates', { date: '2026-11-27', rate: parseRate('1.10') }).expect(200);
  const scales = await get<Array<{ name: string; id: number; sizes: Array<{ id: number; name: string }> }>>(main, '/api/size-scales');
  const letters = scales.find((s) => s.name === 'Letters')!;
  const dress = await main.post('/api/products', { title: 'Dress', sellingPrice: 10_000, costPrice: 4_000, sizeScaleId: letters.id, sizeIds: letters.sizes.slice(1, 3).map((s) => s.id) }).expect(201);
  const scarf = await main.post('/api/products', { title: 'Scarf', sellingPrice: 2_500, costPrice: 1_000 }).expect(201);
  const locations = await get<Location[]>(main, '/api/locations');
  ids = {
    dress: await get<ProductDetail>(main, `/api/products/${dress.body.id}`),
    scarf: await get<ProductDetail>(main, `/api/products/${scarf.body.id}`),
    ...(await (async () => {
      const methods = await get<PaymentMethodSummary[]>(main, '/api/payment-methods');
      const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
      return {
        cash: methods.find((m) => m.type === 'cash')!.id,
        visa: methods.find((m) => m.name === 'Visa')!.id,
        cashUsd: accounts.find((a) => a.name === 'Cash USD')!.id,
        cashEur: accounts.find((a) => a.name === 'Cash EUR')!.id,
        terminal: accounts.find((a) => a.name === 'Card terminal')!.id,
      };
    })()),
    store: locations.find((l) => l.kind === 'store')!.id,
    damaged: locations.find((l) => l.kind === 'damaged')!.id,
  };
  await main
    .post('/api/stock/adjustments', {
      date: '2026-11-27',
      locationId: ids.store,
      lines: [
        { variantId: dressS(), quantity: 5, unitCost: 4_000 },
        { variantId: dressM(), quantity: 5, unitCost: 4_000 },
        { variantId: scarfV(), quantity: 10, unitCost: 1_000 },
      ],
    })
    .expect(201);
});
afterEach(() => t.close());

const dressS = () => ids.dress.variants[0]!.id;
const dressM = () => ids.dress.variants[1]!.id;
const scarfV = () => ids.scarf.variants[0]!.id;
const cashUsd = (amount: number) => ({ methodId: ids.cash, currencyCode: 'USD', amount });

async function sell(browser: Browser, body: Record<string, unknown>, status = 201) {
  const response = await browser.post('/api/sales', { heightCm: 165, weightKg: 55, lines: [{ variantId: dressS(), quantity: 1 }], ...body }).expect(status);
  return status === 201 ? get<SaleDetail>(browser === main ? main : browser, `/api/sales/${response.body.id}`) : (response.body as { error: { code: string; message: string; details: Record<string, unknown> } });
}
const sale = (body: Record<string, unknown>) => sell(main, body) as Promise<SaleDetail>;
const refused = (browser: Browser, body: Record<string, unknown>, status = 403) => sell(browser, body, status) as Promise<{ error: { code: string; message: string; details: Record<string, unknown> } }>;
const balance = async (accountId: number) => (await get<MoneyAccountSummary[]>(main, '/api/money-accounts')).find((a) => a.id === accountId)!.balance;
const onHand = async (product: ProductDetail, variantId: number) => (await get<ProductDetail>(main, `/api/products/${product.id}`)).variants.find((v) => v.id === variantId)!;

/** Stock equals the ledger, every account equals its opening plus its entries, and money of each sale adds up. */
function checkInvariants() {
  expect(t.db.prepare('SELECT variant_id, location_id, sum(quantity) AS q FROM stock_movements GROUP BY 1, 2 HAVING q <> 0 ORDER BY 1, 2').all()).toEqual(
    t.db.prepare('SELECT variant_id, location_id, quantity AS q FROM stock_levels WHERE quantity <> 0 ORDER BY 1, 2').all(),
  );
  const unbalanced = t.db
    .prepare(
      `SELECT s.number, s.total, s.cod_amount, (SELECT ifnull(sum(home_amount), 0) FROM sale_payments p WHERE p.sale_id = s.id AND p.kind IN ('payment', 'change', 'exchange')) AS paid
       FROM sales s WHERE s.status = 'completed'`,
    )
    .all() as Array<{ number: string; total: number; cod_amount: number; paid: number }>;
  for (const row of unbalanced) expect(row.paid + row.cod_amount).toBe(row.total);
}

describe('selling at the counter (FR-S1 to FR-S6, FR-C4)', () => {
  it('saves a cash sale with change, its cost, and the customer’s new measurements', async () => {
    const customer = await main.post('/api/customers', { name: 'Anna', phone: '99112233', heightCm: 160, weightKg: 52 }).expect(201);
    const sold = await sale({ customerId: customer.body.id, heightCm: 162, weightKg: 54, lines: [{ variantId: dressS(), quantity: 2 }], payments: [cashUsd(25_000)] });
    expect(sold).toMatchObject({ number: 'S-2026-000001', channel: 'store', total: 20_000, paid: 20_000, customerName: 'Anna', heightCm: 162 });
    expect(sold.lines[0]).toMatchObject({ quantity: 2, listPrice: 10_000, net: 20_000, cost: 8_000, title: 'Dress', sizeName: 'S' });
    expect(sold.payments.map((p) => [p.kind, p.amount])).toEqual([
      ['payment', 25_000],
      ['change', -5_000],
    ]);
    expect(await balance(ids.cashUsd)).toBe(20_000);
    expect((await onHand(ids.dress, dressS())).onHand).toBe(3);
    const profile = await get<CustomerDetail>(main, `/api/customers/${customer.body.id}`);
    expect(profile).toMatchObject({ heightCm: 162, weightKg: 54 });
    expect(profile.measurements[0]).toMatchObject({ source: 'sale', heightCm: 162 });
    checkInvariants();
  });

  it('takes a split payment in two currencies, and gives change in either', async () => {
    // 200.00 due: EUR 100.00 in cash is 110.00, and 100.00 by Visa: 10.00 change, given in EUR.
    const sold = await sale({
      lines: [{ variantId: dressS(), quantity: 2 }],
      payments: [{ methodId: ids.cash, currencyCode: 'EUR', amount: 10_000 }, { methodId: ids.visa, currencyCode: 'USD', amount: 10_000 }],
      changeCurrency: 'EUR',
    });
    expect(sold.payments.map((p) => [p.kind, p.currencyCode, p.amount, p.homeAmount])).toEqual([
      ['payment', 'EUR', 10_000, 11_000],
      ['payment', 'USD', 10_000, 10_000],
      ['change', 'EUR', -909, -1_000],
    ]);
    expect(await balance(ids.cashEur)).toBe(10_000 - 909);
    expect(await balance(ids.terminal)).toBe(10_000);

    const cardOver = await refused(main, { payments: [{ methodId: ids.visa, currencyCode: 'USD', amount: 12_000 }] }, 400);
    expect(cardOver.error.details).toMatchObject({ fields: { payments: expect.stringContaining('only cash') } });
    await refused(main, { payments: [cashUsd(5_000)] }, 400);
    await refused(main, { payments: [{ methodId: ids.visa, currencyCode: 'EUR', amount: 10_000 }] }, 400);
    checkInvariants();
  });

  it('shares a sale discount over the lines, and keeps damaged-price sales apart', async () => {
    const sold = await sale({
      lines: [
        { variantId: dressS(), quantity: 1, discount: { kind: 'percent', value: 500 } },
        { variantId: scarfV(), quantity: 2 },
      ],
      saleDiscount: { kind: 'amount', value: 1_450 },
      payments: [cashUsd(13_050)],
    });
    // 95.00 and 50.00, then 14.50 off shared 95 : 50.
    expect(sold.lines.map((l) => [l.lineDiscount, l.saleDiscount, l.net])).toEqual([
      [500, 950, 8_550],
      [0, 500, 4_500],
    ]);
    expect(sold).toMatchObject({ listTotal: 15_000, total: 13_050, discount: 1_950 });

    const report = await main.post('/api/damage-reports', { variantId: dressM(), quantity: 1, reasonId: 1 }).expect(201);
    await main.post(`/api/damage-reports/${report.body.id}/decision`, { decision: 'for_sale', salePrice: 6_000 }).expect(200);
    const damagedSale = await sale({ lines: [{ variantId: dressM(), quantity: 1, damageReportId: report.body.id }], payments: [cashUsd(6_000)] });
    expect(damagedSale.lines[0]).toMatchObject({ listPrice: 6_000, net: 6_000, damaged: true });
    await refused(main, { lines: [{ variantId: dressM(), quantity: 1, damageReportId: report.body.id }], payments: [cashUsd(6_000)] }, 400);
  });

  it('records what a consignor gets for their goods (FR-N2)', async () => {
    const anna = await main
      .post('/api/suppliers', { name: 'Anna', currencyCode: 'USD', sellsToUs: false, consignsToUs: true, payoutRule: { kind: 'consignor_percent', value: 6_000 } })
      .expect(201);
    const coat = await main.post('/api/products', { title: 'Coat', sellingPrice: 30_000, ownerSupplierId: anna.body.id }).expect(201);
    const coatVariant = (await get<ProductDetail>(main, `/api/products/${coat.body.id}`)).variants[0]!.id;
    await main.post('/api/stock/adjustments', { date: '2026-11-27', locationId: ids.store, lines: [{ variantId: coatVariant, quantity: 1 }] }).expect(201);
    const sold = await sale({ lines: [{ variantId: coatVariant, quantity: 1, discount: { kind: 'amount', value: 3_000 } }], payments: [cashUsd(27_000)] });
    expect(sold.lines[0]).toMatchObject({ net: 27_000, payout: 16_200, cost: 16_200, consignorName: 'Anna' });
  });
});

describe('the clerk and the Admin’s approval (FR-A3, FR-A4, FR-G7)', () => {
  it('lets the clerk discount up to the limit, and asks for the Admin beyond it', async () => {
    await main.post('/api/me/pin', { currentPassword: 'admin-pass-123', pin: '2468' }).expect(200);
    const counter = await setUpClerk(t, main);
    const ten = { lines: [{ variantId: dressS(), quantity: 1, discount: { kind: 'percent', value: 1_000 } }], payments: [cashUsd(9_000)] };
    await sell(counter, ten);
    const fifteen = { lines: [{ variantId: dressS(), quantity: 1, discount: { kind: 'percent', value: 1_500 } }], payments: [cashUsd(8_500)] };
    const needs = await refused(counter, fifteen);
    expect(needs.error).toMatchObject({ code: 'APPROVAL_REQUIRED', details: { kind: 'discount', value: 1_500 } });

    // Admin is here: the PIN on the clerk's screen.
    await counter.post('/api/approvals/pin', { kind: 'discount', value: 1_500, summary: 'Regular customer', pin: '1111' }).expect(401);
    const byPin = await counter.post('/api/approvals/pin', { kind: 'discount', value: 1_500, summary: 'Regular customer', pin: '2468' }).expect(201);
    await sell(counter, { ...fifteen, approvalIds: [byPin.body.id] });
    await refused(counter, { ...fifteen, approvalIds: [byPin.body.id] });

    // Ask the Admin: a request the Admin approves from their PC.
    const asked = await counter.post('/api/approvals', { kind: 'discount', value: 2_000, summary: '20% for a damaged button' }).expect(201);
    expect((await get<Array<{ id: number; requestedBy: string }>>(main, '/api/approvals/pending')).map((a) => [a.id, a.requestedBy])).toEqual([[asked.body.id, 'Clerk']]);
    await refused(counter, { ...fifteen, approvalIds: [asked.body.id] });
    await counter.post(`/api/approvals/${asked.body.id}/decide`, { approve: true }).expect(403);
    await main.post(`/api/approvals/${asked.body.id}/decide`, { approve: true, note: 'OK' }).expect(200);
    expect(await get<{ status: string }>(counter, `/api/approvals/${asked.body.id}`)).toMatchObject({ status: 'approved' });
    const tooBig = { lines: [{ variantId: dressS(), quantity: 1, discount: { kind: 'percent', value: 2_500 } }], payments: [cashUsd(7_500)] };
    await refused(counter, { ...tooBig, approvalIds: [asked.body.id] });
    await sell(counter, { ...fifteen, approvalIds: [asked.body.id] });
    checkInvariants();
  });

  it('only sells more than is on hand with a reason, or the Admin’s approval', async () => {
    const counter = await setUpClerk(t, main);
    const seven = { lines: [{ variantId: dressS(), quantity: 7 }], payments: [cashUsd(70_000)] };
    expect((await refused(counter, seven)).error.details).toMatchObject({ kind: 'oversell', value: 2 });
    expect((await refused(main, seven, 409)).error.message).toContain('Give a reason');
    const sold = await sale({ ...seven, oversellReason: 'Two were on the rail, never entered' });
    expect(sold.lines[0]).toMatchObject({ oversold: true });
    expect((await onHand(ids.dress, dressS())).onHand).toBe(-2);
  });

  it('shows the clerk only their own sales today, without costs', async () => {
    await sale({ payments: [cashUsd(10_000)] });
    const counter = await setUpClerk(t, main);
    const mine = await sell(counter, { payments: [cashUsd(10_000)] });
    const list = await get<SaleListResponse>(counter, '/api/sales');
    expect(list.sales.map((s) => s.id)).toEqual([(mine as SaleDetail).id]);
    expect((await get<SaleListResponse>(main, '/api/sales')).total).toBe(2);
    const detail = await counter.get(`/api/sales/${(mine as SaleDetail).id}`).expect(200);
    expect(JSON.stringify(detail.body)).not.toMatch(/"cost"|"payout"/);
    expect(await get<{ sales: number; total: number }>(counter, '/api/my-day')).toMatchObject({ sales: 1, total: 10_000 });
    await counter.get('/api/day-closes').expect(403);
  });
});

describe('voids (FR-S9)', () => {
  it('puts the stock and the money back, today only, and needs the Admin for a clerk', async () => {
    const sold = await sale({ payments: [{ methodId: ids.visa, currencyCode: 'USD', amount: 10_000 }] });
    const counter = await setUpClerk(t, main);
    const needs = await counter.post(`/api/sales/${sold.id}/void`, { reason: 'Wrong item' }).expect(403);
    expect(needs.body.error).toMatchObject({ code: 'APPROVAL_REQUIRED', details: { kind: 'void', subjectId: sold.id } });
    await main.post(`/api/sales/${sold.id}/void`, { reason: 'Wrong item' }).expect(200);
    expect(await get<SaleDetail>(main, `/api/sales/${sold.id}`)).toMatchObject({ status: 'voided', voidReason: 'Wrong item' });
    expect((await onHand(ids.dress, dressS())).onHand).toBe(5);
    expect(await balance(ids.terminal)).toBe(0);
    await main.post(`/api/sales/${sold.id}/void`, { reason: 'Again' }).expect(409);

    const yesterday = await sale({ payments: [cashUsd(10_000)] });
    t.clock.advance(DAY);
    await main.post('/api/auth/sign-in', { username: 'admin', password: 'admin-pass-123' }).expect(200);
    const late = await main.post(`/api/sales/${yesterday.id}/void`, { reason: 'Late' }).expect(409);
    expect(late.body.error.message).toContain('return');
    checkInvariants();
  });
});

describe('deliveries and cash on delivery (FR-S10 to FR-S12)', () => {
  it('collects the rest on delivery, then takes the courier’s handover', async () => {
    const courier = await main.post('/api/couriers', { name: 'Bat', kind: 'staff', defaultFee: 500 }).expect(201);
    const sold = await sale({
      channel: 'delivery',
      delivery: { address: '5th district, 12-34', phone: '99001122', fee: 800, courierCost: 500 },
      payments: [cashUsd(3_000)],
    });
    expect(sold).toMatchObject({ total: 10_800, cod: 7_800, deliveryFee: 800 });
    expect(sold.delivery).toMatchObject({ status: 'waiting', cod: 7_800 });
    const id = sold.delivery!.id;
    await main.patch(`/api/deliveries/${id}`, { status: 'out' }).expect(400);
    await main.patch(`/api/deliveries/${id}`, { status: 'out', courierId: courier.body.id }).expect(200);
    await main.patch(`/api/deliveries/${id}`, { status: 'delivered' }).expect(200);
    expect(await get<SaleDetail>(main, `/api/sales/${sold.id}`)).toMatchObject({ cod: 0, paid: 10_800 });
    let balances = await get<CourierBalance[]>(main, '/api/courier-balances');
    expect(balances).toEqual([expect.objectContaining({ courierName: 'Bat', held: 7_800, feesOwed: 500 })]);

    await main.post('/api/courier-handovers', { courierId: courier.body.id, accountId: ids.cashUsd, cashAmount: 7_800, feesKept: 500 }).expect(400);
    await main.post('/api/courier-handovers', { courierId: courier.body.id, accountId: ids.cashUsd, cashAmount: 7_300, feesKept: 500 }).expect(201);
    balances = await get<CourierBalance[]>(main, '/api/courier-balances');
    expect(balances).toEqual([]);
    expect(await balance(ids.cashUsd)).toBe(3_000 + 7_300);
    checkInvariants();
  });

  it('brings the goods back and refunds what was paid when a delivery fails', async () => {
    const courier = await main.post('/api/couriers', { name: 'Bat', kind: 'staff' }).expect(201);
    const sold = await sale({ channel: 'delivery', delivery: { address: 'Somewhere', phone: '1', courierId: courier.body.id }, payments: [cashUsd(10_000)] });
    await main.patch(`/api/deliveries/${sold.delivery!.id}`, { status: 'out' }).expect(200);
    await main.patch(`/api/deliveries/${sold.delivery!.id}`, { status: 'failed', reason: 'Nobody home' }).expect(200);
    expect(await get<SaleDetail>(main, `/api/sales/${sold.id}`)).toMatchObject({ status: 'failed' });
    expect((await onHand(ids.dress, dressS())).onHand).toBe(5);
    expect(await balance(ids.cashUsd)).toBe(0);
    const open = await get<DeliveryDetail[]>(main, '/api/deliveries');
    expect(open).toEqual([]);
    await main.post('/api/returns', { saleId: sold.id, reasonId: 1, lines: [{ saleLineId: sold.lines[0]!.id, variantId: dressS(), quantity: 1, condition: 'resell' }] }).expect(409);
    checkInvariants();
  });
});

describe('returns and exchanges (FR-S13 to FR-S16)', () => {
  it('refunds the price paid after discounts, puts the goods back at their cost, and keeps count', async () => {
    const sold = await sale({ lines: [{ variantId: dressS(), quantity: 3 }], saleDiscount: { kind: 'amount', value: 1_000 }, payments: [cashUsd(29_000)] });
    const line = sold.lines[0]!;
    const back = await main
      .post('/api/returns', { saleId: sold.id, reasonId: 1, lines: [{ saleLineId: line.id, variantId: dressS(), quantity: 1, condition: 'resell' }], refunds: [cashUsd(9_667)] })
      .expect(201);
    const record = await get<ReturnDetail>(main, `/api/returns/${back.body.id}`);
    expect(record).toMatchObject({ number: 'R-2026-000001', credit: 9_667, refunded: 9_667, reasonName: 'Wrong size' });
    expect((await onHand(ids.dress, dressS())).onHand).toBe(3);
    // The last two take exactly what is left: 290.00 - 96.67 = 193.33.
    await main
      .post('/api/returns', { saleId: sold.id, reasonId: 2, lines: [{ saleLineId: line.id, variantId: dressS(), quantity: 2, condition: 'damaged' }], refunds: [cashUsd(19_000)] })
      .expect(400);
    await main
      .post('/api/returns', { saleId: sold.id, reasonId: 2, lines: [{ saleLineId: line.id, variantId: dressS(), quantity: 2, condition: 'damaged' }], refunds: [cashUsd(19_333)] })
      .expect(201);
    expect(await onHand(ids.dress, dressS())).toMatchObject({ onHand: 3, damaged: 2 });
    expect(await balance(ids.cashUsd)).toBe(0);
    const left = await main.post('/api/returns', { saleId: sold.id, reasonId: 1, lines: [{ saleLineId: line.id, variantId: dressS(), quantity: 1, condition: 'resell' }], refunds: [] }).expect(400);
    expect(left.body.error.details.fields['lines.0.quantity']).toContain('Only 0');
    const ledger = t.db.prepare("SELECT sum(value) AS v FROM stock_movements WHERE variant_id = ?").get(dressS()) as { v: number };
    expect(ledger.v).toBe(5 * 4_000);
    checkInvariants();
  });

  it('needs the Admin for a clerk’s late return, or one without the sale', async () => {
    const sold = await sale({ payments: [cashUsd(10_000)] });
    const counter = await setUpClerk(t, main);
    t.clock.advance(15 * DAY);
    await counter.post('/api/auth/sign-in', { username: 'clerk', password: 'clerk-own-pass-1' }).expect(200);
    await main.post('/api/auth/sign-in', { username: 'admin', password: 'admin-pass-123' }).expect(200);
    const body = { saleId: sold.id, reasonId: 1, lines: [{ saleLineId: sold.lines[0]!.id, variantId: dressS(), quantity: 1, condition: 'resell' }], refunds: [cashUsd(10_000)] };
    const needs = await counter.post('/api/returns', body).expect(403);
    expect(needs.body.error.details).toMatchObject({ kind: 'return', subjectId: sold.id, value: 10_000 });
    const asked = await counter.post('/api/approvals', { kind: 'return', subjectId: sold.id, value: 10_000, summary: 'Late return' }).expect(201);
    await main.post(`/api/approvals/${asked.body.id}/decide`, { approve: true }).expect(200);
    await counter.post('/api/returns', { ...body, approvalId: asked.body.id }).expect(201);
    const noSale = await counter.post('/api/returns', { reasonId: 1, lines: [{ variantId: scarfV(), quantity: 1, condition: 'resell', unitRefund: 2_500 }], refunds: [cashUsd(2_500)] }).expect(403);
    expect(noSale.body.error.details).toMatchObject({ kind: 'return', subjectId: null });
  });

  it('exchanges a size, paying the difference or refunding it (FR-S15)', async () => {
    const sold = await sale({ lines: [{ variantId: dressS(), quantity: 1 }], payments: [cashUsd(10_000)] });
    const giveBack = { saleId: sold.id, reasonId: 1, lines: [{ saleLineId: sold.lines[0]!.id, variantId: dressS(), quantity: 1, condition: 'resell' }] };
    const swap = await main
      .post('/api/exchanges', {
        return: giveBack,
        sale: { heightCm: 165, weightKg: 55, lines: [{ variantId: dressM(), quantity: 1 }, { variantId: scarfV(), quantity: 1 }], payments: [{ methodId: ids.visa, currencyCode: 'USD', amount: 2_500 }] },
      })
      .expect(201);
    const newSale = await get<SaleDetail>(main, `/api/sales/${swap.body.saleId}`);
    expect(newSale.payments.map((p) => [p.kind, p.homeAmount])).toEqual([
      ['exchange', 10_000],
      ['payment', 2_500],
    ]);
    expect(await get<ReturnDetail>(main, `/api/returns/${swap.body.returnId}`)).toMatchObject({ credit: 10_000, refunded: 0, exchangeSaleNumber: newSale.number });
    expect((await onHand(ids.dress, dressS())).onHand).toBe(5);
    expect((await onHand(ids.dress, dressM())).onHand).toBe(4);

    // Swapping the scarf for nothing dearer: a cheaper item, and the rest back in cash.
    const scarfLine = newSale.lines.find((l) => l.variantId === scarfV())!;
    const cheaper = await main
      .post('/api/exchanges', {
        return: { saleId: newSale.id, reasonId: 3, lines: [{ saleLineId: scarfLine.id, variantId: scarfV(), quantity: 1, condition: 'resell' }], refunds: [cashUsd(500)] },
        sale: { heightCm: 165, weightKg: 55, lines: [{ variantId: scarfV(), quantity: 1, discount: { kind: 'amount', value: 500 } }] },
      })
      .expect(201);
    expect(await get<ReturnDetail>(main, `/api/returns/${cheaper.body.returnId}`)).toMatchObject({ credit: 2_500, refunded: 500 });
    checkInvariants();
  });
});

describe('the day close (FR-C7)', () => {
  it('shows the day by payment method, and books the difference counted', async () => {
    await sale({ payments: [cashUsd(10_000)] });
    await sale({ payments: [{ methodId: ids.visa, currencyCode: 'USD', amount: 10_000 }] });
    await sale({ payments: [{ methodId: ids.cash, currencyCode: 'EUR', amount: 10_000 }] });
    const draft = await get<DayCloseDraft>(main, '/api/day-close');
    expect(draft.sales).toMatchObject({ count: 3, total: 30_000 });
    // The EUR 100.00 paid 110.00 of a 100.00 sale: the 10.00 change came out of the USD drawer.
    expect(draft.byMethod.map((m) => [m.methodName, m.currencyCode, m.amount])).toEqual([
      ['Cash', 'EUR', 10_000],
      ['Cash', 'USD', 9_000],
      ['Visa', 'USD', 10_000],
    ]);
    expect(draft.cash.map((c) => [c.accountName, c.expected])).toEqual([
      ['Cash EUR', 10_000],
      ['Cash USD', 9_000],
    ]);

    const counter = await setUpClerk(t, main);
    const short = { counts: [{ accountId: ids.cashUsd, counted: 7_000 }, { accountId: ids.cashEur, counted: 10_000 }], note: 'Short' };
    const needs = await counter.post('/api/day-close', short).expect(403);
    expect(needs.body.error.details).toMatchObject({ kind: 'cash_difference', value: 2_000 });
    // The limit is in the home currency: USD 6.00 short and EUR 4.00 (USD 4.40) short is USD 10.40, over the 10.00.
    const mixed = { counts: [{ accountId: ids.cashUsd, counted: 8_400 }, { accountId: ids.cashEur, counted: 9_600 }], note: null };
    const over = await counter.post('/api/day-close', mixed).expect(403);
    expect(over.body.error.details).toMatchObject({ kind: 'cash_difference', value: 1_040 });
    expect(over.body.error.message).toBe('The cash counted differs by $ 10.40 in all, over the limit of $ 10.00.');
    const closed = (await counter.post('/api/day-close', { ...short, counts: [{ accountId: ids.cashUsd, counted: 8_500 }] }).expect(201)).body as DayCloseSummary;
    expect(closed.counts).toEqual([expect.objectContaining({ accountName: 'Cash USD', expected: 9_000, counted: 8_500, difference: -500 })]);
    expect(await balance(ids.cashUsd)).toBe(8_500);
    expect((await get<DayCloseDraft>(main, '/api/day-close')).closed).toMatchObject({ id: closed.id });
  });
});
