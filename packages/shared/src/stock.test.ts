import { describe, expect, it } from 'vitest';
import { averageCost, purchaseSchema, supplierReturnSchema, valueOut } from './stock';

describe('weighted average cost (FR-G6)', () => {
  it('averages purchases at different costs', () => {
    // 10 at 5.00, then 10 at 8.00: 20 items worth 130.00, 6.50 each.
    const stock = { quantity: 20, value: 13_000 };
    expect(averageCost(stock, 0)).toBe(650);
    expect(valueOut(stock, 4, 0)).toBe(2_600);
  });

  it('takes exactly what is left with the last item, so no value is left behind', () => {
    // 3 items worth 10.00: each third is 3.333..., rounded, but the parts add up to 10.00.
    let stock = { quantity: 3, value: 1_000 };
    const parts: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const out = valueOut(stock, 1, 0);
      parts.push(out);
      stock = { quantity: stock.quantity - 1, value: stock.value - out };
    }
    expect(parts).toEqual([333, 334, 333]);
    expect(stock).toEqual({ quantity: 0, value: 0 });
  });

  it('uses the fallback cost when nothing, or not enough, is on hand (FR-G7)', () => {
    expect(averageCost({ quantity: 0, value: 0 }, 450)).toBe(450);
    expect(valueOut({ quantity: 0, value: 0 }, 2, 450)).toBe(900);
    expect(valueOut({ quantity: -1, value: -450 }, 1, 450)).toBe(450);
    expect(valueOut({ quantity: 2, value: 1_000 }, 3, 500)).toBe(1_500);
    expect(() => valueOut({ quantity: 2, value: 1_000 }, 0, 500)).toThrow();
  });
});

describe('buying input (FR-P2, FR-P4)', () => {
  const line = { variantId: 1, quantity: 2, unitCost: 1_000 };

  it('needs lines, and a discount no bigger than the goods', () => {
    const base = { supplierId: 1, date: '2026-11-28', currencyCode: 'usd' };
    expect(purchaseSchema.safeParse({ ...base, lines: [] }).success).toBe(false);
    expect(purchaseSchema.parse({ ...base, lines: [line] })).toMatchObject({ currencyCode: 'USD', discount: 0, paidNow: null, rate: null });
    expect(purchaseSchema.safeParse({ ...base, lines: [line], discount: 2_001 }).success).toBe(false);
    expect(purchaseSchema.safeParse({ ...base, lines: [{ ...line, quantity: 0 }] }).success).toBe(false);
  });

  it('needs an account for a refund', () => {
    const base = { supplierId: 1, date: '2026-11-28', currencyCode: 'USD', reason: 'damaged', lines: [{ variantId: 1, locationId: 2, quantity: 1, unitPrice: 500 }] };
    expect(supplierReturnSchema.safeParse({ ...base, settlement: 'credit' }).success).toBe(true);
    expect(supplierReturnSchema.safeParse({ ...base, settlement: 'refund' }).success).toBe(false);
    expect(supplierReturnSchema.safeParse({ ...base, settlement: 'refund', refundAccountId: 3 }).success).toBe(true);
  });
});
