/**
 * Money (Phase 6): expenses (section 10), money moved between accounts or by the owner (FR-C6, FR-X3), and what Users
 * may do when the Admin allows it (FR-A3).
 */
import { z } from 'zod';
import { dateSchema, moneySchema } from './catalogue';

const idSchema = z.number().int().positive();
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));
const positive = moneySchema.refine((value) => value > 0, 'More than 0');
const rateSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().default(null);

/** An expense (FR-X1), paid from a money account in its currency. A User may only pay from a cash drawer. */
export const expenseSchema = z.object({
  date: dateSchema,
  categoryId: idSchema,
  description: z.string().trim().min(1, 'Required').max(200, 'At most 200 characters'),
  /** Left out, the home currency's cash drawer. */
  accountId: idSchema.nullable().default(null),
  amount: positive,
  /** For an account in another currency; left out, the day's rate. Only the Admin may type one. */
  rate: rateSchema,
  supplierId: idSchema.nullable().default(null),
});
export type ExpenseInput = z.infer<typeof expenseSchema>;

export const MONEY_MOVEMENT_KINDS = ['transfer', 'owner_in', 'owner_out'] as const;
export type MoneyMovementKind = (typeof MONEY_MOVEMENT_KINDS)[number];

/**
 * Money moved between accounts, such as cash taken to the bank (FR-C6), or put in or taken out by the owner (FR-X3).
 * Between accounts in different currencies it is an exchange: what left and what arrived are both typed.
 */
export const moneyMovementSchema = z
  .object({
    kind: z.enum(MONEY_MOVEMENT_KINDS),
    date: dateSchema,
    fromAccountId: idSchema.nullable().default(null),
    fromAmount: positive.nullable().default(null),
    toAccountId: idSchema.nullable().default(null),
    /** Left out for a transfer in one currency: the same as what left. */
    toAmount: positive.nullable().default(null),
    note: text(300),
  })
  .superRefine((value, context) => {
    const need = (field: 'fromAccountId' | 'fromAmount' | 'toAccountId', present: boolean) => {
      if (present && value[field] === null) context.addIssue({ code: 'custom', path: [field], message: 'Required' });
      if (!present && value[field] !== null) context.addIssue({ code: 'custom', path: [field], message: 'Not for this kind' });
    };
    need('fromAccountId', value.kind !== 'owner_in');
    need('fromAmount', value.kind !== 'owner_in');
    need('toAccountId', value.kind !== 'owner_out');
    if (value.kind === 'owner_in' && value.toAmount === null) context.addIssue({ code: 'custom', path: ['toAmount'], message: 'Required' });
    if (value.kind === 'owner_out' && value.toAmount !== null) context.addIssue({ code: 'custom', path: ['toAmount'], message: 'Not for this kind' });
    if (value.kind === 'transfer' && value.fromAccountId !== null && value.fromAccountId === value.toAccountId) {
      context.addIssue({ code: 'custom', path: ['toAccountId'], message: 'Pick another account' });
    }
  });
export type MoneyMovementInput = z.infer<typeof moneyMovementSchema>;

export const expenseQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});
export type ExpenseQuery = z.infer<typeof expenseQuerySchema>;

export const accountHistoryQuerySchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

/** The `setting` permissions the Admin switches on for Users (FR-A3). */
export const userPermissionsSchema = z.object({ 'expenses.create': z.boolean().default(false) });

// ---- Responses ----

export interface ExpenseSummary {
  id: number;
  number: string;
  date: string;
  categoryId: number;
  categoryName: string;
  description: string;
  accountName: string;
  currencyCode: string;
  amount: number;
  homeAmount: number;
  supplierName: string | null;
  photoUrl: string | null;
  thumbUrl: string | null;
  createdBy: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface ExpenseListResponse {
  total: number;
  expenses: ExpenseSummary[];
  /** In the home currency, over every expense that matches and isn't voided. */
  totalHome: number;
}

export interface MoneyMovementSummary {
  id: number;
  number: string;
  kind: MoneyMovementKind;
  date: string;
  fromAccountName: string | null;
  fromCurrency: string | null;
  fromAmount: number | null;
  toAccountName: string | null;
  toCurrency: string | null;
  toAmount: number | null;
  homeAmount: number;
  note: string | null;
  createdBy: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
}

/** One line of a money account's history (FR-C6). */
export interface AccountEntryRow {
  id: number;
  date: string;
  kind: string;
  docType: string;
  docId: number;
  /** The number of the document it came from, such as a sale or an expense. */
  docNumber: string | null;
  amount: number;
  balance: number;
}

export interface AccountHistory {
  accountId: number;
  accountName: string;
  currencyCode: string;
  from: string | null;
  to: string | null;
  opening: number;
  rows: AccountEntryRow[];
  closing: number;
}
