/**
 * Stock and buying (Phase 3): the average-cost arithmetic, and the input schemas for opening stock, purchases,
 * supplier payments and returns, damaged goods and stock counts.
 */
import { z } from 'zod';
import { dateSchema, moneySchema } from './catalogue';
import { divRound } from './money';

// ---- Weighted average cost (FR-G6) ----

export interface StockTotals {
  /** Items on hand, in every location. */
  quantity: number;
  /** Their value at cost, in home-currency minor units. */
  value: number;
}

/** The average cost of one item, or `fallback` while nothing is on hand. */
export function averageCost(stock: StockTotals, fallback: number): number {
  return stock.quantity > 0 ? Number(divRound(BigInt(stock.value), BigInt(stock.quantity))) : fallback;
}

/**
 * The value that leaves stock with `quantity` items: their exact share of the value on hand, so the last item out
 * takes exactly what is left. Items beyond what is on hand (only when the Admin allows it, FR-G7) leave at
 * `fallbackUnitCost` each.
 */
export function valueOut(stock: StockTotals, quantity: number, fallbackUnitCost: number): number {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error('The quantity must be a whole number above 0');
  if (stock.quantity <= 0) return quantity * fallbackUnitCost;
  if (quantity <= stock.quantity) return Number(divRound(BigInt(stock.value) * BigInt(quantity), BigInt(stock.quantity)));
  return stock.value + (quantity - stock.quantity) * fallbackUnitCost;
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

export const reverseSchema = z.object({
  reason: z.string().trim().min(3, 'Say why, in a few words').max(200),
});

export const stockAdjustmentSchema = z.object({
  kind: z.enum(['opening', 'correction']).default('opening'),
  date: dateSchema,
  locationId: idSchema,
  note: text(500),
  lines: z
    .array(
      z.object({
        variantId: idSchema,
        /** Items in (more than 0) or, for a correction, out (less than 0). */
        quantity: z.number().int().min(-100_000).max(100_000).refine((value) => value !== 0, 'Not 0'),
        /** Cost of one item in the home currency, for items coming in; left out, the current cost is used. */
        unitCost: moneySchema.nullable().default(null),
      }),
    )
    .min(1, 'Add at least one line')
    .max(5000),
});
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;

const rateSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().default(null);

/**
 * Money paid to a supplier from one account, in the account's currency (cash, a bank transfer, an e-wallet...). When the
 * account's currency isn't the purchase's, it pays off the amount converted at the day's rates, or `settles`: what the
 * supplier agreed it pays off, in the purchase's currency.
 */
export const supplierPaymentPartSchema = z.object({
  accountId: idSchema,
  amount: moneySchema.refine((value) => value > 0, 'More than 0'),
  /** Home-currency units per 1 unit of the account's currency, scaled by 10^10; left out, the day's rate. */
  rate: rateSchema,
  settles: moneySchema.refine((value) => value > 0, 'More than 0').nullable().default(null),
  reference: text(60),
});
export type SupplierPaymentPart = z.infer<typeof supplierPaymentPartSchema>;

export const purchaseSchema = z
  .object({
    supplierId: idSchema,
    date: dateSchema,
    invoiceNo: text(40),
    currencyCode: z.string().trim().toUpperCase().length(3),
    /** Home-currency units per 1 unit of the purchase's currency, scaled by 10^10; left out, the day's rate is used. */
    rate: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().default(null),
    discount: moneySchema.default(0),
    /** Shipping and similar costs on the invoice, spread over the lines by value (FR-P2). */
    extraCosts: moneySchema.default(0),
    note: text(1000),
    lines: z
      .array(z.object({ variantId: idSchema, quantity: quantitySchema, unitCost: moneySchema }))
      .min(1, 'Add at least one line')
      .max(2000),
    /** Paid at once, in part or in full (FR-P2), from one or more accounts, each in its own currency. */
    payments: z.array(supplierPaymentPartSchema).max(10, 'At most 10 payments').default([]),
  })
  .refine((value) => value.discount <= value.lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0), {
    message: "The discount can't be more than the goods",
    path: ['discount'],
  });
export type PurchaseInput = z.infer<typeof purchaseSchema>;

const allocationsSchema = z.array(z.object({ purchaseId: idSchema, amount: moneySchema.refine((value) => value > 0, 'More than 0') })).max(500);

export const supplierPaymentSchema = z.object({
  supplierId: idSchema,
  date: dateSchema,
  /** The money account it is paid from; the money leaves in that account's currency. */
  accountId: idSchema,
  amount: moneySchema.refine((value) => value > 0, 'More than 0'),
  /** The rate of the account's currency; left out, the day's rate. */
  rate: rateSchema,
  /** The currency of the purchases it pays, when not the account's; `settles` is then what it pays off in it. */
  currencyCode: z.string().trim().toUpperCase().length(3).nullable().default(null),
  settles: moneySchema.refine((value) => value > 0, 'More than 0').nullable().default(null),
  reference: text(60),
  note: text(500),
  /** Which purchases it pays; left out, the oldest due first. Anything left is a credit with the supplier. */
  allocations: allocationsSchema.nullable().default(null),
});
export type SupplierPaymentInput = z.infer<typeof supplierPaymentSchema>;

export const allocationSchema = z
  .object({
    purchaseId: idSchema,
    paymentId: idSchema.optional(),
    returnId: idSchema.optional(),
    amount: moneySchema.refine((value) => value > 0, 'More than 0'),
  })
  .refine((value) => (value.paymentId === undefined) !== (value.returnId === undefined), 'Pick a payment or a return');

export const SUPPLIER_RETURN_REASONS = ['damaged', 'wrong_item', 'unsold', 'other'] as const;
export type SupplierReturnReason = (typeof SUPPLIER_RETURN_REASONS)[number];

export const supplierReturnSchema = z
  .object({
    supplierId: idSchema,
    /** The purchase the goods came from, if known; its currency and prices are then used. */
    purchaseId: idSchema.nullable().default(null),
    date: dateSchema,
    reason: z.enum(SUPPLIER_RETURN_REASONS),
    note: text(500),
    currencyCode: z.string().trim().toUpperCase().length(3),
    rate: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().default(null),
    /** credit: what we owe goes down; refund: the supplier pays the money back now, into this account. */
    settlement: z.enum(['credit', 'refund']),
    refundAccountId: idSchema.nullable().default(null),
    /** Returning damaged goods the Admin decided to send back (FR-G8). */
    damageReportId: idSchema.nullable().default(null),
    lines: z
      .array(z.object({ variantId: idSchema, locationId: idSchema, quantity: quantitySchema, unitPrice: moneySchema }))
      .min(1, 'Add at least one line')
      .max(2000),
  })
  .refine((value) => value.settlement === 'credit' || value.refundAccountId !== null, {
    message: 'Pick the account the refund goes to',
    path: ['refundAccountId'],
  });
export type SupplierReturnInput = z.infer<typeof supplierReturnSchema>;

export const damageReportSchema = z.object({
  variantId: idSchema,
  quantity: quantitySchema,
  reasonId: idSchema,
  note: text(500),
});

/** What the Admin does with damaged goods (FR-G8); a consignor's are given back or paid for, never written off (FR-N6). */
export const DAMAGE_DECISIONS = ['write_off', 'repaired', 'for_sale', 'return_consignor', 'pay_consignor'] as const;
export const damageDecisionSchema = z
  .object({
    decision: z.enum(DAMAGE_DECISIONS),
    /** The lower price it is sold at, for "sell as damaged". */
    salePrice: moneySchema.nullable().default(null),
    /** What the consignor is paid for it, for "pay the consignor"; left out, the fixed payout (FR-N6). */
    amount: moneySchema.nullable().default(null),
    note: text(500),
  })
  .refine((value) => value.decision !== 'for_sale' || value.salePrice !== null, { message: 'Required', path: ['salePrice'] });

export const stockCountSchema = z
  .object({
    locationId: idSchema,
    scope: z.enum(['all', 'category', 'brand']),
    scopeId: idSchema.nullable().default(null),
    note: text(500),
  })
  .refine((value) => (value.scope === 'all') === (value.scopeId === null), { message: 'Required', path: ['scopeId'] });

export const stockCountLinesSchema = z.object({
  lines: z.array(z.object({ variantId: idSchema, counted: z.number().int().min(0).max(1_000_000).nullable() })).max(20_000),
});

export const postStockCountSchema = z.object({
  /** Variants in the count that nobody counted are set to 0; otherwise they are left as they are. */
  zeroUncounted: z.boolean().default(false),
});

const page = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
};
const optionalId = z.coerce.number().int().positive().optional();
const optionalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();

export const variantSearchSchema = z.object({
  q: z.string().trim().min(1).max(60),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const stockQuerySchema = z.object({
  search: z.string().trim().max(60).optional(),
  categoryId: optionalId,
  brandId: optionalId,
  /** Only variants at or below their reorder level (FR-G10). */
  low: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  /** Include variants with nothing on hand. */
  all: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  ...page,
});
export type StockQuery = z.infer<typeof stockQuerySchema>;

export const movementQuerySchema = z.object({
  variantId: optionalId,
  productId: optionalId,
  kind: z.string().trim().max(40).optional(),
  from: optionalDate,
  to: optionalDate,
  ...page,
});
export type MovementQuery = z.infer<typeof movementQuerySchema>;

export const documentQuerySchema = z.object({
  supplierId: optionalId,
  from: optionalDate,
  to: optionalDate,
  ...page,
});
export type DocumentQuery = z.infer<typeof documentQuerySchema>;

export const statementQuerySchema = z.object({
  currency: z.string().trim().toUpperCase().length(3),
  from: optionalDate,
  to: optionalDate,
});
