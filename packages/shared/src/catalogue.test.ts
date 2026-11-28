import { describe, expect, it } from 'vitest';
import {
  commissionFor,
  createProductSchema,
  customerSchema,
  dateSchema,
  marginBasisPoints,
  markupBasisPoints,
  phoneDigits,
  resolveCommission,
  supplierSchema,
} from './catalogue';
import { gtinCheckDigit, inStoreEan13, isValidBarcode } from './codes';

describe('barcodes (FR-G2)', () => {
  it('works out GS1 check digits', () => {
    expect(gtinCheckDigit('400638133393')).toBe('1'); // EAN-13 4006381333931
    expect(gtinCheckDigit('03600029145')).toBe('2'); // UPC-A 036000291452
    expect(gtinCheckDigit('9638507')).toBe('4'); // EAN-8 96385074
  });

  it('accepts real EAN and UPC numbers and other scanner codes, and refuses typing mistakes', () => {
    expect(isValidBarcode('4006381333931')).toBe(true);
    expect(isValidBarcode('036000291452')).toBe(true);
    expect(isValidBarcode('96385074')).toBe(true);
    expect(isValidBarcode('4006381333932')).toBe(false);
    expect(isValidBarcode('4006383133931')).toBe(false);
    expect(isValidBarcode('ABC-123')).toBe(true);
    expect(isValidBarcode('123')).toBe(false);
    expect(isValidBarcode('has space')).toBe(false);
  });

  it('makes in-store EAN-13 numbers in the 200 range', () => {
    const code = inStoreEan13(1);
    expect(code).toBe('2000000000015');
    expect(isValidBarcode(code)).toBe(true);
    expect(inStoreEan13(123456).startsWith('200')).toBe(true);
    expect(() => inStoreEan13(0)).toThrow();
  });
});

describe('e-shop commission (FR-E2, FR-E4)', () => {
  const eshop = { kind: 'percent', value: 1000 } as const;

  it('takes the most specific rule', () => {
    const product = { kind: 'fixed', value: 5000 } as const;
    const subcategory = { kind: 'percent', value: 700 } as const;
    const parent = { kind: 'percent', value: 900 } as const;
    expect(resolveCommission({ product, categories: [subcategory, parent], eshop })).toEqual({ rule: product, source: 'product' });
    expect(resolveCommission({ product: null, categories: [subcategory, parent], eshop })).toEqual({ rule: subcategory, source: 'category' });
    expect(resolveCommission({ categories: [null, parent], eshop })).toEqual({ rule: parent, source: 'category' });
    expect(resolveCommission({ categories: [undefined, null], eshop })).toEqual({ rule: eshop, source: 'eshop' });
  });

  it('reproduces the worked example: 80 + 50 commission on a 1,000 dress and a 500 shirt', () => {
    const dress = commissionFor({ kind: 'percent', value: 800 }, 100_000, 1);
    const shirt = commissionFor({ kind: 'fixed', value: 5_000 }, 50_000, 1);
    expect(dress).toBe(8_000);
    expect(shirt).toBe(5_000);
    expect(100_000 + 50_000 + 6_000 - (dress + shirt)).toBe(143_000);
  });

  it('takes a fixed commission per item and rounds a % one half away from zero', () => {
    expect(commissionFor({ kind: 'fixed', value: 5_000 }, 150_000, 3)).toBe(15_000);
    expect(commissionFor({ kind: 'percent', value: 750 }, 1_010, 1)).toBe(76); // 75.75
    expect(commissionFor({ kind: 'percent', value: 500 }, 10, 1)).toBe(1); // 0.5
  });
});

describe('margin and markup (FR-G3)', () => {
  it('works them out in basis points', () => {
    expect(marginBasisPoints(60_000, 100_000)).toBe(4_000);
    expect(markupBasisPoints(60_000, 100_000)).toBe(6_667);
    expect(marginBasisPoints(60_000, 0)).toBeNull();
    expect(markupBasisPoints(0, 100_000)).toBeNull();
    expect(marginBasisPoints(120_000, 100_000)).toBe(-2_000);
  });
});

describe('master data input', () => {
  it('needs a supplier to sell or consign', () => {
    const base = { name: 'Supplier', currencyCode: 'usd', sellsToUs: false, consignsToUs: false };
    expect(supplierSchema.safeParse(base).success).toBe(false);
    const parsed = supplierSchema.parse({ ...base, consignsToUs: true, phone: '  ', payoutRule: { kind: 'consignor_percent', value: 6000 } });
    expect(parsed).toMatchObject({ currencyCode: 'USD', phone: null, paymentTermsDays: 0, active: true });
    expect(supplierSchema.safeParse({ ...base, sellsToUs: true, payoutRule: { kind: 'store_percent', value: 10_001 } }).success).toBe(false);
  });

  it('needs a compare-at price above the selling price (D1)', () => {
    const product = { title: 'Dress', sellingPrice: 100_000 };
    expect(createProductSchema.safeParse({ ...product, compareAtPrice: 120_000 }).success).toBe(true);
    expect(createProductSchema.safeParse({ ...product, compareAtPrice: 100_000 }).success).toBe(false);
    expect(createProductSchema.parse(product)).toMatchObject({ costPrice: 0, compareAtPrice: null, sizeIds: [], tags: [] });
  });

  it('needs a customer name or phone, and real measurements (FR-K1)', () => {
    expect(customerSchema.safeParse({}).success).toBe(false);
    expect(customerSchema.safeParse({ phone: '99112233' }).success).toBe(true);
    expect(customerSchema.safeParse({ name: 'Anna', heightCm: 20 }).success).toBe(false);
    expect(customerSchema.safeParse({ name: 'Anna', heightCm: 165, weightKg: 54 }).success).toBe(true);
    expect(customerSchema.safeParse({ name: 'Anna', weightKg: 54.5 }).success).toBe(false);
  });

  it('reads dates and phone digits', () => {
    expect(dateSchema.safeParse('2026-02-28').success).toBe(true);
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(phoneDigits('+976 9911-2233')).toBe('97699112233');
  });
});
