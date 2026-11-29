/**
 * Draws Sales Manager's icon, a white shopping bag on a blue rounded square, into tools/package/files/SalesManager.ico
 * (PNG images at the usual sizes). Run once with `npx tsx tools/package/src/make-icon.ts`; the .ico is committed.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const BLUE: [number, number, number] = [22, 119, 255];
const SIZES = [16, 24, 32, 48, 64, 128, 256];

function roundedRect(x: number, y: number, left: number, top: number, right: number, bottom: number, radius: number): boolean {
  if (x < left || x > right || y < top || y > bottom) return false;
  const cx = Math.min(Math.max(x, left + radius), right - radius);
  const cy = Math.min(Math.max(y, top + radius), bottom - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

/** What colour a point of the unit square is: the background, the bag, or nothing. */
function paint(x: number, y: number): 'blue' | 'white' | null {
  if (!roundedRect(x, y, 0.03, 0.03, 0.97, 0.97, 0.2)) return null;
  const body = roundedRect(x, y, 0.25, 0.38, 0.75, 0.8, 0.05);
  const handleDistance = Math.hypot(x - 0.5, y - 0.38);
  const handle = y <= 0.38 && handleDistance <= 0.15 && handleDistance >= 0.1;
  return body || handle ? 'white' : 'blue';
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, check]);
}

/** One size, drawn with 4 × 4 samples a pixel for smooth edges, as an RGBA PNG. */
function png(size: number): Buffer {
  const samples = 4;
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let blue = 0;
      let white = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const colour = paint((px + (sx + 0.5) / samples) / size, (py + (sy + 0.5) / samples) / size);
          if (colour === 'blue') blue += 1;
          else if (colour === 'white') white += 1;
        }
      }
      const covered = blue + white;
      const offset = py * (size * 4 + 1) + 1 + px * 4;
      if (covered === 0) continue;
      const mix = (channel: number) => Math.round((BLUE[channel]! * blue + 255 * white) / covered);
      rows.set([mix(0), mix(1), mix(2), Math.round((255 * covered) / (samples * samples))], offset);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const images = SIZES.map(png);
const directory = Buffer.alloc(6 + 16 * images.length);
directory.writeUInt16LE(0, 0);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(images.length, 4);
let offset = directory.length;
images.forEach((image, index) => {
  const size = SIZES[index]!;
  const at = 6 + 16 * index;
  directory.writeUInt8(size >= 256 ? 0 : size, at);
  directory.writeUInt8(size >= 256 ? 0 : size, at + 1);
  directory.writeUInt16LE(1, at + 4);
  directory.writeUInt16LE(32, at + 6);
  directory.writeUInt32LE(image.length, at + 8);
  directory.writeUInt32LE(offset, at + 12);
  offset += image.length;
});
const target = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'files', 'SalesManager.ico');
writeFileSync(target, Buffer.concat([directory, ...images]));
console.log(`Written ${target}`);
