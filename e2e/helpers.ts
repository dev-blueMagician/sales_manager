/** Helpers shared by the browser tests. */
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { issueLicence, loadVendorPrivateKey } from '@sm/licence';
import type { StatusResponse } from '@sm/shared';

export const ADMIN = { username: 'admin', password: 'e2e-admin-pass' };
export const HEADERS = { 'X-SM-Request': '1' };

/** A small striped PNG; the browser turns it into a JPEG before uploading. */
export function makePng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rows.set(y % 8 < 4 ? [200, 60, 60] : [240, 230, 210], y * (width * 3 + 1) + 1 + x * 3);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** Activates the licence and does the first run, if the foundation test hasn't. */
export async function ensureStore(request: APIRequestContext) {
  let status = (await (await request.get('/api/status')).json()) as StatusResponse;
  if (!status.licence.licensed) {
    const key = loadVendorPrivateKey(readFileSync('SMKeygen/vendor_private.pem', 'utf8'), 'mock-vendor-passphrase-2026');
    const licence = issueLicence(key, { machineCode: status.licence.machineCode, seats: 2, issued: '2026-11-27', expires: null, customer: 'E2E store' });
    expect((await request.post('/api/licence/activate', { headers: HEADERS, data: { key: licence } })).ok()).toBe(true);
    status = (await (await request.get('/api/status')).json()) as StatusResponse;
  }
  if (status.firstRunNeeded) {
    const setup = await request.post('/api/setup', {
      headers: HEADERS,
      data: { storeName: 'E2E Boutique', homeCurrency: { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 }, admin: { ...ADMIN, displayName: 'Manager' } },
    });
    expect(setup.ok()).toBe(true);
  }
}

/** Collects browser errors, other than the logged 4xx answers the app expects and handles. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(message.text())) errors.push(message.text());
  });
  return errors;
}

/** Picks an option in an antd Select or TreeSelect that is already open. */
export async function pick(page: Page, text: string, options: { keepOpen?: boolean } = {}) {
  await page.locator('.ant-select-dropdown:visible').getByText(text, { exact: true }).click();
  // Wait for a single select's list to close, so it can't catch the next click.
  if (!options.keepOpen) await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
}

/** Signs the Admin in, through the API, in this page's browser. */
export async function signInAdmin(page: Page): Promise<void> {
  await ensureStore(page.request);
  expect((await page.request.post('/api/auth/sign-in', { headers: HEADERS, data: ADMIN })).ok()).toBe(true);
}
