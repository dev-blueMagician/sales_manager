/**
 * Master data (Phase 2): currencies and rates, payment methods, money accounts, lists, products and variants,
 * suppliers, customers, couriers and e-shops. Input schemas, shared by the browser and the server, and the pure rules
 * both of them use.
 */
import { z } from 'zod';
import { isValidBarcode } from './codes';
import { divRound, percentOf, PERCENT_SCALE } from './money';

// ---- Kinds ----

export const PAYMENT_TYPES = ['cash', 'card', 'bank', 'ewallet', 'other'] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];
/** Money accounts have the same kinds as payment methods; a cash account is the drawer for one currency. */
export type MoneyAccountKind = PaymentType;

export const COMMISSION_KINDS = ['percent', 'fixed'] as const;
export type CommissionKind = (typeof COMMISSION_KINDS)[number];

/** The four consignment payout rules (FR-N1). */
export const PAYOUT_KINDS = ['consignor_percent', 'store_percent', 'consignor_fixed', 'store_fixed'] as const;
export type PayoutKind = (typeof PAYOUT_KINDS)[number];

export const COURIER_KINDS = ['staff', 'company'] as const;
export type CourierKind = (typeof COURIER_KINDS)[number];

export const SETTLEMENT_PERIODS = ['weekly', 'monthly'] as const;
export type SettlementPeriod = (typeof SETTLEMENT_PERIODS)[number];

/** Gender or age group of a product (FR-G1). */
export const AUDIENCES = ['women', 'men', 'unisex', 'girls', 'boys', 'kids', 'baby'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const GENDERS = ['female', 'male', 'other'] as const;
export type Gender = (typeof GENDERS)[number];

/** Lists that are only a name and a place in the order (colours also have a short code and a swatch). */
export const SIMPLE_LISTS = ['brands', 'colours', 'return-reasons', 'damage-reasons', 'expense-categories'] as const;
export type SimpleList = (typeof SIMPLE_LISTS)[number];

/** The largest amount of money accepted, in minor units: 10^13, such as 100,000,000,000.00. */
export const MAX_MONEY = 10_000_000_000_000;

// ---- Building blocks ----

const required = (max: number) => z.string().trim().min(1, 'Required').max(max, `At most ${max} characters`);

/** Optional text: empty becomes null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));

export const moneySchema = z.number().int('Whole minor units only').min(0, "Can't be negative").max(MAX_MONEY, 'Too large');
const signedMoneySchema = z.number().int('Whole minor units only').min(-MAX_MONEY).max(MAX_MONEY, 'Too large');
const basisPointsSchema = z.number().int().min(0).max(PERCENT_SCALE, 'At most 100%');
const idSchema = z.number().int().positive();

export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'A date such as 2026-11-27')
  .refine((text) => {
    const date = new Date(`${text}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
  }, 'Not a real date');

const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Three letters, such as USD');

const tagsSchema = z.array(z.string().trim().min(1).max(30)).max(20).default([]);

export const orderSchema = z.object({ ids: z.array(idSchema).min(1).max(1000) });

export const commissionRuleSchema = z
  .object({ kind: z.enum(COMMISSION_KINDS), value: moneySchema })
  .refine((rule) => rule.kind !== 'percent' || rule.value <= PERCENT_SCALE, { message: 'At most 100%', path: ['value'] });
export type CommissionRule = z.infer<typeof commissionRuleSchema>;

export const payoutRuleSchema = z
  .object({ kind: z.enum(PAYOUT_KINDS), value: moneySchema })
  .refine((rule) => !rule.kind.endsWith('_percent') || rule.value <= PERCENT_SCALE, { message: 'At most 100%', path: ['value'] });
export type PayoutRule = z.infer<typeof payoutRuleSchema>;

// ---- Currencies, rates, payment methods, money accounts (FR-C2, FR-C3, FR-C6) ----

export const updateCurrencySchema = z
  .object({
    name: required(40).optional(),
    symbol: required(6).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

export const rateSchema = z.object({
  date: dateSchema,
  /** Home-currency units per 1 unit of the currency, scaled by 10^10. */
  rate: z.number().int().positive('The rate must be more than 0').max(Number.MAX_SAFE_INTEGER),
});

export const createPaymentMethodSchema = z.object({
  type: z.enum(['card', 'bank', 'ewallet', 'other']),
  name: required(40),
  currencyCode: currencyCodeSchema,
  feeBasisPoints: basisPointsSchema.default(0),
  /** The money account the payments go to; null makes a new account named after the method. */
  accountId: idSchema.nullable().default(null),
});

export const updatePaymentMethodSchema = z
  .object({
    name: required(40).optional(),
    feeBasisPoints: basisPointsSchema.optional(),
    accountId: idSchema.optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

export const createMoneyAccountSchema = z.object({
  name: required(40),
  kind: z.enum(['card', 'bank', 'ewallet', 'other']),
  currencyCode: currencyCodeSchema,
  openingBalance: signedMoneySchema.default(0),
  openingDate: dateSchema.nullable().default(null),
});

export const updateMoneyAccountSchema = z
  .object({
    name: required(40).optional(),
    openingBalance: signedMoneySchema.optional(),
    openingDate: dateSchema.nullable().optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

// ---- Lists (section 12) ----

export const listItemSchema = z.object({
  name: required(40),
  /** Colours only: a short code used in SKUs, such as BLK. Made from the name if left out. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,6}$/, 'Up to 6 letters or digits')
    .optional(),
  /** Colours only: a swatch such as #1f2937. */
  hex: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/, 'A colour such as #1f2937')
    .nullable()
    .optional(),
});

export const updateListItemSchema = listItemSchema
  .partial()
  .extend({ active: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

export const categorySchema = z.object({
  name: required(40),
  parentId: idSchema.nullable().default(null),
});

export const updateCategorySchema = z
  .object({
    name: required(40).optional(),
    parentId: idSchema.nullable().optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

/** A whole size scale with its sizes in order. Sizes with an id are kept; those left out are removed if unused. */
export const sizeScaleSchema = z.object({
  name: required(40),
  active: z.boolean().default(true),
  sizes: z
    .array(z.object({ id: idSchema.optional(), name: required(12), active: z.boolean().default(true) }))
    .min(1, 'Add at least one size')
    .max(100),
});

// ---- Suppliers, couriers, e-shops (FR-P1, 9.2, FR-E1, FR-E2) ----

export const supplierSchema = z
  .object({
    name: required(80),
    contactPerson: optionalText(60),
    phone: optionalText(40),
    email: optionalText(80),
    address: optionalText(300),
    currencyCode: currencyCodeSchema,
    paymentTermsDays: z.number().int().min(0).max(365).default(0),
    sellsToUs: z.boolean(),
    consignsToUs: z.boolean(),
    /** A consignor's usual payout rule, copied onto each consignment line (FR-N1). */
    payoutRule: payoutRuleSchema.nullable().default(null),
    notes: optionalText(1000),
    active: z.boolean().default(true),
  })
  .refine((value) => value.sellsToUs || value.consignsToUs, { message: 'Tick at least one', path: ['sellsToUs'] });

export const courierSchema = z.object({
  name: required(60),
  kind: z.enum(COURIER_KINDS),
  company: optionalText(60),
  phone: optionalText(40),
  /** What we usually pay the courier per delivery, in home-currency minor units. */
  defaultFee: moneySchema.default(0),
  notes: optionalText(500),
  active: z.boolean().default(true),
});

export const eshopSchema = z.object({
  name: required(60),
  contact: optionalText(60),
  phone: optionalText(40),
  website: optionalText(200),
  currencyCode: currencyCodeSchema,
  settlementPeriod: z.enum(SETTLEMENT_PERIODS).default('monthly'),
  paymentTermsDays: z.number().int().min(0).max(365).default(0),
  commission: commissionRuleSchema,
  /** A fixed fee per order on top of the commission, in home-currency minor units. */
  orderFee: moneySchema.default(0),
  /** D2: whether the % commission is also taken on the delivery fee. */
  commissionOnDelivery: z.boolean().default(false),
  /** D3: the part of the commission the e-shop keeps when goods come back. */
  returnKeepBasisPoints: basisPointsSchema.default(0),
  notes: optionalText(1000),
  active: z.boolean().default(true),
});

export const categoryCommissionsSchema = z.object({
  rules: z.array(z.object({ categoryId: idSchema, rule: commissionRuleSchema })).max(500),
});

// ---- Products and variants (FR-G1 to FR-G3) ----

const productCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Up to 20 letters, digits or dashes');

const productFields = {
  title: required(120),
  categoryId: idSchema.nullable().default(null),
  brandId: idSchema.nullable().default(null),
  audience: z.enum(AUDIENCES).nullable().default(null),
  season: optionalText(40),
  material: optionalText(80),
  tags: tagsSchema,
  defaultSupplierId: idSchema.nullable().default(null),
  /** null: our own stock; otherwise the consignor who owns it (FR-G1, 9.4). */
  ownerSupplierId: idSchema.nullable().default(null),
  notes: optionalText(2000),
  costPrice: moneySchema.default(0),
  sellingPrice: moneySchema,
  compareAtPrice: moneySchema.nullable().default(null),
  sizeScaleId: idSchema.nullable().default(null),
  active: z.boolean().default(true),
};

function compareAtAboveSelling(value: { sellingPrice: number; compareAtPrice: number | null }): boolean {
  return value.compareAtPrice === null || value.compareAtPrice > value.sellingPrice;
}
const compareAtIssue = { message: 'Must be more than the selling price', path: ['compareAtPrice'] };

export const createProductSchema = z
  .object({
    /** Left out, the next number is used. */
    code: productCodeSchema.optional(),
    ...productFields,
    sizeIds: z.array(idSchema).max(100).default([]),
    colourIds: z.array(idSchema).max(100).default([]),
  })
  .refine(compareAtAboveSelling, compareAtIssue);
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z.object({ code: productCodeSchema, ...productFields }).refine(compareAtAboveSelling, compareAtIssue);
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

/** Adds the size-and-colour combinations a product doesn't have yet. */
export const addVariantsSchema = z.object({
  sizeIds: z.array(idSchema).max(100).default([]),
  colourIds: z.array(idSchema).max(100).default([]),
});

export const barcodeSchema = z
  .string()
  .trim()
  .refine(isValidBarcode, 'Not a valid barcode: 4 to 32 letters or digits, and an EAN or UPC number needs its right check digit');

export const updateVariantSchema = z
  .object({
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9.-]{0,39}$/, 'Up to 40 letters, digits, dots or dashes')
      .optional(),
    /** null takes the barcode away; the app can then make a new in-store one. */
    barcode: barcodeSchema.nullable().optional(),
    sellingPrice: moneySchema.nullable().optional(),
    costPrice: moneySchema.nullable().optional(),
    reorderLevel: z.number().int().min(0).max(100_000).nullable().optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to change');

export const productCommissionsSchema = z.object({
  rules: z.array(z.object({ eshopId: idSchema, rule: commissionRuleSchema })).max(100),
});

/** A photo shrunk in the browser (FR-G12): JPEG, as base64, with a thumbnail. */
export const photoUploadSchema = z.object({
  image: z.string().min(100).max(14_000_000),
  thumbnail: z.string().min(100).max(1_000_000),
});

export const productQuerySchema = z.object({
  search: z.string().trim().max(60).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  brandId: z.coerce.number().int().positive().optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  owner: z.enum(['all', 'own', 'consigned']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type ProductQuery = z.infer<typeof productQuerySchema>;

// ---- Customers (FR-K1, FR-K5) ----

export const HEIGHT_CM = { min: 40, max: 250 } as const;
export const WEIGHT_KG = { min: 2, max: 300 } as const;

export const heightSchema = z.number().int('Whole centimetres').min(HEIGHT_CM.min, `At least ${HEIGHT_CM.min} cm`).max(HEIGHT_CM.max, `At most ${HEIGHT_CM.max} cm`);
export const weightSchema = z.number().int('Whole kilograms').min(WEIGHT_KG.min, `At least ${WEIGHT_KG.min} kg`).max(WEIGHT_KG.max, `At most ${WEIGHT_KG.max} kg`);

export const customerSchema = z
  .object({
    name: optionalText(80),
    phone: optionalText(40),
    email: optionalText(80),
    address: optionalText(300),
    job: optionalText(60),
    social: optionalText(80),
    gender: z.enum(GENDERS).nullable().default(null),
    birthday: dateSchema.nullable().default(null),
    heightCm: heightSchema.nullable().default(null),
    weightKg: weightSchema.nullable().default(null),
    preferredSizes: optionalText(80),
    notes: optionalText(1000),
    tags: tagsSchema,
    /** The customer agreed to their photo being kept (FR-K5). Needed before a photo is added. */
    photoConsent: z.boolean().default(false),
  })
  .refine((value) => value.name !== null || value.phone !== null, { message: 'Enter a name or a phone number', path: ['name'] });
export type CustomerInput = z.infer<typeof customerSchema>;

export const customerQuerySchema = z.object({
  search: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

// ---- Rules ----

/** Only the digits of a phone number, for searching: "+976 9911-2233" is "97699112233". */
export function phoneDigits(text: string): string {
  return text.replace(/\D/g, '');
}

export type CommissionSource = 'product' | 'category' | 'eshop';

/**
 * Picks an e-shop's commission for one product (FR-E2): the rule for the product on that e-shop, else the rule for
 * its category (the subcategory first, then its parent), else the e-shop's default.
 */
export function resolveCommission(rules: {
  product?: CommissionRule | null;
  /** Most specific first. */
  categories?: ReadonlyArray<CommissionRule | null | undefined>;
  eshop: CommissionRule;
}): { rule: CommissionRule; source: CommissionSource } {
  if (rules.product) return { rule: rules.product, source: 'product' };
  const category = rules.categories?.find((rule): rule is CommissionRule => Boolean(rule));
  if (category) return { rule: category, source: 'category' };
  return { rule: rules.eshop, source: 'eshop' };
}

/** The commission on a line: a % of its price after discounts, or a fixed amount per item (FR-E4). */
export function commissionFor(rule: CommissionRule, lineNet: number, quantity: number): number {
  return rule.kind === 'percent' ? percentOf(lineNet, rule.value) : rule.value * quantity;
}

/** Margin, (price - cost) / price, in basis points; null without a price. */
export function marginBasisPoints(cost: number, price: number): number | null {
  if (price <= 0) return null;
  return Number(divRound(BigInt(price - cost) * BigInt(PERCENT_SCALE), BigInt(price)));
}

/** Markup, (price - cost) / cost, in basis points; null without a cost. */
export function markupBasisPoints(cost: number, price: number): number | null {
  if (cost <= 0) return null;
  return Number(divRound(BigInt(price - cost) * BigInt(PERCENT_SCALE), BigInt(cost)));
}
