/**
 * Selling (Phase 4): the price arithmetic of a sale, which the sale screen and the server both use (NFR-3), and the
 * input schemas for sales, payments, deliveries, returns, exchanges, approvals and the day close.
 */
import { z } from 'zod';
import { heightSchema, moneySchema, type PayoutRule, weightSchema } from './catalogue';
import { allocate, divRound, percentOf, PERCENT_SCALE, toHome } from './money';

// ---- Prices and discounts (FR-S2) ----

export type Discount = { kind: 'percent' | 'amount'; value: number } | null;

export interface LineToPrice {
  /** The price on the tag: the variant's price, or the damaged price (FR-G8). */
  listPrice: number;
  /** The price charged before discounts; differs from listPrice only when the price was changed. */
  unitPrice: number;
  quantity: number;
  discount: Discount;
}

export interface PricedLine {
  gross: number;
  lineDiscount: number;
  /** This line's share of the whole-sale discount. */
  saleDiscount: number;
  /** What the customer pays for the line: the base for refunds, payouts and commissions. */
  net: number;
  /** Below the tag price, in basis points, counting a lower price and every discount. */
  discountBp: number;
}

export interface SaleTotals {
  lines: PricedLine[];
  /** Tag prices of everything. */
  listTotal: number;
  goods: number;
  /** listTotal - goods. */
  discount: number;
  deliveryFee: number;
  total: number;
}

function discountOn(amount: number, discount: Discount): number {
  if (!discount) return 0;
  return discount.kind === 'percent' ? percentOf(amount, discount.value) : Math.min(discount.value, amount);
}

/** Prices a sale: line discounts first, then the whole-sale discount shared over the lines by their value. */
export function priceSale(lines: readonly LineToPrice[], saleDiscount: Discount, deliveryFee = 0): SaleTotals {
  const afterLine = lines.map((line) => {
    const gross = line.unitPrice * line.quantity;
    const lineDiscount = discountOn(gross, line.discount);
    return { gross, lineDiscount, net: gross - lineDiscount };
  });
  const subtotal = afterLine.reduce((sum, line) => sum + line.net, 0);
  const shares = lines.length ? allocate(discountOn(subtotal, saleDiscount), afterLine.map((line) => line.net)) : [];
  const priced = afterLine.map((line, index) => {
    const share = shares[index] ?? 0;
    const net = line.net - share;
    const listGross = lines[index]!.listPrice * lines[index]!.quantity;
    const discountBp = listGross > 0 ? Number(divRound(BigInt(Math.max(0, listGross - net)) * BigInt(PERCENT_SCALE), BigInt(listGross))) : 0;
    return { gross: line.gross, lineDiscount: line.lineDiscount, saleDiscount: share, net, discountBp };
  });
  const listTotal = lines.reduce((sum, line) => sum + line.listPrice * line.quantity, 0);
  const goods = priced.reduce((sum, line) => sum + line.net, 0);
  return { lines: priced, listTotal, goods, discount: listTotal - goods, deliveryFee, total: goods + deliveryFee };
}

/**
 * What a consignor gets for a line sold at `net` (FR-N1, FR-N2): never less than nothing. Under a fixed payout it can be
 * more than the price, which needs the Admin (`consignmentPriceProblem`).
 */
export function consignorPayout(rule: PayoutRule | null, net: number, quantity: number): number {
  if (!rule) return 0;
  switch (rule.kind) {
    case 'consignor_percent':
      return percentOf(net, rule.value);
    case 'store_percent':
      return net - percentOf(net, rule.value);
    case 'consignor_fixed':
      return rule.value * quantity;
    case 'store_fixed':
      return Math.max(0, net - rule.value * quantity);
  }
}

// ---- Payments (FR-C4) ----

export interface PaymentToSettle {
  cash: boolean;
  amount: number;
  decimals: number;
  /** Home units per 1 unit, scaled by 10^10. */
  rate: number;
}

export interface Settlement {
  /** Each payment in the home currency. */
  homeAmounts: number[];
  paid: number;
  /** Still to pay: on a delivery, what the courier collects (FR-S12). */
  due: number;
  /** Cash paid over the total, in the home currency. */
  change: number;
  /** Card, bank or e-wallet payments over the total: refused, as only cash gives change. */
  nonCashOver: boolean;
}

export function settle(total: number, payments: readonly PaymentToSettle[], homeDecimals: number): Settlement {
  const homeAmounts = payments.map((payment) => toHome(payment.amount, payment.decimals, payment.rate, homeDecimals));
  const paid = homeAmounts.reduce((sum, amount) => sum + amount, 0);
  const nonCash = homeAmounts.reduce((sum, amount, index) => sum + (payments[index]!.cash ? 0 : amount), 0);
  const hasCash = payments.some((payment) => payment.cash);
  return {
    homeAmounts,
    paid,
    due: Math.max(0, total - paid),
    change: hasCash ? Math.max(0, paid - total) : 0,
    nonCashOver: nonCash > total || (!hasCash && paid > total),
  };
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
const required = (max: number) => z.string().trim().min(1, 'Required').max(max, `At most ${max} characters`);
const currencyCode = z.string().trim().toUpperCase().length(3);

export const discountSchema = z
  .object({ kind: z.enum(['percent', 'amount']), value: moneySchema })
  .refine((discount) => discount.kind !== 'percent' || discount.value <= PERCENT_SCALE, { message: 'At most 100%', path: ['value'] })
  .nullable()
  .default(null);

export const paymentInputSchema = z.object({
  methodId: idSchema,
  /** Cash takes any active currency; other methods pay in their own. */
  currencyCode,
  amount: moneySchema.refine((value) => value > 0, 'More than 0'),
  /** The Admin's own rate for this payment (FR-C5); left out, today's rate is used. */
  rate: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().default(null),
});
export type PaymentInput = z.infer<typeof paymentInputSchema>;

export const deliveryInputSchema = z.object({
  address: required(300),
  phone: required(40),
  courierId: idSchema.nullable().default(null),
  /** Charged to the customer, in the home currency. */
  fee: moneySchema.default(0),
  /** What we pay the courier. */
  courierCost: moneySchema.default(0),
  note: text(300),
});

export const saleLineInputSchema = z.object({
  variantId: idSchema,
  quantity: z.number().int().min(1).max(1000),
  /** A changed price; left out, the tag price. */
  unitPrice: moneySchema.nullable().default(null),
  discount: discountSchema,
  /** Selling an item the Admin put back on sale as damaged, at its lower price (FR-G8). */
  damageReportId: idSchema.nullable().default(null),
  /** Bought for someone else (FR-K2). */
  forName: text(60),
  forHeightCm: heightSchema.nullable().default(null),
  forWeightKg: weightSchema.nullable().default(null),
});

export const saleInputSchema = z
  .object({
    customerId: idSchema.nullable().default(null),
    /** The height and weight of the person the clothes are for (FR-K2). */
    heightCm: heightSchema,
    weightKg: weightSchema,
    channel: z.enum(['store', 'delivery', 'eshop']).default('store'),
    /** Delivery sales and e-shop orders are delivered (FR-S10, FR-E3). */
    delivery: deliveryInputSchema.nullable().default(null),
    /** An e-shop order: the e-shop, and its order number (FR-E3). */
    eshop: z.object({ eshopId: idSchema, orderNo: required(40) }).nullable().default(null),
    lines: z.array(saleLineInputSchema).min(1, 'Add at least one item').max(200),
    saleDiscount: discountSchema,
    payments: z.array(paymentInputSchema).max(10).default([]),
    /** The cash currency the change is given in; left out, the home currency. */
    changeCurrency: currencyCode.nullable().default(null),
    note: text(300),
    /** Approvals the Admin gave for this sale (FR-A4). */
    approvalIds: z.array(idSchema).max(5).default([]),
    /** The Admin's reason for selling more than is on hand (FR-G7). */
    oversellReason: text(200),
  })
  .refine((sale) => (sale.channel !== 'store') === (sale.delivery !== null), { message: 'Fill in the delivery', path: ['delivery'] })
  .refine((sale) => (sale.channel === 'eshop') === (sale.eshop !== null), { message: 'Pick the e-shop', path: ['eshop'] })
  // An e-shop order is paid to the e-shop (FR-S5).
  .refine((sale) => sale.channel !== 'eshop' || sale.payments.length === 0, { message: 'An e-shop order is paid to the e-shop', path: ['payments'] });
export type SaleInput = z.infer<typeof saleInputSchema>;

export const voidSaleSchema = z.object({
  reason: z.string().trim().min(3, 'Say why, in a few words').max(200),
  approvalId: idSchema.nullable().default(null),
});

export const RETURN_CONDITIONS = ['resell', 'damaged'] as const;

export const returnInputSchema = z.object({
  /** The sale the goods were bought on, if found (FR-S13). */
  saleId: idSchema.nullable().default(null),
  customerId: idSchema.nullable().default(null),
  reasonId: idSchema,
  note: text(300),
  lines: z
    .array(
      z.object({
        saleLineId: idSchema.nullable().default(null),
        variantId: idSchema,
        quantity: z.number().int().min(1).max(1000),
        condition: z.enum(RETURN_CONDITIONS),
        /** For a return without the sale: the price of one, as refunded. */
        unitRefund: moneySchema.nullable().default(null),
      }),
    )
    .min(1, 'Pick what comes back')
    .max(200),
  /** How the money goes back (FR-S14); together they must come to the value of the goods. */
  refunds: z.array(paymentInputSchema).max(5).default([]),
  approvalId: idSchema.nullable().default(null),
});
export type ReturnInput = z.infer<typeof returnInputSchema>;

/** A return and a new sale in one step (FR-S15). The difference is paid, or refunded, as usual. */
export const exchangeInputSchema = z.object({
  return: returnInputSchema,
  sale: saleInputSchema,
});

export const APPROVAL_KINDS = ['discount', 'oversell', 'void', 'return', 'cash_difference'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const approvalRequestSchema = z.object({
  kind: z.enum(APPROVAL_KINDS),
  /** The sale it is for, where there is one (void, return). */
  subjectId: idSchema.nullable().default(null),
  /** How much is approved: a discount in basis points, items short, or an amount. */
  value: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  /** Shown to the Admin: what and why. */
  summary: required(300),
});

export const approvalPinSchema = approvalRequestSchema.extend({ pin: z.string().regex(/^\d{4,6}$/, '4 to 6 digits') });

export const approvalDecisionSchema = z.object({ approve: z.boolean(), note: text(200) });

export const deliveryUpdateSchema = z.object({
  status: z.enum(['waiting', 'out', 'delivered', 'failed']),
  courierId: idSchema.nullable().optional(),
  courierCost: moneySchema.optional(),
  /** Why it failed (FR-S11). */
  reason: text(200),
});

export const handoverSchema = z.object({
  courierId: idSchema,
  /** The cash drawer the money goes into; the home currency's drawer when left out. */
  accountId: idSchema.optional(),
  /** Cash handed over. */
  cashAmount: moneySchema,
  /** What the courier kept as their fee (FR-S12). */
  feesKept: moneySchema.default(0),
  note: text(200),
});

export const dayCloseSchema = z.object({
  counts: z.array(z.object({ accountId: idSchema, counted: moneySchema })).max(20),
  note: text(500),
  approvalId: idSchema.nullable().default(null),
});

export const salesSettingsSchema = z.object({
  storeAddress: text(300),
  storePhone: text(60),
  receiptFooter: text(300),
  returnPolicy: text(500),
  receiptPaper: z.enum(['80mm', 'a4']).default('80mm'),
  /** The largest discount a User may give without the Admin (FR-A3). */
  discountLimitBasisPoints: z.number().int().min(0).max(PERCENT_SCALE),
  /** Days after a sale that a User may take goods back (FR-S16). */
  returnPeriodDays: z.number().int().min(0).max(365),
  /** A cash count difference above this needs the Admin (FR-C7). */
  cashDifferenceLimit: moneySchema,
  /** Consigned goods unsold for this many days are listed for giving back or repricing (FR-N8). */
  consignmentAgeDays: z.number().int().min(1).max(3650).default(90),
});
export type SalesSettings = z.infer<typeof salesSettingsSchema>;

const optionalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();

export const saleQuerySchema = z.object({
  from: optionalDate,
  to: optionalDate,
  channel: z.enum(['store', 'delivery', 'eshop']).optional(),
  customerId: z.coerce.number().int().positive().optional(),
  /** A sale number, a customer's phone or name. */
  search: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type SaleQuery = z.infer<typeof saleQuerySchema>;
