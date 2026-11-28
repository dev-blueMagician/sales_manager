/**
 * Consignment in and e-shops (Phase 5, sections 9.3 and 9.4): the arithmetic the sale screen and the server share
 * (NFR-3), and the input schemas for consignment receipts, giving goods back, payouts and e-shop settlements.
 */
import { z } from 'zod';
import { commissionFor, dateSchema, moneySchema, payoutRuleSchema, type CommissionRule, type PayoutRule } from './catalogue';
import { percentOf } from './money';
import { documentQuerySchema } from './stock';
import { consignorPayout } from './selling';

// ---- Consigned goods at the counter (FR-N2) ----

/** A consigned product's terms: its payout rule, and the lowest price agreed with the consignor. */
export interface ConsignmentTerms {
  rule: PayoutRule | null;
  minPrice: number | null;
}

/**
 * Why selling a consigned line at `net` needs the Admin (FR-N2): below the consignor's minimum price, or for less than
 * a fixed payout, which would leave the store less than nothing. Null when the price is fine.
 */
export function consignmentPriceProblem(terms: ConsignmentTerms, net: number, quantity: number): 'below_minimum' | 'loss' | null {
  if (terms.minPrice !== null && net < terms.minPrice * quantity) return 'below_minimum';
  if (terms.rule?.kind === 'consignor_fixed' && consignorPayout(terms.rule, net, quantity) > net) return 'loss';
  return null;
}

// ---- E-shop orders (FR-E2 to FR-E5) ----

/** What an e-shop takes, from its own settings (FR-E1, FR-E2, D2, D3). */
export interface EshopTerms {
  /** The e-shop's default commission. */
  rule: CommissionRule;
  /** Whether its % commission is also taken on the delivery fee (D2). */
  commissionOnDelivery: boolean;
  /** Its fixed fee per order, in the home currency. */
  orderFee: number;
  /** The part of its commission it keeps on goods that come back, in basis points (D3). */
  returnKeepBasisPoints: number;
}

export interface EshopOrderTotals {
  lineCommissions: number[];
  /** The commission on the delivery fee: the e-shop's default %, when it takes one on delivery (D2). */
  deliveryCommission: number;
  /** All the commission: the lines' and the delivery fee's. */
  commission: number;
  orderFee: number;
  /** What the e-shop owes us for the order: everything the customer paid it, less its commission and fee (FR-E4). */
  due: number;
}

/**
 * An e-shop order's commission and what the e-shop owes for it (FR-E4). Each line has the rule that won for it
 * (product, then category, then the e-shop's default); a % is taken on the line's price after discounts.
 */
export function eshopOrder(lines: ReadonlyArray<{ net: number; quantity: number; rule: CommissionRule }>, deliveryFee: number, terms: EshopTerms): EshopOrderTotals {
  const lineCommissions = lines.map((line) => commissionFor(line.rule, line.net, line.quantity));
  const deliveryCommission = terms.commissionOnDelivery && terms.rule.kind === 'percent' ? percentOf(deliveryFee, terms.rule.value) : 0;
  const commission = lineCommissions.reduce((sum, value) => sum + value, 0) + deliveryCommission;
  const goods = lines.reduce((sum, line) => sum + line.net, 0);
  return { lineCommissions, deliveryCommission, commission, orderFee: terms.orderFee, due: goods + deliveryFee - commission - terms.orderFee };
}

/**
 * Goods of an e-shop order coming back (FR-E5, D3): the e-shop no longer owes their price less their commission, and
 * any part of that commission it keeps is a fee to us. `change` is what the e-shop's balance changes by.
 */
export function eshopReturn(refund: number, commission: number, returnKeepBasisPoints: number): { kept: number; change: number } {
  const kept = percentOf(commission, returnKeepBasisPoints);
  return { kept, change: -(refund - commission) - kept };
}

/**
 * A failed delivery of an e-shop order (FR-E5): the whole order comes back. The e-shop keeps its order fee, and the
 * part of the lines' commission it keeps on returns; the commission on the delivery fee goes back with the fee.
 */
export function eshopFailed(order: { due: number; orderFee: number; lineCommission: number }, returnKeepBasisPoints: number): { kept: number; change: number } {
  const kept = percentOf(order.lineCommission, returnKeepBasisPoints);
  return { kept, change: -(order.due + order.orderFee) - kept };
}

// ---- Input ----

const idSchema = z.number().int().positive();
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));
const quantitySchema = z.number().int('Whole items only').min(1, 'At least 1').max(100_000, 'Too many');
const rateSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().default(null);

/** A consignment-in receipt (FR-N1): each line sets its product's payout rule and minimum price. */
export const consignmentReceiptSchema = z
  .object({
    consignorId: idSchema,
    date: dateSchema,
    /** When the agreement ends: unsold goods are then listed for giving back (FR-N8). */
    endDate: dateSchema.nullable().default(null),
    note: text(1000),
    lines: z
      .array(z.object({ variantId: idSchema, quantity: quantitySchema, rule: payoutRuleSchema, minPrice: moneySchema.nullable().default(null) }))
      .min(1, 'Add at least one line')
      .max(2000),
  })
  .refine((value) => value.endDate === null || value.endDate >= value.date, { message: 'On or after the date received', path: ['endDate'] });
export type ConsignmentReceiptInput = z.infer<typeof consignmentReceiptSchema>;

/** A consigned product's terms, changed when they are agreed again with the consignor (FR-N1, FR-N8). */
export const consignmentTermsSchema = z.object({ rule: payoutRuleSchema, minPrice: moneySchema.nullable().default(null) });

/** Unsold goods given back to their consignor (FR-N5), from the Store or the Damaged location. */
export const consignorReturnSchema = z.object({
  consignorId: idSchema,
  date: dateSchema,
  note: text(1000),
  lines: z
    .array(z.object({ variantId: idSchema, locationId: idSchema, quantity: quantitySchema }))
    .min(1, 'Add at least one line')
    .max(2000),
});
export type ConsignorReturnInput = z.infer<typeof consignorReturnSchema>;

/**
 * A payout to a consignor (FR-N3), from a home-currency account. It pays the entries picked (goods sold, damaged goods
 * paid for); every deduction not yet taken off, such as goods a customer brought back, is taken off as well (FR-N4).
 */
export const consignorPayoutSchema = z.object({
  consignorId: idSchema,
  date: dateSchema,
  accountId: idSchema,
  entryIds: z.array(idSchema).min(1, 'Pick what to pay').max(10_000),
  reference: text(60),
  note: text(500),
});
export type ConsignorPayoutInput = z.infer<typeof consignorPayoutSchema>;

/**
 * Money an e-shop pays us (FR-E6), into an account in any currency, at the day's rate unless the Admin types one. A
 * difference, such as bank charges, is written off with a reason; with nothing received, a difference alone settles
 * a small balance.
 */
export const eshopSettlementSchema = z
  .object({
    eshopId: idSchema,
    date: dateSchema,
    accountId: idSchema.nullable().default(null),
    amount: moneySchema.default(0),
    rate: rateSchema,
    /** In the home currency; more than 0 settles more than was received. */
    difference: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER).default(0),
    differenceReason: text(200),
    reference: text(60),
    note: text(500),
  })
  .refine((value) => value.amount > 0 || value.difference !== 0, { message: 'More than 0', path: ['amount'] })
  .refine((value) => (value.amount > 0) === (value.accountId !== null), { message: 'Pick the account the money went into', path: ['accountId'] })
  .refine((value) => value.difference === 0 || value.differenceReason !== null, { message: 'Say why', path: ['differenceReason'] });
export type EshopSettlementInput = z.infer<typeof eshopSettlementSchema>;

export const partnerStatementQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

/** Settlements of one e-shop, or of all of them. */
export const eshopSettlementQuerySchema = documentQuerySchema.extend({ eshopId: z.coerce.number().int().positive().optional() });
