import { describe, expect, it } from 'vitest';
import { parseRate } from './money';
import { consignorPayout, priceSale, saleInputSchema, settle } from './selling';

describe('pricing a sale (FR-S2)', () => {
  it('takes line discounts, then shares the sale discount over the lines by value', () => {
    const totals = priceSale(
      [
        { listPrice: 10_000, unitPrice: 10_000, quantity: 1, discount: { kind: 'percent', value: 1_000 } },
        { listPrice: 5_000, unitPrice: 5_000, quantity: 2, discount: null },
      ],
      { kind: 'amount', value: 1_900 },
      500,
    );
    // Lines after their own discount: 90.00 and 100.00; the 19.00 off the sale is shared 9.00 : 10.00.
    expect(totals.lines.map((line) => [line.lineDiscount, line.saleDiscount, line.net, line.discountBp])).toEqual([
      [1_000, 900, 8_100, 1_900],
      [0, 1_000, 9_000, 1_000],
    ]);
    expect(totals).toMatchObject({ listTotal: 20_000, goods: 17_100, discount: 2_900, deliveryFee: 500, total: 17_600 });
  });

  it('counts a lower price as a discount, and never takes more than the line', () => {
    const totals = priceSale([{ listPrice: 10_000, unitPrice: 8_000, quantity: 1, discount: { kind: 'amount', value: 9_000 } }], null);
    expect(totals.lines[0]).toMatchObject({ lineDiscount: 8_000, net: 0, discountBp: 10_000 });
    expect(priceSale([{ listPrice: 10_000, unitPrice: 9_000, quantity: 1, discount: null }], null).lines[0]!.discountBp).toBe(1_000);
  });
});

describe('consignor payouts (FR-N1)', () => {
  // The worked example: tagged 1,000, sold for 900.
  it('follows each of the four rules', () => {
    expect(consignorPayout({ kind: 'consignor_fixed', value: 70_000 }, 90_000, 1)).toBe(70_000);
    expect(consignorPayout({ kind: 'consignor_percent', value: 7_000 }, 90_000, 1)).toBe(63_000);
    expect(consignorPayout({ kind: 'store_fixed', value: 30_000 }, 90_000, 1)).toBe(60_000);
    expect(consignorPayout({ kind: 'store_percent', value: 3_000 }, 90_000, 1)).toBe(63_000);
    expect(consignorPayout({ kind: 'store_fixed', value: 30_000 }, 20_000, 1)).toBe(0);
    expect(consignorPayout(null, 90_000, 1)).toBe(0);
  });
});

describe('split payments and change (FR-C4)', () => {
  const usd = parseRate('1')!;
  const eur = parseRate('1.08')!;

  it('takes several currencies, and gives change only from cash', () => {
    // 100.00 due: EUR 50.00 cash (54.00) and 50.00 by card leaves 4.00 change.
    const result = settle(10_000, [
      { cash: true, amount: 5_000, decimals: 2, rate: eur },
      { cash: false, amount: 5_000, decimals: 2, rate: usd },
    ], 2);
    expect(result).toMatchObject({ homeAmounts: [5_400, 5_000], paid: 10_400, due: 0, change: 400, nonCashOver: false });
  });

  it('leaves what is unpaid as due, and refuses a card paying more than the total', () => {
    expect(settle(10_000, [{ cash: false, amount: 4_000, decimals: 2, rate: usd }], 2)).toMatchObject({ due: 6_000, change: 0, nonCashOver: false });
    expect(settle(10_000, [{ cash: false, amount: 12_000, decimals: 2, rate: usd }], 2).nonCashOver).toBe(true);
  });
});

describe('sale input', () => {
  it('needs height and weight, and a delivery for a delivery sale (FR-K2, FR-S10)', () => {
    const line = { variantId: 1, quantity: 1 };
    expect(saleInputSchema.safeParse({ lines: [line] }).success).toBe(false);
    expect(saleInputSchema.safeParse({ lines: [line], heightCm: 165, weightKg: 55 }).success).toBe(true);
    expect(saleInputSchema.safeParse({ lines: [line], heightCm: 165, weightKg: 55, channel: 'delivery' }).success).toBe(false);
    expect(saleInputSchema.safeParse({ lines: [line], heightCm: 165, weightKg: 55, saleDiscount: { kind: 'percent', value: 12_000 } }).success).toBe(false);
  });
});
