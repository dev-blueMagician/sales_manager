/**
 * Reports (Phase 6, section 11): periods, grouping and comparison, which the browser and the server share, and the
 * shape every report comes back in, so one screen can show any of them as a table or a chart and export it.
 */
import { z } from 'zod';
import type { BackupStatus } from './backups';
import { dateSchema } from './catalogue';

// ---- Periods ----

export const REPORT_GROUPS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (text: string, days: number) => {
  const date = day(text);
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
};

/** The period a date falls in: the day, the Monday of its week, "2026-11", "2026-Q4" or "2026". */
export function periodKey(date: string, group: ReportGroup): string {
  switch (group) {
    case 'day':
      return date;
    case 'week':
      return addDays(date, -((day(date).getUTCDay() + 6) % 7));
    case 'month':
      return date.slice(0, 7);
    case 'quarter':
      return `${date.slice(0, 4)}-Q${Math.floor((Number(date.slice(5, 7)) + 2) / 3)}`;
    case 'year':
      return date.slice(0, 4);
  }
}

/** Every period from `from` to `to`, so periods with nothing in them still show. */
export function periodKeys(from: string, to: string, group: ReportGroup): string[] {
  const keys: string[] = [];
  let date = from;
  // Step by days for days and weeks, and by the first of each month otherwise: at most a few thousand steps.
  while (date <= to) {
    const key = periodKey(date, group);
    if (keys[keys.length - 1] !== key) keys.push(key);
    if (group === 'day' || group === 'week') date = addDays(date, group === 'day' ? 1 : 7 - ((day(date).getUTCDay() + 6) % 7));
    else {
      const next = day(date);
      next.setUTCDate(1);
      next.setUTCMonth(next.getUTCMonth() + 1);
      date = iso(next);
    }
  }
  return keys;
}

/** The days between two dates, counting both. */
export function daysBetween(from: string, to: string): number {
  return Math.round((day(to).getTime() - day(from).getTime()) / 86_400_000) + 1;
}

/** The period of the same length just before. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const length = daysBetween(from, to);
  return { from: addDays(from, -length), to: addDays(from, -1) };
}

/** The same dates a year earlier; 29 February becomes the 28th. */
export function sameLastYear(from: string, to: string): { from: string; to: string } {
  const back = (text: string) => {
    const year = Number(text.slice(0, 4)) - 1;
    const rest = text.slice(4) === '-02-29' ? '-02-28' : text.slice(4);
    return `${year}${rest}`;
  };
  return { from: back(from), to: back(to) };
}

export const REPORT_PRESETS = ['today', 'week', 'month', 'lastMonth', 'quarter', 'year'] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number];

/** The usual periods, ending today (section 11). */
export function presetPeriod(preset: ReportPreset, today: string): { from: string; to: string } {
  const year = today.slice(0, 4);
  const month = Number(today.slice(5, 7));
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'week':
      return { from: periodKey(today, 'week'), to: today };
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'lastMonth': {
      const first = day(`${today.slice(0, 7)}-01`);
      first.setUTCMonth(first.getUTCMonth() - 1);
      const from = iso(first);
      return { from, to: addDays(`${today.slice(0, 7)}-01`, -1) };
    }
    case 'quarter':
      return { from: `${year}-${String((Math.floor((month - 1) / 3) * 3 + 1)).padStart(2, '0')}-01`, to: today };
    case 'year':
      return { from: `${year}-01-01`, to: today };
  }
}

// ---- Asking for a report ----

export const REPORT_KEYS = [
  'sales',
  'profit',
  'products',
  'categories',
  'brands',
  'suppliers',
  'couriers',
  'eshops',
  'consignors',
  'customers',
  'clerks',
  'movements',
  'stock',
  'sellThrough',
  'sizes',
  'expenses',
  'assets',
  'payments',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

const optionalId = z.coerce.number().int().positive().optional();

export const reportQuerySchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    group: z.enum(REPORT_GROUPS).default('month'),
    /** Compared with the period before, or the same period a year earlier (section 11). */
    compare: z.enum(['none', 'previous', 'lastYear']).default('none'),
    /** The products report, by product or by size and colour. */
    detail: z.enum(['product', 'variant']).default('product'),
    categoryId: optionalId,
    brandId: optionalId,
    locationId: optionalId,
    /** The stock movements report: one kind of movement. */
    kind: z.string().trim().max(40).optional(),
  })
  .refine((value) => value.from <= value.to, { message: 'The start is after the end', path: ['from'] })
  .refine((value) => daysBetween(value.from, value.to) <= 366 * 10, { message: 'At most ten years', path: ['from'] });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

// ---- What a report gives back ----

/** How a value is shown: money in minor units, percentages in basis points, labels translated with `labels`. */
export type ReportValueKind = 'text' | 'label' | 'money' | 'count' | 'percent' | 'days' | 'date' | 'period';
export type ReportCell = string | number | null;

export interface ReportColumn {
  key: string;
  kind: ReportValueKind;
  /** For `label` values: the group of screen texts they are translated from, such as "channels". */
  labels?: string;
  /** For money in another currency than the home one: the column that holds each row's currency code. */
  currency?: string;
}

export interface ReportSection {
  /** Names the section's title among the screen texts. */
  key: string;
  columns: ReportColumn[];
  rows: Array<Record<string, ReportCell>>;
  totals?: Record<string, ReportCell> | null;
  /** How the chart shows it: the column with the names or periods, and the measures drawn. */
  chart?: { label: string; values: string[]; type: 'bar' | 'line' } | null;
}

export interface ReportFigure {
  key: string;
  kind: ReportValueKind;
  value: number;
  /** The same figure for the period compared with, if any. */
  compare?: number | null;
}

export interface ReportResult {
  report: ReportKey;
  from: string;
  to: string;
  group: ReportGroup;
  compareFrom: string | null;
  compareTo: string | null;
  figures: ReportFigure[];
  sections: ReportSection[];
}

// ---- The Admin's dashboard (section 11) ----

export interface Dashboard {
  today: string;
  salesToday: { count: number; net: number };
  month: { net: number; lastMonth: number; profit: number };
  /** This month's takings by payment method, in the home currency. */
  paymentMix: Array<{ method: string; amount: number }>;
  /** Net sales of each of the last 30 days. */
  lastDays: Array<{ date: string; net: number }>;
  approvalsPending: number;
  lowStock: number;
  deliveries: { waiting: number; out: number };
  courierCash: number;
  eshopsOwed: Array<{ eshopId: number; name: string; owed: number; oldestOpenDate: string | null }>;
  consignorsOwed: Array<{ consignorId: number; name: string; owed: number }>;
  payablesDue: { count: number; overdue: number };
  oldRates: Array<{ code: string; rateDate: string | null }>;
  slowMovers: Array<{ productId: number; title: string; onHand: number; lastSold: string | null }>;
  /** The backups (FR-B1, FR-B2), so a failed or old one shows on the dashboard. */
  backups: BackupStatus | null;
}

/** The size advisor (FR-K4): the sizes that people of a similar height and weight kept, in that category and brand. */
export interface SizeAdvice {
  sizes: Array<{ sizeName: string; count: number }>;
  people: number;
  /** How close the heights and weights compared were, in cm and kg. */
  within: number;
  basis: 'category_brand' | 'category' | 'none';
}

export const sizeAdviceQuerySchema = z.object({
  variantId: z.coerce.number().int().positive(),
  heightCm: z.coerce.number().int().min(40).max(250),
  weightKg: z.coerce.number().int().min(2).max(300),
});
