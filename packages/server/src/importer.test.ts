/** Importing products and opening stock from a spreadsheet (FR-G13). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IMPORT_TEMPLATE, parseCsv, readImportRows, type ImportResult, type ProductDetail, type ProductListResponse } from '@sm/shared';
import { createTestApp, setUpClerk, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
beforeEach(async () => {
  t = createTestApp();
  main = await setUpStore(t);
});
afterEach(() => t.close());

const rows = (csv: string) => readImportRows(parseCsv(csv), 2).rows;
const send = async (csv: string, dryRun: boolean) =>
  (await main.post('/api/import/products', { rows: rows(csv), dryRun, date: '2026-11-28' }).expect(200)).body as ImportResult;

const CSV = [
  IMPORT_TEMPLATE,
  'DR-100,Linen dress,Women > Dresses,Mango,Letters,L,Black,,42.00,95.00,,1,',
  'DR-100,Linen dress,Women > Dresses,Mango,Letters,M,Ivory,4006381333931,40.00,89.00,,2,',
  ',Silk scarf,Accessories,,,,,,9.00,25.00,30.00,10,',
].join('\r\n');

describe('import (FR-G13)', () => {
  it('checks first without saving, then makes products, sizes, colours and opening stock', async () => {
    const check = await send(CSV, true);
    expect(check).toMatchObject({ saved: false, errors: [], products: 2, variants: 5, quantity: 21 });
    expect(check.created).toEqual({ categories: ['Women', 'Dresses', 'Accessories'], brands: ['Mango'], colours: ['Ivory'], sizes: [] });
    expect((await main.get('/api/products').expect(200)).body.total).toBe(0);

    const saved = await send(CSV, false);
    expect(saved).toMatchObject({ saved: true, products: 2, variants: 5, quantity: 21, value: 4_200 * (3 + 5 + 1) + 4_000 * 2 + 900 * 10 });
    const list = (await main.get('/api/products?search=DR-100').expect(200)).body as ProductListResponse;
    const dress = (await main.get(`/api/products/${list.products[0]!.id}`).expect(200)).body as ProductDetail;
    expect(dress).toMatchObject({ code: 'DR-100', categoryName: 'Women > Dresses', brandName: 'Mango', sellingPrice: 8_900, costPrice: 4_200 });
    expect(dress.variants.map((v) => [v.sizeName, v.colourName, v.onHand, v.price])).toEqual([
      ['S', 'Black', 3, 8_900],
      ['M', 'Black', 5, 8_900],
      ['M', 'Ivory', 2, 8_900],
      ['L', 'Black', 1, 9_500],
    ]);
    expect(dress.variants.find((v) => v.colourName === 'Ivory')).toMatchObject({ barcode: '4006381333931', costPrice: 4_000 });
    const scarves = (await main.get('/api/products?search=scarf').expect(200)).body as ProductListResponse;
    expect(scarves.products[0]).toMatchObject({ code: '10001', compareAtPrice: 3_000, onHand: 10 });
  });

  it('saves nothing when any line is wrong, and says which', async () => {
    await main.post('/api/suppliers', { name: 'Consignor Only', currencyCode: 'USD', sellsToUs: false, consignsToUs: true }).expect(201);
    const bad = [
      IMPORT_TEMPLATE,
      'BAD CODE,Coat,,,,,,,1,2,,,',
      'DR-200,Skirt,,,,S,,,1,2,,,',
      'DR-300,Top,,,,,,4006381333932,1,2,,,',
      'DR-400,Belt,,,,,,,1,2,,,Consignor Only',
      'DR-500,Hat,,,,,,,1,5,4,,',
    ].join('\r\n');
    const result = await send(bad, false);
    expect(result.saved).toBe(false);
    expect(result.errors.map((error) => error.line)).toEqual([4, 5, 6, 7, 8]);
    expect(result.errors.map((error) => error.message).join(' | ')).toMatch(/BAD CODE.*size scale.*isn't valid.*Consignor Only.*compare-at/);
    expect((await main.get('/api/products').expect(200)).body.total).toBe(0);

    await send(CSV, false);
    const again = await send(CSV, true);
    expect(again.errors[0]!.message).toContain('already exists');
  });

  it("is the Admin's", async () => {
    const counter = await setUpClerk(t, main);
    await counter.post('/api/import/products', { rows: rows(CSV), dryRun: true, date: '2026-11-28' }).expect(403);
  });
});
