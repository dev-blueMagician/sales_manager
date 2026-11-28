/** Phase 2: master data through the API, with the rules and roles of each area. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  isValidBarcode,
  parseRate,
  type AuditResponse,
  type CategoryItem,
  type CurrencySummary,
  type CustomerDetail,
  type CustomerListResponse,
  type EshopSummary,
  type ListItem,
  type MoneyAccountSummary,
  type PaymentMethodSummary,
  type PriceChange,
  type ProductCommissionPreview,
  type ProductDetail,
  type ProductListResponse,
  type SizeScale,
  type StatusResponse,
} from '@sm/shared';
import { createTestApp, fakeJpeg, setUpClerk, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
beforeEach(async () => {
  t = createTestApp();
  main = await setUpStore(t);
});
afterEach(() => t.close());

const get = async <T>(browser: Browser, url: string) => (await browser.get(url).expect(200)).body as T;

async function letters(): Promise<SizeScale> {
  const scales = await get<SizeScale[]>(main, '/api/size-scales');
  return scales.find((scale) => scale.name === 'Letters')!;
}

async function colour(name: string): Promise<ListItem> {
  const colours = await get<ListItem[]>(main, '/api/lists/colours');
  return colours.find((item) => item.name === name)!;
}

async function makeProduct(body: Record<string, unknown> = {}): Promise<ProductDetail> {
  const scale = await letters();
  const sizes = scale.sizes.filter((size) => ['S', 'M', 'L'].includes(size.name)).map((size) => size.id);
  const colours = [(await colour('Black')).id, (await colour('White')).id];
  const created = await main
    .post('/api/products', { title: 'Linen dress', sellingPrice: 100_000, costPrice: 60_000, sizeScaleId: scale.id, sizeIds: sizes, colourIds: colours, ...body })
    .expect(201);
  return get<ProductDetail>(main, `/api/products/${created.body.id}`);
}

describe('first run defaults (D7)', () => {
  it('starts with the usual payment methods, each paying into an account, and a cash drawer', async () => {
    const status = await get<StatusResponse>(main, '/api/status');
    expect(status.homeCurrency).toEqual({ code: 'USD', symbol: '$', decimals: 2 });
    const methods = await get<PaymentMethodSummary[]>(main, '/api/payment-methods');
    expect(methods.map((method) => method.name)).toEqual(['Cash', 'Visa', 'Mastercard', 'Bank transfer', 'E-wallet']);
    expect(methods[0]).toMatchObject({ type: 'cash', currencyCode: null, accountId: null });
    expect(methods[1]).toMatchObject({ type: 'card', currencyCode: 'USD', accountName: 'Card terminal', feeBasisPoints: 0 });
    const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    expect(accounts.map((account) => account.name)).toEqual(['Cash USD', 'Bank account', 'Card terminal', 'E-wallet']);
    expect(accounts.find((account) => account.name === 'Card terminal')!.methods).toEqual(['Visa', 'Mastercard']);
  });
});

describe('currencies and rates (FR-C2, FR-C5)', () => {
  it('adds a currency with its own cash drawer, and keeps one rate per day', async () => {
    await main.post('/api/currencies', { code: 'eur', name: 'Euro', symbol: '€', decimals: 2 }).expect(201);
    await main.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(409);
    const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    expect(accounts.some((account) => account.name === 'Cash EUR' && account.kind === 'cash')).toBe(true);

    await main.put('/api/currencies/EUR/rates', { date: '2026-11-23', rate: parseRate('1.08') }).expect(200);
    await main.put('/api/currencies/EUR/rates', { date: '2026-11-25', rate: parseRate('1.10') }).expect(200);
    await main.put('/api/currencies/EUR/rates', { date: '2026-11-25', rate: parseRate('1.12') }).expect(200);
    const rates = await get<Array<{ date: string; rate: number }>>(main, '/api/currencies/EUR/rates');
    expect(rates.map((rate) => [rate.date, rate.rate])).toEqual([
      ['2026-11-25', parseRate('1.12')],
      ['2026-11-23', parseRate('1.08')],
    ]);

    // Today has no rate, so the latest earlier one is used and its date is shown (FR-C5).
    const eur = (await get<CurrencySummary[]>(main, '/api/currencies')).find((currency) => currency.code === 'EUR')!;
    expect(eur).toMatchObject({ rate: parseRate('1.12'), rateDate: '2026-11-25', isHome: false });
    const audit = await get<AuditResponse>(main, '/api/audit?action=rate.set');
    expect(audit.entries[0]!.details).toMatchObject({ date: '2026-11-25', replaced: parseRate('1.10') });
  });

  it('refuses a rate for the home currency, and switching off a currency still in use', async () => {
    await main.put('/api/currencies/USD/rates', { date: '2026-11-27', rate: parseRate('1') }).expect(409);
    await main.patch('/api/currencies/USD', { active: false }).expect(409);
    await main.post('/api/currencies', { code: 'CNY', name: 'Yuan', symbol: '¥', decimals: 2 }).expect(201);
    await main.post('/api/payment-methods', { type: 'ewallet', name: 'Alipay', currencyCode: 'CNY' }).expect(201);
    const refused = await main.patch('/api/currencies/CNY', { active: false }).expect(409);
    expect(refused.body.error.message).toContain('Alipay');
  });

  it('removes a currency added by mistake, but not one that is used', async () => {
    await main.post('/api/currencies', { code: 'GBP', name: 'Pound', symbol: '£', decimals: 2 }).expect(201);
    await main.put('/api/currencies/GBP/rates', { date: '2026-11-27', rate: parseRate('1.27') }).expect(200);
    await main.delete('/api/currencies/GBP').expect(200);
    expect((await get<CurrencySummary[]>(main, '/api/currencies')).map((currency) => currency.code)).toEqual(['USD']);
    await main.post('/api/currencies', { code: 'GBP', name: 'Pound', symbol: '£', decimals: 2 }).expect(201);
    await main.post('/api/suppliers', { name: 'London Ltd', currencyCode: 'GBP', sellsToUs: true, consignsToUs: false }).expect(201);
    await main.delete('/api/currencies/GBP').expect(409);
  });
});

describe('payment methods and money accounts (FR-C3, FR-C6)', () => {
  it('lets the Admin add a card that pays into an existing account, in its currency', async () => {
    const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    const terminal = accounts.find((account) => account.name === 'Card terminal')!;
    const created = await main
      .post('/api/payment-methods', { type: 'card', name: 'UnionPay', currencyCode: 'USD', feeBasisPoints: 180, accountId: terminal.id })
      .expect(201);
    const methods = await get<PaymentMethodSummary[]>(main, '/api/payment-methods');
    expect(methods.at(-1)).toMatchObject({ id: created.body.id, name: 'UnionPay', feeBasisPoints: 180, accountName: 'Card terminal' });

    await main.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(201);
    const wrong = await main.post('/api/payment-methods', { type: 'card', name: 'Visa EUR', currencyCode: 'EUR', accountId: terminal.id }).expect(400);
    expect(wrong.body.error.details.fields.accountId).toContain('EUR');
    await main.post('/api/payment-methods', { type: 'card', name: 'visa', currencyCode: 'USD' }).expect(409);
  });

  it('keeps cash, and removes an unused method', async () => {
    const methods = await get<PaymentMethodSummary[]>(main, '/api/payment-methods');
    const cash = methods.find((method) => method.type === 'cash')!;
    await main.patch(`/api/payment-methods/${cash.id}`, { active: false }).expect(409);
    await main.delete(`/api/payment-methods/${cash.id}`).expect(409);
    await main.patch(`/api/payment-methods/${cash.id}`, { name: 'Cash (any currency)' }).expect(200);
    const ewallet = methods.find((method) => method.name === 'E-wallet')!;
    await main.delete(`/api/payment-methods/${ewallet.id}`).expect(200);
    await main.put('/api/payment-methods/order', { ids: methods.filter((m) => m.id !== ewallet.id).map((m) => m.id).reverse() }).expect(200);
    const after = await get<PaymentMethodSummary[]>(main, '/api/payment-methods');
    expect(after.map((method) => method.name)).toEqual(['Bank transfer', 'Mastercard', 'Visa', 'Cash (any currency)']);
  });

  it('keeps opening balances, and refuses to switch off an account its methods still use', async () => {
    const accounts = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    const cash = accounts.find((account) => account.kind === 'cash')!;
    await main.patch(`/api/money-accounts/${cash.id}`, { openingBalance: 25_000, openingDate: '2026-11-27' }).expect(200);
    const bank = await main.post('/api/money-accounts', { name: 'Bank B savings', kind: 'bank', currencyCode: 'USD', openingBalance: -5_000 }).expect(201);
    const after = await get<MoneyAccountSummary[]>(main, '/api/money-accounts');
    expect(after.find((account) => account.id === cash.id)).toMatchObject({ openingBalance: 25_000, balance: 25_000, openingDate: '2026-11-27' });
    expect(after.find((account) => account.id === bank.body.id)).toMatchObject({ balance: -5_000 });
    const terminal = accounts.find((account) => account.name === 'Card terminal')!;
    await main.patch(`/api/money-accounts/${terminal.id}`, { active: false }).expect(409);
    await main.patch(`/api/money-accounts/${cash.id}`, { active: false }).expect(409);
    await main.delete(`/api/money-accounts/${bank.body.id}`).expect(200);
  });

  it('shows the clerk the methods to pick from, without fees or accounts', async () => {
    const counter = await setUpClerk(t, main);
    const methods = await get<PaymentMethodSummary[]>(counter, '/api/payment-methods');
    expect(methods).toHaveLength(5);
    expect(methods[1]).not.toHaveProperty('feeBasisPoints');
    expect(methods[1]).not.toHaveProperty('accountId');
    await counter.get('/api/money-accounts').expect(403);
    await counter.post('/api/payment-methods', { type: 'card', name: 'Amex', currencyCode: 'USD' }).expect(403);
    await counter.post('/api/currencies', { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }).expect(403);
    expect((await get<CurrencySummary[]>(counter, '/api/currencies'))[0]).toMatchObject({ code: 'USD', isHome: true });
  });
});

describe('lists (section 12)', () => {
  it('starts with sizes, colours and reasons, and adds to them', async () => {
    const scales = await get<SizeScale[]>(main, '/api/size-scales');
    expect(scales.map((scale) => scale.name)).toEqual(['Letters', 'Numbers', 'Children by age', 'Shoes']);
    expect(scales[0]!.sizes.map((size) => size.name)).toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL']);
    expect((await get<ListItem[]>(main, '/api/lists/return-reasons')).map((item) => item.name)).toContain('Wrong size');
    expect((await get<ListItem[]>(main, '/api/lists/expense-categories')).map((item) => item.name)).toContain('Supplies (bags, hangers, tags)');

    await main.post('/api/lists/brands', { name: 'Zara' }).expect(201);
    const duplicate = await main.post('/api/lists/brands', { name: 'zara' }).expect(400);
    expect(duplicate.body.error.details.fields.name).toContain('already');
    await main.post('/api/lists/colours', { name: 'Burgundy', hex: '#800020' }).expect(201);
    await main.post('/api/lists/colours', { name: 'Bronze' }).expect(201);
    const colours = await get<ListItem[]>(main, '/api/lists/colours');
    expect(colours.find((item) => item.name === 'Burgundy')).toMatchObject({ code: 'BUR', hex: '#800020' });
    expect(colours.find((item) => item.name === 'Bronze')).toMatchObject({ code: 'BRO' });
    await main.get('/api/lists/nonsense').expect(404);
  });

  it('keeps categories to two levels', async () => {
    const women = await main.post('/api/categories', { name: 'Women' }).expect(201);
    const dresses = await main.post('/api/categories', { name: 'Dresses', parentId: women.body.id }).expect(201);
    await main.post('/api/categories', { name: 'Dresses', parentId: women.body.id }).expect(400);
    const tooDeep = await main.post('/api/categories', { name: 'Maxi', parentId: dresses.body.id }).expect(400);
    expect(tooDeep.body.error.details.fields.parentId).toContain('two levels');
    const men = await main.post('/api/categories', { name: 'Men' }).expect(201);
    await main.post('/api/categories', { name: 'Dresses', parentId: men.body.id }).expect(201);
    await main.patch(`/api/categories/${women.body.id}`, { parentId: men.body.id }).expect(400);
    await main.delete(`/api/categories/${women.body.id}`).expect(409);
    const list = await get<CategoryItem[]>(main, '/api/categories');
    expect(list.map((item) => item.name)).toEqual(['Women', 'Dresses', 'Men', 'Dresses']);
  });

  it('saves a size scale as a whole, and keeps sizes that products use', async () => {
    const created = await main.post('/api/size-scales', { name: 'Jeans', sizes: [{ name: '28' }, { name: '30' }, { name: '32' }] }).expect(201);
    let jeans = (await get<SizeScale[]>(main, '/api/size-scales')).find((scale) => scale.id === created.body.id)!;
    const [s28, s30] = jeans.sizes;
    await main
      .put(`/api/size-scales/${jeans.id}`, { name: 'Jeans (waist)', sizes: [{ id: s30!.id, name: '30' }, { id: s28!.id, name: '29' }, { name: '34' }] })
      .expect(200);
    jeans = (await get<SizeScale[]>(main, '/api/size-scales')).find((scale) => scale.id === created.body.id)!;
    expect(jeans).toMatchObject({ name: 'Jeans (waist)' });
    expect(jeans.sizes.map((size) => size.name)).toEqual(['30', '29', '34']);

    await main.post('/api/products', { title: 'Jeans', sellingPrice: 50_000, sizeScaleId: jeans.id, sizeIds: [s30!.id] }).expect(201);
    const kept = await main.put(`/api/size-scales/${jeans.id}`, { name: 'Jeans (waist)', sizes: [{ id: s28!.id, name: '29' }] }).expect(409);
    expect(kept.body.error.message).toContain('30');
    await main.delete(`/api/size-scales/${jeans.id}`).expect(409);
    const twice = await main.put(`/api/size-scales/${jeans.id}`, { name: 'Jeans', sizes: [{ name: 'X' }, { name: 'x' }] }).expect(400);
    expect(twice.body.error.details.fields['sizes.1.name']).toContain('twice');
  });

  it('removes an unused item, and only switches off a used one', async () => {
    const brand = await main.post('/api/lists/brands', { name: 'Mango' }).expect(201);
    const spare = await main.post('/api/lists/brands', { name: 'Spare' }).expect(201);
    await main.post('/api/products', { title: 'Top', sellingPrice: 20_000, brandId: brand.body.id }).expect(201);
    await main.delete(`/api/lists/brands/${brand.body.id}`).expect(409);
    await main.patch(`/api/lists/brands/${brand.body.id}`, { active: false }).expect(200);
    await main.delete(`/api/lists/brands/${spare.body.id}`).expect(200);
    expect((await get<ListItem[]>(main, '/api/lists/brands')).map((item) => [item.name, item.active])).toEqual([['Mango', false]]);
  });
});

describe('products and variants (FR-G1 to FR-G3)', () => {
  it('makes every size and colour, with SKUs and in-store barcodes', async () => {
    const product = await makeProduct();
    expect(product.code).toBe('10001');
    expect(product.variants.map((variant) => variant.sku)).toEqual([
      '10001-S-BLK',
      '10001-S-WHT',
      '10001-M-BLK',
      '10001-M-WHT',
      '10001-L-BLK',
      '10001-L-WHT',
    ]);
    for (const variant of product.variants) {
      expect(variant.barcode).toMatch(/^200\d{10}$/);
      expect(isValidBarcode(variant.barcode!)).toBe(true);
      expect(variant.price).toBe(100_000);
    }
    expect(new Set(product.variants.map((variant) => variant.barcode)).size).toBe(6);
    const second = await main.post('/api/products', { title: 'Scarf', sellingPrice: 15_000 }).expect(201);
    const scarf = await get<ProductDetail>(main, `/api/products/${second.body.id}`);
    expect(scarf).toMatchObject({ code: '10002', variants: [{ sku: '10002', sizeName: null, colourName: null }] });
  });

  it('keeps the price history, and checks the compare-at price (D1)', async () => {
    const product = await makeProduct();
    const body = { ...product, code: product.code, costPrice: 62_000, sellingPrice: 95_000, compareAtPrice: 120_000, tags: ['linen'] };
    await main.put(`/api/products/${product.id}`, body).expect(200);
    await main.put(`/api/products/${product.id}`, { ...body, compareAtPrice: 90_000 }).expect(400);
    await main.put(`/api/products/${product.id}`, { ...body, title: 'Linen summer dress' }).expect(200);
    const history = await get<PriceChange[]>(main, `/api/products/${product.id}/price-history`);
    expect(history.map((change) => [change.costPrice, change.sellingPrice, change.compareAtPrice])).toEqual([
      [62_000, 95_000, 120_000],
      [60_000, 100_000, null],
    ]);
    const audit = await get<AuditResponse>(main, '/api/audit?action=product.price_changed');
    expect(audit.total).toBe(1);
  });

  it("gives a variant its own price and barcode, and refuses another item's barcode", async () => {
    const product = await makeProduct();
    const [first, second] = product.variants;
    await main.patch(`/api/variants/${first!.id}`, { sellingPrice: 110_000, barcode: '4006381333931' }).expect(200);
    const bad = await main.patch(`/api/variants/${second!.id}`, { barcode: '4006381333932' }).expect(400);
    expect(bad.body.error.details.fields.barcode).toContain('check digit');
    const taken = await main.patch(`/api/variants/${second!.id}`, { barcode: '4006381333931' }).expect(400);
    expect(taken.body.error.details.fields.barcode).toContain('Another item');
    await main.patch(`/api/variants/${second!.id}`, { barcode: null }).expect(200);
    const made = await main.post(`/api/variants/${second!.id}/barcode`).expect(200);
    expect(made.body.barcode).toMatch(/^200/);
    const after = await get<ProductDetail>(main, `/api/products/${product.id}`);
    expect(after.variants[0]).toMatchObject({ sellingPrice: 110_000, price: 110_000, barcode: '4006381333931' });
    const found = await get<ProductListResponse>(main, '/api/products?search=4006381333931');
    expect(found.products.map((item) => item.id)).toEqual([product.id]);
    expect((await get<PriceChange[]>(main, `/api/products/${product.id}/price-history`))[0]).toMatchObject({ variantSku: first!.sku, sellingPrice: 110_000 });
  });

  it('adds sizes and colours later, replacing the unused "One size" variant', async () => {
    const scale = await letters();
    const created = await main.post('/api/products', { title: 'T-shirt', sellingPrice: 25_000, sizeScaleId: scale.id }).expect(201);
    const id = created.body.id as number;
    expect((await get<ProductDetail>(main, `/api/products/${id}`)).variants).toHaveLength(1);
    const sizeM = scale.sizes.find((size) => size.name === 'M')!;
    const sizeL = scale.sizes.find((size) => size.name === 'L')!;
    const added = await main.post(`/api/products/${id}/variants`, { sizeIds: [sizeM.id, sizeL.id] }).expect(200);
    expect(added.body.added).toBe(2);
    const red = await colour('Red');
    await main.post(`/api/products/${id}/variants`, { colourIds: [red.id] }).expect(200);
    const product = await get<ProductDetail>(main, `/api/products/${id}`);
    expect(product.variants.map((variant) => variant.sku)).toEqual(['10001-M-RED', '10001-L-RED']);
    await main.delete(`/api/variants/${product.variants[0]!.id}`).expect(200);
    await main.delete(`/api/variants/${product.variants[1]!.id}`).expect(409);
    const numbers = (await get<SizeScale[]>(main, '/api/size-scales')).find((item) => item.name === 'Numbers')!;
    await main.post(`/api/products/${id}/variants`, { sizeIds: [numbers.sizes[0]!.id] }).expect(400);
    await main.put(`/api/products/${id}`, { ...product, sizeScaleId: numbers.id }).expect(400);
  });

  it('checks the code, the lists and the suppliers a product points to', async () => {
    await main.post('/api/products', { code: 'dr-1', title: 'Dress', sellingPrice: 1 }).expect(201);
    const clash = await main.post('/api/products', { code: 'DR-1', title: 'Dress 2', sellingPrice: 1 }).expect(400);
    expect(clash.body.error.details.fields.code).toContain('DR-1');
    await main.post('/api/products', { title: 'Dress', sellingPrice: 1, brandId: 999 }).expect(400);
    const supplier = await main.post('/api/suppliers', { name: 'Seller', currencyCode: 'USD', sellsToUs: true, consignsToUs: false }).expect(201);
    const owner = await main.post('/api/products', { title: 'Coat', sellingPrice: 1, ownerSupplierId: supplier.body.id }).expect(400);
    expect(owner.body.error.details.fields.ownerSupplierId).toContain('consigns');
    const consignor = await main
      .post('/api/suppliers', { name: 'Anna', currencyCode: 'USD', sellsToUs: false, consignsToUs: true, payoutRule: { kind: 'consignor_percent', value: 6000 } })
      .expect(201);
    const coat = await main.post('/api/products', { title: 'Coat', sellingPrice: 1, ownerSupplierId: consignor.body.id }).expect(201);
    expect((await get<ProductDetail>(main, `/api/products/${coat.body.id}`)).ownerName).toBe('Anna');
    const consigned = await get<ProductListResponse>(main, '/api/products?owner=consigned');
    expect(consigned.products.map((item) => item.title)).toEqual(['Coat']);
    const stop = await main.put(`/api/suppliers/${consignor.body.id}`, { name: 'Anna', currencyCode: 'USD', sellsToUs: true, consignsToUs: false }).expect(400);
    expect(stop.body.error.details.fields.consignsToUs).toBeDefined();
  });

  it('finds products by category, including its subcategories', async () => {
    const women = await main.post('/api/categories', { name: 'Women' }).expect(201);
    const dresses = await main.post('/api/categories', { name: 'Dresses', parentId: women.body.id }).expect(201);
    await makeProduct({ categoryId: dresses.body.id });
    await main.post('/api/products', { title: 'Belt', sellingPrice: 5_000 }).expect(201);
    const list = await get<ProductListResponse>(main, `/api/products?categoryId=${women.body.id}`);
    expect(list.products.map((item) => [item.title, item.categoryName, item.variantCount])).toEqual([['Linen dress', 'Women > Dresses', 6]]);
  });

  it('shows the clerk products and prices, but never a cost (FR-A3)', async () => {
    const product = await makeProduct();
    await main.patch(`/api/variants/${product.variants[0]!.id}`, { costPrice: 61_000 }).expect(200);
    const counter = await setUpClerk(t, main);
    const list = await counter.get('/api/products').expect(200);
    const detail = await counter.get(`/api/products/${product.id}`).expect(200);
    for (const body of [list.body, detail.body]) expect(JSON.stringify(body)).not.toMatch(/cost|defaultSupplier|commission/i);
    expect((detail.body as ProductDetail).variants[0]!.price).toBe(100_000);
    await counter.get(`/api/products/${product.id}/price-history`).expect(403);
    await counter.post('/api/products', { title: 'Hat', sellingPrice: 1 }).expect(403);
    await counter.put(`/api/products/${product.id}`, { ...product }).expect(403);
    await counter.get('/api/suppliers').expect(403);
  });
});

describe('photos (FR-G12)', () => {
  it('stores JPEG photos, serves them to signed-in people, and deletes the files', async () => {
    const product = await makeProduct();
    const upload = await main.post(`/api/products/${product.id}/photos`, { image: fakeJpeg(1), thumbnail: fakeJpeg(2) }).expect(201);
    await main.post(`/api/products/${product.id}/photos`, { image: `data:image/jpeg;base64,${fakeJpeg(3)}`, thumbnail: fakeJpeg(4) }).expect(201);
    // A large photo (about 2 MB as base64) is above the usual 1 MB request limit, but photo uploads allow it.
    await main.post(`/api/products/${product.id}/photos`, { image: fakeJpeg(5, 1_500_000), thumbnail: fakeJpeg(6) }).expect(201);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(300)]).toString('base64');
    const refused = await main.post(`/api/products/${product.id}/photos`, { image: png, thumbnail: fakeJpeg() }).expect(400);
    expect(refused.body.error.details.fields.image).toContain('JPEG');

    let detail = await get<ProductDetail>(main, `/api/products/${product.id}`);
    expect(detail.photos).toHaveLength(3);
    const [first, second, large] = detail.photos;
    const image = await main.get(first!.url).expect(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(image.headers['cache-control']).toContain('private');
    await t.lanPc().get(first!.url).expect(401);
    await main.get('/api/images/products/..%2F..%2Fsales.db').expect(404);

    await main.put(`/api/products/${product.id}/photos/order`, { ids: [second!.id, first!.id] }).expect(200);
    const list = await get<ProductListResponse>(main, '/api/products');
    expect(list.products[0]!.thumbUrl).toBe(second!.thumbUrl);

    await main.delete(`/api/product-photos/${upload.body.id}`).expect(200);
    const file = first!.url.replace('/api/images/', '');
    expect(existsSync(join(t.dataDir, 'images', file))).toBe(false);
    detail = await get<ProductDetail>(main, `/api/products/${product.id}`);
    expect(detail.photos.map((photo) => photo.id)).toEqual([second!.id, large!.id]);
  });
});

describe('suppliers, couriers and e-shops (FR-P1, 9.2, FR-E1, FR-E2)', () => {
  it('needs a supplier to sell or consign, and lists them by role', async () => {
    await main.post('/api/suppliers', { name: 'Nobody', currencyCode: 'USD', sellsToUs: false, consignsToUs: false }).expect(400);
    await main.post('/api/suppliers', { name: 'Textile Co', currencyCode: 'USD', sellsToUs: true, consignsToUs: false, paymentTermsDays: 30 }).expect(201);
    await main.post('/api/suppliers', { name: 'textile co', currencyCode: 'USD', sellsToUs: true, consignsToUs: false }).expect(409);
    await main
      .post('/api/suppliers', { name: 'Bora', currencyCode: 'USD', sellsToUs: true, consignsToUs: true, payoutRule: { kind: 'store_percent', value: 3000 } })
      .expect(201);
    const consignors = await get<Array<{ name: string; payoutRule: unknown }>>(main, '/api/suppliers?role=consigns');
    expect(consignors).toEqual([expect.objectContaining({ name: 'Bora', payoutRule: { kind: 'store_percent', value: 3000 } })]);
    expect((await get<unknown[]>(main, '/api/suppliers?search=tex')).length).toBe(1);
  });

  it('keeps couriers, which the clerk can pick from but not change', async () => {
    await main.post('/api/couriers', { name: 'Bat', kind: 'staff', defaultFee: 5_000 }).expect(201);
    await main.post('/api/couriers', { name: 'Fast Post', kind: 'company', company: 'Fast Post LLC' }).expect(201);
    const counter = await setUpClerk(t, main);
    const couriers = await get<Array<{ name: string; defaultFee: number }>>(counter, '/api/couriers');
    expect(couriers.map((courier) => [courier.name, courier.defaultFee])).toEqual([
      ['Bat', 5_000],
      ['Fast Post', 0],
    ]);
    await counter.post('/api/couriers', { name: 'Me', kind: 'staff' }).expect(403);
  });

  it('takes the most specific commission rule for each product (FR-E2)', async () => {
    const women = await main.post('/api/categories', { name: 'Women' }).expect(201);
    const dresses = await main.post('/api/categories', { name: 'Dresses', parentId: women.body.id }).expect(201);
    const product = await makeProduct({ categoryId: dresses.body.id });
    const shopA = await main.post('/api/eshops', { name: 'Shop A', currencyCode: 'USD', commission: { kind: 'percent', value: 800 } }).expect(201);
    const shopB = await main
      .post('/api/eshops', { name: 'Shop B', currencyCode: 'USD', commission: { kind: 'percent', value: 1000 }, orderFee: 2_000 })
      .expect(201);
    const shopC = await main.post('/api/eshops', { name: 'Shop C', currencyCode: 'USD', commission: { kind: 'percent', value: 500 } }).expect(201);
    await main.put(`/api/eshops/${shopB.body.id}/category-commissions`, { rules: [{ categoryId: women.body.id, rule: { kind: 'percent', value: 700 } }] }).expect(200);
    await main.put(`/api/products/${product.id}/commissions`, { rules: [{ eshopId: shopA.body.id, rule: { kind: 'fixed', value: 5_000 } }] }).expect(200);
    const preview = await get<ProductCommissionPreview[]>(main, `/api/products/${product.id}/commission-preview`);
    expect(preview.map((item) => [item.eshopName, item.source, item.rule])).toEqual([
      ['Shop A', 'product', { kind: 'fixed', value: 5_000 }],
      ['Shop B', 'category', { kind: 'percent', value: 700 }],
      ['Shop C', 'eshop', { kind: 'percent', value: 500 }],
    ]);
    await main.put(`/api/eshops/${shopC.body.id}`, { name: 'Shop C', currencyCode: 'USD', commission: { kind: 'percent', value: 10_001 } }).expect(400);
    expect((await get<ProductDetail>(main, `/api/products/${product.id}`)).commissions).toEqual([
      { eshopId: shopA.body.id, rule: { kind: 'fixed', value: 5_000 } },
    ]);

    const counter = await setUpClerk(t, main);
    const eshops = await get<EshopSummary[]>(counter, '/api/eshops');
    expect(eshops).toEqual([
      { id: shopA.body.id, name: 'Shop A', active: true },
      { id: shopB.body.id, name: 'Shop B', active: true },
      { id: shopC.body.id, name: 'Shop C', active: true },
    ]);
    await counter.get(`/api/eshops/${shopA.body.id}`).expect(403);
  });
});

describe('customers (FR-K1, FR-K2, FR-K5)', () => {
  it('needs a name or phone, finds customers by any part of the phone, and keeps old measurements', async () => {
    const counter = await setUpClerk(t, main);
    await counter.post('/api/customers', { email: 'a@b.c' }).expect(400);
    const anna = await counter.post('/api/customers', { name: 'Anna Bold', phone: '+976 9911-2233', heightCm: 165, weightKg: 54 }).expect(201);
    await counter.post('/api/customers', { phone: '8800 1122' }).expect(201);
    const byPhone = await get<CustomerListResponse>(counter, '/api/customers?search=112233');
    expect(byPhone.customers.map((customer) => customer.name)).toEqual(['Anna Bold']);
    const byName = await get<CustomerListResponse>(counter, '/api/customers?search=bold');
    expect(byName.total).toBe(1);

    const before = await get<CustomerDetail>(counter, `/api/customers/${anna.body.id}`);
    await counter.put(`/api/customers/${anna.body.id}`, { ...before, weightKg: 56, tags: ['VIP'] }).expect(200);
    const after = await get<CustomerDetail>(counter, `/api/customers/${anna.body.id}`);
    expect(after).toMatchObject({ weightKg: 56, tags: ['VIP'], phone: '+976 9911-2233' });
    expect(after.measurements.map((m) => [m.heightCm, m.weightKg])).toEqual([
      [165, 56],
      [165, 54],
    ]);
    const audit = await get<AuditResponse>(main, '/api/audit?action=customer.changed');
    expect(audit.entries[0]!.details).toEqual({ fields: ['weightKg', 'tags'] });
  });

  it('keeps a photo only with consent, and erases personal data on request', async () => {
    const counter = await setUpClerk(t, main);
    const created = await counter.post('/api/customers', { name: 'Saraa', phone: '99001122', heightCm: 158, weightKg: 50 }).expect(201);
    const id = created.body.id as number;
    await counter.post(`/api/customers/${id}/photo`, { image: fakeJpeg(), thumbnail: fakeJpeg() }).expect(409);
    const detail = await get<CustomerDetail>(counter, `/api/customers/${id}`);
    await counter.put(`/api/customers/${id}`, { ...detail, photoConsent: true }).expect(200);
    await counter.post(`/api/customers/${id}/photo`, { image: fakeJpeg(), thumbnail: fakeJpeg() }).expect(200);
    const withPhoto = await get<CustomerDetail>(counter, `/api/customers/${id}`);
    expect(withPhoto.photoUrl).toMatch(/^\/api\/images\/customers\//);
    await counter.get(withPhoto.photoUrl!).expect(200);

    await counter.post(`/api/customers/${id}/erase`).expect(403);
    await main.post(`/api/customers/${id}/erase`).expect(200);
    const erased = await get<CustomerDetail>(main, `/api/customers/${id}`);
    expect(erased).toMatchObject({ erased: true, name: null, phone: null, heightCm: null, photoUrl: null, measurements: [] });
    expect(existsSync(join(t.dataDir, 'images', withPhoto.photoUrl!.replace('/api/images/', '')))).toBe(false);
    expect((await get<CustomerListResponse>(main, '/api/customers')).total).toBe(0);
    await main.put(`/api/customers/${id}`, { name: 'Back' }).expect(409);
    const audit = await get<AuditResponse>(main, '/api/audit?text=Saraa');
    expect(audit.total).toBe(0);
  });

  it('removes the photo when consent is withdrawn', async () => {
    const created = await main.post('/api/customers', { name: 'Tuya', photoConsent: true }).expect(201);
    const id = created.body.id as number;
    await main.post(`/api/customers/${id}/photo`, { image: fakeJpeg(), thumbnail: fakeJpeg() }).expect(200);
    const detail = await get<CustomerDetail>(main, `/api/customers/${id}`);
    await main.put(`/api/customers/${id}`, { ...detail, photoConsent: false }).expect(200);
    expect((await get<CustomerDetail>(main, `/api/customers/${id}`)).photoUrl).toBeNull();
    expect(existsSync(join(t.dataDir, 'images', detail.photoUrl!.replace('/api/images/', '')))).toBe(false);
  });
});
