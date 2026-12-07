/**
 * Importing products and opening stock from a spreadsheet (FR-G13). Excel and most spreadsheet programs save CSV; the
 * browser reads the file with these functions, and the server checks and imports the rows.
 */
import { z } from 'zod';
import { moneySchema } from './catalogue';
import { parseDecimal } from './money';

/** Reads CSV text: commas or semicolons (whichever the header row uses), quoted fields, and a byte order mark. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source.charAt(i);
    if (quoted) {
      if (char === '"' && source.charAt(i + 1) === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source.charAt(i + 1) === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

export const IMPORT_COLUMNS = [
  'code',
  'title',
  'category',
  'brand',
  'sizeScale',
  'size',
  'colour',
  'barcode',
  'costPrice',
  'sellingPrice',
  'compareAtPrice',
  'quantity',
  'supplier',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

/**
 * Header names people use for each column, in English, Chinese and Russian (the template is written in the screen's
 * language), compared without case, spaces or punctuation.
 */
const ALIASES: Record<ImportColumn, string[]> = {
  code: ['code', 'productcode', 'itemcode', '货号', '编码', '商品编码', '代码', 'код', 'артикул', 'кодтовара'],
  title: ['title', 'name', 'product', 'productname', '名称', '商品名称', '品名', '商品', 'название', 'наименование', 'товар'],
  category: ['category', 'kind', 'type', '分类', '类别', '品类', 'категория'],
  brand: ['brand', '品牌', 'бренд', 'марка'],
  sizeScale: ['sizescale', 'scale', '尺码组', '尺码表', '尺码体系', 'размернаясетка', 'сетка'],
  size: ['size', '尺码', '尺寸', 'размер'],
  colour: ['colour', 'color', '颜色', 'цвет'],
  barcode: ['barcode', 'ean', 'upc', '条码', '条形码', 'штрихкод', 'баркод'],
  costPrice: ['costprice', 'cost', 'offeredprice', 'buyingprice', '成本价', '进价', '成本', 'закупочнаяцена', 'себестоимость', 'ценазакупки'],
  sellingPrice: ['sellingprice', 'price', 'salesprice', 'saleprice', '售价', '销售价', '零售价', '价格', 'ценапродажи', 'цена', 'розничнаяцена'],
  compareAtPrice: ['compareatprice', 'wasprice', 'oldprice', '划线价', '原价', 'стараяцена', 'ценадоскидки'],
  quantity: ['quantity', 'qty', 'stock', 'openingstock', 'onhand', '数量', '库存', 'количество', 'колво', 'остаток'],
  supplier: ['supplier', 'provider', 'vendor', '供应商', 'поставщик'],
};

/** Letters only, in any script, in lower case. */
const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}]/gu, '');

/** The labels put into messages about amounts; they are translated as messages are. */
export const IMPORT_AMOUNT_LABELS = ['Selling price', 'Cost price', 'Compare-at price'] as const;

/**
 * An amount as spreadsheets write it, in either style: "1,234.50" or "1.234,50", "30.00" or "30,00". A comma is the
 * decimal mark when a dot comes before it, or when it isn't followed by exactly three digits ("1,234" is a thousand).
 */
export function readAmount(text: string, decimals: number): number | null {
  let value = text.replace(/[^\d.,\s-]/g, '').trim();
  const comma = value.lastIndexOf(',');
  const dot = value.lastIndexOf('.');
  if (comma > dot && (dot >= 0 || value.length - comma - 1 !== 3)) value = value.replace(/[.\s]/g, '').replace(',', '.');
  return parseDecimal(value, decimals);
}

/** Which column each header cell is, or null for columns that aren't imported. */
export function matchColumns(header: readonly string[]): Array<ImportColumn | null> {
  return header.map((cell) => {
    const key = squash(cell);
    return (Object.keys(ALIASES) as ImportColumn[]).find((column) => ALIASES[column].includes(key)) ?? null;
  });
}

export const importRowSchema = z.object({
  /** The row's line in the file, for messages. */
  line: z.number().int().positive(),
  code: z.string().trim().max(20).nullable(),
  title: z.string().trim().min(1, 'A title is needed').max(120),
  category: z.string().trim().max(90).nullable(),
  brand: z.string().trim().max(40).nullable(),
  sizeScale: z.string().trim().max(40).nullable(),
  size: z.string().trim().max(12).nullable(),
  colour: z.string().trim().max(40).nullable(),
  barcode: z.string().trim().max(32).nullable(),
  costPrice: moneySchema.nullable(),
  sellingPrice: moneySchema,
  compareAtPrice: moneySchema.nullable(),
  quantity: z.number().int().min(0).max(100_000),
  supplier: z.string().trim().max(80).nullable(),
});
export type ImportRow = z.infer<typeof importRowSchema>;

export const importSchema = z.object({
  rows: z.array(importRowSchema).min(1, 'The file has no rows').max(5000, 'At most 5,000 rows at a time'),
  /** Check only: nothing is saved. */
  dryRun: z.boolean().default(true),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export interface ImportResult {
  products: number;
  variants: number;
  quantity: number;
  value: number;
  created: { categories: string[]; brands: string[]; colours: string[]; sizes: string[] };
  errors: Array<{ line: number; message: string }>;
  saved: boolean;
}

/** Turns the file's rows into import rows, with the money read in the home currency's decimal places. */
export function readImportRows(table: string[][], decimals: number): { rows: ImportRow[]; errors: Array<{ line: number; message: string }>; missing: ImportColumn[] } {
  const [header = [], ...body] = table;
  const columns = matchColumns(header);
  const missing = (['title', 'sellingPrice'] as const).filter((column) => !columns.includes(column));
  const rows: ImportRow[] = [];
  const errors: Array<{ line: number; message: string }> = [];
  if (missing.length) return { rows, errors, missing };
  body.forEach((cells, index) => {
    const line = index + 2;
    const value = (column: ImportColumn) => {
      const at = columns.indexOf(column);
      const text = at < 0 ? '' : (cells[at] ?? '').trim();
      return text === '' ? null : text;
    };
    const money = (column: ImportColumn, label: string): number | null | undefined => {
      const text = value(column);
      if (text === null) return null;
      const amount = readAmount(text, decimals);
      if (amount === null || amount < 0) {
        errors.push({ line, message: `${label} "${text}" is not an amount` });
        return undefined;
      }
      return amount;
    };
    const selling = money('sellingPrice', 'Selling price');
    const cost = money('costPrice', 'Cost price');
    const compareAt = money('compareAtPrice', 'Compare-at price');
    const quantityText = value('quantity');
    const quantity = quantityText === null ? 0 : Number(quantityText);
    if (!Number.isInteger(quantity) || quantity < 0) errors.push({ line, message: `Quantity "${quantityText}" is not a whole number` });
    if (selling === null) errors.push({ line, message: 'A selling price is needed' });
    if (value('title') === null) errors.push({ line, message: 'A title is needed' });
    if (selling === undefined || selling === null || cost === undefined || compareAt === undefined || value('title') === null) return;
    if (!Number.isInteger(quantity) || quantity < 0) return;
    rows.push({
      line,
      code: value('code'),
      title: value('title')!,
      category: value('category'),
      brand: value('brand'),
      sizeScale: value('sizeScale'),
      size: value('size'),
      colour: value('colour'),
      barcode: value('barcode'),
      costPrice: cost,
      sellingPrice: selling,
      compareAtPrice: compareAt,
      quantity,
      supplier: value('supplier'),
    });
  });
  return { rows, errors, missing };
}

const EXAMPLE_ROWS = ['DR-100,Linen dress,Women > Dresses,Mango,Letters,S,Black,,42.00,89.00,,3,', 'DR-100,Linen dress,Women > Dresses,Mango,Letters,M,Black,,42.00,89.00,,5,'];

/** A template with the column names and two example rows. */
export const IMPORT_TEMPLATE = ['Code,Title,Category,Brand,Size scale,Size,Colour,Barcode,Cost price,Selling price,Compare-at price,Quantity,Supplier', ...EXAMPLE_ROWS].join('\r\n');

/** The template with the column names in the screen's language (in IMPORT_COLUMNS order). */
export function importTemplate(names: readonly string[]): string {
  const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  return [names.map(quote).join(','), ...EXAMPLE_ROWS].join('\r\n');
}
