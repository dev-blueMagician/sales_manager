/**
 * Photo files in the data folder (FR-G12, FR-K1). The browser shrinks each photo and makes its thumbnail; the server
 * only checks that both are JPEG images of a sensible size, and keeps them under random names.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { invalid } from '../errors';

export type ImageKind = 'products' | 'customers' | 'damage' | 'expenses';
const KINDS: readonly string[] = ['products', 'customers', 'damage', 'expenses'];

const MAX_BYTES = 10 * 1024 * 1024;
const FILE_NAME = /^[0-9a-f]{24}(_t)?\.jpg$/;

/** Decodes base64 (optionally a data: URL) and checks it is a JPEG under 10 MB (NFR-7). */
function decodeJpeg(text: string, field: string): Buffer {
  const base64 = text.replace(/^data:image\/jpeg;base64,/, '');
  const bytes = Buffer.from(base64, 'base64');
  const isJpeg = bytes.length > 100 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!isJpeg) throw invalid('Some fields are not valid.', { fields: { [field]: 'Only JPEG photos can be stored' } });
  if (bytes.length > MAX_BYTES) throw invalid('Some fields are not valid.', { fields: { [field]: 'The photo is larger than 10 MB' } });
  return bytes;
}

export class ImageStore {
  constructor(private readonly root: string) {}

  /** Saves a photo and its thumbnail; returns their names, such as "products/3f…a1.jpg". */
  save(kind: ImageKind, image: string, thumbnail: string): { file: string; thumb: string } {
    const imageBytes = decodeJpeg(image, 'image');
    const thumbBytes = decodeJpeg(thumbnail, 'thumbnail');
    const dir = join(this.root, kind);
    mkdirSync(dir, { recursive: true });
    const name = randomBytes(12).toString('hex');
    writeFileSync(join(dir, `${name}.jpg`), imageBytes, { flag: 'wx' });
    writeFileSync(join(dir, `${name}_t.jpg`), thumbBytes, { flag: 'wx' });
    return { file: `${kind}/${name}.jpg`, thumb: `${kind}/${name}_t.jpg` };
  }

  /** Deletes stored files; names that don't look like ours are ignored. */
  remove(...names: Array<string | null | undefined>): void {
    for (const name of names) {
      const path = name ? this.path(name) : null;
      if (path) rmSync(path, { force: true });
    }
  }

  /** The file for a stored name, or null if the name isn't one of ours or the file is gone. */
  path(name: string): string | null {
    const [kind, file, ...rest] = name.split('/');
    if (rest.length > 0 || !kind || !KINDS.includes(kind) || !file || !FILE_NAME.test(file)) return null;
    const path = join(this.root, kind, file);
    return existsSync(path) ? path : null;
  }
}

/** The address the browser loads a stored image from. */
export function imageUrl(name: string): string;
export function imageUrl(name: string | null): string | null;
export function imageUrl(name: string | null): string | null {
  return name ? `/api/images/${name}` : null;
}
