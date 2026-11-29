/**
 * Phase 7 in a real browser: the Admin makes a backup, enters something by mistake, and restores the backup
 * (FR-B1, FR-B3). The dashboard reminds the Admin to choose a USB drive (FR-B2).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { BackupsResponse, ProductListResponse } from '@sm/shared';
import { ADMIN, HEADERS, signInAdmin, watchErrors } from './helpers';

test('a backup is made and restored', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await signInAdmin(page);
  const products = async () => ((await (await page.request.get('/api/products?search=Restore%20test')).json()) as ProductListResponse).products.map((p) => p.title);

  // The dashboard asks for a USB drive for the copies.
  await page.goto('/');
  await expect(page.getByText('Choose a USB drive for a copy of the backups')).toBeVisible();

  // ---- 1. A backup by hand ----
  await page.goto('/settings/backups');
  await page.getByRole('button', { name: 'save Back up now' }).click();
  await expect(page.getByText('Backup made.')).toBeVisible();
  const row = page.getByRole('row', { name: /By hand/ }).first();
  await expect(row).toBeVisible();

  // ---- 2. Something entered by mistake after it ----
  expect((await page.request.post('/api/products', { headers: HEADERS, data: { title: 'Restore test coat', sellingPrice: 10_000 } })).ok()).toBe(true);
  expect(await products()).toEqual(['Restore test coat']);

  // ---- 3. A backup file can be checked from the browser too: the dialog shows what it holds ----
  const listing = (await (await page.request.get('/api/backups')).json()) as BackupsResponse;
  const manual = listing.files.find((file) => file.kind === 'manual')!;
  await page.locator('input[type=file]').setInputFiles({
    name: 'from-usb.smbak',
    mimeType: 'application/octet-stream',
    buffer: readFileSync(join(listing.folder, manual.name)),
  });
  let dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  await expect(dialog.getByText('from-usb.smbak')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // ---- 4. Restoring the backup: the password is asked again ----
  await row.getByRole('button', { name: /Restore/ }).click();
  dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  await expect(dialog.getByText('The backup passed every check', { exact: false })).toBeVisible();
  await dialog.getByLabel('Your password').fill('not my password');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(dialog.getByText('Wrong password')).toBeVisible();
  await dialog.getByLabel('Your password').fill(ADMIN.password);
  await dialog.getByRole('button', { name: 'Restore' }).click();
  // ---- 5. Everyone signs in again, and the mistake is gone ----
  await expect(page.getByText('The data was restored from a backup, so everyone was signed out. Sign in again.')).toBeVisible();
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  await page.goto('/settings/backups');
  await expect(page.getByRole('row', { name: /Before a restore/ })).toBeVisible();
  expect(await products()).toEqual([]);

  expect(errors).toEqual([]);
});
