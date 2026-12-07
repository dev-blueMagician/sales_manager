import { describe, expect, it } from 'vitest';
import { IMPORT_TEMPLATE, importTemplate, matchColumns, parseCsv, readAmount, readImportRows } from './importing';

describe('reading CSV (FR-G13)', () => {
  it('reads commas, semicolons, quotes and line ends', () => {
    expect(parseCsv('a,b,c\r\n1,"two, three","say ""hi"""\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', 'two, three', 'say "hi"'],
    ]);
    expect(parseCsv('﻿Title;Price\nDress;89,50\n\n')).toEqual([
      ['Title', 'Price'],
      ['Dress', '89,50'],
    ]);
    expect(parseCsv('"multi\nline",x')).toEqual([['multi\nline', 'x']]);
  });

  it('reads amounts with a decimal point or a decimal comma', () => {
    expect(readAmount('30,00', 2)).toBe(3_000);
    expect(readAmount('1.234,5', 2)).toBe(123_450);
    expect(readAmount('1,234.50', 2)).toBe(123_450);
    expect(readAmount('1,234', 2)).toBe(123_400);
    expect(readAmount('$ 89.90', 2)).toBe(8_990);
    expect(readAmount('12 500', 0)).toBe(12_500);
    expect(readAmount('abc', 2)).toBeNull();
  });

  it('knows the usual names for each column', () => {
    expect(matchColumns(['Name', 'Kind', 'Color', 'Sales price', 'Qty', 'Offered price', 'Notes'])).toEqual([
      'title',
      'category',
      'colour',
      'sellingPrice',
      'quantity',
      'costPrice',
      null,
    ]);
  });

  it('reads the column names in Chinese and Russian too, as the template is written in the screen language', () => {
    expect(matchColumns(['货号', '名称', '尺码组', '售价', '成本价', '划线价', '数量', '备注'])).toEqual(['code', 'title', 'sizeScale', 'sellingPrice', 'costPrice', 'compareAtPrice', 'quantity', null]);
    expect(matchColumns(['Код', 'Название', 'Размерная сетка', 'Штрих-код', 'Цена продажи', 'Закупочная цена', 'Кол-во', 'Поставщик'])).toEqual([
      'code',
      'title',
      'sizeScale',
      'barcode',
      'sellingPrice',
      'costPrice',
      'quantity',
      'supplier',
    ]);
    const header = importTemplate(['Код', 'Название', 'Категория', 'Бренд', 'Размерная сетка', 'Размер', 'Цвет', 'Штрихкод', 'Закупочная цена', 'Цена продажи', 'Старая цена', 'Количество', 'Поставщик']);
    expect(readImportRows(parseCsv(header), 2).rows.map((row) => [row.code, row.size, row.sellingPrice, row.quantity])).toEqual([
      ['DR-100', 'S', 8_900, 3],
      ['DR-100', 'M', 8_900, 5],
    ]);
  });

  it('turns rows into amounts in minor units, and reports what is wrong with each line', () => {
    const table = parseCsv(`${IMPORT_TEMPLATE}\r\nDR-101,Skirt,,,,,,,abc,10,,x,\r\n,Belt,,,,,,,,,,,`);
    const read = readImportRows(table, 2);
    expect(read.missing).toEqual([]);
    expect(read.rows).toHaveLength(2);
    expect(read.rows[0]).toMatchObject({ line: 2, code: 'DR-100', size: 'S', costPrice: 4_200, sellingPrice: 8_900, quantity: 3, barcode: null });
    expect(read.errors).toEqual([
      { line: 4, message: 'Cost price "abc" is not an amount' },
      { line: 4, message: 'Quantity "x" is not a whole number' },
      { line: 5, message: 'A selling price is needed' },
    ]);
    expect(readImportRows([['Code', 'Size']], 2).missing).toEqual(['title', 'sellingPrice']);
  });
});
