import { describe, expect, it } from 'vitest';
import { consignmentPriceProblem, eshopFailed, eshopOrder, eshopReturn, type EshopTerms } from './consignment';
import { consignorPayout, priceSale } from './selling';

// Amounts are in minor units: 1,000.00 is 100_000.

describe('consignor payouts (FR-N1, the worked examples)', () => {
  it('follows the table of the four rules for an item sold for 900.00 instead of 1,000.00', () => {
    expect(consignorPayout({ kind: 'consignor_fixed', value: 70_000 }, 90_000, 1)).toBe(70_000); // we keep 200.00
    expect(consignorPayout({ kind: 'consignor_percent', value: 7_000 }, 90_000, 1)).toBe(63_000); // we keep 270.00
    expect(consignorPayout({ kind: 'store_fixed', value: 30_000 }, 90_000, 1)).toBe(60_000); // we keep 300.00
    expect(consignorPayout({ kind: 'store_percent', value: 3_000 }, 90_000, 1)).toBe(63_000); // we keep 270.00
  });

  it('works out the percent rule on the price after every discount', () => {
    // A consigned dress at 1,000.00 (70% to the consignor) and our own shirt at 500.00; 10% off the whole sale is
    // shared by value: the dress costs the customer 900.00, so the consignor gets 630.00 and we keep 270.00.
    const sale = priceSale(
      [
        { listPrice: 100_000, unitPrice: 100_000, quantity: 1, discount: null },
        { listPrice: 50_000, unitPrice: 50_000, quantity: 1, discount: null },
      ],
      { kind: 'percent', value: 1_000 },
      0,
    );
    expect(sale.lines.map((line) => line.net)).toEqual([90_000, 45_000]);
    expect(consignorPayout({ kind: 'consignor_percent', value: 7_000 }, sale.lines[0]!.net, 1)).toBe(63_000);
    // Two of them with a line discount of 15.50 off the pair: 1,984.50, of which the consignor gets 70%, 1,389.15.
    const pair = priceSale([{ listPrice: 100_000, unitPrice: 100_000, quantity: 2, discount: { kind: 'amount', value: 1_550 } }], null, 0);
    expect(consignorPayout({ kind: 'consignor_percent', value: 7_000 }, pair.lines[0]!.net, 2)).toBe(138_915);
  });

  it('pays the fixed rule whatever the price, and needs the Admin below the minimum or when the store would lose', () => {
    const terms = { rule: { kind: 'consignor_fixed' as const, value: 70_000 }, minPrice: 80_000 };
    expect(consignorPayout(terms.rule, 100_000, 1)).toBe(70_000);
    expect(consignorPayout(terms.rule, 90_000, 1)).toBe(70_000);
    expect(consignmentPriceProblem(terms, 90_000, 1)).toBeNull();
    expect(consignmentPriceProblem(terms, 79_999, 1)).toBe('below_minimum');
    expect(consignmentPriceProblem(terms, 160_000, 2)).toBeNull();
    // With no minimum, selling for less than the 700.00 owed would leave the store less than nothing.
    expect(consignmentPriceProblem({ ...terms, minPrice: null }, 65_000, 1)).toBe('loss');
    expect(consignmentPriceProblem({ rule: { kind: 'consignor_percent', value: 7_000 }, minPrice: null }, 1_000, 1)).toBeNull();
    expect(consignmentPriceProblem({ rule: null, minPrice: null }, 0, 1)).toBeNull();
  });
});

describe('e-shop commission (FR-E4, FR-E5, the worked examples)', () => {
  // The customer pays the store; the store owes the e-shop its commission and its fee per order.
  const terms: EshopTerms = { rule: { kind: 'percent', value: 800 }, commissionOnDelivery: false, orderFee: 0, returnKeepBasisPoints: 0 };
  const dress = { net: 100_000, quantity: 1, rule: { kind: 'percent' as const, value: 800 } };
  const shirt = { net: 50_000, quantity: 1, rule: { kind: 'fixed' as const, value: 5_000 } };

  it('takes 8% of the dress and 50.00 for the shirt: we owe the e-shop 130.00', () => {
    const order = eshopOrder([dress, shirt], 6_000, terms);
    expect(order).toEqual({ lineCommissions: [8_000, 5_000], deliveryCommission: 0, commission: 13_000, orderFee: 0, owed: 13_000 });
  });

  it('takes its % on the delivery fee too when set to (D2), and its fee per order', () => {
    const order = eshopOrder([dress, shirt], 6_000, { ...terms, commissionOnDelivery: true, orderFee: 1_000 });
    expect(order.deliveryCommission).toBe(480);
    expect(order.commission).toBe(13_480);
    expect(order.owed).toBe(13_480 + 1_000);
    // A fixed default takes nothing on delivery.
    expect(eshopOrder([shirt], 6_000, { ...terms, rule: { kind: 'fixed', value: 5_000 }, commissionOnDelivery: true }).deliveryCommission).toBe(0);
  });

  it('owes no commission on goods brought back, but for the part the e-shop keeps (D3)', () => {
    // The dress comes back: we no longer owe its 80.00.
    expect(eshopReturn(8_000, 0)).toEqual({ kept: 0, change: -8_000 });
    // Keeping half its commission, the e-shop still earns 40.00 on it.
    expect(eshopReturn(8_000, 5_000)).toEqual({ kept: 4_000, change: -4_000 });
  });

  it('cancels a failed order but for the fee per order and the commission kept', () => {
    const order = eshopOrder([dress, shirt], 6_000, { ...terms, commissionOnDelivery: true, orderFee: 1_000 });
    const failed = eshopFailed({ owed: order.owed, orderFee: order.orderFee, lineCommission: 13_000 }, 5_000);
    expect(failed.kept).toBe(6_500);
    // What is left for the order: the e-shop's fee and the commission it keeps; the commission on the delivery fee goes.
    expect(order.owed + failed.change).toBe(1_000 + 6_500);
  });
});
