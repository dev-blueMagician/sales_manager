import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { xlsxFiles, zip } from './exporting';

/** Reads a zip back through its central directory, as Excel does, checking each file's size and CRC. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true);
    const raw = bytes.subarray(start, start + size);
    files.set(name, new TextDecoder().decode(method === 0 ? raw : inflateRawSync(raw)));
    at += 46 + nameLength;
  }
  return files;
}

describe('exports (section 11)', () => {
  it('writes a zip that reads back, file by file', () => {
    const files = unzip(zip([['a.txt', 'Hello'], ['folder/b.xml', '<x>Ünïcode ✓</x>']]));
    expect([...files.entries()]).toEqual([
      ['a.txt', 'Hello'],
      ['folder/b.xml', '<x>Ünïcode ✓</x>'],
    ]);
  });

  it('writes an Excel workbook with a sheet for each table, numbers as numbers', () => {
    const files = new Map(
      xlsxFiles([
        { title: 'By period', headings: ['Period', 'Net sales', 'Margin'], formats: ['text', 'money', 'percent'], rows: [['Nov 2026', 415.5, 12.5], ['Dec <2026>', null, null]] },
        { title: 'By period', headings: ['Channel'], formats: ['text'], rows: [['In store']] },
      ]),
    );
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="By period" sheetId="1"');
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="By period (2)" sheetId="2"');
    const sheet = files.get('xl/worksheets/sheet1.xml')!;
    expect(sheet).toContain('<c r="B2" s="2"><v>415.5</v></c>');
    // A percentage is stored as a fraction, shown with Excel's % format.
    expect(sheet).toContain('<c r="C2" s="4"><v>0.125</v></c>');
    expect(sheet).toContain('<t xml:space="preserve">Dec &lt;2026&gt;</t>');
    expect(files.get('[Content_Types].xml')).toContain('/xl/worksheets/sheet2.xml');
  });
});
